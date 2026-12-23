import * as crypto from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'

// A report's file: its texts as gzipped JSON, locked so only the holder of the private key can read it (not the website
// it passes through). box/tms-report.py makes the same file when TMS itself doesn't run.
// 'TMSR1\n', the keys locked with RSA-OAEP (512 bytes), HMAC-SHA256 of what follows (32), AES-256-CBC.

const MAGIC = Buffer.from('TMSR1\n')
const WRAPPED = 512

export const REPORT_KEY = `-----BEGIN PUBLIC KEY-----
MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEAl6n9j4PvQOF8NMmdFKmW
4iSEbwE4uKG8Kp/vJbQnT3vwlnxXjcDsGBjlnyXFILFEyyytlzJ/vUPFdalmuqSK
Bg3+msf179UbtSnsRSnn71gW1VWFoCthrLk3ZJ49VnQXlKySstYgjU5CtvWd76GO
r8XdEHCDY0xS7lWIemNj/mISd0FS/S00F6SeiDS88jTZ1wgWQm7SVDyUwMAKaXn6
WKsV/dtNhMk/m9PM+7rm/AKVnBzK0/5hy+zw9W+3WuR4P+jlbyJomS9HEeScG+Z1
15cJSq83KG6q2Il2QsjrofkfrvMLEgcY0KMfK885xMz8qd9gnmv/CJitOSHPrlVC
fKH7yHxCY4+ngyukQhr7RsTjVJvbbYNhHV3x3JsMGHbM/t/6L7e+qO28Ke6HNu8+
wjseVnBuzOPkI1AXfzRak8Esi01J2XS5Dv/syeDfQ0gtdUOrNyz1pK5i8WuDqF+S
8A7r1rLr08IFT0PJAxdUwcPpYzxC899EQa+eyajCPWrWozOx/EtqpuDy6hbHV46O
Q7CthuVSReT/DWaM642NvjHk6d9sAXcQwFwn/9VklkuPA/377j+jw/HoGKrvPCDs
GYNUUu+T7JNXROH91aUw0KpmWVC3LrAbKYbmNAjXlfKHBhJF2pOxPl42KAeDFOQm
a3Q6KTgiYWb4tR6p9AAueR0CAwEAAQ==
-----END PUBLIC KEY-----
`

const OAEP = { padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }

export function sealReport(files: Record<string, string>, publicKey = REPORT_KEY): Buffer {
  let secrets = crypto.randomBytes(80)
  let cipher = crypto.createCipheriv('aes-256-cbc', secrets.subarray(0, 32), secrets.subarray(64))
  let locked = Buffer.concat([cipher.update(gzipSync(JSON.stringify(files))), cipher.final()])
  let mac = crypto.createHmac('sha256', secrets.subarray(32, 64)).update(locked).digest()
  return Buffer.concat([MAGIC, crypto.publicEncrypt({ key: publicKey, ...OAEP }, secrets), mac, locked])
}

export function openReport(sealed: Buffer, privateKey: string): Record<string, string> {
  if (!sealed.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Not a TMS report')
  let at = MAGIC.length
  let secrets = crypto.privateDecrypt({ key: privateKey, ...OAEP }, sealed.subarray(at, (at += WRAPPED)))
  let mac = sealed.subarray(at, (at += 32))
  let locked = sealed.subarray(at)
  if (!crypto.timingSafeEqual(mac, crypto.createHmac('sha256', secrets.subarray(32, 64)).update(locked).digest())) throw new Error('The report is damaged')
  let cipher = crypto.createDecipheriv('aes-256-cbc', secrets.subarray(0, 32), secrets.subarray(64))
  return JSON.parse(gunzipSync(Buffer.concat([cipher.update(locked), cipher.final()])).toString('utf8'))
}

// Takes out what a log may hold but a report mustn't: the given secrets, cookies, passwords and keys, and what comes
// after the ? in addresses on the internet (a private podcast's address has its key there).
// Very long lines are cut: one endless line would keep TMS busy for minutes.
export function redact(text: string, secrets: string[] = []): string {
  for (let secret of secrets) if (secret.length >= 8) text = text.replaceAll(secret, '[left out]')
  return text
    .replace(/[^\n]{5000,}/g, (line) => `${line.slice(0, 5000)}… [cut]`)
    .replace(/((?:set-)?cookie["']?\s*[:=]\s*)[^\r\n]+/gi, '$1[left out]')
    .replace(/(authorization["']?\s*[:=]\s*)[^\r\n]+/gi, '$1[left out]')
    .replace(/((?:api[_-]?key|access[_-]?token|client[_-]?secret|password|passwd|psk)["']?\s*[:=]\s*["']?)[^\s"'&,}]+/gi, '$1[left out]')
    .replace(/\b(\w{1,20}:\/\/)[^\s/@:"']{1,200}:[^\s/@"']{1,200}@/g, '$1[left out]@')
    .replace(/(https?:\/\/(?!localhost|127\.|10\.|192\.168\.)[^\s?"'<>]{1,2000}\?)[^\s"'<>]+/g, '$1[left out]')
}
