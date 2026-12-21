import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { clientBridge, compareBridge } from './bridge.ts'

describe('bridge levels', () => {
  it('counts a missing or odd bridge as level 1', () => {
    assert.deepEqual(clientBridge(undefined), { oldest: 1, newest: 1 })
    assert.deepEqual(clientBridge({ oldest: 'two', newest: 0 }), { oldest: 1, newest: 1 })
    assert.deepEqual(clientBridge({ oldest: 3, newest: 2 }), { oldest: 3, newest: 3 })
    assert.deepEqual(clientBridge({ oldest: 1, newest: 4 }), { oldest: 1, newest: 4 })
  })

  it('compares an app with the server', () => {
    let server = { level: 3, oldest: 2 }
    assert.equal(compareBridge(server, { oldest: 1, newest: 3 }), 'ok')
    assert.equal(compareBridge(server, { oldest: 3, newest: 5 }), 'ok')
    assert.equal(compareBridge(server, { oldest: 1, newest: 2 }), 'missing')
    assert.equal(compareBridge(server, { oldest: 1, newest: 1 }), 'update-client')
    assert.equal(compareBridge(server, { oldest: 4, newest: 5 }), 'update-server')
  })

  it('today: everything is level 1, so nothing shows', () => {
    assert.equal(compareBridge({ level: 1, oldest: 1 }, clientBridge(undefined)), 'ok')
  })
})
