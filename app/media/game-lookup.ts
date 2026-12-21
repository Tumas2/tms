import { isNull } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import * as path from 'node:path'

import { consoleById } from '../data/consoles.ts'
import { defaultRomFile } from '../data/games.ts'
import { gameFiles, games } from '../data/tables.ts'
import type { Game } from '../data/tables.ts'
import { releaseName, romName } from './game-names.ts'
import { distinctNames, downloadIgdbImage, findGame, getGame, igdbSettings, nameForCopy } from './igdb.ts'
import type { IgdbGame } from './igdb.ts'
import { saveImage, UserError } from './images.ts'

// Looking new games up on IGDB by themselves: the title, year, description,
// genres, cover and a wide picture, and its other names. The title stays the name of the user's own
// copy where IGDB knows it by that name (nameForCopy). Each game is asked about once
// (online_checked_at), found or not; games found before other names were kept are asked again once
// for them (other_names null). Runs a minute after start, then every 10 minutes, and right away after a scan or when the
// keys are saved.

const INTERVAL = 10 * 60_000
const PER_RUN = 40

let database: Database | null = null
let running = false
let again = false

export function startGameLookupWorker(db: Database) {
  database = db
  setTimeout(() => wakeGameLookup(), 60_000)
  setInterval(() => wakeGameLookup(), INTERVAL).unref()
}

export function wakeGameLookup() {
  if (!database) return
  if (running) {
    again = true
    return
  }
  running = true
  let db = database
  void (async () => {
    try {
      do {
        again = false
        if (await lookUpGames(db)) again = true
      } while (again)
    } catch (error) {
      console.error('Looking up games on IGDB failed:', error)
    } finally {
      running = false
    }
  })()
}

// One run. True when there may be more to do.
async function lookUpGames(db: Database): Promise<boolean> {
  let saved = await igdbSettings(db)
  if (!saved.clientId || !saved.hasSecret) return false
  let waiting = await db.findMany(games, { where: isNull(games.online_checked_at), orderBy: ['created_at', 'asc'], limit: PER_RUN })
  if (waiting.length === 0) return await addOtherNames(db)
  for (let game of waiting) {
    try {
      await lookUpGame(db, game)
    } catch (error) {
      // Unreachable, slowed down or a wrong key: next time.
      if (error instanceof UserError) {
        console.error(`IGDB (${game.title}): ${error.message}`)
        return false
      }
      throw error
    }
  }
  return waiting.length === PER_RUN
}

export async function lookUpGame(db: Database, game: Game) {
  let found = await findGame(db, game.title, consoleById(game.console).igdb)
  if (!found) {
    await db.update(games, game.id, { online_checked_at: Date.now() })
    return
  }
  await fillGame(db, game.id, found)
}

// Games found on IGDB before their other names were kept: asked again, once, for the names (and the
// title for the user's copy). No pictures. True when there may be more to do.
async function addOtherNames(db: Database): Promise<boolean> {
  let waiting = (await db.findMany(games, { where: isNull(games.other_names), orderBy: ['created_at', 'asc'] }))
    .filter((game) => game.igdb_id !== null)
    .slice(0, PER_RUN)
  for (let game of waiting) {
    try {
      let found = await getGame(db, game.igdb_id!)
      if (found) await fillGame(db, game.id, found, { pictures: false })
      else await db.update(games, game.id, { other_names: '' })
    } catch (error) {
      if (error instanceof UserError) {
        console.error(`IGDB names (${game.title}): ${error.message}`)
        return false
      }
      throw error
    }
  }
  return waiting.length === PER_RUN
}

// The name of the user's copy of a game: its file's or folder's name, tidied as by the scan.
export async function copyTitle(db: Database, game: Game): Promise<string> {
  let files = await db.findMany(gameFiles, { where: { game_id: game.id } })
  let file = defaultRomFile(files) ?? files.find((f) => f.kind !== 'update') ?? files[0]
  if (!file) return game.title
  let name = path.basename(file.relative_path)
  return file.kind === 'rom' ? romName(name).title : releaseName(name).title
}

// Fills a game in from IGDB: by itself (above) or the user's choice in Find online. Returns what went
// wrong with the pictures, if anything.
export async function fillGame(db: Database, gameId: string, found: IgdbGame, options: { pictures?: boolean } = {}): Promise<string | null> {
  let game = await db.find(games, gameId)
  if (!game) return null
  let title = nameForCopy(await copyTitle(db, game), found)
  let now = Date.now()
  await db.update(games, gameId, {
    title,
    other_names: distinctNames([found.name, ...found.otherNames], [title]).join('\n'),
    year: found.year,
    description: found.summary,
    genres: found.genres.length ? found.genres.join(', ') : null,
    igdb_id: found.id,
    online_checked_at: now,
    updated_at: now,
  })
  // Pictures last: a game is still filled in when a picture fails.
  if (options.pictures === false) return null
  try {
    if (found.cover) await saveImage(db, { gameId }, 'cover', await downloadIgdbImage(found.cover, 'cover_big_2x'))
    if (found.banner) await saveImage(db, { gameId }, 'banner', await downloadIgdbImage(found.banner, '1080p'))
    return null
  } catch (error) {
    console.error(`IGDB pictures (${found.name}): ${(error as Error).message}`)
    return (error as Error).message
  }
}
