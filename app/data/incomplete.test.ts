import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { findIncomplete, incompleteNote } from './incomplete.ts'

describe('files that stop early', () => {
  it('says where a cut off file stops', () => {
    assert.equal(incompleteNote(8346, 3100, [3100]), 'This file looks incomplete: it stops after 51 min of 2 h 19 min.')
  })

  it('says when the picture ends before the sound', () => {
    assert.equal(incompleteNote(14119, 13421, [14119]), 'This file looks incomplete: the picture ends after 3 h 43 min, the sound after 3 h 55 min.')
  })

  it('is fine with one longer sound track, and small differences', () => {
    assert.equal(incompleteNote(7823, 7018, [7823, 7018]), null)
    assert.equal(incompleteNote(8668, 8651, [8651, 8668]), null)
    assert.equal(incompleteNote(1200, 1199, []), null)
    assert.equal(incompleteNote(0, 100, [100]), null)
  })

  it('is found among other notes of a prepared file', () => {
    let note = incompleteNote(8346, 3100, [3100])!
    assert.equal(findIncomplete([{ process_status: 'done', process_error: `Subtitle 3 was skipped.\n${note}` }]), note)
    assert.equal(findIncomplete([{ process_status: 'failed', process_error: 'broken' }]), null)
  })
})
