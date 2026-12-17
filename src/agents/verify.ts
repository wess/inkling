import type { Connection } from "@wess/atlas/db/query"
import { from } from "@wess/atlas/db/query"
import type { Scope } from "../auth/roles.ts"
import { isGrantable } from "../auth/roles.ts"
import { decodeArray } from "../json/index.ts"
import { agentKeys } from "../schema/index.ts"
import { now } from "../time/index.ts"

// Verification only, kept apart from the routes so `src/auth/guard.ts` can read
// it without importing the module that imports the guard.

export const AGENT_PREFIX = "inkagt"

export type AgentKeyRow = {
  id: string
  name: string
  hashed_key: string
  prefix: string
  grants: string
  user_id: string
  created_at: string
  last_used_at: string | null
  last_ip: string | null
  expires_at: string
  revoked_at: string | null
  audience: string | null
  hashed_refresh: string | null
  client_id: string | null
  renewed_at: string | null
}

// A connected app renews its hour-long token with a refresh token; left unused
// this long, the connection lapses and the app has to sign in again.
export const CONNECTION_IDLE_MS = 60 * 86_400_000

// When a credential stops working. For a pasted key, its expiry. For a
// connected app, the access token's hour is not the answer a person wants —
// the connection lives as long as the app keeps renewing it.
export const lapsesAt = (row: Pick<AgentKeyRow, "expires_at" | "hashed_refresh" | "renewed_at">): string =>
  row.hashed_refresh !== null && row.renewed_at !== null
    ? new Date(Date.parse(row.renewed_at) + CONNECTION_IDLE_MS).toISOString()
    : row.expires_at

export const looksLikeAgentKey = (value: string): boolean => value.startsWith(`${AGENT_PREFIX}_`)

// A grant written by an older build — or by hand — could name a scope this
// version no longer honours, or one that has since been pulled out of the
// grantable set. Filtering on read means the ceiling in `roles.ts` is the live
// answer rather than whatever was true the day the key was minted.
export const grantsOf = (row: Pick<AgentKeyRow, "grants">): ReadonlySet<Scope> =>
  new Set(decodeArray<string>(row.grants).filter(isGrantable))

export const findAgentKey = async (db: Connection, hashed: string): Promise<AgentKeyRow | null> =>
  db.one<AgentKeyRow>(from(agentKeys).where(q => q("hashed_key").equals(hashed)))

export const touchAgentKey = (db: Connection, keyId: string, ip: string): void => {
  void db
    .execute(
      from(agentKeys)
        .update({ last_used_at: now(), last_ip: ip || null })
        .where(q => q("id").equals(keyId)),
    )
    .catch(() => {})
}
