import type { Connection } from "@wess/atlas/db/query"
import { from } from "@wess/atlas/db/query"
import type { Conn, Route } from "@wess/atlas/server"
import {
  badRequest,
  conflict,
  del,
  forbidden,
  json,
  notFound,
  parseJson,
  pipeline,
  post,
  tooManyRequests,
} from "@wess/atlas/server"
import { auth, requireAuth, requireCan } from "../auth/guard.ts"
import { can, isRole, rank } from "../auth/roles.ts"
import { managedEmail } from "../auth/sites.ts"
import { body, noStore, requireText } from "../http/index.ts"
import { id, secretToken, sha256 } from "../ids/index.ts"
import { foremanRevocations, userInvites, users } from "../schema/index.ts"
import { bucketKey, clientIp, createAudit, createRateLimit } from "../security/index.ts"
import { at, now } from "../time/index.ts"
import { createUser } from "./index.ts"
import type { Deliver } from "./mail.ts"
import { emailHash, releaseEmail } from "./remove.ts"

type Invite = { id: string; email: string; name: string; role: string; expires_at: string }
const present = ({ id, email, name, role, expires_at }: Invite) => ({ id, email, name, role, expiresAt: expires_at })
const expiry = () => at(Date.now() + 7 * 86_400_000)
const invalid = () => badRequest("This invitation has expired or is no longer valid. Ask for a new invitation.")

export async function pending(db: Connection, role: string): Promise<ReturnType<typeof present>[]> {
  const rows = await db.all<Invite>(from(userInvites).orderBy("expires_at", "DESC"))
  return rows.filter(row => rank(row.role) <= rank(role)).map(present)
}

export function invitations(db: Connection, deliver: Deliver) {
  const manage = pipeline(requireAuth(db), requireCan(can.manageUsers, "manage users"))
  const limiter = createRateLimit(db)
  const audit = createAudit(db)

  async function limit(key: string) {
    if (!(await limiter.check(key, 30, 900)).ok) throw tooManyRequests("Try again in 15 minutes.")
  }

  async function send(c: Conn, row: Invite, token: string) {
    const sent = await deliver({ email: row.email, token }).catch(() => false)
    await audit.log({ userId: auth(c).id, event: "users.invite", metadata: { email: row.email, role: row.role, sent } })
    return json(noStore(c), 201, { ...present(row), sent })
  }

  async function invite(c: Conn): Promise<Conn> {
    const input = body(c)
    const email = requireText(input, "email").toLowerCase()
    const name = requireText(input, "name")
    const role = input.role === undefined ? "editor" : requireText(input, "role")
    if (email === managedEmail) throw forbidden("The managed owner is provisioned by Foreman")
    if (email.length > 254 || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email))
      throw badRequest("Enter a valid email address")
    if (name.length > 100) throw badRequest("Use at most 100 characters for the name")
    if (!isRole(role)) throw badRequest("Unknown role")
    if (rank(role) > rank(auth(c).role)) throw forbidden("You cannot invite someone above your role")
    await limit(`invite:send:${auth(c).id}`)
    await releaseEmail(db, email)
    const row = { id: id(), name, email, role, expires_at: expiry() }
    const token = secretToken("invite")
    const inserted = await db.execute(
      from(userInvites)
        .insert({ ...row, hashed_token: await sha256(token) })
        .onConflict({ target: ["email"], action: "nothing" })
        .returning("id"),
    )
    if (!inserted.length) throw conflict("That email already has a pending invitation", { code: "INVITE_PENDING" })
    return send(c, row, token)
  }

  async function lookup(c: Conn) {
    const row = await db.one<Invite>(from(userInvites).where(q => q("id").equals(c.params.id ?? "")))
    if (!row) throw notFound("Invitation not found")
    if (rank(row.role) > rank(auth(c).role)) throw forbidden("You cannot manage this invitation")
    return row
  }

  const routes: Route[] = [
    post(
      "/users/invites/:id",
      manage(async c => {
        const row = await lookup(c)
        await limit(`invite:send:${auth(c).id}`)
        const token = secretToken("invite")
        row.expires_at = expiry()
        const changed = await db.execute(
          from(userInvites)
            .update({ hashed_token: await sha256(token), expires_at: row.expires_at })
            .where(q => q("id").equals(row.id))
            .returning("id"),
        )
        if (!changed.length) throw notFound("Invitation not found")
        return send(c, row, token)
      }),
    ),
    del(
      "/users/invites/:id",
      manage(async c => {
        const row = await lookup(c)
        await db.execute(
          from(userInvites)
            .where(q => q("id").equals(row.id))
            .del(),
        )
        await audit.log({ userId: auth(c).id, event: "users.invite.cancel", metadata: { email: row.email } })
        return json(c, 200, { deleted: true })
      }),
    ),
    post(
      "/auth/invite",
      pipeline(parseJson)(async c => {
        const ip = clientIp(c.request as Request)
        await limit(`invite:accept:${bucketKey(ip)}`)
        const input = body(c)
        const token = requireText(input, "token")
        if (!/^invite_[\w-]{43}$/.test(token)) throw invalid()
        const digest = await sha256(token)
        const valid = () =>
          from(userInvites)
            .where(q => q("hashed_token").equals(digest))
            .where(q => q("expires_at").greaterThan(now()))
        const row = await db.one<Invite>(valid())
        if (!row) throw invalid()
        if (input.password === undefined) return json(noStore(c), 200, present(row))
        const password = requireText(input, "password")
        if (password.length < 12 || password.length > 256) throw badRequest("Use 12 to 256 characters for the password")
        const user = await db.transaction(async tx => {
          const claimed = await tx.execute(valid().del().returning("id"))
          if (!claimed.length) throw invalid()
          if (await tx.one(from(users).where(q => q("email").equals(row.email)))) throw invalid()
          await tx.execute(
            from(foremanRevocations)
              .where(q => q("email_hash").equals(emailHash(row.email)))
              .del(),
          )
          return createUser(tx, { email: row.email, name: row.name, role: row.role, password })
        })
        await audit.log({ userId: user.id, event: "users.invite.accept", ip })
        return json(noStore(c), 200, { email: user.email })
      }),
    ),
  ]
  return { invite, routes }
}
