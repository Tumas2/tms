import * as fs from 'node:fs'
import * as path from 'node:path'
import { backup as copyDatabase, DatabaseSync } from 'node:sqlite'
import type { Database } from 'remix/data-table'
import { rawSql } from 'remix/data-table'

import { dataDir, dbFile, migrateDatabase } from '../data/db.ts'
import { extraVersions, mediaFiles, podcastInfo, sdrVersions, settings, smallVersions } from '../data/tables.ts'
import { stopForRestore } from './queue.ts'
import { bump } from './versions.ts'

// Nightly backups of what can't be made again: the database (titles, watch progress, podcasts,
// users, settings) and the images. Not the media or the prepared copies; those are made again from
// the original files. Each backup is a folder "tms-backup-2026-10-13-0300" holding tms.sqlite,
// images/ and backup.json. Kept: everything from the last day, the newest of each of the last 7
// days, 4 weeks and 12 months. Only folders TMS made itself
// (that name and a backup.json) are ever deleted.

// Where backups go when no folder is chosen: inside TMS's data folder (same drive as the data).
export const defaultBackupDir = path.join(dataDir, 'backups')
// Backups are made after this hour each night (server time).
export const BACKUP_HOUR = 3

const FOLDER_KEY = 'backup_folder'
const ERROR_KEY = 'backup_error'
// tms-backup-2026-10-13-0300, with seconds since restoring was added (tms-backup-2026-10-13-030012).
const NAME = /^tms-backup-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})?$/

export type BackupReason = 'nightly' | 'by hand' | 'before restore'

export interface BackupInfo {
  name: string
  time: number
  size: number
  reason: BackupReason | null
  // The database migrations it has, to tell whether this version of TMS can restore it.
  migrations: string[]
}

export interface BackupError {
  time: number
  message: string
}

// The chosen folder, or the default.
export async function backupFolder(db: Database): Promise<{ folder: string; chosen: boolean }> {
  let folder = (await db.find(settings, FOLDER_KEY))?.value
  return folder ? { folder, chosen: true } : { folder: defaultBackupDir, chosen: false }
}

// Saves the folder after checking it; null goes back to the default. Returns what's wrong, if anything.
export async function setBackupFolder(db: Database, folder: string | null): Promise<string | null> {
  if (folder === null) {
    await db.delete(settings, FOLDER_KEY)
    return null
  }
  let problem = checkFolder(folder)
  if (problem) return problem
  await db.query(settings).upsert({ key: FOLDER_KEY, value: path.resolve(folder) })
  return null
}

// Why backups can't go into this folder, or null when they can.
export function checkFolder(folder: string): string | null {
  if (!path.isAbsolute(folder)) return 'Type the full path, starting with /.'
  let stat: fs.Stats
  try {
    stat = fs.statSync(folder)
  } catch {
    return "TMS can't see this folder. If it exists, it has to be shared with TMS, like the media folders."
  }
  if (!stat.isDirectory()) return "That's a file, not a folder."
  let probe = path.join(folder, `.tms-write-test-${process.pid}`)
  try {
    fs.writeFileSync(probe, '')
    fs.rmSync(probe, { force: true })
  } catch {
    return "TMS can see this folder but can't write to it. It has to be shared with TMS so it can write there."
  }
  return null
}

function nameFor(time: Date): string {
  let pad = (n: number) => String(n).padStart(2, '0')
  return `tms-backup-${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())}-${pad(time.getHours())}${pad(time.getMinutes())}${pad(time.getSeconds())}`
}

function folderSize(dir: string): number {
  let total = 0
  for (let entry of fs.readdirSync(dir, { withFileTypes: true })) {
    let full = path.join(dir, entry.name)
    total += entry.isDirectory() ? folderSize(full) : fs.statSync(full).size
  }
  return total
}

// The backups TMS made in a folder, newest first. Anything else in the folder is left alone.
export function listBackups(folder: string): BackupInfo[] {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true })
  } catch {
    return []
  }
  let result: BackupInfo[] = []
  for (let entry of entries) {
    let match = entry.isDirectory() ? NAME.exec(entry.name) : null
    let dir = path.join(folder, entry.name)
    if (!match || !fs.existsSync(path.join(dir, 'backup.json'))) continue
    let [, year, month, day, hour, minute, second] = match.map((part) => Number(part ?? 0))
    let time = new Date(year, month - 1, day, hour, minute, second).getTime()
    let about: { reason?: BackupReason; migrations?: string[] } = {}
    try {
      about = JSON.parse(fs.readFileSync(path.join(dir, 'backup.json'), 'utf8'))
    } catch {}
    result.push({ name: entry.name, time, size: folderSize(dir), reason: about.reason ?? null, migrations: about.migrations ?? [] })
  }
  return result.sort((a, b) => b.time - a.time)
}

