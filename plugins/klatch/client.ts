import { badRequest, httpError } from "@wess/atlas/server"

export type Account = {
  id: string
  account_id?: string | null
  name: string
  handle: string | null
  connected: boolean
  configured: boolean
  unavailableReason?: string
  requiresMedia: boolean
  maxCaptionLength: number
}

export type Activity = {
  id: number
  title: string
  networks: string
  state: string
  detail: string
  scheduled_at: string | null
  updated_at: string | null
  created_at: string
}

export type Workspace =
  | {
      connected: false
    }
  | {
      connected: true
      managed: boolean
      accounts: Account[]
      items: Activity[]
      pages: FacebookPage[]
    }
export type FacebookPage = { id: string; name: string }
export type Attachment = { url: string; type: string }
export type Delivery = { network: string; ok: boolean; status: string }
export type Receipt = { message: string; results?: Delivery[]; id?: number }

export const uploadPath = /^\/uploads\/[0-9a-f-]+\.[a-z0-9]+$/i

export const workspaceClient = () => {
  const token = process.env.KLATCH_WORKSPACE_TOKEN?.trim()
  const id = process.env.KLATCH_WORKSPACE_ID?.trim()
  if (!token || !id || !/^[1-9]\d*$/.test(id)) return null

  // The destination is an operator setting, never part of a browser request.
  const origin = URL.parse(process.env.KLATCH_URL ?? "https://klatch.cloud")
  if (!origin) throw httpError(503, "Klatch needs a valid HTTPS service URL.")
  const local = process.env.NODE_ENV !== "production" && ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname)
  if (origin.username || origin.password || (origin.protocol !== "https:" && !(local && origin.protocol === "http:")))
    throw httpError(503, "Klatch needs a valid HTTPS service URL.")

  const request = async <T>(path: string, body?: object): Promise<T> => {
    let response: Response
    let answer: T & { error?: string; message?: string; results?: Delivery[]; id?: number }
    try {
      const form = body instanceof FormData
      response = await fetch(new URL(path, origin), {
        method: body ? "POST" : "GET",
        headers: {
          authorization: `Bearer ${token}`,
          "x-klatch-workspace": id,
          ...(body && !form ? { "content-type": "application/json" } : {}),
        },
        body: form ? body : body ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(body ? 48_000 : 10_000),
      })
      answer = await response.json()
      if (!answer || typeof answer !== "object") throw new Error("Klatch returned an invalid response")
    } catch {
      throw httpError(
        502,
        body
          ? "Klatch did not confirm the change. Refresh recent posts before trying again."
          : "Klatch could not load. Try again.",
      )
    }
    if (response.status === 401 || response.status === 403)
      throw httpError(503, "Ask your website manager to check the Klatch workspace connection.")
    // Klatch records failed attempts too. Keep that result visible so a user
    // sees which destinations need attention before they try again.
    if (path === "/api/publish" && response.status === 422 && Array.isArray(answer.results)) return answer
    if (!response.ok) {
      if (response.status >= 500)
        throw httpError(
          502,
          body
            ? "Klatch did not confirm the change. Refresh recent posts before trying again."
            : "Klatch could not load. Try again.",
        )
      throw httpError(response.status, answer.error ?? "Klatch could not complete the request.")
    }
    return answer
  }

  const workspace = async (): Promise<{ accounts: Account[]; managed: boolean }> => {
    const result = await request<{ workspaceId: number; accounts: Account[]; managed?: boolean }>("/api/accounts")
    if (String(result.workspaceId) !== id)
      throw httpError(503, "Ask your website manager to check the Klatch workspace connection.")
    return { accounts: result.accounts, managed: result.managed === true }
  }

  const connect = async (network: string): Promise<string> => {
    const { managed, accounts } = await workspace()
    if (!managed || !accounts.some(account => account.id === network && account.configured))
      throw badRequest("This social account is unavailable.")
    const result = await request<{ url: string }>(`/api/oauth/${network}/inkling`, {})
    const url = URL.parse(result.url)
    if (url?.origin !== origin.origin || !/^\/api\/oauth\/inkling\/start\/[A-Za-z0-9_-]{43}$/.test(url.pathname))
      throw httpError(502, "Klatch could not start the account connection. Try again.")
    return url.href
  }

  return { request, workspace, connect }
}
