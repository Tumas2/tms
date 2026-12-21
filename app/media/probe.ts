import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface ProbedTrack {
  index: number
  kind: 'video' | 'audio' | 'subtitle'
  codec: string | null
  language: string | null
  title: string | null
  details: Record<string, unknown>
}

export interface ProbeResult {
  format: string | null
  duration: number | null
  tracks: ProbedTrack[]
  // Chapters stored in the file (seconds) and the file's own tags, e.g. title and artist.
  chapters: { start: number; title: string }[]
  tags: Record<string, string>
}

// Tags worth keeping, mostly for audiobooks.
const TAGS = ['title', 'artist', 'album_artist', 'album', 'composer', 'genre', 'date']

// Reads a file's container and tracks with ffprobe. Never modifies the file.
export async function probe(file: string): Promise<ProbeResult> {
  let { stdout } = await execFileAsync(
    'ffprobe',
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-show_chapters', file],
    { timeout: 60_000, maxBuffer: 16 * 1024 * 1024 },
  )
  let data = JSON.parse(stdout)
  let tracks: ProbedTrack[] = []

  for (let stream of data.streams ?? []) {
    let kind = stream.codec_type
    if (kind !== 'video' && kind !== 'audio' && kind !== 'subtitle') continue
    // Cover art inside audio/video files shows up as a video stream; skip it.
    if (kind === 'video' && stream.disposition?.attached_pic) continue

    let details: Record<string, unknown> = {}
    if (kind === 'video') {
      details = {
        width: stream.width,
        height: stream.height,
        fps: stream.avg_frame_rate,
        field_order: stream.field_order,
        pix_fmt: stream.pix_fmt,
        // HDR (smpte2084 = PQ, arib-std-b67 = HLG) stays HEVC when preparing in H.264 (app/media/process.ts).
        // null when the file doesn't say (common for 10-bit SDR rips); a missing key means probed before this was kept.
        color_transfer: stream.color_transfer ?? null,
      }
    } else if (kind === 'audio') {
      details = { channels: stream.channels, layout: stream.channel_layout }
    }
    if (stream.disposition?.default) details.default = true
    if (stream.disposition?.forced) details.forced = true

    tracks.push({
      index: stream.index,
      kind,
      codec: stream.codec_name ?? null,
      language: stream.tags?.language ?? stream.tags?.LANGUAGE ?? null,
      title: stream.tags?.title ?? stream.tags?.TITLE ?? null,
      details,
    })
  }

  let chapters = (data.chapters ?? [])
    .map((chapter: { start_time?: string; tags?: Record<string, string> }, i: number) => ({
      start: Number.parseFloat(chapter.start_time ?? ''),
      title: chapter.tags?.title ?? `Chapter ${i + 1}`,
    }))
    .filter((chapter: { start: number }) => Number.isFinite(chapter.start))

  let tags: Record<string, string> = {}
  for (let [key, value] of Object.entries((data.format?.tags ?? {}) as Record<string, string>)) {
    let name = key.toLowerCase()
    if (TAGS.includes(name) && value.trim()) tags[name] = value.trim()
  }

  let duration = Number.parseFloat(data.format?.duration)
  return {
    format: data.format?.format_name ?? null,
    duration: Number.isFinite(duration) ? duration : null,
    tracks,
    chapters,
    tags,
  }
}
