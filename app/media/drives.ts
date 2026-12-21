import * as fs from 'node:fs/promises'
import * as path from 'node:path'

// Where media can go, for setup's "Where your media goes": the box's own media folder (on a
// Raspberry Pi the memory card; TMS_MEDIA_HOME, shared with the container at the same path) and each drive
// mounted under /media (the box mounts USB drives there by itself; compose.yaml shares /media with rslave, so
// drives plugged in later show up too). Each with its free space.

export interface Place {
  // The folder the media folders are made in.
  path: string
  name: string
  kind: 'home' | 'drive'
  free: number
  writable: boolean
}

export const MEDIA_HOME = process.env.TMS_MEDIA_HOME || '/srv/media'
const DRIVES = process.env.TMS_DRIVES || '/media'

// The folders setup makes, and what each becomes in Manage › Libraries.
export const MEDIA_FOLDERS = [
  { folder: 'Movies', type: 'movies' },
  { folder: 'TV shows', type: 'shows' },
  { folder: 'Music', type: 'music' },
  { folder: 'Audiobooks', type: 'audiobooks' },
  { folder: 'Games', type: 'games' },
] as const

async function place(folder: string, name: string, kind: Place['kind']): Promise<Place | null> {
  try {
    if (!(await fs.stat(folder)).isDirectory()) return null
    let stats = await fs.statfs(folder)
    let writable = await fs.access(folder, fs.constants.W_OK).then(
      () => true,
      () => false,
    )
    return { path: folder, name, kind, free: stats.bavail * stats.bsize, writable }
  } catch {
    return null
  }
}

// Mount points under /media: the drives themselves (/media/<name>, or /media/<user>/<name> as udisks makes them).
async function driveFolders(): Promise<string[]> {
  let text = await fs.readFile('/proc/self/mounts', 'utf8').catch(() => '')
  let points = text
    .split('\n')
    .map((line) => line.split(' ')[1]?.replace(/\\040/g, ' ') ?? '')
    .filter((point) => point.startsWith(DRIVES + '/'))
  return [...new Set(points)].sort()
}

// A Raspberry Pi keeps everything on its memory card; other computers on their own disk.
async function homeName(): Promise<string> {
  let model = await fs.readFile('/proc/cpuinfo', 'utf8').catch(() => '')
  return model.includes('Raspberry Pi') ? 'Memory card' : 'This computer'
}

export async function places(): Promise<Place[]> {
  let found: Place[] = []
  let home = await place(MEDIA_HOME, await homeName(), 'home')
  if (home) found.push(home)
  for (let folder of await driveFolders()) {
    let drive = await place(folder, `USB drive “${path.basename(folder)}”`, 'drive')
    if (drive) found.push(drive)
  }
  return found
}
