import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { linkLabel, parseLinkUrl } from './links.ts'

describe('parseLinkUrl', () => {
  it('accepts addresses with or without https://', () => {
    assert.equal(parseLinkUrl('https://www.youtube.com/@veritasium'), 'https://www.youtube.com/@veritasium')
    assert.equal(parseLinkUrl('  patreon.com/someone '), 'https://patreon.com/someone')
  })

  it('refuses what is not a web address', () => {
    assert.equal(parseLinkUrl(''), null)
    assert.equal(parseLinkUrl('javascript:alert(1)'), null)
    assert.equal(parseLinkUrl('just words'), null)
    assert.equal(parseLinkUrl('localhost'), null)
  })
})

describe('linkLabel', () => {
  it('uses the label when there is one', () => {
    assert.equal(linkLabel({ label: 'Merch', url: 'https://shop.example.com' }), 'Merch')
  })

  it('names well-known sites, or shows the domain', () => {
    assert.equal(linkLabel({ label: null, url: 'https://www.youtube.com/@veritasium' }), 'YouTube')
    assert.equal(linkLabel({ label: null, url: 'https://www.patreon.com/someone' }), 'Patreon')
    assert.equal(linkLabel({ label: null, url: 'https://www.example.com/about' }), 'example.com')
  })
})
