import type { Library, LibraryType, MediaFile, Track } from '../data/tables.ts'

export function processingLabel(file: MediaFile, currentProgress: number | null): string {
  switch (file.process_status) {
    case 'none':
      return 'Not processed'
    case 'queued':
      return file.process_priority > 0 ? 'Queued (convert now)' : 'Queued'
    case 'processing':
      return currentProgress === null ? 'Processing' : `Processing ${Math.round(currentProgress * 100)}%`
    case 'done':
      return 'Ready'
    case 'failed':
      return 'Failed'
  }
}

export const libraryTypeLabel: Record<LibraryType, string> = {
  movies: 'Movies',
  shows: 'Shows',
  anime: 'Anime',
  podcasts: 'Podcasts',
  audiobooks: 'Audiobooks',
  youtube: 'YouTube',
}

// Libraries have no user-facing name; they're shown by type and folder.
export function libraryLabel(library: Library): string {
  return `${libraryTypeLabel[library.type]}: ${library.root_path}`
}

export function describeTrack(track: Track): string {
  let details: Record<string, unknown> = track.details ? JSON.parse(track.details) : {}
  let parts: string[] = [track.codec ?? '?']
  if (track.kind === 'video' && details.height) parts.push(`${details.height}p`)
  if (track.kind === 'video' && details.field_order && details.field_order !== 'progressive' && details.field_order !== 'unknown') {
    parts.push('interlaced')
  }
  if (track.kind === 'audio' && details.layout) parts.push(String(details.layout))
  else if (track.kind === 'audio' && details.channels) parts.push(`${details.channels} ch`)
  if (details.default) parts.push('default')
  if (details.forced) parts.push('forced')
  return parts.join(', ')
}

export function summarizeTracks(tracks: Track[]): string {
  let video = tracks.find((t) => t.kind === 'video')
  let audio = tracks.filter((t) => t.kind === 'audio').length
  let subs = tracks.filter((t) => t.kind === 'subtitle').length
  let parts: string[] = []
  if (video) parts.push(describeTrack(video).split(', ').slice(0, 2).join(' '))
  if (audio) parts.push(`${audio} audio`)
  if (subs) parts.push(`${subs} subtitle${subs === 1 ? '' : 's'}`)
  return parts.join(' · ')
}

export function formatSize(bytes: number | null): string {
  if (bytes === null) return ''
  if (bytes > 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  return `${Math.round(bytes / 1e6)} MB`
}

// Seconds as "1:02:03" or "2:03".
export function formatTime(seconds: number): string {
  let s = Math.floor(seconds)
  let h = Math.floor(s / 3600)
  let m = Math.floor((s % 3600) / 60)
  let rest = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`
}

// The active user's progress on an item, e.g. "watched" or "12:30 in".
export function watchedLabel(watched: { position: number; finished: boolean } | undefined | null): string {
  if (!watched) return ''
  if (watched.finished) return 'watched'
  return watched.position > 5 ? `${formatTime(watched.position)} in` : ''
}

// A short key that changes when its parts change. Used as a form's `data-rmx-key`: when a page is
// updated in place, Remix replaces (instead of patches) an element whose key changed, so the form
// starts fresh (no stale ticks or typed text) when the data it shows has changed.
export function formKey(...parts: unknown[]): string {
  let text = JSON.stringify(parts)
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0
  return (hash >>> 0).toString(36)
}

const languageNames = new Intl.DisplayNames(['en'], { type: 'language' })

// "eng" or "en" → "English". Unknown codes are shown as they are.
export function languageName(code: string | null): string | null {
  if (!code || code === 'und') return null
  try {
    return languageNames.of(code) ?? code
  } catch {
    return code
  }
}

// A track as people talk about it: its name, else its language, e.g. "English · 5.1".
export function trackSummary(track: Track): string {
  let details: Record<string, unknown> = track.details ? JSON.parse(track.details) : {}
  let parts: string[] = []
  let name = track.name ?? languageName(track.language ?? track.raw_language)
  if (name) parts.push(name)
  if (track.kind === 'audio' && details.layout) parts.push(String(details.layout))
  return parts.join(' · ') || (track.codec ?? '?')
}

// The host only, for showing a feed without its private parts (e.g. Patreon keys).
export function feedHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return 'feed'
  }
}

// "1080p", "720p", "4K" for a prepared video's height; "Full" when it isn't known.
export function heightLabel(height: number | null): string {
  if (!height) return 'Full'
  return height >= 2000 ? '4K' : `${height}p`
}
