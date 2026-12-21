import * as assert from 'remix/assert'
import { before, describe, it } from 'remix/test'

import { db, migrateDatabase } from '../data/db.ts'
import { libraries, mediaFiles, mediaItems, smallVersions, tracks } from '../data/tables.ts'
import type { Track } from '../data/tables.ts'
import { router } from '../router.ts'
import { routes } from '../routes.ts'
import { fittedSize, preparedHeight, SMALL_BOX } from './process.ts'
import { nextJob } from './queue.ts'

// Versions: a library prepares its videos as 1080p, 720p or both, and viewers
// pick which one plays.

function video(width: number, height: number): Track {
  return {
    id: 't', file_id: 'f', stream_index: 0, kind: 'video', codec: 'hevc', details: JSON.stringify({ width, height }),
    raw_language: null, raw_title: null, language: null, name: null, selected: true, output_path: null,
  }
}

async function addEpisode(id: string, libraryId: string, fields: { process_status: 'done' | 'queued'; queued_at?: number; priority?: 0 | 1; height?: number }) {
  let now = Date.now()
  await db.create(mediaItems, { id, type: 'movie', title: id, description: null, cover: null, reviewed: true, created_at: now, updated_at: now })
  await db.create(mediaFiles, {
    id: `${id}-f`, item_id: id, library_id: libraryId, relative_path: `${id}.mkv`, format: 'matroska', size: 1000, duration: 3000,
    status: 'ok', created_at: now, process_status: fields.process_status, process_priority: fields.priority ?? 0, queued_at: fields.queued_at ?? null,
    processed_at: null, process_error: null, output_dir: fields.process_status === 'done' ? `/data/processed/${id}-f` : null, chapters: null, tags: null,
    output_height: fields.height ?? null,
  })
  await db.create(tracks, { ...video(1920, 1080), id: `${id}-v`, file_id: `${id}-f` })
}

describe('versions', () => {
  before(async () => {
    await migrateDatabase()
    let now = Date.now()
    await db.create(libraries, { id: 'lib-v', name: 'Shows', type: 'shows', root_path: '/media/shows-v', created_at: now, deletable: false, versions: 'full' })
    await addEpisode('ep-1', 'lib-v', { process_status: 'done', height: 1080 })
    await addEpisode('ep-2', 'lib-v', { process_status: 'done', height: 1080 })
  })

  it('prepares at 720p in a 720p-only library', () => {
    assert.deepEqual(fittedSize(video(1920, 1080), SMALL_BOX), { width: 1280, height: 720 })
    assert.equal(fittedSize(video(1280, 720), SMALL_BOX), null)
    assert.equal(preparedHeight(video(3840, 2160), SMALL_BOX), 720)
    assert.equal(preparedHeight(video(3840, 2160), true), 1080)
    assert.equal(preparedHeight(video(3840, 2160), false), 2160)
  })

  it('queues 720p copies when a library keeps both, behind downloads and full versions', async () => {
    let post = (body: Record<string, string>) =>
      router.fetch(new Request(new URL(routes.manage.libraries.versions.href({ libraryId: 'lib-v' }), 'http://localhost'), { method: 'POST', body: new URLSearchParams(body) }))
    assert.equal((await post({ versions: 'both' })).status, 303)
    assert.equal((await db.find(libraries, 'lib-v'))?.versions, 'both')
    let queued = await db.findMany(smallVersions, { where: { status: 'queued' } })
    assert.deepEqual(queued.map((row) => [row.file_id, row.source]).sort(), [['ep-1-f', 'library'], ['ep-2-f', 'library']])

    // A full version waiting and a download's 720p go first, then the library's copies.
    await addEpisode('ep-3', 'lib-v', { process_status: 'queued', queued_at: Date.now() })
    assert.deepEqual(await nextJob(db), { kind: 'full', fileId: 'ep-3-f' })
    await db.update(mediaFiles, 'ep-3-f', { process_status: 'done' })
    await db.update(smallVersions, 'ep-2-f', { source: 'download' })
    assert.deepEqual(await nextJob(db), { kind: '720p', fileId: 'ep-2-f' })
    await db.update(smallVersions, 'ep-2-f', { status: 'done', size: 5000 })
    assert.deepEqual(await nextJob(db), { kind: '720p', fileId: 'ep-1-f' })
  })

  it('offers 720p in the player, and asks before deleting the copies', async () => {
    let page = await (await router.fetch(new Request(new URL(routes.watch.show.href({ itemId: 'ep-2' }), 'http://localhost')))).text()
    assert.ok(page.includes('ep-2-f/720p/master.m3u8'), 'the 720p version is offered')
    assert.ok(page.includes('1080p'))
    let one = await (await router.fetch(new Request(new URL(routes.watch.show.href({ itemId: 'ep-1' }), 'http://localhost')))).text()
    assert.ok(!one.includes('ep-1-f/720p/master.m3u8'), 'no 720p before it is made')

    let post = (body: Record<string, string>) =>
      router.fetch(new Request(new URL(routes.manage.libraries.versions.href({ libraryId: 'lib-v' }), 'http://localhost'), { method: 'POST', body: new URLSearchParams(body) }))
    // A download's copy isn't offered for deleting when going back to 1080p, only the library's.
    await db.update(smallVersions, 'ep-2-f', { source: 'library' })
    let asked = await post({ versions: 'full' })
    assert.equal(asked.status, 200)
    assert.ok((await asked.text()).includes('Change to 1080p?'))
    assert.equal((await db.find(libraries, 'lib-v'))?.versions, 'both', 'unchanged until confirmed')
    assert.equal((await post({ versions: 'full', confirm: 'yes', delete_small: 'yes' })).status, 303)
    assert.equal(await db.find(smallVersions, 'ep-1-f'), null, 'its waiting copy left the queue')
    assert.equal((await db.find(libraries, 'lib-v'))?.versions, 'full')
    assert.equal(await db.find(smallVersions, 'ep-2-f'), null, 'the made copy is deleted')
  })

  it('prepares everything again when a library goes to 720p only', async () => {
    let post = (body: Record<string, string>) =>
      router.fetch(new Request(new URL(routes.manage.libraries.versions.href({ libraryId: 'lib-v' }), 'http://localhost'), { method: 'POST', body: new URLSearchParams(body) }))
    assert.ok((await (await post({ versions: '720p' })).text()).includes('prepared again'))
    assert.equal((await post({ versions: '720p', confirm: 'yes' })).status, 303)
    let files = await db.findMany(mediaFiles, { where: { library_id: 'lib-v' } })
    assert.ok(files.every((file) => file.process_status === 'queued'))
  })

  it('deletes the copies made for downloads from the library card', async () => {
    await db.create(libraries, { id: 'lib-d', name: 'Movies', type: 'movies', root_path: '/media/movies-d', created_at: Date.now(), deletable: false, versions: 'full' })
    await addEpisode('mv-1', 'lib-d', { process_status: 'done', height: 1080 })
    await db.create(smallVersions, { file_id: 'mv-1-f', status: 'done', queued_at: 1, done_at: 2, size: 900, error: null, source: 'download' })
    let page = await (await router.fetch(new Request(new URL(routes.manage.libraries.index.href(), 'http://localhost')))).text()
    assert.ok(page.includes('1 720p copy made for downloads'))
    let done = await router.fetch(new Request(new URL(routes.manage.libraries.deleteSmall.href({ libraryId: 'lib-d' }), 'http://localhost'), { method: 'POST' }))
    assert.equal(done.status, 303)
    assert.equal(await db.find(smallVersions, 'mv-1-f'), null)
  })
})
