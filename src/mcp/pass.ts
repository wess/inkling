// A connector token belongs to /mcp. The bridge behind /mcp is a child process
// that reaches the admin API over HTTP with that same token, so the API needs to
// tell the bridge apart from anyone else holding it. Each bridge run gets a
// random pass, held only in this process's memory, bound to the one key it was
// opened for, and gone when the run ends. A leaked connector token without a
// live pass is refused everywhere but /mcp. One process per site (see
// docs/ARCHITECTURE.md) is what makes memory the right place for it.

const open = new Map<string, string>()

export const PASS_HEADER = "x-inkling-bridge"

export const openPass = (keyId: string): string => {
  const pass = `inkpass_${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")}`
  open.set(pass, keyId)
  return pass
}

export const closePass = (pass: string): void => {
  open.delete(pass)
}

export const passFor = (pass: string, keyId: string): boolean => pass !== "" && open.get(pass) === keyId
