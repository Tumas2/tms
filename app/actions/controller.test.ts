import * as assert from 'remix/assert'
import { before, describe, it } from 'remix/test'

import { db, migrateDatabase } from '../data/db.ts'
import { users } from '../data/tables.ts'
import { router } from '../router.ts'
import { routes } from '../routes.ts'

describe('root controller', () => {
  before(() => migrateDatabase())

  it('GET / goes to setup on a new TMS, and returns the home page once it has a profile', async () => {
    let first = await router.fetch(new URL(routes.home.href(), 'http://localhost'))
    assert.equal(first.status, 303)
    assert.equal(new URL(first.headers.get('Location')!, 'http://localhost').pathname, routes.setup.index.href())
    await db.create(users, { id: 'setup-test-user', name: 'Tester', created_at: Date.now() })
    let response = await router.fetch(new URL(routes.home.href(), 'http://localhost'))

    assert.equal(response.status, 200)
    assert.match(await response.text(), /<h2>Continue<\/h2>/)
  })

  it('GET /api/server says who the server is, the same each time', async () => {
    let first = await router.fetch(new URL(routes.serverInfo.href(), 'http://localhost'))
    assert.equal(first.status, 200)
    assert.equal(first.headers.get('Access-Control-Allow-Origin'), '*')
    let info = await first.json()
    assert.equal(info.app, 'tms')
    assert.ok(info.id && info.name && info.version)
    assert.deepEqual(info.bridge, { level: 1, oldest: 1 })
    let again = await (await router.fetch(new URL(routes.serverInfo.href(), 'http://localhost'))).json()
    assert.equal(again.id, info.id)
  })
})
