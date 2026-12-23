import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as assert from 'remix/assert'
import { before, describe, it } from 'remix/test'

import { db, migrateDatabase } from '../data/db.ts'
import { removeGameLibrary } from '../data/remove.ts'
import { gameFiles, gameFolders, gameLibraries, games, images } from '../data/tables.ts'
import { exportStatus, exportsOn, startExport } from './export.ts'
import { startGameScan } from './game-scan.ts'
import { imagesDir } from './images.ts'
import { importStatus, startImport } from './import.ts'
import { getScanStatus } from './scan.ts'

async function done(status: () => { status: string; error: string | null } | null) {
  for (let i = 0; i < 400 && status()?.status === 'copying'; i++) await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(status()?.error, null)
  assert.equal(status()?.status, 'done')
}

function write(root: string, files: Record<string, string>) {
  for (let [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    fs.writeFileSync(path.join(root, name), text)
  }
}

describe('exporting and importing games', () => {
  let tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-games-'))
  let home = path.join(tmp, 'home')
  let other = path.join(tmp, 'other')
  let drive = path.join(tmp, 'drive')
  let ids: Record<string, string> = {}

  async function library(id: string, root: string, folders: Record<string, string>) {
    await db.create(gameLibraries, { id, root_path: root, created_at: 1 })
    for (let [name, console] of Object.entries(folders)) await db.create(gameFolders, { id: `${id}-${name}`, library_id: id, relative_path: name, console, created_at: 1 })
    startGameScan(db, (await db.find(gameLibraries, id))!)
    for (let i = 0; i < 200 && getScanStatus(id)?.running; i++) await new Promise((resolve) => setTimeout(resolve, 25))
  }

  before(async () => {
    await migrateDatabase()
    fs.mkdirSync(drive, { recursive: true })
    write(home, {
      'gba/Pokemon Ruby (U).gba': 'ruby',
      'psx/Crash (USA).cue': 'FILE "Crash (USA) (Track 1).bin" BINARY\n  TRACK 01 MODE2/2352\n',
      'psx/Crash (USA) (Track 1).bin': 'crash track',
      'pc/Portal-GROUP/setup.exe': 'portal',
      'pc/Portal-GROUP/data/a.bin': 'more',
    })
    await library('games-home', home, { gba: 'gba', psx: 'ps1', pc: 'pc' })
    for (let game of await db.findMany(games)) ids[game.console] = game.id
    await db.update(games, ids.gba, { year: 2002, igdb_id: 1234 })
    await db.create(images, { id: 'cover-ruby', item_id: null, collection_id: null, game_id: ids.gba, kind: 'cover', position: 0, width: 1, height: 1, created_at: 1 })
    write(path.join(imagesDir, 'cover-ruby'), { 'full.webp': 'picture' })
  })

  it('puts every file of the picked games on the drive, and only those', async () => {
    await startExport(db, { itemIds: [], gameIds: [ids.gba, ids.ps1, ids.pc], sizes: [], colours: [], originals: false, drive })
    await done(exportStatus)
    let [found] = await exportsOn(drive)
    assert.deepEqual(found.manifest.items.map((item) => item.type), ['game', 'game', 'game'])
    for (let name of ['gba/Pokemon Ruby (U).gba', 'psx/Crash (USA).cue', 'psx/Crash (USA) (Track 1).bin', 'pc/Portal-GROUP/setup.exe', 'pc/Portal-GROUP/data/a.bin']) {
      assert.equal(fs.readFileSync(path.join(found.folder, 'Games', name), 'utf8'), fs.readFileSync(path.join(home, name), 'utf8'))
    }
    // A TMS from before games were exported finds no films in it, and nothing it can't read.
    let raw = JSON.parse(fs.readFileSync(path.join(found.folder, 'tms-export.json'), 'utf8'))
    assert.deepEqual(raw.items, [])
    assert.equal(raw.games.length, 3)
  })

  it('brings them in with info and pictures, into the console’s own folder, overwriting nothing', async () => {
    let [found] = await exportsOn(drive)
    await removeGameLibrary(db, 'games-home')
    fs.rmSync(path.join(imagesDir, 'cover-ruby'), { recursive: true, force: true })
    write(other, { 'Game Boy Advance/Pokemon Ruby (U).gba': 'a different file' })
    await db.create(gameLibraries, { id: 'games-other', root_path: other, created_at: 1 })
    await db.create(gameFolders, { id: 'other-gba', library_id: 'games-other', relative_path: 'Game Boy Advance', console: 'gba', created_at: 1 })
    await startImport(db, { folder: found.folder, itemIds: Object.values(ids), to: { games: { library: 'games-other' } } })
    await done(importStatus)
    assert.equal((await db.find(games, ids.gba))?.igdb_id, 1234)
    assert.equal(fs.readFileSync(path.join(imagesDir, 'cover-ruby', 'full.webp'), 'utf8'), 'picture')
    assert.equal(fs.readFileSync(path.join(other, 'Game Boy Advance/Pokemon Ruby (U).gba'), 'utf8'), 'a different file')
    let files = await db.findMany(gameFiles, { where: { library_id: 'games-other' } })
    assert.equal(files.length, 3)
    for (let file of files) assert.equal(file.status, 'ok')
    let ruby = files.find((file) => file.game_id === ids.gba)!
    assert.ok(ruby.relative_path.startsWith('Game Boy Advance/Pokemon Ruby'))
    assert.equal(fs.readFileSync(path.join(other, ruby.relative_path), 'utf8'), 'ruby')
    assert.ok(fs.existsSync(path.join(other, 'psx/Crash (USA) (Track 1).bin')))
    let folders = await db.findMany(gameFolders, { where: { library_id: 'games-other' } })
    assert.deepEqual(folders.map((f) => `${f.relative_path}=${f.console}`).sort(), ['Game Boy Advance=gba', 'pc=pc', 'psx=ps1'])
  })

  it('a scan afterwards changes nothing about them', async () => {
    startGameScan(db, (await db.find(gameLibraries, 'games-other'))!)
    for (let i = 0; i < 200 && getScanStatus('games-other')?.running; i++) await new Promise((resolve) => setTimeout(resolve, 25))
    let files = await db.findMany(gameFiles, { where: { library_id: 'games-other' } })
    assert.equal(files.filter((file) => file.status === 'missing').length, 0)
    // The file that was there before is found now, as another version of the same game.
    assert.equal(files.length, 4)
    assert.equal((await db.findMany(games)).length, 3)
  })

  it('skips the ones here already, and can keep them on the drive', async () => {
    let [found] = await exportsOn(drive)
    await startImport(db, { folder: found.folder, itemIds: Object.values(ids), to: { games: { library: 'games-other' } } })
    await done(importStatus)
    assert.equal(importStatus()?.skipped, 3)
    await removeGameLibrary(db, 'games-other')
    await startImport(db, { folder: found.folder, itemIds: Object.values(ids), to: { games: { keepOnDrive: true } } })
    await done(importStatus)
    let library = (await db.findOne(gameLibraries, { where: { root_path: path.join(found.folder, 'Games') } }))!
    let files = await db.findMany(gameFiles, { where: { library_id: library.id } })
    assert.deepEqual(files.map((file) => file.relative_path).sort(), ['gba/Pokemon Ruby (U).gba', 'pc/Portal-GROUP', 'psx/Crash (USA).cue'])
    assert.equal((await db.findMany(gameFolders, { where: { library_id: library.id } })).length, 3)
  })
})
