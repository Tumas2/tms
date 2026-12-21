// The file being converted right now, if any (set by the queue in app/media/queue.ts). Kept apart
// from the queue so pages can show "preparing 41%" without loading server-only code; in the app's
// offline pages nothing is ever converting, so it stays null.

export interface CurrentJob {
  fileId: string
  // Preparing the file to play, making its smaller 720p version, or its SDR copy (HDR and 10-bit videos).
  kind: 'full' | '720p' | 'sdr'
  // 0 to 1.
  progress: number
  startedAt: number
}

let current: CurrentJob | null = null

export function getCurrentJob(): CurrentJob | null {
  return current
}

export function setCurrentJob(job: CurrentJob | null) {
  current = job
}
