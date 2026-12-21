import * as assert from 'remix/assert'
import { before, describe, it } from 'remix/test'

import { db, migrateDatabase } from './db.ts'
import { addToQueue, albumList, nextSong, onSongPlayed, playList, previousSong, saveSongPosition, setMode } from './music-player.ts'
import { applyChange } from './playlist-changes.ts'
import { musicLibraries, songPlays, songs, users } from './tables.ts'
import type { User } from './tables.ts'

// Playing music: a list plays in order (or shuffled), the queue goes first, repeat
// goes around, and a song counts as played after 30 seconds.

let user: User
const titles = ['One', 'Two', 'Three', 'Four']

before(async () => {
  await migrateDatabase()
  let now = Date.now()
  user = { id: 'u1', name: 'Tester', created_at: now, audio_language: null }
  await db.create(users, user)
  await db.create(musicLibraries, { id: 'lib', root_path: '/music', created_at: now })
  let row = (id: string, title: string, track: number | null, album: string | null) => ({
    id,
    library_id: 'lib',
    relative_path: `${id}.mp3`,
    title,
    artist: 'Band',
    album,
    album_artist: null,
    track,
    disc: null,
    year: null,
    duration: 200,
    codec: 'mp3',
    bitrate: null,
    size: null,
    modified_at: null,
    audio_hash: null,
    cover: null,
    convert_status: 'none' as const,
    convert_error: null,
    status: 'ok' as const,
    created_at: now,
    updated_at: now,
  })
  for (let [i, title] of titles.entries()) await db.create(songs, row(`s${i + 1}`, title, i + 1, 'Record'))
  await db.create(songs, row('loose', 'Loose', null, null))
})

describe('Playing music', () => {
  it('plays an album in order from the song pressed, then stops at its end', async () => {
    let first = await playList(db, user, albumList('Band', 'Record'), { songId: 's3' })
    assert.equal(first?.title, 'Three')
    assert.equal((await nextSong(db, user, { ended: true }))?.title, 'Four')
    assert.equal(await nextSong(db, user, { ended: true }), null)
    assert.equal((await previousSong(db, user))?.title, 'Three')
  })

  it('plays the queue first, then carries on with the list', async () => {
    await playList(db, user, albumList('Band', 'Record'), {})
    await addToQueue(db, user.id, ['loose'], 'end')
    await addToQueue(db, user.id, ['s4'], 'next')
    assert.deepEqual(
      [await nextSong(db, user, { ended: true }), await nextSong(db, user, { ended: true }), await nextSong(db, user, { ended: true })].map((s) => s?.title),
      ['Four', 'Loose', 'Two'],
    )
  })

  it('shuffles every song once, keeps the one playing, and repeats', async () => {
    let start = await playList(db, user, albumList('Band', 'Record'), { songId: 's2', shuffle: true })
    assert.equal(start?.title, 'Two')
    let heard = [start!.title]
    for (let i = 0; i < 3; i++) heard.push((await nextSong(db, user, { ended: true }))!.title)
    assert.deepEqual([...heard].sort(), [...titles].sort())
    await setMode(db, user, { repeat: 'all' })
    assert.ok(await nextSong(db, user, { ended: true }), 'repeat all goes around')
    await setMode(db, user, { repeat: 'one' })
    let now = (await nextSong(db, user, { ended: false }))!.title
    assert.equal((await nextSong(db, user, { ended: true }))?.title, now, 'repeat one plays it again when it ends')
  })

  it('counts a play once the song has played 30 seconds', async () => {
    let session = await playList(db, user, albumList('Band', 'Record'), { songId: 's1' })
    let before = await db.query(songPlays).count()
    await saveSongPosition(db, user.id, session!.itemId, 10, false)
    await saveSongPosition(db, user.id, session!.itemId, 31, false)
    await saveSongPosition(db, user.id, session!.itemId, 60, false)
    assert.equal((await db.query(songPlays).count()) - before, 1)
  })

  it('playlists keep their order, moves songs, and plays as a list', async () => {
    let { addToPlaylist, canChangeSongs, canSee, createPlaylist, loadPlaylist, moveInPlaylist } = await import('./playlists.ts')
    let playlist = await createPlaylist(db, user, 'Gym', false)
    await addToPlaylist(db, playlist.id, ['s4', 'loose', 's1'], user)
    let entries = (await loadPlaylist(db, playlist.id))!.entries
    await moveInPlaylist(db, entries[2].id, 0)
    assert.deepEqual((await loadPlaylist(db, playlist.id))!.entries.map((entry) => entry.song.title), ['One', 'Four', 'Loose'])
    assert.equal((await playList(db, user, `playlist:${playlist.id}`, {}))?.title, 'One')
    // Just mine: others don't see it; shared: they see it and can add to it.
    let other = { ...user, id: 'u2' }
    assert.ok(!canSee(playlist, other))
    assert.ok(canSee({ ...playlist, shared: true }, other) && canChangeSongs({ ...playlist, shared: true }, other))
  })

  it('applies playlist changes made away from home, once, keeping their ids', async () => {
    let { applyChange } = await import('./playlist-changes.ts')
    let { loadPlaylist } = await import('./playlists.ts')
    let made = { kind: 'create' as const, playlistId: 'phone-list', name: 'Trip', shared: true }
    let added = { kind: 'add' as const, playlistId: 'phone-list', songIds: ['s1', 's2'], entryIds: ['e1', 'e2'] }
    for (let change of [made, added, made, added]) await applyChange(db, user, change)
    await applyChange(db, user, { kind: 'remove', playlistId: 'phone-list', entryId: 'e1' })
    let list = await loadPlaylist(db, 'phone-list')
    assert.equal(list?.playlist.name, 'Trip')
    assert.deepEqual(list?.entries.map((entry) => entry.id), ['e2'])
  })

  it('counts songs played away from home once, however often the phone sends them', async () => {
    let heard: string[] = []
    onSongPlayed((play) => heard.push(play.songId))
    await playList(db, user, albumList('Band', 'Record'), { songId: 's2' })
    await saveSongPosition(db, user.id, 's2', 31, false)
    onSongPlayed(null)
    assert.deepEqual(heard, ['s2'])
    let before = await db.query(songPlays).where({ song_id: 's4' }).count()
    let play = { kind: 'play' as const, playId: 'p-away-1', songId: 's4', at: Date.now() - 3600_000 }
    await applyChange(db, user, play)
    await applyChange(db, user, play)
    assert.equal(await db.query(songPlays).where({ song_id: 's4' }).count(), before + 1)
  })
})
