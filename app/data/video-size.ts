import type { Track } from './tables.ts'

// Sizes of prepared videos, shared by the server's preparing (app/media/process.ts)
// and the pages (the item page's Video card, the player's versions), which are also built into the
// app's offline pages: so nothing here may need Node.

// The largest size a prepared video may have: true is 1080p (the "Scale 4K down" setting), a box is
// that size (a 720p-only library: SMALL_BOX), false is the original's size.
export type Fit = boolean | { width: number; height: number }

// A 720p-only library's size, and the 720p copies' (for downloading, or picking when playing).
export const SMALL_BOX = { width: 1280, height: 720 }
// The 720p copy's folder inside a file's prepared folder.
export const SMALL_FOLDER = '720p'
// The SDR copy's folder (HDR and 10-bit videos as 1080p, 8-bit, normal colours).
export const SDR_FOLDER = 'sdr'

function details(track: Track): Record<string, unknown> {
  return track.details ? JSON.parse(track.details) : {}
}

// The size that fits the video inside a box, keeping its shape (even numbers); null when it already fits.
export function sizeInside(track: Track, box: { width: number; height: number }): { width: number; height: number } | null {
  let d = details(track)
  let width = Number(d.width) || 0
  let height = Number(d.height) || 0
  if (!width || !height || (width <= box.width && height <= box.height)) return null
  let ratio = Math.min(box.width / width, box.height / height)
  let even = (n: number) => Math.max(2, Math.round(n / 2) * 2)
  return { width: even(width * ratio), height: even(height * ratio) }
}

export const FULL_HD_BOX = { width: 1920, height: 1080 }

export function fitBox(fit: Fit): { width: number; height: number } | null {
  return fit === true ? FULL_HD_BOX : fit === false ? null : fit
}

// The size to scale down to when the video is larger than the fit: 1080p (the "Scale 4K down"
// setting), or 720p (a 720p-only library); null when it already fits.
export function fittedSize(track: Track, scaleDown: Fit): { width: number; height: number } | null {
  let box = fitBox(scaleDown)
  return box ? sizeInside(track, box) : null
}

// The height a track has once prepared with this fit.
export function preparedHeight(track: Track, scaleDown: Fit): number | null {
  return fittedSize(track, scaleDown)?.height ?? (Number(details(track).height) || null)
}

