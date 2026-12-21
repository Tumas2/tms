import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { audioCodes, preferredAudio } from './languages.ts'

describe('preferredAudio', () => {
  it('picks the track in the language, by its code', () => {
    let tracks = [{ lang: 'por', name: 'Brazilian' }, { lang: 'eng', name: 'English' }]
    assert.equal(preferredAudio(tracks, audioCodes(null)), 1)
    assert.equal(preferredAudio(tracks, audioCodes('pt')), 0)
    assert.equal(preferredAudio([{ lang: 'en-US', name: null }], audioCodes('en')), 0)
  })

  it('skips commentaries when there is another track', () => {
    let tracks = [{ lang: 'eng', name: "Director's commentary" }, { lang: 'eng', name: 'Stereo' }]
    assert.equal(preferredAudio(tracks, audioCodes('en')), 1)
    assert.equal(preferredAudio([tracks[0]], audioCodes('en')), 0)
  })

  it('keeps the default when nothing matches', () => {
    assert.equal(preferredAudio([{ lang: 'jpn', name: 'Japanese' }, { lang: 'und', name: null }], audioCodes('sv')), -1)
  })
})
