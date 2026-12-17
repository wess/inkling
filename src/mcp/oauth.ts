import { verify } from "@wess/atlas/auth/password"
import type { Connection } from "@wess/atlas/db/query"
import { from } from "@wess/atlas/db/query"
import type { Route } from "@wess/atlas/server"
import { get, json, parseJson, pipeline, post, putHeader, text } from "@wess/atlas/server"
import { AGENT_PREFIX, CONNECTION_IDLE_MS } from "../agents/verify.ts"
import { auth, requireAuth, requireHuman } from "../auth/guard.ts"
import { can, GRANTABLE_SCOPES } from "../auth/roles.ts"
import { config } from "../config/index.ts"
import { body } from "../http/index.ts"
import { id, secretToken, sha256 } from "../ids/index.ts"
import { encode } from "../json/index.ts"
import { agentKeys, mcpOauthClients, mcpOauthCodes, users } from "../schema/index.ts"
import { bucketKey, clientIp, createAudit, createRateLimit } from "../security/index.ts"
import { now } from "../time/index.ts"
import { appFor, connectionName, isLoopback, LOCAL_APP, sameRedirect } from "./apps.ts"

const SCOPE = "site"
const TOOL_SCOPES = new Set([
  "content.read",
  "content.write",
  "content.publish",
  "content.delete",
  "menus.manage",
  "settings.manage",
])
const CODE_TTL = 60_000
// An hour, renewed with a refresh token that changes on every use, as foreman
// does for the same apps. A copied access token is worth an hour; a copied
// refresh token stops working the first time either holder uses it.
const TOKEN_TTL = 3_600_000
const REFRESH_PREFIX = "inkrfr"
const CLIENT_PREFIX = "inkcli"
const origin = new URL(config.publicUrl).origin
export const resource = `${origin}/mcp`

type Code = {
  hashed_code: string
  user_id: string
  client_id: string
  redirect_uri: string
  challenge: string
  resource: string
  expires_at: string
}

const clientUrl = (value: string): boolean =>
  /^https:\/\/chatgpt\.com\/oauth\/(?:[A-Za-z0-9_-]+\/){0,2}client\.json$/.test(value)

// ChatGPT, Claude, and desktop apps on loopback (Claude Code, Codex). The
// whole list lives in ./apps.ts, which also names the app for the person.
const redirectUrl = (value: string): boolean => {
  try {
    const url = new URL(value)
    if (url.search || url.hash || url.username || url.password) return false
    if (isLoopback(value) && !(Number(url.port) > 0)) return false
    return appFor(value) !== null
  } catch {
    return false
  }
}

const registeredId = (value: string): boolean => new RegExp(`^${CLIENT_PREFIX}_[A-Za-z0-9_-]{16,100}$`).test(value)

const registeredRedirect = (client: string, redirect: string, registered: unknown[]): boolean => {
  if (registered.includes(redirect)) return true
  if (!client.startsWith("https://chatgpt.com/oauth/codex/")) return false
  const url = new URL(redirect)
  return url.protocol === "http:" && registered.includes(`${url.protocol}//${url.hostname}${url.pathname}`)
}

const clientValid = async (client: string, redirect: string): Promise<boolean> => {
  if (!clientUrl(client) || !redirectUrl(redirect)) return false
  try {
    const response = await fetch(client, { signal: AbortSignal.timeout(5000) })
    if (!response.ok) return false
    const data = (await response.json()) as Record<string, unknown>
    return (
      data.client_id === client &&
      Array.isArray(data.redirect_uris) &&
      registeredRedirect(client, redirect, data.redirect_uris) &&
      ((Array.isArray(data.token_endpoint_auth_methods_supported) &&
        data.token_endpoint_auth_methods_supported.includes("none")) ||
        data.token_endpoint_auth_method === "none")
    )
  } catch {
    return false
  }
}

// The resource indicator is checked when sent. Claude and ChatGPT send it; an
// older desktop client may not, and there is only one resource here to mean.
const resourceOk = (value: string | null): boolean => value === null || value === resource

