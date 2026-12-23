import * as fs from 'node:fs'
import * as path from 'node:path'
import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import type { ExportRows } from '../data/export-rows.ts'
import { removeGameFiles } from '../data/remove.ts'
import { gameFiles, gameFolders, gameLibraries, games, images } from '../data/tables.ts'
import type { Game, GameFile, GameFolder, GameLibrary } from '../data/tables.ts'
import { ulid } from '../data/ulid.ts'
import { cueFiles } from './zip.ts'

// Games in an export (export.ts) and an import (import.ts): every version of a game with its info and pictures. They lie
// in the export's Games folder as in a games folder, one folder per console, so they can be kept on the drive too. Saved
// games, Switch keys and BIOS files don't go along.

export const GAMES_FOLDER = 'Games'

type Row = Record<string, unknown>

function sizeOf(file: string): number {
  try {
    return fs.statSync(file).size
  } catch {
    return 0
  }
}

function listFiles(dir: string, under = ''): string[] {
  let out: string[] = []
  for (let entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) out.push(...listFiles(path.join(dir, entry.name), path.join(under, entry.name)))
    else if (entry.isFile() && !entry.name.endsWith('.part')) out.push(path.join(under, entry.name))
  }
  return out
}

// Everything on disk that belongs to one version, by its path in the games folder: the file, or for a release its whole
// folder; with a .cue or .gdi its tracks, with a .m3u its discs, with a split RAR its other parts.
export async function filesOfVersion(root: string, file: Pick<GameFile, 'relative_path' | 'kind'>): Promise<string[]> {
  let full = path.join(root, file.relative_path)
  let stats = fs.statSync(full, { throwIfNoEntry: false })
  if (!stats) return []
  if (stats.isDirectory()) return listFiles(full).map((name) => path.join(file.relative_path, name))
  let dir = path.dirname(full)
  let found = new Set([full])
  let add = async (disc: string) => {
    if (!fs.existsSync(disc)) return
    found.add(disc)
    if (/\.cue$/i.test(disc)) for (let track of await cueFiles(disc)) found.add(track)
    if (/\.gdi$/i.test(disc)) {
      for (let match of fs.readFileSync(disc, 'utf8').matchAll(/^\s*\d+\s+\d+\s+\d+\s+\d+\s+(?:"([^"]+)"|(\S+))/gm)) {
        let track = path.join(dir, path.basename(match[1] ?? match[2]))
        if (fs.existsSync(track)) found.add(track)
      }
    }
  }
  if (/\.m3u$/i.test(full)) {
    for (let line of fs.readFileSync(full, 'utf8').split(/\r?\n/)) {
      let disc = path.resolve(dir, line.trim())
      if (line.trim() && !line.startsWith('#') && disc.startsWith(dir + path.sep)) await add(disc)
    }
  } else await add(full)
  if (/\.rar$/i.test(full)) {
    let stem = path.basename(full).replace(/(\.part\d+)?\.rar$/i, '').toLowerCase()
    for (let name of fs.readdirSync(dir)) {
      if (/(\.part\d+\.rar|\.r\d\d)$/i.test(name) && name.replace(/(\.part\d+\.rar|\.r\d\d)$/i, '').toLowerCase() === stem) found.add(path.join(dir, name))
    }
  }
  return [...found].map((name) => path.relative(root, name))
}

export interface GameSize {
  game: Game
  bytes: number
}

async function versionsOf(db: Database, gameIds?: string[]): Promise<{ file: GameFile; root: string }[]> {
  let roots = new Map((await db.findMany(gameLibraries)).map((library) => [library.id, library.root_path]))
  let files = gameIds ? (gameIds.length ? await db.findMany(gameFiles, { where: inList(gameFiles.game_id, gameIds) }) : []) : await db.findMany(gameFiles)
  return files.filter((file) => file.status === 'ok' && roots.has(file.library_id)).map((file) => ({ file, root: roots.get(file.library_id)! }))
}

// The games that can be exported, with what each takes.
export async function gameSizes(db: Database, gameIds?: string[]): Promise<GameSize[]> {
  let bytes = new Map<string, number>()
  for (let { file, root } of await versionsOf(db, gameIds)) {
    // Only versions of several files need a look at the disk.
    let several = /\.(cue|gdi|m3u|rar)$/i.test(file.relative_path)
    let size = several ? (await filesOfVersion(root, file).catch(() => [])).reduce((sum, name) => sum + sizeOf(path.join(root, name)), 0) : Number(file.size ?? 0)
    bytes.set(file.game_id, (bytes.get(file.game_id) ?? 0) + size)
  }
  return (await db.findMany(games)).filter((game) => bytes.has(game.id)).map((game) => ({ game, bytes: bytes.get(game.id)! }))
}

// What a game brings: [from, to inside the export's folder].
export async function gameCopies(db: Database, gameId: string): Promise<[string, string][]> {
  let copies = new Map<string, string>()
  for (let { file, root } of await versionsOf(db, [gameId])) {
    for (let name of await filesOfVersion(root, file)) copies.set(path.join(GAMES_FOLDER, name), path.join(root, name))
  }
  return [...copies].map(([to, from]) => [from, to])
}

