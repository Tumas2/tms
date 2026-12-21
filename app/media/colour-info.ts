import { execFile } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { promisify } from 'node:util'
import type { Database } from 'remix/data-table'

import { libraries, mediaFiles, tracks } from '../data/tables.ts'

const execFileAsync = promisify(execFile)

// 10-bit videos probed before TMS kept their colour transfer (app/media/probe.ts) count as HDR to be safe
// (isHdr in process.ts), so 10-bit SDR rips were labelled "HDR". At start,
// each such track reads its transfer from the original once (ffprobe, one stream); the original only read. Nothing is
// prepared again. A file whose original is gone keeps counting as HDR.
export async function fillColourInfo(db: Database): Promise<{ checked: number; hdr: number; sdr: number }> {
  let result = { checked: 0, hdr: 0, sdr: 0 }
  let rows = await db.findMany(tracks, { where: { kind: 'video' } })
  let rootById = new Map((await db.findMany(libraries)).map((library) => [library.id, library.root_path]))
  for (let track of rows) {
    let details: Record<string, unknown>
    try {
      details = track.details ? JSON.parse(track.details) : {}
    } catch {
      continue
    }
    if (!String(details.pix_fmt ?? '').includes('10') || 'color_transfer' in details) continue
    let file = await db.find(mediaFiles, track.file_id)
    let root = file ? rootById.get(file.library_id) : undefined
    if (!file || !root) continue
    let source = path.join(root, file.relative_path)
    if (!fs.existsSync(source)) continue
    try {
      let { stdout } = await execFileAsync(
        'ffprobe',
        ['-v', 'error', '-select_streams', String(track.stream_index), '-show_entries', 'stream=index,color_transfer', '-of', 'json', source],
        { timeout: 60_000 },
      )
      let stream = (JSON.parse(stdout).streams ?? []).find((s: { index?: number }) => s.index === track.stream_index)
      if (!stream) continue
      let transfer: string | null = stream.color_transfer ?? null
      await db.update(tracks, track.id, { details: JSON.stringify({ ...details, color_transfer: transfer }) })
      result.checked++
      if (transfer === 'smpte2084' || transfer === 'arib-std-b67') result.hdr++
      else result.sdr++
    } catch {
      // Unreadable now (a drive asleep or unplugged): tried again at the next start.
    }
  }
  return result
}
