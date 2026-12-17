// Which apps may connect to this site, judged by where they ask to be sent
// back. The name a person sees comes from here, never from the name an app
// registers itself under, so a lookalike cannot pass as ChatGPT or Claude.

const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?\/callback(\/[A-Za-z0-9_-]+)?$/

const KNOWN: readonly { test: RegExp; name: string }[] = [
  { test: /^https:\/\/chatgpt\.com\/connector_platform_oauth_redirect$/, name: "ChatGPT" },
  { test: /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,200}$/, name: "ChatGPT" },
  { test: /^https:\/\/claude\.(ai|com)\/api\/mcp\/auth_callback$/, name: "Claude" },
  { test: LOOPBACK, name: "An app on your computer" },
]

export const LOCAL_APP = "An app on your computer"

export const appFor = (redirect: string): string | null => KNOWN.find(known => known.test.test(redirect))?.name ?? null

export const isLoopback = (redirect: string): boolean => LOOPBACK.test(redirect)

// A desktop app picks a free port each time it signs in, so a registered
// loopback callback matches any port on the same host and path.
const portless = (uri: string): string => (isLoopback(uri) ? uri.replace(/:\d{1,5}(?=\/)/, "") : uri)

export const sameRedirect = (asked: string, registered: string): boolean => portless(asked) === portless(registered)

// What the connection is called under Agent keys.
export const connectionName = (redirect: string, registeredName: string): string => {
  const app = appFor(redirect) ?? LOCAL_APP
  if (app !== LOCAL_APP) return `${app} connection`
  const named = registeredName
    .replace(/[^\p{L}\p{N} ._-]/gu, "")
    .trim()
    .slice(0, 40)
  return named ? `${named} on your computer` : "App on your computer"
}
