import type { Connection } from "@wess/atlas/db/query"
import type { Conn, Route } from "@wess/atlas/server"
import { get, json, post, putHeader, text } from "@wess/atlas/server"
import { findAgentKey, looksLikeAgentKey } from "../agents/verify.ts"
import { config } from "../config/index.ts"
import { sha256 } from "../ids/index.ts"
import { bucketKey, clientIp, createRateLimit } from "../security/index.ts"
import { now } from "../time/index.ts"
import { oauthRoutes, resource } from "./oauth.ts"
import { closePass, openPass } from "./pass.ts"
import { setupRoutes } from "./setup.ts"

type Rpc = {
  jsonrpc: "2.0"
  id?: string | number
  method: string
  params?: Record<string, unknown>
}

const WRITES = new Set([
  "create_entry",
  "update_entry",
  "publish_entry",
  "unpublish_entry",
  "set_entry_status",
  "duplicate_entry",
  "delete_entry",
  "bulk_entries",
  "update_menu",
  "create_menu",
  "update_settings",
  "update_design",
])
const VERSION_META = "io.modelcontextprotocol/protocolVersion"
const SCRIPT = new URL("../../scripts/mcp.ts", import.meta.url).pathname
const challenge = `Bearer resource_metadata="${new URL("/.well-known/oauth-protected-resource", resource)}", error="invalid_token", error_description="Connect your Inkling account to continue"`

// The key id of a live connector token for this site, or null.
const linked = async (db: Connection, bearer: string): Promise<string | null> => {
  if (!looksLikeAgentKey(bearer)) return null
  const row = await findAgentKey(db, await sha256(bearer))
  return row !== null && row.audience === resource && row.revoked_at === null && row.expires_at > now() ? row.id : null
}

const bridge = async (request: Rpc, key = "", keyId = ""): Promise<Record<string, unknown> | null> => {
  const modern = typeof (request.params?._meta as Record<string, unknown> | undefined)?.[VERSION_META] === "string"
  const setup =
    !modern && request.method !== "initialize"
      ? `${JSON.stringify({ jsonrpc: "2.0", id: "setup", method: "initialize", params: { protocolVersion: "2025-11-25" } })}\n`
      : ""
  const pass = keyId ? openPass(keyId) : ""
  const child = Bun.spawn({
    cmd: [Bun.which("bun") ?? "bun", "run", SCRIPT],
    env: {
      PATH: Bun.env.PATH ?? "",
      INKLING_URL: config.publicUrl,
      INKLING_KEY: key,
      INKLING_BRIDGE: pass,
      INKLING_MCP_DESCRIBE: key ? "0" : "1",
      INKLING_MCP_REMOTE: "1",
    },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  })
  const timer = setTimeout(() => child.kill(), 65_000)
  try {
    child.stdin.write(`${setup}${JSON.stringify(request)}\n`)
    child.stdin.end()
    const [stdout, stderr, exit] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    if (exit !== 0) throw new Error(stderr.slice(0, 300))
    const lines = stdout.trim().split("\n").filter(Boolean)
    return lines.map(line => JSON.parse(line) as Record<string, unknown>).find(line => line.id === request.id) ?? null
  } finally {
    clearTimeout(timer)
    if (pass) closePass(pass)
  }
}

const secured = (rpc: Record<string, unknown>): Record<string, unknown> => {
  const result = rpc.result as Record<string, unknown> | undefined
  if (!result || !Array.isArray(result.tools)) return rpc
  return {
    ...rpc,
    result: {
      ...result,
      tools: result.tools.map(raw => {
        const tool = raw as Record<string, unknown>
        const write = WRITES.has(String(tool.name))
        return {
          ...tool,
          securitySchemes: [{ type: "oauth2", scopes: ["site"] }],
          annotations: { readOnlyHint: !write, destructiveHint: write, openWorldHint: false },
        }
      }),
    },
  }
}

const busy = (c: Conn, id: string | number, retryAfter: number) =>
  putHeader(
    json(c, 429, { jsonrpc: "2.0", id, error: { code: -32000, message: "Too many requests. Try again shortly." } }),
    "retry-after",
    String(retryAfter),
  )