export async function lastBackupError(db: Database): Promise<BackupError | null> {
  let value = (await db.find(settings, ERROR_KEY))?.value
  try {
    return value ? (JSON.parse(value) as BackupError) : null
  } catch {
    return null
  }
}

let running: Promise<BackupInfo> | null = null

// Makes a backup now (also used by "Back up now"), then deletes old ones by the keep rules.
export function makeBackup(db: Database, reason: BackupReason): Promise<BackupInfo> {
  running ??= (async () => {
    let { folder } = await backupFolder(db)
    try {
      fs.mkdirSync(folder, { recursive: true })
      let problem = checkFolder(folder)
      if (problem) throw new Error(problem)
      let now = new Date()
      let name = nameFor(now)
      let final = path.join(folder, name)
      // Two in the same second: the one there already is just as new.
      if (!fs.existsSync(final)) {
        let tmp = path.join(folder, `.${name}.tmp`)
        fs.rmSync(tmp, { recursive: true, force: true })
        fs.mkdirSync(tmp)
        // A consistent copy of the database, even while TMS is writing to it.
        await db.exec(rawSql('vacuum into ?', [path.join(tmp, 'tms.sqlite')]))
        let images = path.join(dataDir, 'images')
        if (fs.existsSync(images)) fs.cpSync(images, path.join(tmp, 'images'), { recursive: true })
        // Game saves: small files per user and game.
        let saves = path.join(dataDir, 'game-saves')
        if (fs.existsSync(saves)) fs.cpSync(saves, path.join(tmp, 'game-saves'), { recursive: true })
        fs.writeFileSync(
          path.join(tmp, 'backup.json'),
          JSON.stringify({ version: 1, createdAt: now.getTime(), reason, migrations: await appliedMigrations(db) }, null, 2),
        )
        fs.renameSync(tmp, final)
      }
      pruneBackups(folder)
      await db.delete(settings, ERROR_KEY)
      return listBackups(folder).find((b) => b.name === name) ?? { name, time: now.getTime(), size: folderSize(final), reason, migrations: [] }
    } catch (error) {
      let message = error instanceof Error ? error.message : String(error)
      console.error('Backup failed:', message)
      await db.query(settings).upsert({ key: ERROR_KEY, value: JSON.stringify({ time: Date.now(), message } satisfies BackupError) })
      throw error
    }
  })().finally(() => {
    running = null
  })
  return running
}

async function appliedMigrations(db: Database): Promise<string[]> {
  let result = (await db.exec(rawSql('select id from data_table_migrations order by id'))) as unknown
  let rows = Array.isArray(result) ? result : (result as { rows?: unknown } | null)?.rows
  return Array.isArray(rows) ? rows.map((row) => String((row as { id: unknown }).id)) : []
}

// Why this version of TMS can't restore a backup, or null when it can: a backup from a newer
// version has database changes this one doesn't know.
export async function cantRestore(db: Database, backup: BackupInfo): Promise<string | null> {
  let known = new Set(await appliedMigrations(db))
  if (backup.migrations.length === 0) return "This backup doesn't say which version of TMS made it, so it can't be restored safely."
  if (backup.migrations.some((id) => !known.has(id))) return 'This backup was made by a newer version of TMS. Update TMS first, then restore it.'
  return null
}

