import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as assert from 'remix/assert'
import { before, describe, it } from 'remix/test'

import { db, migrateDatabase } from '../data/db.ts'
import { removeItem } from '../data/remove.ts'
import { extraVersions, libraries, mediaFiles, mediaItems, movieInfo, onlineMatches, smallVersions, tracks } from '../data/tables.ts'
import { deleteExport, exportFolders, exportStatus, exportsOn, resumeExport, startExport, stopExport, suspendExport } from './export.ts'
import { importStatus, startImport } from './import.ts'
import { extraDir, PREPARED_FOLDER } from './prepared-place.ts'

async function waitFor<T extends { status: string }>(status: () => T | null): Promise<T | null> {
  for (let i = 0; i < 600 && status()?.status === 'copying'; i++) await new Promise((resolve) => setTimeout(resolve, 25))
  return status()
}

describe('export and import by drive', () => {
  let tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-export-'))
  let home = path.join(tmp, 'home-movies')
  let other = path.join(tmp, 'other-movies')
  let drive = path.join(tmp, 'drive')
  let prepared = path.join(home, PREPARED_FOLDER, 'file-x')

  before(async () => {
    await migrateDatabase()
    for (let dir of [home, other, drive, prepared]) fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(home, 'Heat (1995).mkv'), 'original')
    fs.writeFileSync(path.join(prepared, 'master.m3u8'), '#EXTM3U')
    fs.writeFileSync(path.join(prepared, 'stream_video.m4s'), 'video')
    await db.create(libraries, { id: 'lib-home', name: 'Movies', type: 'movies', root_path: home, created_at: 1, deletable: false })
    await db.create(libraries, { id: 'lib-other', name: 'Movies', type: 'movies', root_path: other, created_at: 1, deletable: false })
    await db.create(mediaItems, { id: 'movie-x', type: 'movie', title: 'Heat', description: null, cover: null, reviewed: true, created_at: 1, updated_at: 1 })
    await db.create(movieInfo, { item_id: 'movie-x', year: 1995, section: 'movies', show_id: null, series_id: null })
    await db.create(onlineMatches, { id: 'match-x', item_id: 'movie-x', collection_id: null, source: 'tmdb', external_id: '949', matched_at: 1, details_at: null })
    await db.create(mediaFiles, {
      id: 'file-x', item_id: 'movie-x', library_id: 'lib-home', relative_path: 'Heat (1995).mkv', format: 'matroska', size: 8, duration: '10',
      status: 'ok', created_at: 1, process_status: 'done', process_priority: 0, queued_at: null, processed_at: 1, process_error: null,
      output_dir: prepared, output_height: 1080, chapters: null, tags: null,
    } as never)
    await db.create(tracks, { id: 'track-x', file_id: 'file-x', stream_index: 0, kind: 'video', codec: 'hevc', details: '{}', raw_language: null, raw_title: null, language: null, name: null, selected: true, output_path: 'stream_video.m3u8' })
  })

  it('exports the original and the prepared version, laid out like a library', async () => {
    await startExport(db, { itemIds: ['movie-x'], sizes: ['full'], colours: ['hdr', 'sdr'], originals: true, drive })
    assert.equal((await waitFor(exportStatus))?.status, 'done')
    let [found] = await exportsOn(drive)
    assert.equal(found.manifest.items[0].id, 'movie-x')
    assert.equal(fs.readFileSync(path.join(found.folder, 'Movies', 'Heat (1995).mkv'), 'utf8'), 'original')
    assert.equal(fs.readFileSync(path.join(found.folder, 'Movies', PREPARED_FOLDER, 'file-x', 'stream_video.m4s'), 'utf8'), 'video')
  })

  it('skips what is here already', async () => {
    let [found] = await exportsOn(drive)
    await startImport(db, { folder: found.folder, itemIds: ['movie-x'], to: { movies: { library: 'lib-other' } } })
    let done = await waitFor(importStatus)
    assert.equal(done?.skipped, 1)
    assert.equal(done?.items, 0)
  })

  it('imports into another library, everything with it', async () => {
    await removeItem(db, 'movie-x')
    let [found] = await exportsOn(drive)
    await startImport(db, { folder: found.folder, itemIds: ['movie-x'], to: { movies: { library: 'lib-other' } } })
    assert.equal((await waitFor(importStatus))?.status, 'done')
    let file = await db.find(mediaFiles, 'file-x')
    assert.equal(file?.library_id, 'lib-other')
    assert.equal(file?.output_dir, path.join(other, PREPARED_FOLDER, 'file-x'))
    assert.equal(fs.existsSync(path.join(other, PREPARED_FOLDER, 'file-x', 'master.m3u8')), true)
    assert.equal(fs.existsSync(path.join(other, 'Heat (1995).mkv')), true)
    assert.ok(await db.find(mediaItems, 'movie-x'))
    assert.ok(await db.find(onlineMatches, 'match-x'))
  })

  it('or keeps it on the drive, copying nothing', async () => {
    await removeItem(db, 'movie-x')
    let [found] = await exportsOn(drive)
    await startImport(db, { folder: found.folder, itemIds: ['movie-x'], to: { movies: { keepOnDrive: true } } })
    assert.equal((await waitFor(importStatus))?.status, 'done')
    let file = await db.find(mediaFiles, 'file-x')
    let library = await db.find(libraries, file!.library_id)
    assert.equal(library?.root_path, path.join(found.folder, 'Movies'))
    assert.equal(file?.output_dir, path.join(found.folder, 'Movies', PREPARED_FOLDER, 'file-x'))
    assert.equal(file?.process_status, 'done')
  })

  it('exports only the 720p copy, which becomes the main version on the other TMS', async () => {
    await removeItem(db, 'movie-x')
    // Back as it was at home, now with a 720p copy.
    let home720 = path.join(prepared, '720p')
    fs.mkdirSync(home720, { recursive: true })
    fs.writeFileSync(path.join(prepared, 'master.m3u8'), '#EXTM3U')
    fs.writeFileSync(path.join(prepared, 'stream_video.m4s'), 'video')
    fs.writeFileSync(path.join(home720, 'master.m3u8'), '#EXTM3U 720')
    fs.writeFileSync(path.join(home720, 'stream_video.m4s'), 'small')
    fs.writeFileSync(path.join(prepared, 'sub_2.vtt'), 'WEBVTT')
    await db.create(mediaItems, { id: 'movie-x', type: 'movie', title: 'Heat', description: null, cover: null, reviewed: true, created_at: 1, updated_at: 1 })
    await db.create(movieInfo, { item_id: 'movie-x', year: 1995, section: 'movies', show_id: null, series_id: null })
    await db.create(mediaFiles, {
      id: 'file-x', item_id: 'movie-x', library_id: 'lib-home', relative_path: 'Heat (1995).mkv', format: 'matroska', size: 8, duration: '10',
      status: 'ok', created_at: 1, process_status: 'done', process_priority: 0, queued_at: null, processed_at: 1, process_error: null,
      output_dir: prepared, output_height: 1080, chapters: null, tags: null,
    } as never)
    await db.create(tracks, { id: 'track-x', file_id: 'file-x', stream_index: 0, kind: 'video', codec: 'hevc', details: JSON.stringify({ width: 1920, height: 1080 }), raw_language: null, raw_title: null, language: null, name: null, selected: true, output_path: 'stream_video.m3u8' })
    await db.create(smallVersions, { file_id: 'file-x', status: 'done', queued_at: 1, done_at: 1, size: 5, error: null, source: 'library' })
    fs.rmSync(drive, { recursive: true, force: true })
    fs.mkdirSync(drive)

    await startExport(db, { itemIds: ['movie-x'], sizes: ['720p'], colours: ['sdr'], originals: false, drive })
    assert.equal((await waitFor(exportStatus))?.status, 'done')
    let [small] = await exportsOn(drive)
    let on = path.join(small.folder, 'Movies', PREPARED_FOLDER, 'file-x')
    assert.equal(fs.readFileSync(path.join(on, 'stream_video.m4s'), 'utf8'), 'small')
    assert.equal(fs.existsSync(path.join(on, 'sub_2.vtt')), true)
    assert.equal(fs.existsSync(path.join(small.folder, 'Movies', 'Heat (1995).mkv')), false)
    assert.equal(small.manifest.rows.media_file?.[0]?.output_height, 720)

    await removeItem(db, 'movie-x')
    await startImport(db, { folder: small.folder, itemIds: ['movie-x'], to: { movies: { library: 'lib-other' } } })
    assert.equal((await waitFor(importStatus))?.status, 'done')
    let file = await db.find(mediaFiles, 'file-x')
    assert.equal(file?.output_height, 720)
    assert.equal(fs.readFileSync(path.join(file!.output_dir!, 'stream_video.m4s'), 'utf8'), 'small')
  })

  // The queue's worker isn't running here: this does its part.
  async function made(fileId: string, version: '720p') {
    for (let i = 0; i < 400; i++) {
      if (await db.find(extraVersions, { file_id: fileId, version, purpose: 'export' })) break
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    let file = await db.find(mediaFiles, fileId)
    let dir = extraDir(file!.output_dir!, version, 'export')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'master.m3u8'), '#EXTM3U made')
    fs.writeFileSync(path.join(dir, 'stream_video.m4s'), `made ${fileId}`)
    await db.update(extraVersions, { file_id: fileId, version, purpose: 'export' }, { status: 'done', done_at: 1, size: 5 })
    return dir
  }

  async function phase(wanted: string) {
    for (let i = 0; i < 400 && exportStatus()?.phase !== wanted; i++) await new Promise((resolve) => setTimeout(resolve, 25))
    assert.equal(exportStatus()?.phase, wanted)
  }

  let onDrive = (folder: string, id: string) => path.join(folder, 'Movies', PREPARED_FOLDER, `file-${id}`, 'stream_video.m4s')

  async function twoFilms() {
    fs.rmSync(drive, { recursive: true, force: true })
    fs.mkdirSync(drive)
    for (let id of ['a', 'b']) {
      let dir = path.join(home, PREPARED_FOLDER, `file-${id}`)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(home, `${id}.mkv`), 'original')
      fs.writeFileSync(path.join(dir, 'stream_video.m4s'), 'video')
      if (await db.find(mediaItems, `movie-${id}`)) continue
      await db.create(mediaItems, { id: `movie-${id}`, type: 'movie', title: `Film ${id}`, description: null, cover: null, reviewed: true, created_at: 1, updated_at: 1 })
      await db.create(movieInfo, { item_id: `movie-${id}`, year: 2000, section: 'movies', show_id: null, series_id: null })
      await db.create(mediaFiles, {
        id: `file-${id}`, item_id: `movie-${id}`, library_id: 'lib-home', relative_path: `${id}.mkv`, format: 'matroska', size: 8, duration: '10',
        status: 'ok', created_at: 1, process_status: 'done', process_priority: 0, queued_at: null, processed_at: 1, process_error: null,
        output_dir: dir, output_height: 1080, chapters: null, tags: null,
      } as never)
      await db.create(tracks, { id: `track-${id}`, file_id: `file-${id}`, stream_index: 0, kind: 'video', codec: 'hevc', details: JSON.stringify({ width: 1920, height: 1080 }), raw_language: null, raw_title: null, language: null, name: null, selected: true, output_path: 'stream_video.m3u8' })
    }
    await startExport(db, { itemIds: ['movie-a', 'movie-b'], sizes: ['720p'], colours: ['sdr'], originals: false, make: true, drive })
  }

  it('makes missing versions, copies them and deletes them from the server', async () => {
    await twoFilms()
    let first = await made('file-a', '720p')
    let second = await made('file-b', '720p')
    let done = await waitFor(exportStatus)
    assert.equal(done?.status, 'done')
    assert.deepEqual(done?.problems, [])
    assert.equal(fs.existsSync(path.dirname(first)), false)
    assert.equal(fs.existsSync(path.dirname(second)), false)
    assert.equal((await db.findMany(extraVersions)).length, 0)
    let [found] = await exportsOn(drive)
    assert.equal(found.manifest.items.length, 2)
    assert.equal(fs.readFileSync(onDrive(found.folder, 'b'), 'utf8'), 'made file-b')
    assert.equal(found.manifest.rows.media_file?.[0]?.output_height, 720)
    assert.equal(fs.existsSync(path.join(found.folder, '.tms-unfinished')), false)
  })

  it('goes on without a version that cannot be made', async () => {
    await twoFilms()
    await made('file-a', '720p')
    for (let i = 0; i < 400 && !(await db.find(extraVersions, { file_id: 'file-b', version: '720p', purpose: 'export' })); i++) await new Promise((resolve) => setTimeout(resolve, 25))
    await db.update(extraVersions, { file_id: 'file-b', version: '720p', purpose: 'export' }, { status: 'failed', error: 'broken' })
    let done = await waitFor(exportStatus)
    assert.equal(done?.status, 'done')
    assert.deepEqual(done?.done, ['Film a'])
    assert.equal(done?.problems.length, 1)
  })

  it('keeps the finished films when stopped', async () => {
    await twoFilms()
    await made('file-a', '720p')
    for (let i = 0; i < 400 && exportStatus()?.making?.title !== 'Film b'; i++) await new Promise((resolve) => setTimeout(resolve, 25))
    stopExport()
    assert.equal((await waitFor(exportStatus))?.status, 'stopped')
    let [found] = await exportsOn(drive)
    assert.deepEqual(found.manifest.items.map((item) => item.id), ['movie-a'])
    assert.equal(fs.existsSync(onDrive(found.folder, 'a')), true)
    assert.equal((await db.findMany(extraVersions)).length, 0)
  })

  it('waits for a drive that was unplugged, also after a restart, and does a damaged film again', async () => {
    await twoFilms()
    await made('file-a', '720p')
    for (let i = 0; i < 400 && exportStatus()?.making?.title !== 'Film b'; i++) await new Promise((resolve) => setTimeout(resolve, 25))
    fs.renameSync(drive, `${drive}-away`)
    await phase('no-drive')
    await made('file-b', '720p')
    suspendExport()
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.ok(await db.find(extraVersions, { file_id: 'file-b', version: '720p', purpose: 'export' }))
    await resumeExport(db)
    await phase('no-drive')
    assert.equal(fs.existsSync(drive), false)
    // Film a's file was cut short.
    let [away] = await exportsOn(`${drive}-away`)
    fs.writeFileSync(onDrive(away.folder, 'a'), 'ma')
    fs.renameSync(`${drive}-away`, drive)
    await made('file-a', '720p')
    assert.equal((await waitFor(exportStatus))?.status, 'done')
    let [found] = await exportsOn(drive)
    assert.equal(found.manifest.items.length, 2)
    assert.equal(fs.readFileSync(onDrive(found.folder, 'a'), 'utf8'), 'made file-a')
    assert.equal((await db.findMany(extraVersions)).length, 0)
  })

  it('deletes an export from the drive, and nothing else', async () => {
    let [found] = await exportFolders(drive)
    assert.equal(found.titles.length, 2)
    let other = path.join(drive, 'TMS export', 'photos')
    fs.mkdirSync(other)
    for (let name of ['photos', '..', '', '../..']) {
      let refused = await deleteExport(db, drive, name).then(() => false, () => true)
      assert.equal(refused, true)
    }
    for (let library of await db.findMany(libraries)) if (library.root_path.startsWith(drive)) await db.delete(libraries, library.id)
    await db.create(libraries, { id: 'lib-drive', name: 'On the drive', type: 'movies', root_path: path.join(drive, 'TMS export', found.name, 'Movies'), created_at: 1, deletable: false })
    assert.equal(await deleteExport(db, drive, found.name).then(() => false, () => true), true)
    await db.delete(libraries, 'lib-drive')
    await deleteExport(db, drive, found.name)
    assert.deepEqual(await exportFolders(drive), [])
    assert.equal(fs.existsSync(other), true)
  })
})
