import * as assert from 'remix/assert'
import { before, describe, it } from 'remix/test'

import { forBox } from '../ui/public/remote-keys.ts'
import { db, migrateDatabase } from './db.ts'
import { REMOTE_PRESETS, remoteKeys, resetRemoteKeys, saveRemoteKeys, tidyButtons, validKind } from './remote-keys.ts'

describe('remote buttons', () => {
  before(async () => {
    await migrateDatabase()
  })

  it('starts with the ready-made remotes', async () => {
    let all = await remoteKeys(db)
    assert.deepEqual(all['usb:1915:1025'], REMOTE_PRESETS['usb:1915:1025'])
  })

  it('keeps only known buttons and actions', () => {
    assert.deepEqual(tidyButtons({ KEY_POWER: 'tv-power', BTN_RIGHT: 'fly', 'rm -rf': 'back', KEY_A: 'home' }), {
      KEY_POWER: 'tv-power',
      KEY_A: 'home',
    })
    assert.equal(validKind('usb:1915:1025'), true)
    assert.equal(validKind('../etc'), false)
  })

  it('saves per kind of remote, over the ready-made ones, and resets', async () => {
    await saveRemoteKeys(db, 'usb:1915:1025', 'Air mouse', { KEY_POWER: 'nothing' })
    await saveRemoteKeys(db, 'bluetooth:0001:0002', 'Other', { KEY_ENTER: 'ok' })
    let all = await remoteKeys(db)
    assert.deepEqual(forBox(all)['usb:1915:1025'], { KEY_POWER: 'nothing' })
    assert.deepEqual(forBox(all)['bluetooth:0001:0002'], { KEY_ENTER: 'ok' })
    // Every button back as it is: the ready-made remote stays changed (to nothing), another one is forgotten.
    await saveRemoteKeys(db, 'bluetooth:0001:0002', 'Other', {})
    assert.equal((await remoteKeys(db))['bluetooth:0001:0002'], undefined)
    all = await resetRemoteKeys(db, 'usb:1915:1025')
    assert.deepEqual(all['usb:1915:1025'], REMOTE_PRESETS['usb:1915:1025'])
  })
})