// Puts a backup back: the database and the images. How things are now is backed up first, so the
// restore can be undone by restoring that one. The backup folder setting stays as it is now.
// Returns the backup made just before.
export async function restoreBackup(db: Database, name: string): Promise<BackupInfo> {
  let { folder } = await backupFolder(db)
  let backup = listBackups(folder).find((b) => b.name === name)
  if (!backup) throw new Error("That backup isn't in the backup folder any more.")
  let problem = await cantRestore(db, backup)
  if (problem) throw new Error(problem)
  let dir = path.join(folder, backup.name)

  let before = await makeBackup(db, 'before restore')
  let chosenFolder = (await db.find(settings, FOLDER_KEY))?.value ?? null
  stopForRestore()

  // The database: copied into the open one in a single step, so nothing writes in between
  // (SQLite's backup, the other way round).
  let source = new DatabaseSync(path.join(dir, 'tms.sqlite'), { readOnly: true })
  try {
    await copyDatabase(source, dbFile, { rate: 2 ** 31 - 1 })
  } finally {
    source.close()
  }
  // An older backup gets the database changes made since.
  await migrateDatabase()
  if (chosenFolder) await db.query(settings).upsert({ key: FOLDER_KEY, value: chosenFolder })
  else await db.delete(settings, FOLDER_KEY)
  await db.delete(settings, ERROR_KEY)
  // Work that was running when the backup was made starts again.
  await db.updateMany(mediaFiles, { process_status: 'queued' }, { where: { process_status: 'processing' } })
  await db.updateMany(smallVersions, { status: 'queued' }, { where: { status: 'processing' } })
  await db.updateMany(sdrVersions, { status: 'queued' }, { where: { status: 'processing' } })
  await db.updateMany(extraVersions, { status: 'queued' }, { where: { status: 'processing' } })
  await db.updateMany(podcastInfo, { download_status: 'queued' }, { where: { download_status: 'downloading' } })

  // The images: the backup's copy goes in place of today's (which are in the backup just made).
  let images = path.join(dataDir, 'images')
  let incoming = path.join(dataDir, '.images-restoring')
  let outgoing = path.join(dataDir, '.images-replaced')
  fs.rmSync(incoming, { recursive: true, force: true })
  fs.rmSync(outgoing, { recursive: true, force: true })
  if (fs.existsSync(path.join(dir, 'images'))) fs.cpSync(path.join(dir, 'images'), incoming, { recursive: true })
  else fs.mkdirSync(incoming)
  if (fs.existsSync(images)) fs.renameSync(images, outgoing)
  fs.renameSync(incoming, images)
  fs.rmSync(outgoing, { recursive: true, force: true })

  // Game saves, when the backup has them (older backups don't: then today's stay).
  if (fs.existsSync(path.join(dir, 'game-saves'))) {
    let saves = path.join(dataDir, 'game-saves')
    let oldSaves = path.join(dataDir, '.game-saves-replaced')
    fs.rmSync(oldSaves, { recursive: true, force: true })
    if (fs.existsSync(saves)) fs.renameSync(saves, oldSaves)
    fs.cpSync(path.join(dir, 'game-saves'), saves, { recursive: true })
    fs.rmSync(oldSaves, { recursive: true, force: true })
  }

  bump('queue')
  bump('downloads')
  return before
}

// Which backups to keep: everything from the last day, plus the newest of each of the last 7 days,
// 4 weeks and 12 months that have one.
export function backupsToKeep(backups: BackupInfo[], now = Date.now()): Set<string> {
  let keep = new Set(backups.filter((b) => now - b.time < 24 * 3600_000).map((b) => b.name))
  let newestPer = (key: (d: Date) => string, count: number) => {
    let seen = new Set<string>()
    for (let backup of [...backups].sort((a, b) => b.time - a.time)) {
      let k = key(new Date(backup.time))
      if (seen.has(k)) continue
      seen.add(k)
      if (seen.size > count) break
      keep.add(backup.name)
    }
  }
  newestPer((d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`, 7)
  newestPer((d) => {
    // The Monday that starts the week.
    let monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7))
    return `${monday.getFullYear()}-${monday.getMonth()}-${monday.getDate()}`
  }, 4)
  newestPer((d) => `${d.getFullYear()}-${d.getMonth()}`, 12)
  return keep
}

function pruneBackups(folder: string) {
  let backups = listBackups(folder)
  let keep = backupsToKeep(backups)
  for (let backup of backups) {
    if (!keep.has(backup.name)) fs.rmSync(path.join(folder, backup.name), { recursive: true, force: true })
  }
  // Leftovers from a backup cut off by a restart.
  for (let entry of fs.readdirSync(folder)) {
    if (/^\.tms-backup-.*\.tmp$/.test(entry)) fs.rmSync(path.join(folder, entry), { recursive: true, force: true })
  }
}

// The last time a nightly backup was due: today at BACKUP_HOUR, or yesterday's before that.
export function lastDue(now = new Date()): number {
  let due = new Date(now.getFullYear(), now.getMonth(), now.getDate(), BACKUP_HOUR)
  if (due.getTime() > now.getTime()) due.setDate(due.getDate() - 1)
  return due.getTime()
}

// Checks every 10 minutes: when no backup was made since it was last due (the server was off at
// night, or the folder is new), it makes one. After a failure it waits an hour before trying again.
export function startBackupWorker(db: Database) {
  let check = async () => {
    let { folder } = await backupFolder(db)
    let newest = listBackups(folder)[0]
    let error = await lastBackupError(db)
    if (newest && newest.time >= lastDue()) return
    if (error && Date.now() - error.time < 3600_000) return
    await makeBackup(db, 'nightly').catch(() => {})
  }
  setTimeout(() => void check(), 60_000)
  setInterval(() => void check(), 10 * 60_000)
}
