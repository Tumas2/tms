import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { Database } from 'remix/data-table'

import { consoleById, isGameFile } from '../data/consoles.ts'
import type { Console } from '../data/consoles.ts'
import { gameFiles, gameFolders, games } from '../data/tables.ts'
import type { GameFile, GameFileKind, GameLibrary } from '../data/tables.ts'
import { removeGameFiles } from '../data/remove.ts'
import { ulid } from '../data/ulid.ts'
import { wakeGameLookup } from './game-lookup.ts'
import { releaseName, romName } from './game-names.ts'
import { beginScanStatus, endScanStatus } from './scan.ts'
import type { ScanStatus } from './scan.ts'

// Scanning a games folder. Only its folders with a console (game_folder, picked in
// Manage) are scanned, and everything in one is for that console. Games arrive by themselves:
// - ROMs by their console's extensions, packed ones (zip, 7z, RAR) and, for disc consoles, disc
//   images; regions of a game become one game ("USA", "Europe"…), and a hack joins the game its
//   name starts with.
// - PC and Switch: a folder of a release (RAR parts, an installer, a disc image) is one game.
//   Update folders join their game.
// Like other scans: files that are gone are marked missing (unless nothing at all is found).

interface Found {
  relativePath: string
  kind: GameFileKind
  console: string
  title: string
  key: string
  label: string | null
  hack: boolean
  size: number
}

// Files that make a folder a release (one game), rather than a folder of ROMs.
const RELEASE_FILES = /\.(rar|r\d\d|sfv|nfo|exe|iso|bin|7z)$/i

export function startGameScan(db: Database, library: GameLibrary) {
  let status = beginScanStatus(library.id)
  if (!status) return
  scanGames(db, library, status)
    .catch((error) => {
      console.error(`Scan of ${library.root_path} failed:`, error)
      status.failed.push(String(error))
    })
    .finally(() => {
      endScanStatus(status)
      // New games get their info and cover from IGDB (when its keys are set).
      if (status.added > 0) wakeGameLookup()
    })
}

async function scanGames(db: Database, library: GameLibrary, status: ScanStatus) {
  let found: Found[] = []
  let folders = await db.findMany(gameFolders, { where: { library_id: library.id } })
  if (folders.length === 0) status.failed.push('No folder has a console yet: choose one for each folder first.')
  for (let folder of folders) await walk(library.root_path, folder.relative_path, consoleById(folder.console), true, found, status)
  status.found = found.length

  let known = await db.findMany(gameFiles, { where: { library_id: library.id } })
  // Files outside the console folders (the folder's console was taken away, or an older scan) leave TMS.
  let inFolder = (file: GameFile) => folders.some((folder) => file.relative_path.startsWith(`${folder.relative_path}/`))
  let outside = known.filter((file) => !inFolder(file))
  if (outside.length > 0) await removeGameFiles(db, outside)
  known = known.filter(inFolder)
  let byPath = new Map(known.map((file) => [file.relative_path, file]))
  let onDisk = new Set(found.map((file) => file.relativePath))
  if (found.length > 0) {
    for (let file of known) {
      let next: GameFile['status'] = onDisk.has(file.relative_path) ? 'ok' : 'missing'
      if (next === file.status) continue
      await db.update(gameFiles, file.id, { status: next })
      if (next === 'missing') status.missing++
      else status.returned++
    }
  } else if (known.length > 0) {
    status.failed.push('No games found in the folder, so nothing was marked missing. Is the drive connected?')
  }

  // New files: games first (so updates and hacks find their game), then the rest.
  let todo = found.filter((file) => !byPath.has(file.relativePath))
  todo.sort((a, b) => Number(a.kind === 'update' || a.hack) - Number(b.kind === 'update' || b.hack))
  for (let file of todo) {
    try {
      let gameId = await gameFor(db, file)
      let row: GameFile = {
        id: ulid(),
        game_id: gameId,
        library_id: library.id,
        relative_path: file.relativePath,
        kind: file.kind,
        label: file.label,
        size: file.size,
        status: 'ok',
        created_at: Date.now(),
      }
      await db.create(gameFiles, row)
      status.added++
    } catch (error) {
      status.failed.push(`${file.relativePath}: ${(error as Error).message}`)
    }
  }
}

// The game a new file belongs to: one with the same key on the same console, or for a hack or an
// update, the one its name starts with; else a new game.
async function gameFor(db: Database, file: Found): Promise<string> {
  let same = await db.findOne(games, { where: { console: file.console, scan_key: file.key } })
  if (same) return same.id
  if (file.hack || file.kind === 'update') {
    let candidates = (await db.findMany(games, { where: { console: file.console } }))
      .filter((game) => game.scan_key.length >= 4 && file.key.startsWith(game.scan_key))
      .sort((a, b) => b.scan_key.length - a.scan_key.length)
    if (candidates[0]) return candidates[0].id
  }
  let id = ulid()
  let now = Date.now()
  await db.create(games, {
    id,
    title: file.title,
    console: file.console,
    year: null,
    description: null,
    genres: null,
    igdb_id: null,
    online_checked_at: null,
    scan_key: file.key,
    other_names: null,
    created_at: now,
    updated_at: now,
  })
  return id
}

// One folder of a console's games (and the folders inside it).
async function walk(root: string, relative: string, console: Console, top: boolean, found: Found[], status: ScanStatus) {
  let dir = path.join(root, relative)
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch (error) {
    status.failed.push(`${relative}: ${(error as Error).message}`)
    return
  }
  let names = entries.filter((entry) => entry.isFile() && !entry.name.startsWith('.')).map((entry) => entry.name)
  let roms: Found[] = []
  for (let name of names) {
    if (!isGameFile(console, name, names)) continue
    roms.push(await romFile(root, path.join(relative, name), console))
  }
  // PC and Switch: a folder inside (not the console's own) with a release's files and no ROMs is one game.
  if (!console.rom && !top && roms.length === 0 && names.some((name) => RELEASE_FILES.test(name))) {
    found.push(await releaseFolder(root, relative, names, console))
    return
  }
  found.push(...roms)
  for (let entry of entries) {
    if (entry.isDirectory() && !entry.name.startsWith('.')) await walk(root, path.join(relative, entry.name), console, false, found, status)
  }
}

async function romFile(root: string, relative: string, console: Console): Promise<Found> {
  let full = path.join(root, relative)
  let name = romName(path.basename(relative))
  let size = (await fs.stat(full).catch(() => null))?.size ?? null
  return { relativePath: relative, kind: 'rom', console: console.id, title: name.title, key: name.key, label: name.label, hack: name.hack, size: size ?? 0 }
}

async function releaseFolder(root: string, relative: string, names: string[], console: Console): Promise<Found> {
  let name = releaseName(path.basename(relative))
  let kind: GameFileKind = name.update ? 'update' : names.some((file) => /\.iso$/i.test(file)) ? 'disc' : names.some((file) => /\.exe$/i.test(file)) ? 'installer' : 'release'
  return {
    relativePath: relative,
    kind,
    console: console.id,
    title: name.title,
    key: name.key,
    label: name.label,
    hack: false,
    size: await folderSize(path.join(root, relative)),
  }
}

async function folderSize(dir: string): Promise<number> {
  let total = 0
  for (let entry of await fs.readdir(dir, { withFileTypes: true, recursive: true }).catch(() => [])) {
    if (entry.isFile()) total += (await fs.stat(path.join(entry.parentPath, entry.name)).catch(() => null))?.size ?? 0
  }
  return total
}
