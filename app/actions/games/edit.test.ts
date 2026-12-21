import * as assert from 'remix/assert'
import { before, describe, it } from 'remix/test'

import { db, migrateDatabase } from '../../data/db.ts'
import { games } from '../../data/tables.ts'
import { router } from '../../router.ts'
import { routes } from '../../routes.ts'

function save(gameId: string, fields: Record<string, string>) {
  let body = new FormData()
  for (let [name, value] of Object.entries(fields)) body.append(name, value)
  return router.fetch(new Request(new URL(routes.gamePages.edit.action.href({ gameId }), 'http://localhost'), { method: 'POST', body }))
}

describe('editing a game by hand', () => {
  before(async () => {
    await migrateDatabase()
    let now = Date.now()
    await db.create(games, {
      id: 'game-1', title: 'Tiny Homebrew', console: 'gba', year: null, description: null, genres: null, igdb_id: null,
      online_checked_at: null, scan_key: 'tiny homebrew', other_names: null, created_at: now, updated_at: now,
    })
  })

  it('shows the edit page', async () => {
    let response = await router.fetch(new URL(routes.gamePages.edit.index.href({ gameId: 'game-1' }), 'http://localhost'))
    assert.equal(response.status, 200)
    assert.match(await response.text(), /Also known as/)
  })

  it('saves the fields, tidied, and goes back to the game', async () => {
    let response = await save('game-1', {
      title: ' My Homebrew ', year: '2004', genres: ' Platform ,, Adventure,', description: ' Small. ',
      other_names: 'Homebrew\n\nHomebrew\r\nTiny',
    })
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('Location'), routes.gamePages.show.href({ gameId: 'game-1' }))
    let game = (await db.find(games, 'game-1'))!
    assert.equal(game.title, 'My Homebrew')
    assert.equal(game.year, 2004)
    assert.equal(game.genres, 'Platform, Adventure')
    assert.equal(game.description, 'Small.')
    assert.equal(game.other_names, 'Homebrew\nTiny')
  })

  it('marks it as looked up, so IGDB never overwrites it by itself', async () => {
    let game = (await db.find(games, 'game-1'))!
    assert.ok(game.online_checked_at !== null)
    // null would mean "ask IGDB for other names", which also rewrites the title.
    assert.ok(game.other_names !== null)
  })

  it('keeps other names as "asked" when they are all removed', async () => {
    await save('game-1', { title: 'My Homebrew', year: '', genres: '', description: '', other_names: '' })
    let game = (await db.find(games, 'game-1'))!
    assert.equal(game.other_names, '')
    assert.equal(game.year, null)
    assert.equal(game.genres, null)
  })

  it('refuses a bad year or an empty title, and changes nothing', async () => {
    let response = await save('game-1', { title: '', year: 'abc', other_names: '' })
    assert.equal(response.status, 400)
    let text = await response.text()
    assert.match(text, /Title can't be empty|Title can&#39;t be empty/)
    assert.match(text, /not a valid year/)
    assert.equal((await db.find(games, 'game-1'))!.title, 'My Homebrew')
  })
})
