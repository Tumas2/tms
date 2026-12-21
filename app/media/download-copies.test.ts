import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as assert from 'remix/assert'
import { before, describe, it } from 'remix/test'

import { db, migrateDatabase } from '../data/db.ts'
import { extraVersions, libraries, mediaFiles, mediaItems, smallVersions, tracks } from '../data/tables.ts'
import { router } from '../router.ts'
import { sweepDownloadCopies } from './download-copies.ts'
import { extraDir, PREPARED_FOLDER } from './prepared-place.ts'

const HOST = 'http://localhost:44100'
const post = (url: string) => router.fetch(new Request(`${HOST}${url}`, { method: 'POST' }))
const get = (url: string) => router.fetch(new Request(`${HOST}${url}`))

describe('versions made for a download', () => {
  let root = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-copies-'))
  let prepared = path.join(root, PREPARED_FOLDER, 'copy-file')
  let key = { file_id: 'copy-file', version: '720p-sdr', purpose: 'download' } as const

  before(async () => {
    await migrateDatabase()
    fs.mkdirSync(prepared, { recursive: true })
    fs.writeFileSync(path.join(prepared, 'stream_video.m4s'), 'x'.repeat(100))
    fs.writeFileSync(path.join(prepared, 'sub_2.vtt'), 'WEBVTT')
    await db.create(libraries, { id: 'copy-lib', name: 'Movies', type: 'movies', root_path: root, created_at: 1, deletable: false })
    await db.create(mediaItems, { id: 'copy-movie', type: 'movie', title: 'Dune', description: null, cover: null, reviewed: true, created_at: 1, updated_at: 1 })
    await db.create(mediaFiles, {
      id: 'copy-file', item_id: 'copy-movie', library_id: 'copy-lib', relative_path: 'Dune.mkv', format: 'matroska', size: 8, duration: '10',
      status: 'ok', created_at: 1, process_status: 'done', process_priority: 0, queued_at: null, processed_at: 1, process_error: null,
      output_dir: prepared, output_height: 2160, chapters: null, tags: null,
    } as never)
    await db.create(tracks, { id: 'copy-track', file_id: 'copy-file', stream_index: 0, kind: 'video', codec: 'hevc', details: JSON.stringify({ width: 3840, height: 2160, pix_fmt: 'yuv420p10le', color_transfer: 'smpte2084' }), raw_language: null, raw_title: null, language: null, name: null, selected: true, output_path: 'stream_video.m3u8' })
  })

  // The queue's worker isn't running here: this does its part.
  async function made() {
    let dir = extraDir(prepared, '720p-sdr', 'download')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'stream_video.m4s'), 'small')
    await db.update(extraVersions, key, { status: 'done', done_at: Date.now(), size: 5 })
    return dir
  }

  it('is made when asked for, served, and deleted once every device has it', async () => {
    let sizes = (await (await get('/api/offline/sizes?items=copy-movie')).json()) as Record<string, { smallSdr: { status: string; temporary: boolean } }>
    assert.equal(sizes['copy-movie'].smallSdr.status, 'none')
    assert.equal(sizes['copy-movie'].smallSdr.temporary, true)
    assert.equal(((await (await post('/api/offline/small-sdr/copy-movie?device=one')).json()) as { status: string }).status, 'queued')
    await post('/api/offline/small-sdr/copy-movie?device=two')
    assert.equal((await get('/api/offline/pack/copy-movie?quality=720p-sdr')).status, 409)
    let dir = await made()
    let pack = (await (await get('/api/offline/pack/copy-movie?quality=720p-sdr')).json()) as { temporary?: boolean; files: { path: string; from: string }[] }
    assert.equal(pack.temporary, true)
    let video = pack.files.find((file) => file.path.endsWith('/stream_video.m4s'))!
    assert.equal(video.path, '/stream/copy-file/stream_video.m4s')
    assert.equal(await (await get(video.from)).text(), 'small')
    assert.ok(pack.files.some((file) => file.path.endsWith('/sub_2.vtt')))

    await post('/api/offline/downloaded/copy-movie?quality=720p-sdr&device=one')
    assert.equal(fs.existsSync(dir), true)
    await post('/api/offline/downloaded/copy-movie?quality=720p-sdr&device=two')
    assert.equal(fs.existsSync(dir), false)
    assert.equal(await db.find(extraVersions, key), null)
  })

  it('never deletes a copy the server keeps', async () => {
    fs.mkdirSync(path.join(prepared, '720p'), { recursive: true })
    fs.writeFileSync(path.join(prepared, '720p', 'stream_video.m4s'), 'kept')
    await db.create(smallVersions, { file_id: 'copy-file', status: 'done', queued_at: 1, done_at: 1, size: 4, error: null, source: 'library' })
    await post('/api/offline/small/copy-movie?device=one')
    let pack = (await (await get('/api/offline/pack/copy-movie?quality=720p')).json()) as { temporary?: boolean }
    assert.equal(pack.temporary, undefined)
    await post('/api/offline/downloaded/copy-movie?quality=720p&device=one')
    assert.equal(fs.existsSync(path.join(prepared, '720p', 'stream_video.m4s')), true)
  })

  it('goes after a week when no device says it has it', async () => {
    await post('/api/offline/small-sdr/copy-movie')
    let dir = await made()
    await sweepDownloadCopies(db)
    assert.equal(fs.existsSync(dir), true)
    await sweepDownloadCopies(db, Date.now() + 8 * 24 * 3600_000)
    assert.equal(fs.existsSync(dir), false)
  })
})
