import * as fs from 'node:fs'
import * as path from 'node:path'
import * as assert from 'remix/assert'
import { before, describe, it } from 'remix/test'

import { dataDir, db, migrateDatabase } from '../data/db.ts'
import type { OfflinePack } from '../data/offline-pack.ts'
import { libraries, mediaFiles, mediaItems, progress, smallVersions, tracks, users } from '../data/tables.ts'
import { addToUpNext, loadUpNext } from '../data/up-next.ts'
import { router } from '../router.ts'
import { routes } from '../routes.ts'

// The bridge between the phone app and the server: what the app downloads for an
// item, the Download choices' sizes, and progress saved while away. A change here breaks the app
// quietly, so these pin down what it relies on.

const base = 'http://localhost'
const get = (href: string) => router.fetch(new URL(href, base))
const post = (href: string) => router.fetch(new Request(new URL(href, base), { method: 'POST' }))
const stream = (fileId: string, name: string) => routes.watch.stream.href({ fileId, path: name })

// A prepared 1080p movie with a 720p version folder next to its files.
const outputDir = path.join(dataDir, 'processed', 'file-1')
function write(name: string, bytes: number) {
  fs.mkdirSync(path.dirname(path.join(outputDir, name)), { recursive: true })
  fs.writeFileSync(path.join(outputDir, name), Buffer.alloc(bytes))
}

async function addMovie(id: string, fileId: string, fields: { output_dir: string | null; process_status: 'done' | 'none'; width: number }) {
  let now = Date.now()
  await db.create(mediaItems, { id, type: 'movie', title: id, description: null, cover: null, reviewed: true, created_at: now, updated_at: now })
  await db.create(mediaFiles, {
    id: fileId, item_id: id, library_id: 'lib-1', relative_path: `${id}.mkv`, format: 'matroska', size: 1000, duration: 3000,
    status: 'ok', created_at: now, process_status: fields.process_status, process_priority: 0, queued_at: null,
    processed_at: null, process_error: null, output_dir: fields.output_dir, chapters: null, tags: null,
  })
  let track = { file_id: fileId, codec: null, raw_language: null, raw_title: null, language: null, name: null, selected: true, output_path: null }
  await db.create(tracks, { ...track, id: `${fileId}-v`, stream_index: 0, kind: 'video', codec: 'hevc', details: JSON.stringify({ width: fields.width, height: (fields.width * 9) / 16 }) })
  await db.create(tracks, { ...track, id: `${fileId}-a`, stream_index: 1, kind: 'audio', codec: 'aac', details: null })
}

// Set up once (a describe's `before` also runs for each describe inside it).
let ready: Promise<void> | null = null
function setUp() {
  ready ??= addData()
  return ready
}

async function addData() {
  await migrateDatabase()
  let now = Date.now()
  await db.create(users, { id: 'user-1', name: 'Anna', created_at: now, audio_language: null })
  await db.create(libraries, { id: 'lib-1', name: 'Movies', type: 'movies', root_path: '/nowhere', created_at: now, deletable: false })
  write('master.m3u8', 100)
  write('video.m4s', 5000)
  write('en.vtt', 30)
  write('720p/master.m3u8', 90)
  write('720p/video.m4s', 1500)
  await addMovie('movie-1', 'file-1', { output_dir: outputDir, process_status: 'done', width: 1920 })
  await addMovie('movie-2', 'file-2', { output_dir: null, process_status: 'none', width: 1920 })
  await addMovie('movie-3', 'file-3', { output_dir: outputDir, process_status: 'done', width: 1280 })
}

