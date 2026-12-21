import * as fs from 'node:fs'
import * as path from 'node:path'
import * as assert from 'remix/assert'
import { before, describe, it } from 'remix/test'

import { dataDir, db, migrateDatabase } from '../data/db.ts'
import { gameFiles, gameFolders, gameLibraries, games } from '../data/tables.ts'
import type { GameLibrary } from '../data/tables.ts'
import { startGameScan } from './game-scan.ts'
import { getScanStatus } from './scan.ts'

// Scanning a games folder: only folders with a console, each file read as a game of
// that console; regions and discs of a game become one game with several files.

const root = path.join(dataDir, 'games')
const put = (name: string) => {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
  fs.writeFileSync(path.join(root, name), 'x')
}

async function scan(library: GameLibrary) {
  startGameScan(db, library)
  for (let i = 0; i < 200 && getScanStatus(library.id)?.running; i++) await new Promise((resolve) => setTimeout(resolve, 10))
  return getScanStatus(library.id)!
}

async function shelf() {
  let all = await db.findMany(games)
  let files = await db.findMany(gameFiles)
  return all
    .map((game) => ({
      title: game.title,
      console: game.console,
      files: files.filter((f) => f.game_id === game.id).map((f) => `${f.relative_path}${f.status === 'missing' ? ' (missing)' : ''}`).sort(),
    }))
    .sort((a, b) => a.title.localeCompare(b.title))
}

describe('game scan', () => {
  let library: GameLibrary
  before(async () => {
    await migrateDatabase()
    put('ps1/Crash Bash (USA).cue')
    put('ps1/Crash Bash (USA).bin')
    put('ps1/Final Fantasy IX (USA) (Disc 1) (v1.1).7z')
    put('ps1/Final Fantasy IX (USA) (Disc 2) (v1.1).7z')
    put('gba/Golden Sun (USA).gba')
    put('gba/Golden Sun (Europe) (En,Fr,De,Es,It).zip')
    put('gba/readme.txt')
    put('nds/Pokemon Black (USA).nds')
    put('Loose Game (USA).gba')
    library = { id: 'glib', root_path: root, created_at: Date.now() }
    await db.create(gameLibraries, library)
    for (let [folder, console] of [['ps1', 'ps1'], ['gba', 'gba']]) {
      await db.create(gameFolders, { id: `gf-${folder}`, library_id: library.id, relative_path: folder, console, created_at: Date.now() })
    }
  })

  it('finds games only in folders with a console; regions and discs join one game', async () => {
    let status = await scan(library)
    assert.deepEqual(status.failed, [])
    assert.deepEqual(await shelf(), [
      { title: 'Crash Bash', console: 'ps1', files: ['ps1/Crash Bash (USA).cue'] },
      { title: 'Final Fantasy IX', console: 'ps1', files: ['ps1/Final Fantasy IX (USA) (Disc 1) (v1.1).7z', 'ps1/Final Fantasy IX (USA) (Disc 2) (v1.1).7z'] },
      { title: 'Golden Sun', console: 'gba', files: ['gba/Golden Sun (Europe) (En,Fr,De,Es,It).zip', 'gba/Golden Sun (USA).gba'] },
    ])
    let labels = (await db.findMany(gameFiles)).map((f) => f.label).filter((l) => l?.includes('Disc'))
    assert.deepEqual(labels.sort(), ['USA · Disc 1 · v1.1', 'USA · Disc 2 · v1.1'])
  })

  it('a second scan adds nothing twice, and marks a gone file missing', async () => {
    fs.rmSync(path.join(root, 'gba/Golden Sun (USA).gba'))
    let status = await scan(library)
    assert.equal(status.added, 0)
    assert.equal(status.missing, 1)
    let golden = (await shelf()).find((game) => game.title === 'Golden Sun')!
    assert.deepEqual(golden.files, ['gba/Golden Sun (Europe) (En,Fr,De,Es,It).zip', 'gba/Golden Sun (USA).gba (missing)'])
  })

  it('a folder without a console any more takes its games out', async () => {
    await db.delete(gameFolders, 'gf-gba')
    await scan(library)
    let titles = (await shelf()).filter((game) => game.files.length > 0).map((game) => game.title)
    assert.deepEqual(titles, ['Crash Bash', 'Final Fantasy IX'])
  })

  it('an empty or unplugged folder marks nothing missing', async () => {
    fs.rmSync(root, { recursive: true })
    fs.mkdirSync(root)
    let status = await scan(library)
    assert.equal(status.missing, 0)
    assert.ok(status.failed.some((text) => text.includes('Is the drive connected')))
  })
})
