import * as fs from 'node:fs'
import { like } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { dataDir } from '../data/db.ts'
import { notify } from '../data/notifications.ts'
import { gameLibraries, libraries, mediaFiles, settings } from '../data/tables.ts'
import { routes } from '../routes.ts'
import { backupFolder, lastBackupError } from './backups.ts'
import { keyProblems } from './key-problems.ts'

// Warnings before things go wrong: a drive
// getting full, a media folder that's gone (an unplugged drive), a failed backup, an online-info key
// that stopped working. Checked every 30 minutes; each problem becomes a notification in the bell
// with a link to where it's fixed, again at most once a day while it lasts, and right away if it
// comes back after going away.

const INTERVAL = 30 * 60_000
const REPEAT_AFTER = 24 * 60 * 60_000
// "Almost full": less than this much free, or less than this share of the drive.
export const LOW_SPACE_BYTES = 2e9
export const LOW_SPACE_SHARE = 0.05
// Remembered per warning in the settings table: when it was last told.
const WARNED = 'warned:'

export interface Warning {
  // Stays the same while it's the same problem (e.g. "space:2049" for one drive).
  id: string
  text: string
  link: string
}

function sizeText(bytes: number): string {
  if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(1)} TB`
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  return `${Math.max(0, Math.round(bytes / 1e6))} MB`
}

// Free and total bytes of the drive a folder is on, and which drive it is; null when it can't be read.
export function driveOf(folder: string): { device: number; free: number; total: number } | null {
  try {
    let stats = fs.statfsSync(folder)
    return { device: fs.statSync(folder).dev, free: stats.bavail * stats.bsize, total: stats.blocks * stats.bsize }
  } catch {
    return null
  }
}

export function almostFull(free: number, total: number): boolean {
  return total > 0 && (free < LOW_SPACE_BYTES || free / total < LOW_SPACE_SHARE)
}

function readable(folder: string): string[] | null {
  try {
    return fs.readdirSync(folder)
  } catch {
    return null
  }
}

// Everything wrong right now.
export async function findWarnings(db: Database): Promise<Warning[]> {
  let warnings: Warning[] = []
  let librariesPage = routes.manage.libraries.index.href()
  let folders: { path: string; name: string }[] = [{ path: dataDir, name: "TMS's own data" }]

  // Media folders that are gone or empty while TMS has files from them (an unplugged drive).
  for (let library of await db.findMany(libraries)) {
    let entries = readable(library.root_path)
    let hasFiles = Boolean(await db.findOne(mediaFiles, { where: { library_id: library.id } }))
    if (entries === null || (entries.length === 0 && hasFiles)) {
      warnings.push({
        id: `missing:${library.id}`,
        text: `The ${library.name} folder (${library.root_path}) can't be found or is empty. Is its drive plugged in?`,
        link: librariesPage,
      })
    } else folders.push({ path: library.root_path, name: library.name })
  }
  for (let library of await db.findMany(gameLibraries)) {
    let entries = readable(library.root_path)
    if (entries === null) {
      warnings.push({
        id: `missing:${library.id}`,
        text: `The games folder (${library.root_path}) can't be found. Is its drive plugged in?`,
        link: librariesPage,
      })
    } else folders.push({ path: library.root_path, name: 'Games' })
  }
  let backups = (await backupFolder(db)).folder
  if (readable(backups) !== null) folders.push({ path: backups, name: 'Backups' })

  // Drives getting full, once per drive (named by the folders on it).
  let drives = new Map<number, { free: number; total: number; names: string[] }>()
  for (let folder of folders) {
    let drive = driveOf(folder.path)
    if (!drive) continue
    let known = drives.get(drive.device)
    if (known) known.names.push(folder.name)
    else drives.set(drive.device, { free: drive.free, total: drive.total, names: [folder.name] })
  }
  for (let [device, drive] of drives) {
    if (!almostFull(drive.free, drive.total)) continue
    let names = [...new Set(drive.names)]
    warnings.push({
      id: `space:${device}`,
      text: `The drive with ${names.join(', ')} is almost full: ${sizeText(drive.free)} free of ${sizeText(drive.total)}.`,
      link: librariesPage,
    })
  }

  let backupError = await lastBackupError(db)
  if (backupError) {
    warnings.push({ id: 'backup', text: `The last backup failed: ${backupError.message}`, link: routes.manage.backups.href() })
  }
  for (let [source, text] of keyProblems()) warnings.push({ id: `key:${source}`, text, link: routes.manage.online.href() })
  return warnings
}

// One check: tells about new problems (and ones a day old), forgets the ones that went away.
export async function checkHealth(db: Database, now = Date.now()) {
  let warnings = await findWarnings(db)
  let current = new Set(warnings.map((warning) => warning.id))
  for (let row of await db.findMany(settings, { where: like(settings.key, `${WARNED}%`) })) {
    if (!current.has(row.key.slice(WARNED.length))) await db.delete(settings, row.key)
  }
  for (let warning of warnings) {
    let key = `${WARNED}${warning.id}`
    let last = Number((await db.find(settings, key))?.value ?? 0)
    if (now - last < REPEAT_AFTER) continue
    await notify(db, { kind: 'warning', title: warning.text, link: warning.link })
    await db.query(settings).upsert({ key, value: String(now) })
  }
}

export function startHealthWorker(db: Database) {
  let run = () => void checkHealth(db).catch((error) => console.error('Health check failed:', error))
  setTimeout(run, 2 * 60_000)
  setInterval(run, INTERVAL)
}
