import { expect, test } from "bun:test"
import { connect } from "@wess/atlas/db/sqlite"
import { router } from "@wess/atlas/server"
import { issueSession } from "../src/auth/index.ts"
import { billingRoutes } from "../src/billing/index.ts"
import { up } from "../src/migrate/index.ts"
import { createUser } from "../src/users/index.ts"

test("billing is scoped to the configured client and available only to site administrators", async () => {
  const db = connect({ driver: "sqlite", path: ":memory:" })
  const keys = ["INKLING_BILLING_ORIGIN", "INKLING_BILLING_CLIENT", "INKLING_BILLING_TOKEN"] as const
  const previous = keys.map(key => process.env[key])
  const fetch = globalThis.fetch
  try {
    await up(db, "./migrations")
    const person = async (role: "owner" | "editor") => {
      const user = await createUser(db, {
        email: `${role}@example.com`,
        name: role,
        password: "a secure password",
        role,
      })
      return issueSession(db, user, { ip: "127.0.0.1", userAgent: "tests" })
    }
    const owner = await person("owner")
    const editor = await person("editor")
    const handle = router(...billingRoutes(db))
    const get = (token: string) =>
      handle(
        new Request("http://localhost/billing?source=unrelated", { headers: { authorization: `Bearer ${token}` } }),
      )
    process.env.INKLING_BILLING_ORIGIN = "https://billing.example.test"
    process.env.INKLING_BILLING_CLIENT = "matched-client"
    delete process.env.INKLING_BILLING_TOKEN
    expect((await get(owner.token)).status).toBe(404)
    process.env.INKLING_BILLING_TOKEN = "client-scoped-token"
    let lookups = 0
    let status = 404
    globalThis.fetch = Object.assign(
      async (url: Parameters<typeof fetch>[0], options?: RequestInit) => {
        expect(String(url)).toBe("https://billing.example.test/api/integrations/inkling/matched-client")
        expect(new Headers(options?.headers).get("authorization")).toBe("Bearer client-scoped-token")
        expect(options?.redirect).toBe("error")
        lookups++
        return Response.json({ name: "Matched Client", subscriptions: [], invoices: [] }, { status })
      },
      { preconnect: fetch.preconnect },
    )
    expect((await get(editor.token)).status).toBe(403)
    expect(lookups).toBe(0)
    expect((await get(owner.token)).status).toBe(404)
    status = 200
    const result = await get(owner.token)
    expect(result.headers.get("cache-control")).toBe("no-store")
    expect(await result.json()).toEqual({ name: "Matched Client", subscriptions: [], invoices: [] })
  } finally {
    globalThis.fetch = fetch
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key]
      else process.env[key] = previous[index]
    })
    await db.close()
  }
})
