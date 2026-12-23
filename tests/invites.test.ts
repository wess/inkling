import { expect, test } from "bun:test"
import { from } from "@wess/atlas/db/query"
import { connect } from "@wess/atlas/db/sqlite"
import { router } from "@wess/atlas/server"
import { authRoutes, issueSession } from "../src/auth/index.ts"
import { managedEmail } from "../src/auth/sites.ts"
import { config } from "../src/config/index.ts"
import { sha256 } from "../src/ids/index.ts"
import { up } from "../src/migrate/index.ts"
import { userInvites, users } from "../src/schema/index.ts"
import { createUser, userRoutes } from "../src/users/index.ts"
import { inviteMail } from "../src/users/mail.ts"

test("only the recipient can activate a pending account, once, with the assigned role", async () => {
  const db = connect({ driver: "sqlite", path: ":memory:" })
  await up(db, "./migrations")
  const session = async (role: string) => {
    const user = await createUser(db, { name: role, email: `${role}@example.com`, role, password: crypto.randomUUID() })
    return (await issueSession(db, user, { ip: "127.0.0.1", userAgent: "tests" })).token
  }
  const owner = await session("owner")
  const admin = await session("admin")
  const editor = await session("editor")
  let sent = false
  let token = ""
  const handle = router(
    ...authRoutes(db),
    ...userRoutes(db, {
      routes: [],
      deliver: async letter => {
        token = letter.token
        return sent
      },
    }),
  )
  const call = (path: string, body?: object, bearer = "", method = body ? "POST" : "GET") =>
    handle(
      new Request(`http://localhost${path}`, {
        method,
        headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    )
  const email = "new@example.com"
  const input = { email, name: "New", role: "admin" }
  expect((await call("/users", input, editor)).status).toBe(403)
  expect((await call("/users", { ...input, role: "owner" }, admin)).status).toBe(403)
  expect((await call("/users", { ...input, email: managedEmail }, owner)).status).toBe(403)
  expect((await call("/users", { ...input, email: "broken" }, admin)).status).toBe(400)
  const response = await call("/users", input, admin)
  expect(response.status).toBe(201)
  const pending = await response.json()
  expect(pending.sent).toBe(false)
  expect(JSON.stringify(pending).includes(token)).toBe(false)
  expect(await db.one(from(users).where(q => q("email").equals(email)))).toBeNull()
  expect((await call("/users", input, owner)).status).toBe(409)
  const path = `/users/invites/${pending.id}`
  const previous = token
  sent = true
  expect((await (await call(path, {}, owner)).json()).sent).toBe(true)
  expect(previous === token).toBe(false)
  expect((await call("/auth/invite", { token: previous })).status).toBe(400)
  const stored = await db.one<{ hashed_token: string }>(from(userInvites))
  expect(stored?.hashed_token === (await sha256(token))).toBe(true)
  expect((await (await call("/auth/invite", { token })).json()).email).toBe(email)
  expect((await call("/auth/invite", { token, password: "short" })).status).toBe(400)
  const password = crypto.randomUUID()
  const accept = () => call("/auth/invite", { token, role: "owner", email: managedEmail, password })
  expect((await accept()).status).toBe(200)
  expect((await accept()).status).toBe(400)
  expect((await (await call("/auth/login", { email, password })).json()).user).toMatchObject(input)
  expect((await call("/users", input, owner)).status).toBe(409)
  const next = await (await call("/users", { ...input, email: "another@example.com", role: "owner" }, owner)).json()
  const url = `/users/invites/${next.id}`
  expect((await call(url, {}, admin)).status).toBe(403)
  expect((await call(url, undefined, admin, "DELETE")).status).toBe(403)
  await db.execute(
    from(userInvites)
      .update({ expires_at: new Date(0).toISOString() })
      .where(q => q("id").equals(next.id)),
  )
  expect((await accept()).status).toBe(400)
  expect((await call(url, {}, owner)).status).toBe(201)
  expect((await call(url, undefined, owner, "DELETE")).status).toBe(200)
  expect((await accept()).status).toBe(400)
  await db.close()
})

test("standalone mail uses the configured admin path and managed mail tickets are single-use", async () => {
  let link = ""
  let verified = false
  const token = crypto.randomUUID()
  const email = "new@example.com"
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const input = await req.json()
      if (input.text) {
        link = input.text.split("\n")[2]
        return Response.json({})
      }
      const read = () =>
        handle(
          new Request("http://localhost/auth/invite/mail", { headers: { authorization: `Bearer ${input.ticket}` } }),
        )
      const result = await (await read()).json()
      verified = result.email === email && result.token === token && (await read()).status === 404
      return new Response(null, { status: 204 })
    },
  })
  const publicUrl = "https://shop.example.com/"
  const mail = { endpoint: server.url.href, from: "studio@example.com", token: crypto.randomUUID() }
  const direct = inviteMail("/backroom", { ...config, publicUrl, foremanOrigin: "", mail })
  const relay = inviteMail("/backroom", { ...config, publicUrl, foremanOrigin: server.url.origin })
  const handle = router(...relay.routes)
  try {
    expect(await direct.deliver({ email, token })).toBe(true)
    expect(link === `${publicUrl}backroom/invite#${token}`).toBe(true)
    expect(await relay.deliver({ email, token })).toBe(true)
    expect(verified).toBe(true)
  } finally {
    server.stop(true)
  }
})
