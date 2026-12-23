import { expect, test } from "bun:test"
import { from } from "@wess/atlas/db/query"
import { connect } from "@wess/atlas/db/sqlite"
import { router } from "@wess/atlas/server"
import { foremanRoutes } from "../src/auth/foreman.ts"
import { authRoutes } from "../src/auth/index.ts"
import { managedEmail } from "../src/auth/sites.ts"
import { config } from "../src/config/index.ts"
import { secretToken } from "../src/ids/index.ts"
import { up } from "../src/migrate/index.ts"
import { users } from "../src/schema/index.ts"
import { createUser } from "../src/users/index.ts"
import { removeUser } from "../src/users/remove.ts"

test("only the configured Foreman signs in a person, preserving local roles and deletions", async () => {
  const db = connect({ driver: "sqlite", path: ":memory:" })
  await up(db, "./migrations")
  expect(foremanRoutes(db, "/studio", "")).toEqual([])
  expect(() => foremanRoutes(db, "/studio", "http://untrusted.example")).toThrow()
  const email = "member@example.com"
  let person = { management: false, name: "Member", email, role: "member" }
  let called = 0
  const code = secretToken("test").slice(-43)
  const issuer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      called++
      const input = await req.json()
      if (
        new URL(req.url).pathname !== "/studio/redeem" ||
        input.code !== code ||
        input.origin !== new URL(config.publicUrl).origin
      )
        return new Response(null, { status: 403 })
      return Response.json(person)
    },
  })
  try {
    const origin = issuer.url.origin
    const handle = router(...foremanRoutes(db, "/backroom", origin), ...authRoutes(db))
    const open = (value = code, from = origin) =>
      handle(
        new Request("http://localhost/auth/foreman", {
          method: "POST",
          headers: { origin: from },
          body: new URLSearchParams({ code: value, role: "owner", email: managedEmail }),
        }),
      )
    expect((await open(code, "https://other.example")).status).toBe(403)
    expect((await open("bad")).status).toBe(403)
    expect(called).toBe(0)
    expect((await open(secretToken("wrong").slice(-43))).status).toBe(403)
    const identity = async () => {
      const response = await open()
      expect(response.status).toBe(200)
      expect(response.headers.get("cache-control")).toBe("no-store")
      expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'")
      const html = await response.text()
      expect(html.includes('location.replace("/backroom/home")')).toBe(true)
      const bearer = html.match(/setItem\("inkling_foreman", "([^"]+)"/)?.[1]
      const me = await handle(
        new Request("http://localhost/auth/me", { headers: { authorization: `Bearer ${bearer}` } }),
      )
      expect(me.status).toBe(200)
      return me.json()
    }
    const member = await identity()
    expect(member).toMatchObject({ email, role: "editor" })
    expect((await identity()).id).toBe(member.id)
    person = { management: false, name: "Owner", email: "owner@example.com", role: "owner" }
    expect((await identity()).role).toBe("owner")
    person.management = true
    expect((await (await open()).json()).user).toMatchObject({ role: "owner", email: person.email })
    person.email = "unknown@example.com"
    expect((await open()).status).toBe(403)
    person.email = "reader@example.com"
    const reader = await createUser(db, { ...person, role: "viewer", password: crypto.randomUUID() })
    expect((await open()).status).toBe(403)
    person.management = false
    expect(await identity()).toMatchObject({ id: reader.id, role: "viewer" })
    await db.execute(
      from(users)
        .update({ deleted_at: new Date().toISOString() })
        .where(q => q("id").equals(reader.id)),
    )
    expect((await open()).status).toBe(403)
    await removeUser(db, { ...reader, deleted_at: new Date().toISOString() })
    expect(await db.one(from(users).where(q => q("id").equals(reader.id)))).toBeNull()
    expect((await open()).status).toBe(403)
    person.email = managedEmail
    expect((await open()).status).toBe(403)
  } finally {
    issuer.stop(true)
  }
})
