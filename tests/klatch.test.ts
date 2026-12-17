import { afterEach, expect, test } from "bun:test"
import { connect } from "@wess/atlas/db/sqlite"
import { router } from "@wess/atlas/server"
import klatch from "../plugins/klatch/index.ts"
import { issueSession } from "../src/auth/index.ts"
import { up } from "../src/migrate/index.ts"
import { createHooks } from "../src/plugins/hooks.ts"
import { createRegistry } from "../src/plugins/index.ts"
import { createUser } from "../src/users/index.ts"

const originalFetch = globalThis.fetch
const originalToken = process.env.KLATCH_WORKSPACE_TOKEN
const originalWorkspace = process.env.KLATCH_WORKSPACE_ID

afterEach(() => {
  globalThis.fetch = originalFetch
  if (originalToken === undefined) delete process.env.KLATCH_WORKSPACE_TOKEN
  else process.env.KLATCH_WORKSPACE_TOKEN = originalToken
  if (originalWorkspace === undefined) delete process.env.KLATCH_WORKSPACE_ID
  else process.env.KLATCH_WORKSPACE_ID = originalWorkspace
})

const setup = async () => {
  const db = connect({ driver: "sqlite", path: ":memory:" })
  await up(db, "./migrations")
  const registry = await createRegistry(db, createHooks(), "./plugins")
  await registry.enable(klatch.name)
  const handle = router(...registry.routes())
  const signIn = async (role: "author" | "editor" | "admin") => {
    const user = await createUser(db, { email: `${role}@example.com`, name: role, password: "test password", role })
    return (await issueSession(db, user, { ip: "127.0.0.1", userAgent: "test" })).token
  }
  const call = (path: string, token?: string, body?: object) =>
    handle(
      new Request(`http://localhost/ext/klatch/${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
    )
  return { db, call, signIn }
}

const account = { id: "x", name: "X", configured: true, connected: true, requiresMedia: false, maxCaptionLength: 280 }
const stub = (
  workspaceId: number,
  managed = false,
  handoff = `https://klatch.cloud/api/oauth/inkling/start/${"A".repeat(43)}`,
) => {
  const calls: string[] = []
  process.env.KLATCH_WORKSPACE_TOKEN = "disposable-workspace-key"
  process.env.KLATCH_WORKSPACE_ID = "42"
  globalThis.fetch = (async (input: URL, options: RequestInit) => {
    calls.push(input.pathname)
    expect(input.origin).toBe("https://klatch.cloud")
    const headers = new Headers(options.headers)
    expect(headers.get("authorization")).toBe("Bearer disposable-workspace-key")
    expect(headers.get("x-klatch-workspace")).toBe("42")
    expect(options.redirect).toBe("error")
    if (input.pathname === "/api/accounts") return Response.json({ workspaceId, managed, accounts: [account] })
    if (input.pathname === "/api/oauth/x/inkling") return Response.json({ url: handoff })
    if (input.pathname === "/api/activity") return Response.json({ items: [] })
    if (input.pathname === "/api/schedule") {
      const data = JSON.parse(String(options.body))
      expect(data.networks).toEqual(["x"])
      expect(data.caption).toBe("Opening on Saturday")
      expect(data.scheduledAt).toBe("2099-03-08T16:00:00.000Z")
      return Response.json({ id: 3, message: "Post scheduled." }, { status: 201 })
    }
    if (input.pathname === "/api/schedule/3/cancel") return Response.json({ ok: true })
    throw new Error(`Unexpected request to ${input.pathname}`)
  }) as typeof fetch
  return calls
}

test("only editors and admins can access workspace data and publish", async () => {
  const { call, db, signIn } = await setup()
  try {
    const author = await signIn("author")
    const editor = await signIn("editor")
    const calls = stub(42)
    expect((await call("workspace")).status).toBe(401)
    expect((await call("workspace", author)).status).toBe(403)
    expect((await call("posts", author, { caption: "Example", networks: ["x"] })).status).toBe(403)
    expect(calls).toEqual([])
    const res = await call("workspace", editor)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ connected: true, managed: false, accounts: [account], items: [], pages: [] })
  } finally {
    await db.close()
  }
})

test("account handoff requires an Inkling administrator and stays on the Klatch service", async () => {
  const { call, db, signIn } = await setup()
  try {
    const editor = await signIn("editor")
    const admin = await signIn("admin")
    const calls = stub(42, true)
    expect((await call("accounts/x/connect", editor, {})).status).toBe(403)
    expect(calls).toEqual([])
    expect((await call("accounts/x/connect", admin, {})).status).toBe(200)
    expect(calls).toEqual(["/api/accounts", "/api/oauth/x/inkling"])
    stub(42, true, "https://example.test/oauth")
    expect((await call("accounts/x/connect", admin, {})).status).toBe(502)
  } finally {
    await db.close()
  }
})

test("validates the workspace and networks before scheduling, then allows cancellation", async () => {
  const { call, db, signIn } = await setup()
  try {
    const editor = await signIn("editor")
    const post = { caption: "Opening on Saturday", networks: ["x", "x"], scheduledAt: "2099-03-08T11:00:00-05:00" }
    const wrong = stub(99)
    expect((await call("posts", editor, post)).status).toBe(503)
    expect(wrong).toEqual(["/api/accounts"])
    const valid = stub(42)
    expect((await call("posts", editor, { ...post, networks: ["facebook"] })).status).toBe(400)
    expect((await call("posts", editor, post)).status).toBe(200)
    expect((await call("posts/3/cancel", editor, {})).status).toBe(200)
    expect(valid).toEqual([
      "/api/accounts",
      "/api/accounts",
      "/api/schedule",
      "/api/accounts",
      "/api/schedule/3/cancel",
    ])
  } finally {
    await db.close()
  }
})