const denied = (id: string | number): Record<string, unknown> => ({
  jsonrpc: "2.0",
  id,
  result: {
    content: [{ type: "text", text: "Connect your Inkling account to continue." }],
    isError: true,
    _meta: { "mcp/www_authenticate": [challenge] },
  },
})

// Every request that reaches the bridge starts a bun process, and only
// tools/call needs a linked account, so `initialize` and `tools/list` are a way
// for anyone on the internet to make this server fork. Anonymous requests get a
// per-address budget and a small ceiling on processes alive at once; a linked
// connector is somebody the owner approved and is only held to the ceiling.
const ANONYMOUS_PER_MINUTE = 30
const ANONYMOUS_AT_ONCE = 4
const LINKED_AT_ONCE = 16

export const mcpRoutes = (db: Connection, adminBase = "/"): Route[] => {
  const limiter = createRateLimit(db)
  const running = { anonymous: 0, linked: 0 }
  return [
    ...oauthRoutes(db),
    ...setupRoutes(adminBase),
    get("/mcp", c => putHeader(text(c, 405, "Use POST for MCP requests"), "allow", "POST")),
    post("/mcp", async c => {
      const declared = Number(c.request.headers.get("content-length") ?? 0)
      if (declared > 1_000_000) return json(c, 413, { error: "Request too large" })
      const raw = await c.request.text()
      if (raw.length > 1_000_000) return json(c, 413, { error: "Request too large" })
      let rpc: Rpc
      try {
        rpc = JSON.parse(raw) as Rpc
      } catch {
        return json(c, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })
      }
      if (
        !rpc ||
        typeof rpc !== "object" ||
        Array.isArray(rpc) ||
        rpc.jsonrpc !== "2.0" ||
        typeof rpc.method !== "string" ||
        (rpc.id !== undefined &&
          typeof rpc.id !== "string" &&
          !(typeof rpc.id === "number" && Number.isFinite(rpc.id))) ||
        (rpc.params !== undefined && (!rpc.params || typeof rpc.params !== "object" || Array.isArray(rpc.params)))
      ) {
        return json(c, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } })
      }
      if (rpc.id === undefined) return text(c, 202, "")

      const header = c.request.headers.get("authorization") ?? ""
      const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : ""
      const keyId = bearer === "" ? null : await linked(db, bearer)
      const authorized = keyId !== null
      if (rpc.method === "tools/call" && !authorized) return json(c, 200, denied(rpc.id))

      const lane = authorized ? "linked" : "anonymous"
      if (!authorized) {
        const ip = bucketKey(clientIp(c.request as Request & { peerIp?: string }))
        const verdict = await limiter.check(`mcp:anon:${ip}`, ANONYMOUS_PER_MINUTE, 60)
        if (!verdict.ok) return busy(c, rpc.id, verdict.retryAfter)
      }
      if (running[lane] >= (authorized ? LINKED_AT_ONCE : ANONYMOUS_AT_ONCE)) return busy(c, rpc.id, 5)

      const version = c.request.headers.get("mcp-protocol-version")
      const request: Rpc =
        rpc.method === "initialize" || !version || ["2025-11-25", "2025-06-18"].includes(version)
          ? rpc
          : {
              ...rpc,
              params: {
                ...rpc.params,
                _meta: {
                  ...(rpc.params?._meta as Record<string, unknown> | undefined),
                  [VERSION_META]: version,
                },
              },
            }
      running[lane]++
      try {
        const response = await bridge(request, authorized ? bearer : "", keyId ?? "")
        if (!response) return text(c, 202, "")
        return json(c, 200, secured(response))
      } catch (error) {
        console.error(`[mcp] ${error instanceof Error ? error.message : error}`)
        return json(c, 500, { jsonrpc: "2.0", id: rpc.id, error: { code: -32603, message: "MCP request failed" } })
      } finally {
        running[lane]--
      }
    }),
  ]
}
