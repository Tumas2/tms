import type { Database } from 'remix/data-table'

import { sections } from '../data/browse.ts'
import { gameLibraries, libraries, libraryTypes, musicLibraries } from '../data/tables.ts'
import type { LibraryType } from '../data/tables.ts'
import { ulid } from '../data/ulid.ts'
import { checkFolder } from './folders.ts'
import { startMusicScan } from './music-scan.ts'

// Adding a library (Manage › Libraries, and setup's media step).

export type AddableType = LibraryType | 'games' | 'music'

// Every folder in use, of either kind (folders can't be inside each other).
export async function allFolders(db: Database): Promise<{ id: string; root_path: string }[]> {
  return [...(await db.findMany(libraries)), ...(await db.findMany(gameLibraries)), ...(await db.findMany(musicLibraries))]
}

// Null when added, else what's wrong (the folder's check).
export async function addLibrary(db: Database, type: string, input: string): Promise<string | null> {
  if (!libraryTypes.includes(type as LibraryType) && type !== 'games' && type !== 'music') return 'Choose a type.'
  let check = await checkFolder(input, await allFolders(db))
  if (!check.ok) return check.error
  if (type === 'games') {
    await db.create(gameLibraries, { id: ulid(), root_path: check.path, created_at: Date.now() })
  } else if (type === 'music') {
    // Its songs show up by themselves: the first scan starts right away.
    let library = { id: ulid(), root_path: check.path, created_at: Date.now() }
    await db.create(musicLibraries, library)
    startMusicScan(db, library)
  } else {
    await db.create(libraries, {
      id: ulid(),
      // The name column is kept for possible custom names later; it's just the type.
      name: sections[type as LibraryType].label,
      type: type as LibraryType,
      root_path: check.path,
      created_at: Date.now(),
      deletable: false,
    })
  }
  return null
}
