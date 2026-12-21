import * as fs from 'node:fs'
import * as path from 'node:path'
import * as assert from 'remix/assert'
import { before, describe, it } from 'remix/test'

import { dataDir, db, migrateDatabase } from '../data/db.ts'
import { libraries, mediaFiles, mediaItems, notifications, settings } from '../data/tables.ts'
import { almostFull, checkHealth, findWarnings } from './health.ts'
import { clearKeyProblem, noteKeyProblem } from './key-problems.ts'

describe('warnings before things go wrong', () => {
  let present = path.join(dataDir, 'movies')
  before(async () => {
    await migrateDatabase()
    fs.mkdirSync(present, { recursive: true })
    fs.writeFileSync(path.join(present, 'a.mkv'), '')
    let now = Date.now()
    await db.create(libraries, { id: 'lib-ok', name: 'Movies', type: 'movies', root_path: present, created_at: now, deletable: false })
    await db.create(libraries, { id: 'lib-gone', name: 'Shows', type: 'shows', root_path: '/nowhere/usb-stick', created_at: now, deletable: false })
    // An empty folder TMS has files from: its drive is probably unplugged (the mount point stays).
    let empty = path.join(dataDir, 'anime')
    fs.mkdirSync(empty)
    await db.create(libraries, { id: 'lib-empty', name: 'Anime', type: 'anime', root_path: empty, created_at: now, deletable: false })
    await db.create(mediaItems, { id: 'item-a', type: 'episode', title: 'A', description: null, cover: null, reviewed: true, created_at: now, updated_at: now })
    await db.create(mediaFiles, {
      id: 'file-a', item_id: 'item-a', library_id: 'lib-empty', relative_path: 'a.mkv', format: null, size: 1, duration: null, status: 'ok',
      created_at: now, process_status: 'none', process_priority: 0, queued_at: null, processed_at: null, process_error: null, output_dir: null,
      chapters: null, tags: null,
    })
  })

  it('calls a drive almost full under 2 GB or 5% free', () => {
    assert.equal(almostFull(1.5e9, 64e9), true)
    assert.equal(almostFull(40e9, 1000e9), true)
    assert.equal(almostFull(100e9, 1000e9), false)
    assert.equal(almostFull(0, 0), false)
  })

  it('finds gone and emptied folders, failed backups and refused keys', async () => {
    await db.query(settings).upsert({ key: 'backup_error', value: JSON.stringify({ time: 1, message: 'No space left' }) })
    noteKeyProblem('tmdb', 'TMDB stopped accepting its key.')
    let ids = (await findWarnings(db)).map((warning) => warning.id).sort()
    assert.deepEqual(ids, ['backup', 'key:tmdb', 'missing:lib-empty', 'missing:lib-gone'])
  })

  it('tells once, again after a day, and forgets what went away', async () => {
    let count = async () => (await db.findMany(notifications, { where: { kind: 'warning' } })).length
    let now = Date.now()
    await checkHealth(db, now)
    assert.equal(await count(), 4)
    let gone = (await db.findMany(notifications, { where: { kind: 'warning' } })).find((n) => n.title.includes('usb-stick'))
    assert.equal(gone?.link, '/manage/libraries')
    await checkHealth(db, now + 60_000)
    assert.equal(await count(), 4)
    await checkHealth(db, now + 25 * 3600_000)
    assert.equal(await count(), 8)

    // Fixed: the key works again; when it breaks again, it's told right away.
    clearKeyProblem('tmdb')
    await checkHealth(db, now + 26 * 3600_000)
    assert.equal(await db.find(settings, 'warned:key:tmdb'), null)
    noteKeyProblem('tmdb', 'TMDB stopped accepting its key.')
    await checkHealth(db, now + 27 * 3600_000)
    assert.equal(await count(), 9)
    clearKeyProblem('tmdb')
  })
})
