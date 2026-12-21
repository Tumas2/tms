import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { distinctNames, nameForCopy } from './igdb.ts'

describe('nameForCopy', () => {
  let ghostBabel = { name: 'Metal Gear: Ghost Babel', otherNames: ['Metal Gear Solid: Ghost Babel', 'Metal Gear Solid', 'METAL GEAR Ghost Babel'] }

  it("keeps the copy's own name when IGDB knows the game by it", () => {
    assert.equal(nameForCopy('Metal Gear Solid', ghostBabel), 'Metal Gear Solid')
  })

  it("prefers IGDB's main name when it's the copy's name too, for its spelling", () => {
    assert.equal(nameForCopy('Pokemon Red Version', { name: 'Pokémon Red Version', otherNames: ['Pokemon Red', 'Pokémon Rouge'] }), 'Pokémon Red Version')
  })

  it('uses the main name when none is close (the user searched another name)', () => {
    assert.equal(nameForCopy('MGS GBC', ghostBabel), 'Metal Gear: Ghost Babel')
  })
})

describe('distinctNames', () => {
  it('drops blanks, repeats and the names left out, comparing letters and digits', () => {
    assert.deepEqual(distinctNames(['Metal Gear Solid', '', 'METAL GEAR SOLID', 'Ghost Babel', 'Metal Gear: Ghost Babel'], ['Metal Gear Ghost Babel']), [
      'Metal Gear Solid',
      'Ghost Babel',
    ])
  })
})
