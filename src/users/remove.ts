import type { Connection } from "@wess/atlas/db/query"
import { from } from "@wess/atlas/db/query"
import { conflict, notFound } from "@wess/atlas/server"
import { config } from "../config/index.ts"
import { agentKeys, foremanRevocations, mcpOauthCodes, sessions, userInvites, users } from "../schema/index.ts"

type Account = { id: string; email: string; role: string; deleted_at: string | null }

// Foreman can provision an unknown address on first sign-in. Keep only a
// site-specific fingerprint to distinguish that from a revoked account.
export const emailHash = (email: string): string =>
  new Bun.CryptoHasher("sha256", config.secret).update(`foreman/removed/${email.toLowerCase()}`).digest("hex")

export async function removeUser(db: Connection, row: Account): Promise<void> {
  await db.transaction(async tx => {
    const removed = await tx.execute(
      from(users)
        .where(q => q("id").equals(row.id))
        .where(q => q("role").equals(row.role))
        .where(q => (row.deleted_at === null ? q("deleted_at").isNull() : q("deleted_at").isNotNull()))
        .del()
        .returning("id"),
    )
    if (!removed.length) throw notFound("User changed or no longer exists")

    await tx.execute(
      from(sessions)
        .where(q => q("user_id").equals(row.id))
        .del(),
    )
    await tx.execute(
      from(agentKeys)
        .where(q => q("user_id").equals(row.id))
        .del(),
    )
    await tx.execute(
      from(mcpOauthCodes)
        .where(q => q("user_id").equals(row.id))
        .del(),
    )
    await tx.execute(
      from(userInvites)
        .where(q => q("email").equals(row.email))
        .del(),
    )
    await tx.execute(
      from(foremanRevocations)
        .insert({ email_hash: emailHash(row.email) })
        .onConflict({ target: ["email_hash"], action: "nothing" }),
    )
  })
}

// Older releases kept removed addresses in users. Clear just the account
// being invited again, without resurrecting its identity or permissions.
export async function releaseEmail(db: Connection, email: string): Promise<void> {
  const existing = await db.one<Account>(
    from(users)
      .select("id", "email", "role", "deleted_at")
      .where(q => q("email").equals(email)),
  )
  if (!existing) return
  if (existing.deleted_at === null) throw conflict("That email is already registered", { code: "DUPLICATE" })
  await removeUser(db, existing)
}