// The rows that describe games, for the export's list.
export async function gameRows(db: Database, gameIds: string[]): Promise<ExportRows> {
  if (gameIds.length === 0) return {}
  let versions = (await versionsOf(db, gameIds)).map(({ file }) => file)
  let used = new Set(versions.map((file) => `${file.library_id}/${file.relative_path.split('/')[0]}`))
  return {
    game: await db.findMany(games, { where: inList(games.id, gameIds) }),
    game_file: versions,
    game_folder: (await db.findMany(gameFolders)).filter((folder) => used.has(`${folder.library_id}/${folder.relative_path}`)),
    image: await db.findMany(images, { where: inList(images.game_id, gameIds) }),
  }
}

// Which of these games are here already: the same one, or one with the same name on the same console.
export async function gamesHere(db: Database, rows: Row[]): Promise<Set<string>> {
  if (rows.length === 0) return new Set()
  let mine = await db.findMany(games)
  let ids = new Set(mine.map((game) => game.id))
  let names = new Set(mine.filter((game) => game.scan_key).map((game) => `${game.console}|${game.scan_key}`))
  return new Set(rows.filter((row) => ids.has(String(row.id)) || names.has(`${row.console}|${row.scan_key}`)).map((row) => String(row.id)))
}

// The games folder an export's Games becomes when it's kept on the drive.
export async function driveGames(db: Database, root: string): Promise<GameLibrary> {
  let existing = await db.findOne(gameLibraries, { where: { root_path: root } })
  if (existing) return existing
  let library = { id: ulid(), root_path: root, created_at: Date.now() }
  await db.create(gameLibraries, library)
  return library
}

export interface GamePlan {
  game: Row
  library: GameLibrary
  // The console's folder in the games folder (made if it isn't there), and its files: [from, to].
  consoleFolder: string
  copies: [string, string][]
  versions: { row: Row; relativePath: string }[]
}

// Where a game goes: into the folder that has its console already, or else one named as in the export.
export async function planGame(db: Database, source: string, rows: ExportRows, game: Row, library: GameLibrary, planned: GamePlan[]): Promise<GamePlan> {
  let versions = (rows.game_file ?? []).filter((file) => file.game_id === game.id)
  let theirs = String(versions[0]?.relative_path ?? game.console).split('/')[0]
  let folders: Pick<GameFolder, 'relative_path' | 'console'>[] = [
    ...(await db.findMany(gameFolders, { where: { library_id: library.id } })),
    ...planned.filter((plan) => plan.library.id === library.id).map((plan) => ({ relative_path: plan.consoleFolder, console: String(plan.game.console) })),
  ]
  let inPlace = path.resolve(library.root_path) === path.resolve(source)
  let consoleFolder = theirs
  if (!inPlace) {
    let same = folders.find((folder) => folder.console === game.console)?.relative_path
    let free = (name: string) => !folders.some((folder) => folder.relative_path === name)
    consoleFolder = same ?? (free(theirs) ? theirs : [String(game.console), `${game.console} games`].find(free) ?? ulid())
  }
  let inside = (relative: string) => relative.split('/').slice(1).join('/')
  let from: string[] = []
  for (let version of versions) from.push(...(await filesOfVersion(source, version as unknown as GameFile)))
  // Something else has one of its names here: the game gets a folder of its own, so nothing is overwritten.
  let taken = !inPlace && from.some((name) => {
    let there = path.join(library.root_path, consoleFolder, inside(name))
    return fs.existsSync(there) && sizeOf(there) !== sizeOf(path.join(source, name))
  })
  let own = taken ? `${String(game.title).replace(/[/\\:*?"<>|]/g, '-').replace(/^\.+/, '')} ${String(game.id).slice(-6)}` : ''
  let place = (relative: string) => (inPlace ? relative : path.join(consoleFolder, own, inside(relative)))
  return {
    game,
    library,
    consoleFolder,
    copies: inPlace ? [] : [...new Set(from)].map((name) => [path.join(source, name), path.join(library.root_path, place(name))]),
    versions: versions.map((row) => ({ row, relativePath: place(String(row.relative_path)) })),
  }
}

// Adds a game once its files are in place, with its pictures.
export async function addGame(db: Database, plan: GamePlan, rows: ExportRows, addImage: (image: Row) => Promise<void>) {
  let { game, library } = plan
  // Its console's folder first: a folder without one isn't looked at.
  for (let name of new Set(plan.versions.map((version) => version.relativePath.split('/')[0]))) {
    if (await db.findOne(gameFolders, { where: { library_id: library.id, relative_path: name } })) continue
    await db.create(gameFolders, { id: ulid(), library_id: library.id, relative_path: name, console: String(game.console), created_at: Date.now() })
  }
  // A scan may have found the files before this: its rows make room.
  let paths = new Set(plan.versions.map((version) => version.relativePath))
  let scanned = (await db.findMany(gameFiles, { where: { library_id: library.id } })).filter((file) => paths.has(file.relative_path))
  if (scanned.length > 0) await removeGameFiles(db, scanned)
  await db.transaction(async (tx) => {
    await tx.create(games, game as unknown as Game)
    for (let { row, relativePath } of plan.versions) {
      let there = fs.existsSync(path.join(library.root_path, relativePath))
      await tx.create(gameFiles, { ...(row as unknown as GameFile), library_id: library.id, relative_path: relativePath, status: there ? 'ok' : 'missing' })
    }
  })
  for (let image of (rows.image ?? []).filter((row) => row.game_id === game.id)) await addImage(image)
}
