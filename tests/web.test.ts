import { expect, test } from "bun:test"
import { buildAdmin } from "../src/web/serve.ts"
import { BRIDGE_HASH } from "../src/web/visual/bridge.ts"

test("the admin serves one in-memory build with immutable assets", async () => {
  const handle = await buildAdmin("/admin")
  const document = await handle(new URL("http://localhost/admin/c/post/example"))

  expect(document.status).toBe(200)
  expect((await handle(new URL("http://localhost/admin/help"))).status).toBe(200)
  expect(document.headers.get("cache-control")).toBe("no-store")
  expect(document.headers.get("content-security-policy")).toContain("script-src 'self'")
  expect(document.headers.get("content-security-policy")).toContain(`'sha256-${BRIDGE_HASH}'`)

  const html = await document.text()
  const paths = [...html.matchAll(/(?:src|href)="(\/admin\/chunk-[^"]+)"/g)].map(match => match[1] as string)
  expect(paths.length).toBeGreaterThanOrEqual(2)

  for (const path of paths) {
    const asset = await handle(new URL(`http://localhost${path}`))
    expect(asset.status).toBe(200)
    expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable")
    expect(asset.headers.get("content-type")).toMatch(/javascript|css/)
    expect((await asset.arrayBuffer()).byteLength).toBeGreaterThan(0)
  }

  expect((await handle(new URL("http://localhost/admin/missing.js"))).status).toBe(404)
})

test("embedded admin options reach the document without breaking its CSP", async () => {
  const handle = await buildAdmin("/backroom", {
    name: "Undercover Comics",
    guide: { title: "Shop guide", description: "Start here", href: "/onboarding.pdf" },
    showSocial: false,
    groupFields: true,
  })
  const response = await handle(new URL("http://localhost/backroom/help"))
  const html = await response.text()
  expect(html).toContain("<title>Undercover Comics</title>")
  expect(html).toContain('window.__INKLING_ADMIN__={"name":"Undercover Comics"')
  expect(html).toContain("/onboarding.pdf")
  expect(response.headers.get("content-security-policy")).toContain("'sha256-")
})

test("dataset assets work below an embedded admin mount", async () => {
  const handle = await buildAdmin("/studio")
  for (const name of ["datasets.js", "datasets.css"]) {
    const response = await handle(new URL(`http://localhost/studio/${name}`))
    expect(response.headers.get("cache-control")).toBe("no-cache")
    expect(await response.text()).toContain("inkdataset")
  }
})
