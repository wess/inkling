import type { Connection } from "@wess/atlas/db/query"
import { get, json, pipeline, putHeader, type Route } from "@wess/atlas/server"
import { requireAuth, requireCan, requireHuman } from "../auth/guard.ts"
import { can } from "../auth/roles.ts"

export function billingRoutes(db: Connection): Route[] {
  const read = pipeline(requireAuth(db), requireHuman, requireCan(can.manageSettings, "view billing"))
  return [
    get(
      "/billing",
      read(async c => {
        const { INKLING_BILLING_ORIGIN, INKLING_BILLING_CLIENT, INKLING_BILLING_TOKEN } = process.env
        const missing = () => json(c, 404, { error: "Page unavailable" })
        if (!INKLING_BILLING_ORIGIN || !INKLING_BILLING_CLIENT || !INKLING_BILLING_TOKEN) return missing()
        try {
          const origin = new URL(INKLING_BILLING_ORIGIN)
          if (origin.protocol !== "https:" || origin.username || origin.password) return missing()
          const url = new URL(`/api/integrations/inkling/${encodeURIComponent(INKLING_BILLING_CLIENT)}`, origin)
          const response = await fetch(url, {
            headers: { authorization: `Bearer ${INKLING_BILLING_TOKEN}` },
            signal: AbortSignal.timeout(4_000),
            redirect: "error",
          })
          if (response.status === 404) return missing()
          if (response.ok) {
            const data = await response.json()
            if (typeof data?.name === "string" && Array.isArray(data.subscriptions) && Array.isArray(data.invoices)) {
              return putHeader(json(c, 200, data), "cache-control", "no-store")
            }
          }
        } catch {
          // A failed lookup cannot make the Billing screen visible.
        }
        return json(c, 502, { error: "Billing is temporarily unavailable" })
      }),
    ),
  ]
}
