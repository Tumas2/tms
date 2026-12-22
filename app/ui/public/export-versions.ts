// Which prepared versions an export takes of a file: the sizes ticked (Full, 1080p, 720p) and the colours ticked (HDR,
// SDR). Shared by Manage › Export (to show sizes and what's missing) and the export itself. Normally only versions that
// exist go: a size that doesn't exist is reported missing; a colour that doesn't exist at that size takes the other one.
// With "Make missing versions" it's exactly what's ticked, and what doesn't exist is made for the export.

import { smallGuess } from './copy-size.ts'

export type ExportSize = 'full' | '1080p' | '720p'
export type ExportColour = 'hdr' | 'sdr'
// '1080p' and '720p' are in the film's own colours; 'sdr' (1080p at most) and '720p-sdr' in normal ones.
export type VersionKey = 'full' | '1080p' | 'sdr' | '720p' | '720p-sdr'

// The biggest first: the first one taken becomes the file's main version on the other TMS.
const VERSION_ORDER: VersionKey[] = ['full', '1080p', 'sdr', '720p', '720p-sdr']

export const VERSION_NAMES: Record<VersionKey, string> = { full: 'full', '1080p': '1080p', sdr: 'SDR', '720p': '720p', '720p-sdr': '720p SDR' }

export const EXPORT_SIZES: { value: ExportSize; label: string }[] = [
  { value: 'full', label: 'Full' },
  { value: '1080p', label: '1080p' },
  { value: '720p', label: '720p' },
]
export const EXPORT_COLOURS: { value: ExportColour; label: string }[] = [
  { value: 'hdr', label: 'HDR' },
  { value: 'sdr', label: 'SDR' },
]

export interface FileVersions {
  // The full version: its height (null: not known) and whether it's HDR.
  full: { height: number | null; hdr: boolean } | null
  // The 720p copy (HDR when the full one is).
  p720: { hdr: boolean } | null
  // The SDR copy (1080p at most).
  sdr: boolean
  // The kept 1080p copy of a bigger film (HDR when the full one is), and the 720p SDR one.
  p1080: { hdr: boolean } | null
  p720sdr: boolean
  // Whether missing versions can be made: it's prepared, and the original is there.
  canMake: boolean
}

export interface FileBytes {
  full: number
  p1080: number
  p720: number
  sdr: number
  p720sdr: number
  original: number
  // For guessing the size of a version that isn't made yet.
  seconds: number
  audioTracks: number
}

// The stored versions at one size, with their colour.
function candidates(v: FileVersions, size: ExportSize): { key: VersionKey; hdr: boolean }[] {
  let found: { key: VersionKey; hdr: boolean }[] = []
  let height = v.full?.height ?? 1080
  if (size === 'full') {
    if (v.full) found.push({ key: 'full', hdr: v.full.hdr })
    if (v.full?.hdr && v.sdr) found.push({ key: 'sdr', hdr: false })
  } else if (size === '1080p') {
    if (v.full && height > 720 && height <= 1080) found.push({ key: 'full', hdr: v.full.hdr })
    if (v.p1080) found.push({ key: '1080p', hdr: v.p1080.hdr })
    if (v.sdr) found.push({ key: 'sdr', hdr: false })
  } else {
    if (v.p720) found.push({ key: '720p', hdr: v.p720.hdr })
    if (v.p720sdr) found.push({ key: '720p-sdr', hdr: false })
    if (v.full && height <= 720) found.push({ key: 'full', hdr: v.full.hdr })
  }
  return found
}

function exists(v: FileVersions, key: VersionKey): boolean {
  if (key === 'full') return Boolean(v.full)
  if (key === '1080p') return Boolean(v.p1080)
  if (key === '720p') return Boolean(v.p720)
  return key === 'sdr' ? v.sdr : v.p720sdr
}

// The version that is exactly this size and colour. A film that size or smaller is its own version of it, and one
// without HDR has only its own colours.
function exactVersion(v: FileVersions, full: { height: number | null; hdr: boolean }, size: ExportSize, colour: ExportColour): VersionKey {
  let height = full.height ?? 1080
  if (full.hdr && colour === 'sdr') return size === '720p' && height > 720 ? '720p-sdr' : 'sdr'
  if (size === '720p') return height > 720 ? '720p' : 'full'
  if (size === '1080p' && height > 1080) return !full.hdr && !v.p1080 && v.sdr ? 'sdr' : '1080p'
  return 'full'
}

// The versions to take, the ones of those to make first, and the sizes ticked that this file doesn't have.
export function pickVersions(
  v: FileVersions,
  sizes: ExportSize[],
  colours: ExportColour[],
  make = false,
): { keys: VersionKey[]; missing: ExportSize[]; make: VersionKey[] } {
  let keys = new Set<VersionKey>()
  let missing: ExportSize[] = []
  if (make && v.canMake && v.full) {
    for (let size of sizes) for (let colour of colours) keys.add(exactVersion(v, v.full, size, colour))
    return { keys: [...keys], missing, make: [...keys].filter((key) => !exists(v, key)) }
  }
  for (let size of sizes) {
    let found = candidates(v, size)
    if (found.length === 0) {
      missing.push(size)
      continue
    }
    for (let colour of colours) {
      let exact = found.find((c) => c.hdr === (colour === 'hdr'))
      keys.add((exact ?? found[0]).key)
    }
  }
  return { keys: [...keys], missing, make: [] }
}

// The version that becomes the file's main one on the other TMS when the full one isn't taken: the biggest taken.
export function mainVersion(keys: VersionKey[]): VersionKey | null {
  return VERSION_ORDER.find((key) => keys.includes(key)) ?? null
}

// About how big a version will be: usual bitrates for its picture and sound, never more than the full version (and that
// when the film's length isn't known).
function guessBytes(b: FileBytes, key: VersionKey): number {
  if (!b.seconds) return b.full
  let small = key === '720p' || key === '720p-sdr'
  let fullBps = Math.max(0, (b.full * 8) / b.seconds - b.audioTracks * 384e3)
  let bits = (small ? smallGuess(fullBps) : key === '1080p' ? 6e6 : 4e6) + b.audioTracks * (small ? 128e3 : 384e3)
  let bytes = (b.seconds * bits) / 8
  return Math.round(b.full > 0 ? Math.min(bytes, b.full) : bytes)
}

export function versionBytes(b: FileBytes, keys: VersionKey[], make: VersionKey[] = []): number {
  let stored: Record<VersionKey, number> = { full: b.full, '1080p': b.p1080, '720p': b.p720, sdr: b.sdr, '720p-sdr': b.p720sdr }
  return keys.reduce((sum, key) => sum + (make.includes(key) ? guessBytes(b, key) : stored[key]), 0)
}
