import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { coverText } from './cards.tsx'

describe('coverText', () => {
  it('drops a leading number, the file extension and odd spacing', () => {
    assert.equal(coverText('1 - Nancy Drew Dossier：   Resorting to Danger! - Part 1.mkv'), 'Nancy Drew Dossier: Resorting to Danger! - Part 1')
  })

  it('turns file-name look-alikes back into the real characters', () => {
    assert.equal(coverText('3 - Nancy Drew Dossier： Resorting to Danger! - FINALE ⧸ Sims 2.mkv'), 'Nancy Drew Dossier: Resorting to Danger! - FINALE / Sims 2')
  })

  it('leaves ordinary titles alone', () => {
    assert.equal(coverText('1984'), '1984')
    assert.equal(coverText('9-1-1'), '9-1-1')
    assert.equal(coverText('The Trolls of Wall Street'), 'The Trolls of Wall Street')
  })
})
