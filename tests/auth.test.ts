import { expect, test } from "bun:test"
import * as token from "@wess/atlas/auth/token"
import { from } from "@wess/atlas/db/query"
import { connect } from "@wess/atlas/db/sqlite"
import { get, json, pipeline, router } from "@wess/atlas/server"
import { requireAuth } from "../src/auth/guard.ts"
import { authRoutes } from "../src/auth/index.ts"
import { config } from "../src/config/index.ts"
import { id } from "../src/ids/index.ts"
import { up } from "../src/migrate/index.ts"
import { sessions, users } from "../src/schema/index.ts"
import { now } from "../src/time/index.ts"
import { createUser } from "../src/users/index.ts"

test("a session cannot be reused for a different token subject", async () => {
  const db = connect({ driver: "sqlite", path: ":memory:" })
  await up(db, "./migrations")

  const ownerId = id()
  const viewerId = id()
  const addUser = (userId: string, email: string, role: string) =>
    db.execute(
      from(users).insert({
        id: userId,
        email,
        name: role,
        role,
        password_hash: "unused",
        avatar_id: null,
        created_at: now(),
        updated_at: now(),
        last_seen_at: null,
        deleted_at: null,
      }),
    )

  await addUser(ownerId, "owner@example.com", "owner")
  await addUser(viewerId, "viewer@example.com", "viewer")

  const sessionId = id()
  await db.execute(
    from(sessions).insert({
      id: sessionId,
      user_id: viewerId,
      ip: null,
      user_agent: null,
      created_at: now(),
      last_used_at: now(),
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      revoked_at: null,
    }),
  )

  const forged = await token.sign({ sub: ownerId, jti: sessionId, role: "owner" }, config.secret, { expiresIn: 60 })
  const handle = router(
    get(
      "/private",
      pipeline(requireAuth(db))(c => json(c, 200, { ok: true })),
    ),
  )
  const response = await handle(
    new Request("http://localhost/private", { headers: { authorization: `Bearer ${forged}` } }),
  )

  expect(response.status).toBe(401)
  await db.close()
})

test("a fresh site can create exactly one owner through setup", async () => {
  const db = connect({ driver: "sqlite", path: ":memory:" })
  await up(db, "./migrations")
  const handle = router(...authRoutes(db))
  const call = (body?: Record<string, unknown>) =>
    handle(
      new Request("http://localhost/auth/setup", {
        method: body ? "POST" : "GET",
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      }),
    )

  expect(await (await call()).json()).toEqual({ required: true })

  const created = await call({ name: "Site Owner", email: "owner@example.com", password: "a secure password" })
  expect(created.status).toBe(201)
  const payload = (await created.json()) as any
  expect(payload.token).toBeString()
  expect(payload.user).toMatchObject({ id: "inkling-owner", email: "owner@example.com", role: "owner" })
  expect(await (await call()).json()).toEqual({ required: false })

  const duplicate = await call({ name: "Other Owner", email: "other@example.com", password: "another secure password" })
  expect(duplicate.status).toBe(409)
  expect(
    await db.all(
      from(users)
        .select("id")
        .where(q => q("deleted_at").isNull()),
    ),
  ).toHaveLength(1)

  await Bun.sleep(0)
  await db.close()
})

test("wrong passwords from one address cannot lock the owner out from another", async () => {
  const db = connect({ driver: "sqlite", path: ":memory:" })
  await up(db, "./migrations")
  await createUser(db, { email: "owner@example.com", name: "Owner", password: "a secure password", role: "owner" })
  const handle = router(...authRoutes(db))
  const login = (from: string, password: string) => {
    const request = new Request("http://localhost/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "owner@example.com", password }),
    })
    Object.assign(request, { peerIp: from })
    return handle(request)
  }

  // The tight per-account budget used to be keyed on the account alone, so
  // anyone could hold it at zero and the owner's correct password got a 429.
  const statuses: number[] = []
  for (let attempt = 0; attempt < 9; attempt++) statuses.push((await login("203.0.113.7", "wrong guess")).status)
  expect(statuses.slice(0, 8).every(status => status === 401)).toBe(true)
  expect(statuses[8]).toBe(429)

  expect((await login("198.51.100.2", "a secure password")).status).toBe(200)
  // The attacker's own budget is still spent, correct password or not.
  expect((await login("203.0.113.7", "a secure password")).status).toBe(429)

  await Bun.sleep(0)
  await db.close()
})
