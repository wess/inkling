import type { Route } from "@wess/atlas/server"
import { get, json, notFound } from "@wess/atlas/server"
import { config } from "../config/index.ts"
import { noStore } from "../http/index.ts"
import { secretToken } from "../ids/index.ts"

type Letter = { email: string; token: string }
export type Deliver = (letter: Letter) => Promise<boolean>

// Foreman calls the configured site back once. A caller who only knows the
// site's address cannot pick a recipient or ask Foreman to mail a custom URL.
export function inviteMail(base: string, settings = config): { deliver: Deliver; routes: Route[] } {
  const pending = new Map<string, Letter>()
  const relay = settings.foremanOrigin || settings.inviteOrigin
  if (relay) {
    const url = new URL(relay)
    if (
      url.origin !== relay ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
    ) {
      throw new Error("The invite sender requires a secure origin")
    }
  }
  const routes = relay
    ? [
        get("/auth/invite/mail", c => {
          const ticket = c.headers.get("authorization") ?? ""
          const letter = pending.get(ticket)
          if (!letter) throw notFound("No invitation")
          pending.delete(ticket)
          return json(noStore(c), 200, letter)
        }),
      ]
    : []

  async function deliver(letter: Letter): Promise<boolean> {
    const site = new URL(settings.publicUrl)
    const { mail } = settings
    const ticket = secretToken("mail")
    const headers = { "content-type": "application/json" }
    const options = { method: "POST", redirect: "error", signal: AbortSignal.timeout(15000) } as const
    if (relay) {
      pending.set(`Bearer ${ticket}`, letter)
      try {
        const response = await fetch(new URL("/studio/invite", relay), {
          ...options,
          headers,
          body: JSON.stringify({ origin: site.origin, ticket }),
        })
        return response.status === 204
      } finally {
        pending.delete(`Bearer ${ticket}`)
      }
    }
    if (!mail.endpoint || !mail.from || !mail.token) return false
    const endpoint = new URL(mail.endpoint)
    if (endpoint.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(endpoint.hostname)) return false
    const link = `${site.origin}${base === "/" ? "" : base}/invite#${letter.token}`
    const response = await fetch(endpoint, {
      ...options,
      headers: { ...headers, authorization: `Bearer ${mail.token}` },
      body: JSON.stringify({
        from: mail.from,
        to: [letter.email],
        subject: `You're invited to ${site.host}`,
        text: `Set your password for ${site.host} using this one-time link within seven days.\n\n${link}\n\nIf you weren't expecting this invitation, ignore this email.`,
      }),
    })
    return response.ok
  }
  return { deliver, routes }
}
