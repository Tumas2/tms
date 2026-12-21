// ULID: 48-bit timestamp + 80 random bits, Crockford base32. Sortable by creation time.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

export function ulid(now = Date.now()): string {
  let time = ''
  for (let i = 0, t = now; i < 10; i++, t = Math.floor(t / 32)) {
    time = ALPHABET[t % 32] + time
  }
  let random = ''
  let bytes = crypto.getRandomValues(new Uint8Array(16))
  for (let i = 0; i < 16; i++) random += ALPHABET[bytes[i] % 32]
  return time + random
}
