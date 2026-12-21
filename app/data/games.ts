import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { consoleById } from './consoles.ts'
import { gameFiles, gameLibraries, games, images } from './tables.ts'
import type { Game, GameFile, GameLibrary, Image } from './tables.ts'

// Games for the Games section and a game's page.

export interface GameCard {
  game: Game
  coverId: string | null
  // The game's files are all missing (not found in the last scan).
  missing: boolean
}

export async function listGameCards(db: Database): Promise<GameCard[]> {
  let all = await db.findMany(games)
  if (all.length === 0) return []
  let covers = await db.findMany(images, { where: { kind: 'cover' } })
  let coverByGame = new Map(covers.filter((image) => image.game_id).map((image) => [image.game_id!, image.id]))
  let files = await db.findMany(gameFiles)
  let okGames = new Set(files.filter((file) => file.status === 'ok').map((file) => file.game_id))
  let withFiles = new Set(files.map((file) => file.game_id))
  return all
    .filter((game) => withFiles.has(game.id))
    .map((game) => ({ game, coverId: coverByGame.get(game.id) ?? null, missing: !okGames.has(game.id) }))
}

// How many games each console has, in the order of the console list.
export function consoleCounts(cards: GameCard[]): { id: string; count: number }[] {
  let counts = new Map<string, number>()
  for (let card of cards) counts.set(card.game.console, (counts.get(card.game.console) ?? 0) + 1)
  return [...counts]
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => consoleById(a.id).name.localeCompare(consoleById(b.id).name))
}

export interface GameData {
  game: Game
  files: GameFile[]
  libraries: GameLibrary[]
  images: Image[]
}

export async function loadGame(db: Database, gameId: string): Promise<GameData | null> {
  let game = await db.find(games, gameId)
  if (!game) return null
  let files = await db.findMany(gameFiles, { where: { game_id: game.id }, orderBy: ['relative_path', 'asc'] })
  let libraryIds = [...new Set(files.map((file) => file.library_id))]
  return {
    game,
    files,
    libraries: libraryIds.length ? await db.findMany(gameLibraries, { where: inList(gameLibraries.id, libraryIds) }) : [],
    images: await db.findMany(images, { where: { game_id: game.id } }),
  }
}

// The other names a game is known by (from IGDB), for "Also known as" and search.
export function otherNames(game: Game): string[] {
  return (game.other_names ?? '').split('\n').filter(Boolean)
}

// What a file is, for the game's page.
export function gameFileKindLabel(file: GameFile, consoleId?: string): string {
  // A Switch game's own file, by its type (it isn't a ROM); a packed release folder, as packed.
  let extension = file.relative_path.match(/\.(xci|nsp)$/i)?.[1]
  if (file.kind === 'rom' && extension) return `Game file (.${extension.toLowerCase()})`
  if (file.kind === 'release' && consoleId === 'switch') return 'Packed'
  return { rom: 'ROM', release: 'The game', update: 'Update', installer: 'Installer', disc: 'Disc image' }[file.kind]
}

// Where a file's in-game save is kept: the discs of a game on several discs share
// one memory card, like a real console (Disc 1's file stands for them all); quick saves stay per disc.
export function saveFileId(file: GameFile, files: GameFile[]): string {
  let label = file.label ?? ''
  if (!/\bDisc \d+\b/.test(label)) return file.id
  let first = label.replace(/\bDisc \d+\b/, 'Disc 1')
  return files.find((f) => f.game_id === file.game_id && f.kind === file.kind && f.label === first)?.id ?? file.id
}

// The title for a version on its own (the phone's Games list, the in-game menu): "Final Fantasy IX ·
// Disc 2" for a disc, else the game's title.
export function versionTitle(title: string, file: GameFile): string {
  let disc = (file.label ?? '').match(/\bDisc \d+\b/)?.[0]
  return disc ? `${title} · ${disc}` : title
}

// The version Play starts: a found ROM, preferring English releases over Japanese ones, and the
// game over hacks, demos and unlicensed copies.
export function defaultRomFile(files: GameFile[]): GameFile | null {
  let roms = files.filter((file) => file.kind === 'rom' && file.status === 'ok')
  let score = (file: GameFile) => {
    let label = file.label ?? ''
    let points = 0
    if (/USA|World|Europe|English/.test(label)) points += 4
    if (/Japan/.test(label) && !/English/.test(label)) points -= 2
    if (/Hack|Demo|Unlicensed/.test(label)) points -= 6
    return points
  }
  return [...roms].sort((a, b) => score(b) - score(a))[0] ?? null
}
