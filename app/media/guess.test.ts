import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { bestMatch, guessEpisode, movieSearches, searchTerms } from './guess.ts'

describe('searchTerms', () => {
  it('turns scene names into a title and a year', () => {
    assert.deepEqual(searchTerms('The.Sopranos.S01E03.1080p.BluRay.x264-GROUP.mkv'), { query: 'The Sopranos', year: null })
    assert.deepEqual(searchTerms('Heat.1995.1080p.BluRay.x264.mkv'), { query: 'Heat', year: 1995 })
    assert.deepEqual(searchTerms('Blade.Runner.2049.2017.2160p.UHD.mkv'), { query: 'Blade Runner 2049', year: 2017 })
    assert.deepEqual(searchTerms('The_Wire_1080p_WEB-DL.mkv'), { query: 'The Wire', year: null })
  })

  it('reads a year in brackets and drops group tags', () => {
    assert.deepEqual(searchTerms('Heat (1995).mkv'), { query: 'Heat', year: 1995 })
    assert.deepEqual(searchTerms('[SubsPlease] Frieren - 01 (1080p) [ABCD1234].mkv'), { query: 'Frieren', year: null })
  })

  it('leaves titles that are already clean, and years that are the title', () => {
    assert.deepEqual(searchTerms('The Sopranos'), { query: 'The Sopranos', year: null })
    assert.deepEqual(searchTerms('1917.mkv'), { query: '1917', year: null })
    assert.deepEqual(searchTerms('1917 (2019)'), { query: '1917', year: 2019 })
  })
})

describe('searchTerms in collections', () => {
  it('reads a year in square brackets and drops the number in the collection', () => {
    assert.deepEqual(
      searchTerms('25. Spectre.[2015].1080p.10bit.BluRay.x265.Dual.Audio.[Hindi+English].DD.5.1.MSubs.[-=GRP=-].mkv'),
      { query: 'Spectre', year: 2015 },
    )
    assert.deepEqual(searchTerms('Blade Runner 1982 The Final Cut 1080p 10bit BluRay 6CH x265 HEVC-GRP.mkv'), { query: 'Blade Runner', year: 1982 })
  })
})

describe('movieSearches', () => {
  it('tries the folder when the file name says nothing', () => {
    let searches = movieSearches('Avatar The Way of Water 2022 2160p DSNP WEB-DL DDPA 5 1 DV HDR H 265-GRP/output_sample-4.mp4')
    assert.deepEqual(searches[1], { query: 'Avatar The Way of Water', year: 2022 })
  })
})

describe('guessEpisode', () => {
  it('reads SxxEyy names', () => {
    assert.deepEqual(
      guessEpisode('the-sopranos/The Sopranos (1999) S03 (1080p AMZN WEB-DL H265 SDR DDP 2.0 English - GRP)/The Sopranos (1999) S03E04 (1080p AMZN WEB-DL H265 SDR DDP 2.0 English - GRP).mkv'),
      { show: 'The Sopranos', year: 1999, season: 3, episode: 4 },
    )
    assert.deepEqual(guessEpisode('The Sopranos S05 br avc-grp/The.Sopranos.S05E10.Cold.Cuts.1080p.BluRay.DDP5.1.AVC-GRP.mkv'), {
      show: 'The Sopranos',
      year: null,
      season: 5,
      episode: 10,
    })
    assert.deepEqual(guessEpisode('Dimension.20.S26.Cloudward.Ho.720p.DRPO.WEB-DL.AAC2.0.x264-GRP/Dimension.20.S26E17.Revelations.in.the.Ruins.720p.DRPO.WEB-DL.AAC2.0.x264-GRP.mkv'), {
      show: 'Dimension 20',
      year: null,
      season: 26,
      episode: 17,
    })
  })

  it('reads anime names and takes the show from the folder when the file has none', () => {
    assert.deepEqual(guessEpisode('One Piece Kai/Episode 39.mkv'), { show: 'One Piece Kai', year: null, season: 1, episode: 39 })
    assert.deepEqual(guessEpisode('[MTBB] Mushoku Tensei S2 (BD 1080p)/[MTBB] Mushoku Tensei S2 - 12 (BD 1080p) [5E444BE0].mkv'), {
      show: 'Mushoku Tensei',
      year: null,
      season: 2,
      episode: 12,
    })
  })
})

describe('more episode names', () => {
  it('reads numbers with a version or a part, and skips folders of extras', () => {
    assert.equal(guessEpisode('[MTBB] Mushoku Tensei (BD 1080p)/[MTBB] Mushoku Tensei - 01v3 [0C3C916A].mkv').episode, 1)
    assert.equal(guessEpisode('One Piece Kai/Episode 53A.mkv').episode, 53)
    assert.equal(guessEpisode('[MTBB] Mushoku Tensei (BD 1080p)/NC/[MTBB] Mushoku Tensei - NCED1 [8B9B5D8D].mkv').show, 'Mushoku Tensei')
  })
})

describe('bestMatch', () => {
  let result = (title: string, year: number | null, votes: number) => ({ title, originalTitle: null, year, votes })
  it('prefers the same title, then the same year, then the well known one', () => {
    let results = [result('A Christmas in New Hope', 2024, 20), result('Star Wars', 1977, 21000)]
    assert.equal(bestMatch(results, 'A New Hope', null)?.title, 'Star Wars')
    let golden = [result('GoldenEye: The Secret Files - The Cast', 1995, 3), result('GoldenEye', 1995, 6000)]
    assert.equal(bestMatch(golden, 'GoldenEye', 1995)?.title, 'GoldenEye')
  })
})
