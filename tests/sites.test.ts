import { expect, test } from "bun:test"
import { connect } from "@wess/atlas/db/sqlite"
import { router } from "@wess/atlas/server"
import { issueSession } from "../src/auth/index.ts"
import { managedEmail, siteLinks } from "../src/auth/sites.ts"
import { up } from "../src/migrate/index.ts"
import { createHooks } from "../src/plugins/hooks.ts"
import type { Registry } from "../src/plugins/index.ts"
import { pluginRoutes } from "../src/plugins/routes.ts"
import { createUser, userRoutes } from "../src/users/index.ts"

test("links are secure destinations without credentials, fragments or query parameters", () => {
  for (const admin of [
    "javascript:void(0)",
    "http://test.example",
    "https://a@b.example",
    "https://b.example/?key=x",
    "https://b.example/#token",
  ]) {
    expect(siteLinks([{ title: "Studio", admin }])).toBeNull()
  }
})

test("only the managed owner links sites and other owners cannot take over its account", async () => {
  const db = connect({ driver: "sqlite", path: ":memory:" })
  await up(db, "./migrations")
  const handle = router(
    ...userRoutes(db),
    ...pluginRoutes(
      db,
      createHooks(() => {}),
      {} as Registry,
    ),
  )
  const account = async (email: string, role: string) => {
    const user = await createUser(db, { name: role, email, role, password: crypto.randomUUID() })
    const { token } = await issueSession(db, user, { ip: "127.0.0.1", userAgent: "test" })
    return { id: user.id, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } }
  }
  const owner = await account(managedEmail, "owner")
  const human = await account("human@example.com", "owner")
  const viewer = await account("viewer@example.com", "viewer")
  const links = [
    { title: "Book shop", admin: "https://books.example/studio" },
    { title: "Events", admin: "https://events.example/manage" },
  ]
  const save = (actor: typeof owner, data: unknown) =>
    handle(
      new Request("http://localhost/plugins/sites/settings", {
        method: "PUT",
        headers: actor.headers,
        body: JSON.stringify({ linked: JSON.stringify(data) }),
      }),
    )
  const read = async () =>
    (await handle(new Request("http://localhost/auth/sites", { headers: viewer.headers }))).json()
  expect(await read()).toEqual({ data: [] })
  expect((await save(human, links)).status).toBe(403)
  expect((await save(owner, links)).status).toBe(200)
  expect((await save(owner, [null])).status).toBe(400)
  expect(await read()).toEqual({ data: links })
  for (const method of ["PUT", "DELETE"]) {
    expect(
      (
        await handle(
          new Request(`http://localhost/users/${owner.id}`, {
            method,
            headers: human.headers,
            body: JSON.stringify({ role: "author" }),
          }),
        )
      ).status,
    ).toBe(403)
  }
  expect((await save(owner, [])).status).toBe(200)
  expect(await read()).toEqual({ data: [] })
})
