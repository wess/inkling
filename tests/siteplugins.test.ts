import { expect, test } from "bun:test"
import { from } from "@wess/atlas/db/query"
import { connect } from "@wess/atlas/db/sqlite"
import { up } from "../src/migrate/index.ts"
import { createHooks } from "../src/plugins/hooks.ts"
import { createRegistry, uninstallPlugin } from "../src/plugins/index.ts"

const setup = async () => {
  const db = connect({ driver: "sqlite", path: ":memory:" })
  await up(db, "./migrations")
  const hooks = createHooks(() => {})
  const registry = await createRegistry(db, hooks, ["./tests/fixtures/plugins", "./tests/fixtures/siteplugins"])
  return { db, hooks, registry }
}

test("a site's plugin directory adds to the bundled one", async () => {
  const { db, registry } = await setup()
  try {
    const names = registry.all().map(entry => entry.plugin.name)
    expect(names).toContain("ordered")
    expect(names).toContain("local")
  } finally {
    db.close()
  }
})

test("a site plugin replaces a bundled plugin of the same name", async () => {
  const { db, registry } = await setup()
  try {
    expect(registry.get("public")?.plugin.version).toBe("9.9.9")
    expect(registry.all().filter(entry => entry.plugin.name === "public")).toHaveLength(1)
  } finally {
    db.close()
  }
})

test("each plugin migrates and uninstalls from the directory it was found in", async () => {
  const { db, hooks, registry } = await setup()
  try {
    // One from each directory, so neither can be passing by reading the other's root.
    await registry.enable("local")
    await registry.enable("ordered")
    expect(await db.one(from("local_install").select("id"))).toEqual({ id: "ready" })
    expect(await db.one(from("ordered_install").select("id"))).toEqual({ id: "ready" })

    await registry.disable("local")
    const entry = registry.get("local")
    if (!entry) throw new Error("local plugin missing")
    await uninstallPlugin(db, hooks, entry)
    await expect(db.one(from("local_install").select("id"))).rejects.toThrow()
  } finally {
    db.close()
  }
})
