import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { convertNeeded } from '../data/music.ts'
import { songInfo } from './music-scan.ts'

// Music: a song's info from its tags, with the tidy's folders filling in.

describe('Music', () => {
  it('takes the tags first', () => {
    let info = songInfo('Dragonforce/Inhuman Rampage/01 Through the Fire and Flames.mp3', {
      title: 'Through the Fire and Flames',
      artist: 'DragonForce',
      album: 'Inhuman Rampage',
      track: '1/8',
      disc: '1/1',
      date: '2006-01-09',
    })
    assert.deepEqual(info, {
      title: 'Through the Fire and Flames',
      artist: 'DragonForce',
      album: 'Inhuman Rampage',
      album_artist: null,
      track: 1,
      disc: 1,
      year: 2006,
    })
  })

  it('fills in from Artist/Album/NN Title when tags are missing', () => {
    let info = songInfo('The Midnight/Endless Summer/1-04 Jason (feat. Nikki Flores).mp3', {})
    assert.equal(info.title, 'Jason (feat. Nikki Flores)')
    assert.equal(info.artist, 'The Midnight')
    assert.equal(info.album, 'Endless Summer')
    assert.equal(info.track, 4)
    assert.equal(info.disc, 1)
  })

  it('knows "Unknown Artist" and an "Unknown" album mean nothing is known', () => {
    let info = songInfo('Unknown Artist/Unknown/Hometown.mp3', {})
    assert.deepEqual([info.title, info.artist, info.album, info.track], ['Hometown', null, null, null])
    // A number at the start of a loose song's name is part of its title.
    assert.equal(songInfo('MDK/Unknown/1999.mp3', {}).title, '1999')
  })

  it("makes a playable copy only of what browsers can't play", () => {
    assert.ok(!convertNeeded('mp3'))
    assert.ok(!convertNeeded('flac'))
    assert.ok(convertNeeded('wmav2'))
    assert.ok(convertNeeded('alac'))
  })
})
