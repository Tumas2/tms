import * as assert from 'remix/assert'
import { before, describe, it } from 'remix/test'

import { db, migrateDatabase } from '../../../data/db.ts'
import { createShow } from '../../../data/shows.ts'
import { episodeInfo, libraries, mediaFiles, mediaItems } from '../../../data/tables.ts'
import { router } from '../../../router.ts'
import { routes } from '../../../routes.ts'

// Manage › New files: ticked rows are saved as typed and moved into the
// browse pages; episodes go into their show with season and episode, then into the queue.

function post(fields: [string, string][]) {
  let body = new FormData()
  for (let [name, value] of fields) body.append(name, value)
  return router.fetch(new Request(new URL(routes.manage.review.action.href(), 'http://localhost'), { method: 'POST', body }))
}

async function addFile(id: string, relativePath: string) {
  let now = Date.now()
  await db.create(mediaItems, { id, type: 'episode', title: relativePath, description: null, cover: null, reviewed: false, created_at: now, updated_at: now })
  await db.create(mediaFiles, {
    id: `${id}-f`, item_id: id, library_id: 'lib-shows', relative_path: relativePath, format: null, size: 1, duration: null, status: 'ok',
    created_at: now, process_status: 'none', process_priority: 0, queued_at: null, processed_at: null, process_error: null, output_dir: null,
    chapters: null, tags: null,
  })
}

describe('importing new files', () => {
  let showId = ''
  before(async () => {
    await migrateDatabase()
    await db.create(libraries, { id: 'lib-shows', name: 'Shows', type: 'shows', root_path: '/nowhere/shows', created_at: Date.now(), deletable: false })
    showId = await createShow(db, 'Keeping Up Appearances', 1990, 'shows')
    await addFile('ep-1', 'Keeping.Up.Appearances.S02E01.mkv')
    await addFile('ep-2', 'Keeping.Up.Appearances.S02E02.mkv')
    await addFile('ep-3', 'Something Else 1x01.mkv')
  })

  it('refuses a ticked episode without a show, and changes nothing', async () => {
    let response = await post([['type', 'shows'], ['selected', 'ep-3'], ['title:ep-3', 'Pilot'], ['season:ep-3', '1'], ['episode:ep-3', '1']])
    assert.equal(response.status, 400)
    assert.match(await response.text(), /Pick a show/)
    assert.equal(Boolean((await db.find(mediaItems, 'ep-3'))!.reviewed), false)
  })

  it('imports the ticked ones into their show, numbered, and queues them', async () => {
    let fields: [string, string][] = [['type', 'shows']]
    for (let [id, episode, title] of [['ep-1', '1', 'A Strange Man'], ['ep-2', '2', 'Driving Mrs Fortescue']]) {
      fields.push(['selected', id], [`title:${id}`, title], [`show_id:${id}`, showId], [`season:${id}`, '2'], [`episode:${id}`, episode])
    }
    let response = await post(fields)
    assert.equal(response.status, 303)
    for (let [id, episode, title] of [['ep-1', 1, 'A Strange Man'], ['ep-2', 2, 'Driving Mrs Fortescue']] as const) {
      let item = (await db.find(mediaItems, id))!
      assert.equal(Boolean(item.reviewed), true)
      assert.equal(item.title, title)
      let info = (await db.find(episodeInfo, id))!
      assert.deepEqual([info.season, info.episode], [2, episode])
      assert.equal((await db.find(mediaFiles, `${id}-f`))!.process_status, 'queued')
    }
    // Not ticked: still waiting.
    assert.equal(Boolean((await db.find(mediaItems, 'ep-3'))!.reviewed), false)
  })
})
