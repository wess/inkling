import { type PipeFn, putHeader, text } from "@wess/atlas/server"

const isDev = process.env.NODE_ENV !== "production"

// Builds a page panel's browser entry and serves it as one ES module.
//
// Unauthenticated on purpose: the admin loads it with `import()`, which sends
// no bearer token. It is code, not data — everything worth guarding sits behind
// the plugin's own routes, which the page reaches through `host.request`.
//
// One file, no splitting. The admin imports exactly the URL the panel names,
// and a chunk it went on to request would resolve against /ext/<name>/ with
// nothing there to answer it.
export const pageModule = (entry: string): PipeFn => {
  let built: Promise<string> | null = null

  const build = async (): Promise<string> => {
    const result = await Bun.build({
      entrypoints: [entry],
      target: "browser",
      format: "esm",
      splitting: false,
      minify: !isDev,
      sourcemap: isDev ? "inline" : "none",
      define: { "process.env.NODE_ENV": JSON.stringify(isDev ? "development" : "production") },
    })
    if (!result.success) {
      for (const log of result.logs) console.error(log)
      throw new Error(`page module ${entry} failed to build`)
    }
    const [script, ...extra] = result.outputs
    if (!script || extra.length > 0 || script.kind !== "entry-point") {
      throw new Error(
        `page module ${entry} must build to a single file; import styles from the admin's classes instead`,
      )
    }
    return script.text()
  }

  return async c => {
    // Rebuilt per request in development so an edit shows on reload. In
    // production a failed build is not cached, so the next request retries
    // rather than serving the error until a restart.
    if (isDev || !built)
      built = build().catch(error => {
        built = null
        throw error
      })
    const body = await built
    // After `text`, which sets text/plain itself: the security headers send
    // nosniff, and a module served as text/plain is refused outright.
    const typed = putHeader(text(c, 200, body), "content-type", "application/javascript; charset=utf-8")
    return putHeader(typed, "cache-control", "no-cache")
  }
}
