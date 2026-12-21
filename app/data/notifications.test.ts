import * as assert from 'remix/assert'
import { before, describe, it } from 'remix/test'

import { db, migrateDatabase } from './db.ts'
import { clearAll, loadNotifications, markAllRead, notify } from './notifications.ts'
import { users } from './tables.ts'
import type { User } from './tables.ts'

async function addUser(name: string): Promise<User> {
  return db.create(users, { id: `user-${name}`, name, created_at: Date.now(), audio_language: null }, { returnRow: true })
}

describe('notifications', () => {
  let anna: User
  let ben: User
  before(async () => {
    await migrateDatabase()
    anna = await addUser('Anna')
    ben = await addUser('Ben')
    await notify(db, { kind: 'scan', title: 'Shows', count: 3, libraryType: 'shows' })
    await notify(db, { kind: 'failed', title: 'Moonraker' })
  })

  it('shows everything as unread at first', async () => {
    let view = await loadNotifications(db, anna)
    assert.equal(view.list.length, 2)
    assert.equal(view.unread, 2)
  })

  it('Mark all as read keeps the list', async () => {
    await markAllRead(db, ben)
    let view = await loadNotifications(db, ben)
    assert.equal(view.list.length, 2)
    assert.equal(view.unread, 0)
  })

  it('Clear empties only that person’s bell', async () => {
    await clearAll(db, anna)
    let annas = await loadNotifications(db, anna)
    assert.equal(annas.list.length, 0)
    assert.equal(annas.unread, 0)
    assert.equal((await loadNotifications(db, ben)).list.length, 2)
    assert.equal((await loadNotifications(db, null)).list.length, 2)
  })

  it('something new after clearing shows up again', async () => {
    await new Promise((resolve) => setTimeout(resolve, 5))
    await notify(db, { kind: 'failed', title: 'Thunderball' })
    let view = await loadNotifications(db, anna)
    assert.deepEqual(view.list.map((n) => n.title), ['Thunderball'])
    assert.equal(view.unread, 1)
  })
})
