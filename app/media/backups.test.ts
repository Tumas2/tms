import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { backupsToKeep, lastDue } from './backups.ts'
import type { BackupInfo } from './backups.ts'

// One backup a night at 03:00 for `nights` nights before `now`.
function nightly(now: Date, nights: number): BackupInfo[] {
  let result: BackupInfo[] = []
  for (let i = 0; i < nights; i++) {
    let time = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i, 3, 0).getTime()
    result.push({ name: `b${i}`, time, size: 1, reason: null, migrations: [] })
  }
  return result
}

describe('backupsToKeep', () => {
  it('keeps 7 days, 4 weeks and 12 months: about 23 of a year of nightly backups', () => {
    let now = new Date(2026, 9, 13, 12, 0)
    let backups = nightly(now, 400)
    let keep = backupsToKeep(backups, now.getTime())
    for (let i = 0; i < 7; i++) assert.ok(keep.has(`b${i}`), `night ${i} is kept`)
    assert.ok(keep.size >= 20 && keep.size <= 24, `kept ${keep.size}`)
    // Nothing older than about 12 months.
    let oldest = Math.min(...backups.filter((b) => keep.has(b.name)).map((b) => b.time))
    assert.ok(now.getTime() - oldest < 366 * 24 * 3600_000)
  })

  it('keeps every backup from the last day, even several in one day', () => {
    let now = new Date(2026, 9, 13, 22, 0)
    let backups = [10, 12, 21].map((hour, i) => ({ name: `t${i}`, time: new Date(2026, 9, 13, hour).getTime(), size: 1, reason: null, migrations: [] }))
    assert.equal(backupsToKeep(backups, now.getTime()).size, 3)
  })

  it('keeps only the newest of an older day', () => {
    let now = new Date(2026, 9, 13, 22, 0)
    let backups = [10, 12].map((hour, i) => ({ name: `o${i}`, time: new Date(2026, 9, 10, hour).getTime(), size: 1, reason: null, migrations: [] }))
    let keep = backupsToKeep(backups, now.getTime())
    assert.ok(keep.has('o1'))
    assert.ok(!keep.has('o0'))
  })
})

describe('lastDue', () => {
  it('is today at 3:00 after 3:00, yesterday at 3:00 before', () => {
    assert.equal(lastDue(new Date(2026, 9, 13, 3, 30)), new Date(2026, 9, 13, 3).getTime())
    assert.equal(lastDue(new Date(2026, 9, 13, 2, 59)), new Date(2026, 9, 12, 3).getTime())
  })
})
