import { expect, test } from "bun:test"
import { createConn } from "@wess/atlas/server"
import { validatePlugin } from "../src/plugins/define.ts"
import { pageModule } from "../src/plugins/page.ts"

const plugin = (panel: Record<string, unknown>) =>
  validatePlugin({
    name: "pulls",
    version: "1.0.0",
    panels: [{ id: "counter", label: "Counter", kind: "page", ...panel }],
  })

test("a page panel must serve its module from its own plugin's prefix", () => {
  expect(plugin({ module: "/ext/pulls/page.js" }).ok).toBe(true)
  expect(plugin({ module: "/ext/pulls/page.js", role: "editor" }).ok).toBe(true)

  expect(plugin({}).ok).toBe(false)
  // Another plugin's prefix, the admin's own API, another origin, and a way back out.
  expect(plugin({ module: "/ext/forms/page.js" }).ok).toBe(false)
  expect(plugin({ module: "/api/users" }).ok).toBe(false)
  expect(plugin({ module: "https://example.com/ext/pulls/page.js" }).ok).toBe(false)
  expect(plugin({ module: "/ext/pulls/../forms/page.js" }).ok).toBe(false)
})

test("a page panel's id and role are checked", () => {
  expect(plugin({ module: "/ext/pulls/page.js", id: "Pull-List" }).ok).toBe(false)
  expect(plugin({ module: "/ext/pulls/page.js", role: "owner" }).ok).toBe(false)
  expect(plugin({ module: "/ext/pulls/page.js", role: "viewer" }).ok).toBe(false)
})

test("other panel kinds are untouched by the page checks", () => {
  const checked = validatePlugin({
    name: "forms",
    version: "1.0.0",
    panels: [{ id: "submissions", label: "Submissions", kind: "table", endpoint: "/ext/forms/submissions" }],
  })
  expect(checked.ok).toBe(true)
})

test("pageModule serves the entry as one bundled ES module", async () => {
  const handler = pageModule(`${import.meta.dir}/fixtures/pagemodule/index.ts`)
  const conn = await handler(createConn(new Request("http://localhost/ext/pulls/page.js")))

  expect(conn.status).toBe(200)
  // nosniff is on everywhere, so anything but a script type is refused.
  expect(conn.respHeaders.get("content-type")).toBe("application/javascript; charset=utf-8")
  const body = String((conn as unknown as { body: unknown }).body ?? "")
  expect(body).toContain("pull list ready")
  expect(body).not.toContain("./greeting")
  expect(body).toContain("export")
})
