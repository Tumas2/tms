import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { decideUpdate, lastUpdateTime } from './updates.ts'

let at = (day: number, hour: number, minute = 0) => new Date(2026, 9, day, hour, minute)
let base = { time: '04:00', checkedAt: null, requested: false, lastPlayback: 0 }

describe('decideUpdate', () => {
  it('updates at the chosen time, once a night', () => {
    assert.equal(decideUpdate({ ...base, now: at(14, 4, 1) }).due, true)
    assert.equal(decideUpdate({ ...base, now: at(14, 4, 30), checkedAt: at(14, 4, 1).getTime() }).due, false)
    assert.equal(decideUpdate({ ...base, now: at(15, 4, 1), checkedAt: at(14, 4, 1).getTime() }).due, true)
  })

  it('not outside the 3 hours after the update time', () => {
    assert.equal(decideUpdate({ ...base, now: at(14, 3, 59) }).due, false)
    assert.equal(decideUpdate({ ...base, now: at(14, 7, 1) }).due, false)
    assert.equal(decideUpdate({ ...base, now: at(14, 22, 0) }).due, false)
  })

  it('waits while something is playing', () => {
    let now = at(14, 4, 20)
    assert.equal(decideUpdate({ ...base, now, lastPlayback: at(14, 4, 15).getTime() }).due, false)
    assert.equal(decideUpdate({ ...base, now, lastPlayback: at(14, 4, 5).getTime() }).due, true)
  })

  it('Update now goes right away, at any time', () => {
    assert.equal(decideUpdate({ ...base, now: at(14, 15, 0), requested: true, lastPlayback: at(14, 14, 59).getTime() }).due, true)
  })

  it('handles an update time just before midnight', () => {
    assert.equal(lastUpdateTime('23:30', at(15, 0, 30)), at(14, 23, 30).getTime())
    assert.equal(decideUpdate({ ...base, time: '23:30', now: at(15, 0, 30) }).due, true)
  })
})
