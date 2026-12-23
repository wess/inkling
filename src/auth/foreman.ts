import type { Connection } from "@wess/atlas/db/query"
import { from } from "@wess/atlas/db/query"
import type { Conn, Route } from "@wess/atlas/server"
import { json, post, putHeader, text } from "@wess/atlas/server"
import { config } from "../config/index.ts"
import { noStore } from "../http/index.ts"
import { secretToken } from "../ids/index.ts"
import { foremanRevocations, userInvites, users } from "../schema/index.ts"
import { bucketKey, clientIp, createAudit, createRateLimit, userAgent } from "../security/index.ts"
import { now } from "../time/index.ts"
import { createUser } from "../users/index.ts"
import { emailHash } from "../users/remove.ts"
import { issueSession } from "./index.ts"
import { managedEmail } from "./sites.ts"

type Person = { email: string; name: string; role: "owner" | "member"; management?: boolean }
type Account = { id: string; email: string; name: string; role: string; deleted_at: string | null }

async function redeem(issuer: string, code: string): Promise<Person | null> {
  const response = await fetch(new URL("/studio/redeem", issuer), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ origin: new URL(config.publicUrl).origin, code }),
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) return null
  const person = (await response.json()) as Person
  if (
    typeof person?.email !== "string" ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person.email) ||
    person.email.toLowerCase() === managedEmail ||
    typeof person.name !== "string" ||
    !person.name.trim() ||
    (person.role !== "owner" && person.role !== "member")
  )
    return null
  return person
}

async function account(db: Connection, person: Person): Promise<Account | null> {
  const email = person.email.toLowerCase()
  const find = () => db.one<Account>(from(users).where(q => q("email").equals(email)))
  const existing = await find()
  if (existing) return existing.deleted_at === null ? existing : null

  if (await db.one(from(foremanRevocations).where(q => q("email_hash").equals(emailHash(email))))) return null
  if (await db.one(from(userInvites).where(q => q("email").equals(email)))) return null

  // simultaneous first visits may race on the unique email
  try {
    return await createUser(db, {
      email,
      name: person.name,
      role: person.role === "owner" ? "owner" : "editor",
      password: secretToken("unused"),
    })
  } catch (error) {
    const created = await find()
    if (!created) throw error
    return created.deleted_at === null ? created : null
  }
}

// keep the session off the URL and out of other tabs signed in to this site
function enter(c: Conn, token: string, base: string): Conn {
  const nonce = crypto.randomUUID()
  const home = JSON.stringify(`${base === "/" ? "" : base}/home`).replace(/</g, "\\u003c")
  const html = `<!doctype html><title>Opening Studio</title><script nonce="${nonce}">
    sessionStorage.setItem("inkling_foreman", ${JSON.stringify(token)})
    location.replace(${home})
  </script>`
  return putHeader(
    putHeader(text(noStore(c), 200, html), "content-type", "text/html; charset=utf-8"),
    "content-security-policy",
    `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`,
  )
}

export function foremanRoutes(db: Connection, base: string, issuer = config.foremanOrigin): Route[] {
  if (!issuer) return []
  const url = new URL(issuer)
  if (
    url.origin !== issuer ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
  ) {
    throw new Error("FOREMAN_ORIGIN must be a secure origin")
  }
  const limiter = createRateLimit(db)
  const audit = createAudit(db)
  return [
    post("/auth/foreman", async c => {
      const denied = () => text(noStore(c), 403, "Could not sign in. Go back to Foreman and open Studio again.")
      if (
        c.headers.get("origin") !== issuer ||
        !c.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")
      )
        return denied()
      const request = c.request as Request
      const ip = clientIp(request)
      if (!(await limiter.check(`foreman:ip:${bucketKey(ip)}`, 60, 60)).ok) return denied()
      const code = new URLSearchParams(await request.text()).get("code")
      if (!code || !/^[\w-]{43}$/.test(code)) return denied()
      const person = await redeem(issuer, code).catch(() => null)
      if (!person) return denied()
      // Server-only tickets cannot bootstrap accounts or elevate a local role.
      if (person.management === true) {
        if (person.role !== "owner") return denied()
        const owner = await db.one<Account>(from(users).where(q => q("email").equals(person.email.toLowerCase())))
        if (!owner || owner.deleted_at !== null || owner.role !== "owner") return denied()
        const context = { ip, userAgent: userAgent(request) }
        const session = await issueSession(db, owner, context, 60)
        await audit.log({ userId: owner.id, event: "auth.foreman.management", ...context })
        return json(noStore(c), 200, {
          token: session.token,
          user: { email: owner.email, role: owner.role, id: owner.id },
        })
      }
      const user = await account(db, person)
      if (!user) return denied()
      const context = { ip, userAgent: userAgent(request) }
      const session = await issueSession(db, user, context, 3600)
      await db.execute(
        from(users)
          .update({ last_seen_at: now() })
          .where(q => q("id").equals(user.id)),
      )
      await audit.log({ userId: user.id, event: "auth.foreman", ...context })
      return enter(c, session.token, base)
    }),
  ]
}