const paramsValid = (params: URLSearchParams): boolean =>
  params.get("response_type") === "code" &&
  (clientUrl(params.get("client_id") ?? "") || registeredId(params.get("client_id") ?? "")) &&
  redirectUrl(params.get("redirect_uri") ?? "") &&
  params.get("code_challenge_method") === "S256" &&
  /^[A-Za-z0-9_-]{43,128}$/.test(params.get("code_challenge") ?? "") &&
  resourceOk(params.get("resource")) &&
  (params.get("scope") || SCOPE) === SCOPE &&
  (params.get("state")?.length ?? 0) <= 2048

const responseHeaders = <T extends { respHeaders: Headers }>(conn: T): T => {
  const headers = new Headers(conn.respHeaders)
  headers.set("cache-control", "no-store")
  return { ...conn, respHeaders: headers }
}

const connectPage = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect Inkling</title>
<style>
  body { font: 16px system-ui; background: #f6f4ef; color: #211e18; margin: 0; }
  main { max-width: 440px; margin: 12vh auto; padding: 32px; background: white; border: 1px solid #ddd8ce; border-radius: 12px; }
  h1 { font-size: 28px; margin: 0 0 12px; }
  p { line-height: 1.5; }
  label { display: block; margin: 18px 0 6px; font-weight: 600; }
  input { box-sizing: border-box; width: 100%; padding: 11px; font: inherit; border: 1px solid #b8b1a5; border-radius: 6px; }
  button { margin-top: 24px; width: 100%; padding: 12px; color: white; background: #211e18; border: 0; border-radius: 6px; font: inherit; cursor: pointer; }
  #error { color: #9b2222; }
</style>
<main>
  <h1>Connect Inkling</h1>
  <p>Sign in to allow {{APP}} to read and change this Inkling site within your existing permissions. You can disconnect it by revoking its key in Inkling settings.</p>
  <form id="connect">
    <label for="email">Inkling email</label><input id="email" type="email" autocomplete="username" required>
    <label for="password">Password</label><input id="password" type="password" autocomplete="current-password" required>
    <button>Sign in and connect</button>
  </form>
  <p id="error" role="alert"></p>
</main>
<script src="/mcp/connect.js" defer></script>
</html>`

const connectScript = `const form = document.querySelector("#connect")
const error = document.querySelector("#error")
form.addEventListener("submit", async event => {
  event.preventDefault()
  error.textContent = ""
  const button = form.querySelector("button")
  button.disabled = true
  try {
    const login = await fetch("/api/auth/login", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: document.querySelector("#email").value, password: document.querySelector("#password").value }),
    })
    const account = await login.json()
    if (!login.ok) throw new Error(account.error || "Sign in failed")
    const authorization = await fetch("/mcp/approve", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + account.token },
      body: JSON.stringify({ ...Object.fromEntries(new URLSearchParams(location.search)), password: document.querySelector("#password").value }),
    })
    document.querySelector("#password").value = ""
    const result = await authorization.json()
    if (!authorization.ok) throw new Error(result.error || "Connection failed")
    location.assign(result.redirect)
  } catch (cause) {
    error.textContent = cause.message || "Connection failed"
    button.disabled = false
  }
})`

const fail = (c: Parameters<typeof json>[0], status: number, error: string) =>
  json(responseHeaders(c), status, { error })

// Phrased for the connect page; always one of ./apps.ts's fixed names, so
// nothing an app registered reaches the HTML.
const appPhrase = (redirect: string): string => {
  const app = appFor(redirect)
  if (app === "ChatGPT") return "your ChatGPT account"
  if (app === "Claude") return "your Claude account"
  return "the app on your computer"
}

type RegisteredClient = { id: string; name: string; redirect_uris: string; created_at: string }

export const oauthRoutes = (db: Connection, validateClient = clientValid): Route[] => {
  const audit = createAudit(db)
  const limiter = createRateLimit(db)

  // A client either publishes its own document (ChatGPT) or registered here.
  // Returns the name it registered under, which only ever labels a desktop
  // app's connection, or null when the pairing is not one we accept.
  const knownClient = async (client: string, redirect: string): Promise<string | null> => {
    if (clientUrl(client)) return (await validateClient(client, redirect)) ? "" : null
    if (!registeredId(client) || !redirectUrl(redirect)) return null
    const row = await db.one<RegisteredClient>(from(mcpOauthClients).where(q => q("id").equals(client)))
    if (!row) return null
    const uris = JSON.parse(row.redirect_uris) as string[]
    return uris.some(uri => sameRedirect(redirect, uri)) ? row.name : null
  }

  const issue = async (
    tx: Connection,
    keyId: string,
  ): Promise<{
    access_token: string
    refresh_token: string
    token_type: "Bearer"
    expires_in: number
    scope: string
  }> => {
    const access = secretToken(AGENT_PREFIX)
    const refresh = secretToken(REFRESH_PREFIX)
    await tx.execute(
      from(agentKeys)
        .update({
          hashed_key: await sha256(access),
          prefix: access.slice(0, AGENT_PREFIX.length + 9),
          hashed_refresh: await sha256(refresh),
          expires_at: new Date(Date.now() + TOKEN_TTL).toISOString(),
          renewed_at: now(),
        })
        .where(q => q("id").equals(keyId)),
    )
    return {
      access_token: access,
      refresh_token: refresh,
      token_type: "Bearer",
      expires_in: TOKEN_TTL / 1000,
      scope: SCOPE,
    }
  }

  // A refresh token works once: the exchange replaces it, and the UPDATE only
  // matches the hash it replaces, so two racing uses settle on one winner.
  // Unused for CONNECTION_IDLE_MS, the connection is over.
  const refreshed = async (c: Parameters<typeof json>[0], params: URLSearchParams) => {
    const presented = params.get("refresh_token") ?? ""
    if (!presented.startsWith(`${REFRESH_PREFIX}_`)) return fail(c, 400, "invalid_grant")
    const hashed = await sha256(presented)
    const tokens = await db.transaction(async tx => {
      const row = await tx.one<{
        id: string
        user_id: string
        client_id: string | null
        renewed_at: string | null
        revoked_at: string | null
      }>(
        from(agentKeys)
          .select("id", "user_id", "client_id", "renewed_at", "revoked_at")
          .where(q => q("hashed_refresh").equals(hashed)),
      )
      if (!row || row.revoked_at !== null || !row.renewed_at) return null
      if (Date.parse(row.renewed_at) + CONNECTION_IDLE_MS <= Date.now()) return null
      const client = params.get("client_id")
      if (client !== null && client !== row.client_id) return null
      const user = await tx.one<{ deleted_at: string | null }>(
        from(users)
          .select("deleted_at")
          .where(q => q("id").equals(row.user_id)),
      )
      if (!user || user.deleted_at !== null) return null
      const claimed = await tx.execute(
        from(agentKeys)
          .update({ hashed_refresh: null })
          .where(q => q("id").equals(row.id))
          .where(q => q("hashed_refresh").equals(hashed))
          .returning("id"),
      )
      if (claimed.length === 0) return null
      return issue(tx, row.id)
    })
    if (!tokens) return fail(c, 400, "invalid_grant")
    return json(responseHeaders(c), 200, tokens)
  }

  return [
    get("/.well-known/oauth-protected-resource", c =>
      json(responseHeaders(c), 200, {
        resource,
        authorization_servers: [origin],
        scopes_supported: [SCOPE],
      }),
    ),
    get("/.well-known/oauth-protected-resource/mcp", c =>
      json(responseHeaders(c), 200, {
        resource,
        authorization_servers: [origin],
        scopes_supported: [SCOPE],
      }),
    ),
    get("/.well-known/oauth-authorization-server", c =>
      json(responseHeaders(c), 200, {
        issuer: origin,
        authorization_endpoint: `${origin}/mcp/authorize`,
        token_endpoint: `${origin}/mcp/token`,
        registration_endpoint: `${origin}/mcp/register`,
        authorization_response_iss_parameter_supported: true,
        client_id_metadata_document_supported: true,
        token_endpoint_auth_methods_supported: ["none"],
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        scopes_supported: [SCOPE],
      }),
    ),
    // Dynamic registration (RFC 7591), for Claude and desktop apps. Open by
    // design, so it only accepts callbacks ./apps.ts knows and is rate-limited
    // per address; a registration grants nothing until a person signs in.
    post("/mcp/register", async c => {
      const ip = bucketKey(clientIp(c.request as Request & { peerIp?: string }))
      const verdict = await limiter.check(`mcp:register:${ip}`, 20, 3600)
      if (!verdict.ok) return fail(c, 429, "Too many registrations. Try again later.")
      let input: Record<string, unknown>
      try {
        input = (await c.request.json()) as Record<string, unknown>
      } catch {
        return json(responseHeaders(c), 400, { error: "invalid_client_metadata" })
      }
      const redirects = Array.isArray(input?.redirect_uris) ? input.redirect_uris : []
      if (
        redirects.length === 0 ||
        redirects.length > 10 ||
        redirects.some(uri => typeof uri !== "string" || uri.length > 500 || !redirectUrl(uri))
      ) {
        return json(responseHeaders(c), 400, {
          error: "invalid_redirect_uri",
          error_description: "This site accepts sign-ins only from ChatGPT, Claude, and apps on your computer",
        })
      }
      const method = input.token_endpoint_auth_method
      if (method !== undefined && method !== "none") {
        return json(responseHeaders(c), 400, {
          error: "invalid_client_metadata",
          error_description: "Public clients only",
        })
      }
      const name = (typeof input.client_name === "string" ? input.client_name : "").trim().slice(0, 80)
      const clientId = secretToken(CLIENT_PREFIX)
      await db.execute(
        from(mcpOauthClients).insert({
          id: clientId,
          name,
          redirect_uris: encode(redirects),
          created_at: now(),
        }),
      )
      return json(responseHeaders(c), 201, {
        client_id: clientId,
        client_name: name || appFor(redirects[0] as string) || LOCAL_APP,
        redirect_uris: redirects,
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      })
    }),
    get("/mcp/authorize", async c => {
      const params = new URL(c.request.url).searchParams
      if (
        !paramsValid(params) ||
        (await knownClient(params.get("client_id") as string, params.get("redirect_uri") as string)) === null
      )
        return fail(c, 400, "Invalid connection request")
      const page = connectPage.replace("{{APP}}", appPhrase(params.get("redirect_uri") as string))
      return putHeader(
        putHeader(text(responseHeaders(c), 200, page), "content-type", "text/html; charset=utf-8"),
        "content-security-policy",
        "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      )
    }),
    get("/mcp/connect.js", c =>
      putHeader(text(responseHeaders(c), 200, connectScript), "content-type", "application/javascript; charset=utf-8"),
    ),
    post(
      "/mcp/approve",
      pipeline(
        requireAuth(db),
        requireHuman,
        parseJson,
      )(async c => {
        const input = body(c)
        const params = new URLSearchParams(
          Object.entries(input).filter((pair): pair is [string, string] => typeof pair[1] === "string"),
        )
        if (
          !paramsValid(params) ||
          (await knownClient(params.get("client_id") as string, params.get("redirect_uri") as string)) === null
        )
          return fail(c, 400, "Invalid connection request")
        const identity = auth(c)
        const verdict = await limiter.check(`mcp:approve:${identity.id}`, 8, 900)
        if (!verdict.ok) return fail(c, 429, "Too many attempts. Try again shortly.")
        const account = await db.one<{ password_hash: string }>(
          from(users)
            .select("password_hash")
            .where(q => q("id").equals(identity.id)),
        )
        if (!account || !(await verify(String(input.password ?? ""), account.password_hash).catch(() => false))) {
          return fail(c, 401, "Password is incorrect")
        }
        await limiter.clear(`mcp:approve:${identity.id}`)
        const placeholder = db.dialect === "postgres" ? "$1" : "?"
        await db.execute({ text: `DELETE FROM mcp_oauth_codes WHERE expires_at <= ${placeholder}`, values: [now()] })
        const code = secretToken("inkcode")
        await db.execute(
          from(mcpOauthCodes).insert({
            hashed_code: await sha256(code),
            user_id: identity.id,
            client_id: params.get("client_id") as string,
            redirect_uri: params.get("redirect_uri") as string,
            challenge: params.get("code_challenge") as string,
            resource,
            expires_at: new Date(Date.now() + CODE_TTL).toISOString(),
          }),
        )
        await audit.log({ userId: identity.id, event: "mcp.authorized" })
        const redirect = new URL(params.get("redirect_uri") as string)
        redirect.searchParams.set("code", code)
        redirect.searchParams.set("iss", origin)
        if (params.has("state")) redirect.searchParams.set("state", params.get("state") as string)
        return json(responseHeaders(c), 200, { redirect: redirect.toString() })
      }),
    ),
    post("/mcp/token", async c => {
      const params = new URLSearchParams(await c.request.text())
      const grant = params.get("grant_type")
      if (grant === "refresh_token") return refreshed(c, params)
      const code = params.get("code") ?? ""
      const verifier = params.get("code_verifier") ?? ""
      const client = params.get("client_id") ?? ""
      const redirect = params.get("redirect_uri") ?? ""
      if (
        grant !== "authorization_code" ||
        !(clientUrl(client) || registeredId(client)) ||
        !redirectUrl(redirect) ||
        !resourceOk(params.get("resource")) ||
        !/^[A-Za-z0-9_-]{43,128}$/.test(verifier) ||
        !code.startsWith("inkcode_")
      ) {
        return fail(c, 400, "invalid_request")
      }
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))
      const challenge = btoa(String.fromCharCode(...digest))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "")
      const hashed = await sha256(code)
      // Read before the transaction: a registered client's name only labels the
      // connection, and the code row below is what proves the pairing.
      const registered = registeredId(client)
        ? ((await db.one<RegisteredClient>(from(mcpOauthClients).where(q => q("id").equals(client))))?.name ?? "")
        : ""
      const linked = await db.transaction(async tx => {
        const placeholder = tx.dialect === "postgres" ? "$1" : "?"
        const row = await tx.one<Code>({
          text: `DELETE FROM mcp_oauth_codes WHERE hashed_code = ${placeholder} RETURNING *`,
          values: [hashed],
        })
        if (
          !row ||
          row.expires_at <= now() ||
          row.client_id !== client ||
          row.redirect_uri !== redirect ||
          row.resource !== resource ||
          row.challenge !== challenge
        )
          return null
        const user = await tx.one<{ id: string; role: string; deleted_at: string | null }>(
          from(users)
            .select("id", "role", "deleted_at")
            .where(q => q("id").equals(row.user_id)),
        )
        if (!user || user.deleted_at !== null) return null
        const grants = GRANTABLE_SCOPES.filter(
          scope => TOOL_SCOPES.has(scope) && Object.values(can).some(cap => cap.scope === scope && cap(user.role)),
        )
        const keyId = id()
        // Placeholder secrets, replaced by `issue` in the same transaction; the
        // columns are NOT NULL and unique, and nothing can present these.
        const placeholderKey = secretToken("unissued")
        await tx.execute(
          from(agentKeys).insert({
            id: keyId,
            name: connectionName(row.redirect_uri, registered),
            hashed_key: await sha256(placeholderKey),
            prefix: "",
            grants: encode(grants),
            user_id: user.id,
            created_at: now(),
            last_used_at: null,
            last_ip: null,
            expires_at: now(),
            revoked_at: null,
            audience: resource,
            hashed_refresh: null,
            client_id: client,
            renewed_at: null,
          }),
        )
        return { tokens: await issue(tx, keyId), userId: user.id, app: appFor(row.redirect_uri) }
      })
      if (!linked) return fail(c, 400, "invalid_grant")
      // Outside the transaction: the audit writes through `db`, which the
      // transaction is holding.
      await audit.log({ userId: linked.userId, event: "mcp.connected", metadata: { app: linked.app } })
      return json(responseHeaders(c), 200, linked.tokens)
    }),
  ]
}