describe('the app ↔ server bridge', () => {
  before(setUp)

  describe('pack', () => {
    it('lists the prepared files at the paths the player uses, without the 720p folder', async () => {
      let response = await get(`${routes.offlineApi.pack.href({ itemId: 'movie-1' })}?user=user-1`)
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*')
      let pack = (await response.json()) as OfflinePack
      assert.equal(pack.version, 1)
      assert.equal(pack.quality, 'full')
      assert.equal(pack.userId, 'user-1')
      assert.deepEqual(
        pack.files.map((file) => [file.path, file.from, file.size]),
        [
          [stream('file-1', 'en.vtt'), stream('file-1', 'en.vtt'), 30],
          [stream('file-1', 'master.m3u8'), stream('file-1', 'master.m3u8'), 100],
          [stream('file-1', 'video.m4s'), stream('file-1', 'video.m4s'), 5000],
        ],
      )
      assert.equal(pack.rows.media_item?.[0]?.id, 'movie-1')
    })

    it('720p not made yet: 409 with "preparing"', async () => {
      let response = await get(`${routes.offlineApi.pack.href({ itemId: 'movie-1' })}?quality=720p`)
      assert.equal(response.status, 409)
      let body = await response.json()
      assert.equal(body.preparing, true)
      assert.equal(body.status, 'none')
    })

    it('720p made: its files saved at the normal paths, plus the subtitles', async () => {
      await db.create(smallVersions, { file_id: 'file-1', status: 'done', queued_at: 1, done_at: 2, size: 1590, error: null })
      let pack = (await (await get(`${routes.offlineApi.pack.href({ itemId: 'movie-1' })}?quality=720p`)).json()) as OfflinePack
      assert.equal(pack.quality, '720p')
      assert.deepEqual(
        pack.files.map((file) => [file.path, file.from, file.size]),
        [
          [stream('file-1', 'master.m3u8'), stream('file-1', '720p/master.m3u8'), 90],
          [stream('file-1', 'video.m4s'), stream('file-1', '720p/video.m4s'), 1500],
          [stream('file-1', 'en.vtt'), stream('file-1', 'en.vtt'), 30],
        ],
      )
    })

    it('says why it can’t: not prepared (409), no such item (404), no such user (400)', async () => {
      assert.equal((await get(routes.offlineApi.pack.href({ itemId: 'movie-2' }))).status, 409)
      assert.equal((await get(routes.offlineApi.pack.href({ itemId: 'nothing' }))).status, 404)
      assert.equal((await get(`${routes.offlineApi.pack.href({ itemId: 'movie-1' })}?user=nobody`)).status, 400)
    })
  })

  describe('sizes', () => {
    it('gives the full size, and a 720p choice only for videos bigger than 720p', async () => {
      let sizes = await (await get(`${routes.offlineApi.sizes.href()}?items=movie-1,movie-2,movie-3`)).json()
      assert.equal(sizes['movie-1'].full, 5130)
      assert.equal(sizes['movie-1'].small.status, 'done')
      assert.equal(sizes['movie-1'].small.size, 1590)
      // 3000 s of 3 Mbit/s video and one 128 kbit/s audio track.
      assert.equal(sizes['movie-1'].small.estimate, (3000 * (1_500_000 + 128_000)) / 8)
      assert.equal(sizes['movie-2'], undefined)
      assert.equal(sizes['movie-3'].small, null)
      // 8-bit: no SDR copy to offer.
      assert.equal(sizes['movie-1'].sdr, null)
    })

    it('offers an SDR copy of an HDR video, made on request', async () => {
      await db.update(tracks, 'file-1-v', { details: JSON.stringify({ width: 1920, height: 1080, pix_fmt: 'yuv420p10le', color_transfer: 'smpte2084' }) })
      let sizes = await (await get(`${routes.offlineApi.sizes.href()}?items=movie-1`)).json()
      assert.equal(sizes['movie-1'].sdr.status, 'none')
      assert.ok(String(sizes['movie-1'].fullLabel).endsWith('HDR'))
      let asked = await (await post(routes.offlineApi.sdr.href({ itemId: 'movie-1' }))).json()
      assert.equal(asked.status, 'queued')
      let pack = await get(`${routes.offlineApi.pack.href({ itemId: 'movie-1' })}?quality=sdr`)
      assert.equal(pack.status, 409)
      assert.equal((await pack.json()).preparing, true)
      await db.update(tracks, 'file-1-v', { details: JSON.stringify({ width: 1920, height: 1080 }) })
    })
  })

  describe('emulators', () => {
    it('serves the manifest and gets files this server lacks from the release, but never passes on a wrong one', async () => {
      let response = await get(routes.emulators.manifest.href())
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*')
      let manifest = await response.json()
      assert.match(manifest.snapshot, /^emulators-\d+$/)
      assert.equal(manifest.consoles.gba, 'mgba')
      let file = manifest.cores.mgba.files['android-arm64-v8a']
      assert.match(file.sha256, /^[0-9a-f]{64}$/)
      // The test's data folder has no emulator files: they'd come from the release.
      assert.equal(file.url, routes.emulators.file.href({ snapshot: manifest.snapshot, file: file.file }))
      assert.equal((await get(`/emulators/${manifest.snapshot}/..%2Ftms.sqlite`)).status, 404)
      assert.equal((await get(`/emulators/${manifest.snapshot}/unknown.zip`)).status, 404)

      let real = globalThis.fetch
      let asked: string[] = []
      globalThis.fetch = (async (url: string) => {
        asked.push(String(url))
        return new Response(new Uint8Array(file.size))
      }) as typeof fetch
      try {
        let [one, two] = await Promise.all([get(file.url), get(file.url)])
        assert.equal(one.headers.get('Content-Length'), String(file.size))
        for (let got of [one, two]) assert.equal(await got.arrayBuffer().then(() => 'whole', () => 'cut off'), 'cut off')
      } finally {
        globalThis.fetch = real
      }
      assert.equal(asked.length, 1)
      assert.ok(asked[0].endsWith(`/${manifest.snapshot}/${file.file}`))
      // It didn't work: not offered for a while.
      let after = await (await get(routes.emulators.manifest.href())).json()
      assert.equal(after.cores.mgba.files['android-arm64-v8a'].url, null)
    })
  })

  describe('progress', () => {
    let send = (body: unknown) =>
      router.fetch(new Request(new URL(routes.offlineApi.progress.href(), base), { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain' } }))
    let row = (itemId: string, position: number, updatedAt: number, finished = false) => ({ user_id: 'user-1', item_id: itemId, position, finished, updated_at: updatedAt })

    it('newer progress wins on each side, and the answer is the server’s after merging', async () => {
      await db.create(progress, { user_id: 'user-1', item_id: 'movie-1', position: 100, finished: false, updated_at: 2000 })
      await db.create(progress, { user_id: 'user-1', item_id: 'movie-3', position: 50, finished: false, updated_at: 1000 })
      let response = await send({ userId: 'user-1', rows: [row('movie-1', 10, 1000), row('movie-3', 70, 3000)], items: ['movie-1', 'movie-3'] })
      assert.equal(response.status, 200)
      let { progress: rows } = await response.json()
      assert.deepEqual(
        rows.map((r: { item_id: string; position: number }) => [r.item_id, r.position]),
        [
          ['movie-1', 100],
          ['movie-3', 70],
        ],
      )
    })

    it('finished away from home takes it off Up next', async () => {
      await addToUpNext(db, 'user-1', 'movie-2')
      await send({ userId: 'user-1', rows: [row('movie-2', 3000, Date.now(), true)], items: [] })
      assert.equal((await loadUpNext(db, 'user-1')).includes('movie-2'), false)
    })

    it('ignores rows for someone else, and refuses an unknown user', async () => {
      await send({ userId: 'user-1', rows: [{ ...row('movie-1', 5, 9_999_999_999_999), user_id: 'user-2' }], items: [] })
      assert.equal(Number((await db.find(progress, { user_id: 'user-1', item_id: 'movie-1' }))!.position), 100)
      assert.equal((await send({ userId: 'nobody', rows: [] })).status, 400)
      assert.equal((await send('not json')).status, 400)
    })
  })
})
