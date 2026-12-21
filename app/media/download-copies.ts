import { lte } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { getCurrentJob } from '../data/current-job.ts'
import { extraVersions, sdrVersions, smallVersions } from '../data/tables.ts'
import type { CopyVersion, MediaFile } from '../data/tables.ts'
import { extraDir } from './prepared-place.ts'
import { deleteExtra, enqueueExtra, enqueueSdr, enqueueSmall } from './queue.ts'

// The versions a download can ask for besides the full one. A copy the server keeps is used as it is; otherwise one is
// made for the download (table extra_version, purpose 'download') and deleted from the server once the device has it.

export type DownloadVersion = Extract<CopyVersion, '720p' | 'sdr' | '720p-sdr'>

export interface DownloadCopy {
  // 'none', or its status in the queue.
  status: 'none' | 'queued' | 'processing' | 'done' | 'failed'
  size: number | null
  error: string | null
  // Made for a download, or would be: gone from the server afterwards.
  temporary: boolean
  // While it's being made, 0 to 1.
  progress: number | null
  dir: string
}

export async function downloadCopy(db: Database, file: MediaFile, version: DownloadVersion): Promise<DownloadCopy> {
  let kept =
    version === '720p'
      ? await db.find(smallVersions, file.id)
      : version === 'sdr'
        ? await db.find(sdrVersions, file.id)
        : await db.find(extraVersions, { file_id: file.id, version, purpose: 'kept' })
  // One the server failed to make for itself is tried again just for the download.
  let row = kept && kept.status !== 'failed' ? kept : await db.find(extraVersions, { file_id: file.id, version, purpose: 'download' })
  let temporary = row !== kept || !row
  let job = getCurrentJob()
  let mine = job?.fileId === file.id && (temporary ? job.kind === 'extra' && job.extra?.version === version && job.extra.purpose === 'download' : job.kind === version)
  return {
    status: row?.status ?? 'none',
    size: row?.size ?? null,
    error: row?.error ?? null,
    temporary,
    progress: mine ? job!.progress : null,
    dir: extraDir(file.output_dir ?? '', version, temporary ? 'download' : 'kept'),
  }
}

// The devices each copy is made for, so it isn't deleted while another one still downloads it. Only in memory: after a
// restart the first device that has it is the last one.
const waiting = new Map<string, Set<string>>()
const keyOf = (fileId: string, version: DownloadVersion) => `${fileId} ${version}`

// Asks for a version, for a device (apps from before this don't say which).
export async function askForCopy(db: Database, file: MediaFile, version: DownloadVersion, device: string): Promise<DownloadCopy> {
  let copy = await downloadCopy(db, file, version)
  if (copy.temporary) {
    let key = keyOf(file.id, version)
    waiting.set(key, (waiting.get(key) ?? new Set()).add(device))
    await enqueueExtra(db, file.id, version, 'download')
  } else if (version === '720p') await enqueueSmall(db, file.id)
  else if (version === 'sdr') await enqueueSdr(db, file.id)
  return downloadCopy(db, file, version)
}

// A device has its copy, or doesn't want it any more: deleted when no other device is waiting for it. True when it was.
export async function releaseCopy(db: Database, fileId: string, version: DownloadVersion, device: string): Promise<boolean> {
  let key = keyOf(fileId, version)
  let devices = waiting.get(key)
  devices?.delete(device)
  if (devices?.size) return false
  waiting.delete(key)
  if (!(await db.find(extraVersions, { file_id: fileId, version, purpose: 'download' }))) return false
  await deleteExtra(db, fileId, version, 'download')
  return true
}

// Copies no device said it has: from an app that can't, or a device that never came back.
const KEEP_FOR_MS = 7 * 24 * 3600_000

export async function sweepDownloadCopies(db: Database, now = Date.now()) {
  for (let row of await db.findMany(extraVersions, { where: lte(extraVersions.queued_at, now - KEEP_FOR_MS) })) {
    if (row.purpose !== 'download' || row.status === 'queued' || row.status === 'processing') continue
    if (row.done_at !== null && row.done_at > now - KEEP_FOR_MS) continue
    waiting.delete(keyOf(row.file_id, row.version as DownloadVersion))
    await deleteExtra(db, row.file_id, row.version, 'download')
  }
}

export function startDownloadCopySweep(db: Database) {
  let sweep = () => void sweepDownloadCopies(db).catch((error) => console.error('Deleting old download copies failed:', error))
  sweep()
  setInterval(sweep, 3600_000).unref()
}
