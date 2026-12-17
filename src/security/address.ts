// Address classification for outbound requests. Hostnames arrive here already
// normalised by WHATWG URL, which turns decimal, octal and hex IPv4 spellings
// into dotted quads but writes an IPv4-mapped IPv6 literal as hex hextets —
// `[::ffff:127.0.0.1]` comes back as `[::ffff:7f00:1]`. Matching the IPv6 form
// by prefix and regex therefore missed every embedded IPv4 address, and a
// webhook pointed at `[::ffff:a9fe:a9fe]` reached the cloud metadata service.
// So IPv6 is parsed to its 128 bits and any embedded IPv4 is checked as IPv4.

const V4_BLOCKED: readonly (readonly [number, number])[] = [
  [0x00000000, 8], // this network
  [0x0a000000, 8], // rfc1918
  [0x64400000, 10], // carrier-grade nat
  [0x7f000000, 8], // loopback
  [0xa9fe0000, 16], // link-local, including cloud metadata
  [0xac100000, 12], // rfc1918
  [0xc0000000, 24], // ietf protocol assignments
  [0xc0a80000, 16], // rfc1918
  [0xc6120000, 15], // benchmarking
  [0xe0000000, 4], // multicast
  [0xf0000000, 4], // reserved and broadcast
]

const parseV4 = (value: string): number | null => {
  const parts = value.split(".")
  if (parts.length !== 4) return null
  let out = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const octet = Number(part)
    if (octet > 255) return null
    out = out * 256 + octet
  }
  return out
}

const blockedV4 = (address: number): boolean =>
  V4_BLOCKED.some(([base, bits]) => Math.floor(address / 2 ** (32 - bits)) === Math.floor(base / 2 ** (32 - bits)))

// Eight 16-bit groups, or null for anything that is not an IPv6 literal. A
// trailing dotted quad (`::ffff:1.2.3.4`) is accepted as the last two groups.
const parseV6 = (value: string): number[] | null => {
  if (!value.includes(":")) return null
  let text = value.split("%")[0] ?? ""
  const tail: number[] = []
  const quad = text.match(/(\d+\.\d+\.\d+\.\d+)$/)
  if (quad?.[1]) {
    const v4 = parseV4(quad[1])
    if (v4 === null) return null
    tail.push(Math.floor(v4 / 0x10000), v4 % 0x10000)
    text = text.slice(0, -quad[1].length)
    if (text.endsWith(":") && !text.endsWith("::")) text = text.slice(0, -1)
  }
  const halves = text.split("::")
  if (halves.length > 2) return null
  const groups = (half: string | undefined): number[] | null => {
    if (!half) return []
    const out: number[] = []
    for (const group of half.split(":")) {
      if (!/^[0-9a-f]{1,4}$/i.test(group)) return null
      out.push(Number.parseInt(group, 16))
    }
    return out
  }
  const head = groups(halves[0])
  const rest = groups(halves[1])
  if (!head || !rest) return null
  const known = head.length + rest.length + tail.length
  if (halves.length === 1) return known === 8 ? [...head, ...tail] : null
  if (known > 7) return null
  return [...head, ...new Array(8 - known).fill(0), ...rest, ...tail]
}

const embeddedV4 = (g: readonly number[]): number | null => {
  const low = (g[6] ?? 0) * 0x10000 + (g[7] ?? 0)
  const zeroes = (from: number, to: number) => g.slice(from, to).every(part => part === 0)
  // ::ffff:a.b.c.d (mapped), ::a.b.c.d (compatible), ::ffff:0:a.b.c.d (translated)
  if (zeroes(0, 5) && g[5] === 0xffff) return low
  if (zeroes(0, 6) && low > 1) return low
  if (zeroes(0, 4) && g[4] === 0xffff && g[5] === 0) return low
  // 64:ff9b::/96 and 64:ff9b:1::/48 — NAT64 hands these to the embedded address
  if (g[0] === 0x64 && g[1] === 0xff9b && (zeroes(2, 6) || g[2] === 1)) return low
  return null
}

const blockedV6 = (g: readonly number[]): boolean => {
  const v4 = embeddedV4(g)
  if (v4 !== null) return blockedV4(v4)
  const first = g[0] ?? 0
  if (g.every(part => part === 0)) return true // ::
  if (g.slice(0, 7).every(part => part === 0) && g[7] === 1) return true // ::1
  if ((first & 0xfe00) === 0xfc00) return true // fc00::/7 unique-local
  if ((first & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
  if ((first & 0xffc0) === 0xfec0) return true // fec0::/10 site-local
  if ((first & 0xff00) === 0xff00) return true // multicast
  if (first === 0x2002) return blockedV4((g[1] ?? 0) * 0x10000 + (g[2] ?? 0)) // 6to4 of a private v4
  return false
}

export const isPrivateAddress = (hostname: string): boolean => {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
  if (host === "localhost" || host.endsWith(".localhost")) return true
  const v4 = parseV4(host)
  if (v4 !== null) return blockedV4(v4)
  const v6 = parseV6(host)
  if (v6 !== null) return blockedV6(v6)
  return false
}
