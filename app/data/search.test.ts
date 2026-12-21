import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { markWords, queryWords, scoreFields, snippet } from './search.ts'

describe('search matching', () => {
  it('ignores case and accents', () => {
    assert.deepEqual(queryWords('  Pokemon  BLÅ '), ['pokemon', 'bla'])
    assert.ok(scoreFields([{ label: null, text: 'Pokémon Blå' }], queryWords('pokemon bla')).score > 0)
  })

  it('needs every word, but they may be in different fields', () => {
    let fields = [
      { label: null, text: 'Salt' },
      { label: 'in the show notes', text: 'Sodium and blood pressure' },
    ]
    assert.equal(scoreFields(fields, ['salt', 'pepper']).score, 0)
    let found = scoreFields(fields, ['salt', 'sodium'])
    assert.ok(found.score > 0)
    assert.equal(found.field?.label, 'in the show notes')
  })

  it('ranks a title match above a description match', () => {
    let title = scoreFields([{ label: null, text: 'Dune' }], ['dune'])
    let other = scoreFields([{ label: null, text: 'Arrival' }, { label: 'in the description', text: 'like Dune' }], ['dune'])
    assert.ok(title.score > other.score)
  })

  it('marks words in the original text', () => {
    assert.deepEqual(markWords('Café Blå', ['cafe']), [
      { text: 'Café', hit: true },
      { text: ' Blå', hit: false },
    ])
  })

  it('cuts long text around the first match', () => {
    let text = `${'word '.repeat(60)}needle ${'more '.repeat(60)}`
    let cut = snippet(text, ['needle'])
    assert.ok(cut.startsWith('…') && cut.endsWith('…') && cut.includes('needle'))
  })
})

describe('where a match is shown', () => {
  it('picks the field with the most words', () => {
    let fields = [
      { label: null, text: 'Project Hail Mary' },
      { label: 'chapter', text: 'Chapter 01' },
      { label: 'chapter', text: 'Chapter 05' },
    ]
    assert.equal(scoreFields(fields, ['chapter', '05']).field?.text, 'Chapter 05')
  })
})
