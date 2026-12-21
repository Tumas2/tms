// Which prepared versions an export takes of a file: the sizes ticked (Full, 1080p, 720p) and the colours ticked (HDR,
// SDR), from the versions that exist: the full version, its 720p copy and its SDR copy. Shared by Manage › Export (to
// show sizes and what's missing) and the export itself. Nothing is made during an export: a size that doesn't exist
// is reported missing; a colour that doesn't exist at that size takes the other one.

export type ExportSize = 'full' | '1080p' | '720p'
export type ExportColour = 'hdr' | 'sdr'
export type VersionKey = 'full' | '720p' | 'sdr'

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
}

export interface FileBytes {
  full: number
  p720: number
  sdr: number
  original: number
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
    if (v.sdr) found.push({ key: 'sdr', hdr: false })
  } else {
    if (v.p720) found.push({ key: '720p', hdr: v.p720.hdr })
    if (v.full && height <= 720) found.push({ key: 'full', hdr: v.full.hdr })
  }
  return found
}

// The versions to take, and the sizes ticked that this file doesn't have.
export function pickVersions(v: FileVersions, sizes: ExportSize[], colours: ExportColour[]): { keys: VersionKey[]; missing: ExportSize[] } {
  let keys = new Set<VersionKey>()
  let missing: ExportSize[] = []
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
  return { keys: [...keys], missing }
}

// The version that becomes the file's main one on the other TMS when the full one isn't taken: the biggest taken.
export function mainVersion(keys: VersionKey[]): VersionKey | null {
  return keys.includes('full') ? 'full' : keys.includes('sdr') ? 'sdr' : keys.includes('720p') ? '720p' : null
}

export function versionBytes(b: FileBytes, keys: VersionKey[]): number {
  return keys.reduce((sum, key) => sum + (key === 'full' ? b.full : key === '720p' ? b.p720 : b.sdr), 0)
}
