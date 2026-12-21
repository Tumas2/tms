import * as fs from 'node:fs'
import * as path from 'node:path'
import type { Database } from 'remix/data-table'

import { listImages } from './images.ts'
import { deleteImage } from '../media/images.ts'
import { isPreparedDir } from '../media/prepared-place.ts'
import { bump } from '../media/versions.ts'
import { collections, gameFiles, gameLibraries, games, itemInCollection, mediaFiles, mediaItems } from './tables.ts'
import type { GameFile } from './tables.ts'

// Removes an item from the app: its database entries (files, tracks, progress, places in shows,
// channels and playlists), its converted copies and its images. Original media files are never touched.
export async function removeItem(db: Database, itemId: string) {
  let files = await db.findMany(mediaFiles, { where: { item_id: itemId } })
  for (let file of files) {
    let dir = file.output_dir ? path.resolve(file.output_dir) : null
    if (dir && isPreparedDir(dir)) fs.rmSync(dir, { recursive: true, force: true })
  }
  for (let image of await listImages(db, { itemId })) await deleteImage(db, image)
  // Everything else hangs off the item and is removed with it.
  await db.delete(mediaItems, itemId)
  bump('queue')
}

// Removes a YouTube channel with its imported videos (as removeItem), its playlists and picture.
// Videos still waiting in New files stay there. Original media files are never touched.
export async function removeChannel(db: Database, channelId: string) {
  for (let link of await db.findMany(itemInCollection, { where: { collection_id: channelId } })) {
    let item = await db.find(mediaItems, link.item_id)
    if (item?.reviewed) await removeItem(db, item.id)
  }
  for (let image of await listImages(db, { collectionId: channelId })) await deleteImage(db, image)
  // Playlists, links and the rest hang off the channel and go with it.
  await db.delete(collections, channelId)
  bump('queue')
}

// Removes a games folder from TMS: its files, and the games that have no files left elsewhere (with
// their pictures). The files on disk are never touched. Saves stay in game-saves/, unused.
export async function removeGameLibrary(db: Database, libraryId: string): Promise<number> {
  let files = await db.findMany(gameFiles, { where: { library_id: libraryId } })
  // The folder's files go with it.
  await db.delete(gameLibraries, libraryId)
  return removeEmptyGames(db, new Set(files.map((file) => file.game_id)))
}

// Removes game files from TMS (a folder whose console changed), as removeGameLibrary.
export async function removeGameFiles(db: Database, files: GameFile[]): Promise<number> {
  for (let file of files) await db.delete(gameFiles, file.id)
  return removeEmptyGames(db, new Set(files.map((file) => file.game_id)))
}

async function removeEmptyGames(db: Database, gameIds: Set<string>): Promise<number> {
  let removed = 0
  for (let gameId of gameIds) {
    if ((await db.query(gameFiles).where({ game_id: gameId }).count()) > 0) continue
    for (let image of await listImages(db, { gameId })) await deleteImage(db, image)
    await db.delete(games, gameId)
    removed++
  }
  return removed
}
