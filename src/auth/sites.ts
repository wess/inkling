import type { Connection } from "@wess/atlas/db/query"
import type { Conn } from "@wess/atlas/server"
import { badRequest, forbidden, json } from "@wess/atlas/server"
import { body, noStore } from "../http/index.ts"
import { decode } from "../json/index.ts"
import { readSetting, writeSetting } from "../settings/index.ts"
import { auth } from "./guard.ts"

export const managedEmail = "foreman@wess.dev"

type Site = { title: string; admin: string }

// Keep the existing Sites plugin wire format. Links carry no identity or session.
export function siteLinks(value: unknown): Site[] | null {
  const items = decode<unknown>(value, null)
  if (!Array.isArray(items) || items.length > 100) return null
  const links = new Map<string, Site>()
  for (const item of items) {
    if (typeof item?.title !== "string" || !item.title.trim() || typeof item.admin !== "string") return null
    const url = URL.parse(item.admin)
    if (url?.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null
    links.set(url.origin, { title: item.title.trim(), admin: url.href })
  }
  return [...links.values()]
}

export async function readSites(db: Connection, c: Conn): Promise<Conn> {
  const links = siteLinks(await readSetting(db, "sites", "linked", "[]"))
  return json(noStore(c), 200, { data: links ?? [] })
}

export async function saveSites(db: Connection, c: Conn): Promise<Conn> {
  const me = auth(c)
  if (me.agentKeyId !== null || me.role !== "owner" || me.email !== managedEmail) {
    throw forbidden("Manage linked sites in Foreman")
  }
  const links = siteLinks(body(c).linked)
  if (!links) throw badRequest("Provide the names and secure Studio addresses of the linked sites")
  const linked = JSON.stringify(links)
  await writeSetting(db, "sites", "linked", linked)
  return json(noStore(c), 200, { data: { linked } })
}
