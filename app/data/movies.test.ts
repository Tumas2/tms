import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { looksLikeMovie } from './movies.ts'

describe('looksLikeMovie', () => {
  it('spots movie folders and names', () => {
    assert.equal(looksLikeMovie('One Piece/Movies/Strong World.mkv'), true)
    assert.equal(looksLikeMovie('Demon Slayer/Demon Slayer - The Movie - Mugen Train.mkv'), true)
    assert.equal(looksLikeMovie('Ghibli/Film/Spirited Away.mkv'), true)
  })

  it('leaves episodes alone', () => {
    assert.equal(looksLikeMovie('One Piece/Season 01/One Piece - S01E01.mkv'), false)
    assert.equal(looksLikeMovie('Moviestar Show/S01E01.mkv'), false)
  })
})
