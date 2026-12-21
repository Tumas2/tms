import type { Database } from 'remix/data-table'

import { getCurrentDownload } from '../media/podcasts.ts'
import { getCurrentJob, isPaused } from '../media/queue.ts'
import { getAllScanStatuses } from '../media/scan.ts'
import { getVersions } from '../media/versions.ts'
import type { Topic } from '../media/versions.ts'
import { mediaFiles, podcastInfo } from './tables.ts'

// What's going on in the background, for live pages. The browser asks for this every few seconds
// (see app/ui/public/status.ts). Keep it small and cheap.
export interface LiveStatus {
  versions: Record<Topic, number>
  queue: {
    paused: boolean
    // kind: preparing the file, or making its 720p version for downloading.
    current: { fileId: string; itemId: string | null; kind: 'full' | '720p' | 'sdr' | 'extra'; progress: number; startedAt: number } | null
    waiting: number
    done: number
    failed: number
  }
  scans: Record<string, { running: boolean; found: number; added: number }>
  downloads: {
    current: { itemId: string; progress: number | null } | null
    waiting: number
    done: number
    failed: number
  }
}

export async function loadLiveStatus(db: Database): Promise<LiveStatus> {
  let job = getCurrentJob()
  let count = (status: 'queued' | 'done' | 'failed') => db.query(mediaFiles).where({ process_status: status }).count()
  let downloads = (status: 'queued' | 'done' | 'failed') => db.query(podcastInfo).where({ download_status: status }).count()
  let scans: LiveStatus['scans'] = {}
  for (let [id, scan] of Object.entries(getAllScanStatuses())) scans[id] = { running: scan.running, found: scan.found, added: scan.added }
  return {
    versions: getVersions(),
    queue: {
      paused: isPaused(),
      current: job
        ? { fileId: job.fileId, itemId: (await db.find(mediaFiles, job.fileId))?.item_id ?? null, kind: job.kind, progress: job.progress, startedAt: job.startedAt }
        : null,
      waiting: await count('queued'),
      done: await count('done'),
      failed: await count('failed'),
    },
    scans,
    downloads: {
      current: getCurrentDownload(),
      waiting: await downloads('queued'),
      done: await downloads('done'),
      failed: await downloads('failed'),
    },
  }
}
