import { generateShortId } from '@sim/utils/id'

/**
 * Header naming the browser tab that sent a request.
 *
 * Shared by the client that sets it and the route handlers that read it. An opaque correlation
 * token, never an authorization input.
 */
export const CLIENT_ID_HEADER = 'x-sim-client-id'

/**
 * Generated ids are {@link generateShortId} length; the ceiling is slack for that, not a format.
 * Bounded because the value is caller-controlled and gets fanned out to every subscriber of a
 * table — uncapped, one request could inflate every broadcast payload it triggers.
 */
const MAX_CLIENT_ID_LENGTH = 64

let cachedClientId: string | undefined

/**
 * An id for this browser tab, generated once per page load and not stable across reloads.
 *
 * Deliberately per-TAB rather than per-user or per-session: its only consumer compares it against
 * the originator stamped on a broadcast, so two tabs belonging to the same user must not share one.
 * A shared id would make the second tab ignore the first tab's edits and silently go stale.
 *
 * Returns `undefined` on the server, where there is no tab to identify.
 */
export function getClientId(): string | undefined {
  if (typeof window === 'undefined') return undefined
  cachedClientId ??= generateShortId()
  return cachedClientId
}

/**
 * The sending tab's id, as seen by a route handler. Absent for server-to-server callers, for any
 * client that did not send one, and for an over-long value — all read as "unattributed", never as
 * "not the actor".
 *
 * Untrusted, and never safe to broadcast as-is: see {@link fingerprintClientId}.
 */
export function readClientId(request: Request): string | undefined {
  const raw = request.headers.get(CLIENT_ID_HEADER)
  return raw && raw.length <= MAX_CLIENT_ID_LENGTH ? raw : undefined
}

/**
 * One-way digest of a tab id, for naming the originator of a broadcast.
 *
 * The raw id must never travel on a broadcast. Every subscriber of a table sees every event, so a
 * raw id would be observable by any collaborator, who could then replay it as their own
 * `x-sim-client-id` — their write would be attributed to your tab, your tab would suppress its
 * refetch, and it would sit on stale rows. Publishing the digest instead means matching it
 * requires already knowing the id, which only the tab that generated it does.
 *
 * Web Crypto rather than `node:crypto` so one implementation serves both sides — the server
 * stamping the event and the browser recognising its own — with no chance of the two disagreeing.
 */
export async function fingerprintClientId(clientId: string): Promise<string> {
  const bytes = new TextEncoder().encode(clientId)
  // crypto.subtle only exists in secure contexts (https or localhost). A self-hosted Sim served over
  // plain http on a LAN has none, so fall back to an identical pure-JS SHA-256.
  const digest =
    typeof crypto !== 'undefined' && crypto.subtle
      ? new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      : sha256Fallback(bytes)
  return Array.from(digest)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

/** Plain SHA-256 (FIPS 180-4), used only when Web Crypto is unavailable. */
function sha256Fallback(message: Uint8Array): Uint8Array {
  const bitLength = message.length * 8
  const paddedLength = (((message.length + 9 + 63) >> 6) << 6)
  const data = new Uint8Array(paddedLength)
  data.set(message)
  data[message.length] = 0x80
  const view = new DataView(data.buffer)
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000))
  view.setUint32(paddedLength - 4, bitLength >>> 0)

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ])
  const w = new Uint32Array(64)
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n))
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4)
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let [a, b, c, d, e, f, g, hh] = h
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const t1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (S0 + maj) >>> 0
      hh = g
      g = f
      f = e
      e = (d + t1) >>> 0
      d = c
      c = b
      b = a
      a = (t1 + t2) >>> 0
    }
    h[0] = (h[0] + a) >>> 0
    h[1] = (h[1] + b) >>> 0
    h[2] = (h[2] + c) >>> 0
    h[3] = (h[3] + d) >>> 0
    h[4] = (h[4] + e) >>> 0
    h[5] = (h[5] + f) >>> 0
    h[6] = (h[6] + g) >>> 0
    h[7] = (h[7] + hh) >>> 0
  }
  const out = new Uint8Array(32)
  const outView = new DataView(out.buffer)
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, h[i])
  return out
}

let cachedFingerprint: string | undefined

/**
 * This tab's fingerprint, as it appears on a broadcast it caused. `undefined` on the server, and
 * until the first digest resolves — callers must treat that as "not me" and take the normal path.
 */
export async function getClientFingerprint(): Promise<string | undefined> {
  const clientId = getClientId()
  if (!clientId) return undefined
  cachedFingerprint ??= await fingerprintClientId(clientId)
  return cachedFingerprint
}
