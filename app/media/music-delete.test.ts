import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as assert from 'remix/assert'
import { before, describe, it } from 'remix/test'

import { db, migrateDatabase } from '../data/db.ts'
import { addToPlaylist, createPlaylist, loadPlaylist } from '../data/playlists.ts'
import { musicLibraries, songPairs, songs, songTrash, users } from '../data/tables.ts'
import type { MusicLibrary, Song, User } from '../data/tables.ts'
import { scanMusic } from './music-scan.ts'
import { DELETED_LIST, deleteSongs, purgeSongTrash, restoreSong } from './music-trash.ts'
import { differentSongs, loadPairs, sameSong, sameSongPass, undoLink } from './same-song.ts'
import type { ScanStatus } from './scan.ts'

// Deleting songs and Same song?, on short songs made with ffmpeg: two tunes, and the
// first one again in another format (the same song in another file).

let root: string
let library: MusicLibrary
let user: User

function tune(file: string, [a, b]: number[], codec: string[]) {
  // A minute of three sliding tones, one coming and going; other speeds sound nothing alike to the fingerprint
  // (about 0.61, as different real songs), the same ones in another format do (0.99).
  let sound = `0.4*sin(2*PI*t*(300+200*sin(t*${a})))+0.3*sin(2*PI*t*(500+300*sin(t*${b})))+0.2*sin(2*PI*t*(150+80*sin(t*${a * b})))*gt(sin(t*${b * 3})\\,0)`
  fs.mkdirSync(path.dirname(file), { recursive: true })
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=${sound}:d=60:s=22050`, ...codec, file])
}

const ONE = [0.7, 1.3]
const TWO = [1.9, 0.4]

async function scan() {
  let status: ScanStatus = { running: true, found: 0, added: 0, missing: 0, returned: 0, failed: [], finishedAt: null }
  await scanMusic(db, library, status)
  return status
}

const byPath = async (relativePath: string) => (await db.findOne(songs, { where: { relative_path: relativePath } })) as Song

before(async () => {
  await migrateDatabase()
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-music-'))
  fs.mkdirSync(path.join(root, 'Band/Record'), { recursive: true })
  tune(path.join(root, 'Band/Record/01 One.mp3'), ONE, ['-c:a', 'libmp3lame', '-b:a', '192k'])
  tune(path.join(root, 'Band/Record/02 Two.mp3'), TWO, ['-c:a', 'libmp3lame', '-b:a', '192k'])
  tune(path.join(root, 'Band/Copies/One.m4a'), ONE, ['-c:a', 'aac', '-b:a', '96k'])
  let now = Date.now()
  library = { id: 'lib', root_path: root, created_at: now }
  await db.create(musicLibraries, library)
  user = { id: 'u1', name: 'Tester', created_at: now, audio_language: null }
  await db.create(users, user)
})

describe('Deleting songs and Same song?', () => {
  it('asks whether two files that sound the same are one song, and never about different songs', async () => {
    let status = await scan()
    assert.equal(status.added, 3)
    await sameSongPass(db)
    let { open } = await loadPairs(db)
    assert.equal(open.length, 1)
    let paths = [open[0].a!.relative_path, open[0].b!.relative_path].sort()
    assert.deepEqual(paths, ['Band/Copies/One.m4a', 'Band/Record/01 One.mp3'])
    assert.ok(open[0].pair.score >= 0.75, `score ${open[0].pair.score}`)
  })

  it('deletes a song to the trash, hides it from playlists, lists it, and puts it back with its playlists', async () => {
    let two = await byPath('Band/Record/02 Two.mp3')
    let playlist = await createPlaylist(db, user, 'Mix', false)
    await addToPlaylist(db, playlist.id, [two.id], user)
    let { deleted } = await deleteSongs(db, [two.id], user)
    assert.equal(deleted, 1)
    assert.ok(!fs.existsSync(path.join(root, 'Band/Record/02 Two.mp3')))
    assert.equal((await db.find(songs, two.id))?.status, 'missing')
    assert.equal((await loadPlaylist(db, playlist.id))?.entries.length, 0)
    let list = JSON.parse(fs.readFileSync(path.join(root, DELETED_LIST), 'utf8'))
    assert.deepEqual(
      list.songs.map((s: { path: string; gone_at: string | null }) => [s.path, s.gone_at]),
      [['Band/Record/02 Two.mp3', null]],
    )
    // A scan doesn't bring it back, nor list it as new.
    assert.equal((await scan()).added, 0)

    let entry = (await db.findOne(songTrash, { where: { song_id: two.id } }))!
    await restoreSong(db, entry.id)
    assert.ok(fs.existsSync(path.join(root, 'Band/Record/02 Two.mp3')))
    assert.equal((await db.find(songs, two.id))?.status, 'ok')
    assert.equal((await loadPlaylist(db, playlist.id))?.entries.length, 1)
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, DELETED_LIST), 'utf8')).songs.length, 0)
  })

  it('"Same song" keeps the file picked, moves the playlists to it and trashes the other', async () => {
    let mp3 = await byPath('Band/Record/01 One.mp3')
    let m4a = await byPath('Band/Copies/One.m4a')
    let playlist = await createPlaylist(db, user, 'Ones', false)
    await addToPlaylist(db, playlist.id, [mp3.id], user)
    let { open } = await loadPairs(db)
    await sameSong(db, open[0].pair.id, m4a.id, user)
    assert.equal((await db.find(songs, mp3.id))?.status, 'missing')
    let entries = (await loadPlaylist(db, playlist.id))!.entries
    assert.deepEqual(
      entries.map((e) => e.song_id),
      [m4a.id],
    )
    assert.equal((await loadPairs(db)).open.length, 0)
  })

  it('deletes for good after the trash, keeping the song on the deleted list', async () => {
    await purgeSongTrash(db)
    let mp3Gone = !(await db.findOne(songs, { where: { relative_path: 'Band/Record/01 One.mp3' } }))
    assert.ok(mp3Gone)
    let list = JSON.parse(fs.readFileSync(path.join(root, DELETED_LIST), 'utf8'))
    assert.equal(list.songs.length, 1)
    assert.ok(list.songs[0].gone_at)
    assert.ok(!fs.existsSync(path.join(root, '.tms-trash', (await db.findOne(songTrash, { where: { relative_path: 'Band/Record/01 One.mp3' } }))!.id)))
  })

  it('a new file sounding like a missing song takes its place by itself, and Undo splits them', async () => {
    let two = await byPath('Band/Record/02 Two.mp3')
    let playlist = await createPlaylist(db, user, 'Twos', false)
    await addToPlaylist(db, playlist.id, [two.id], user)
    // Replaced outside TMS by a copy in another format.
    fs.rmSync(path.join(root, 'Band/Record/02 Two.mp3'))
    tune(path.join(root, 'Band/Record/02 Two.ogg'), TWO, ['-c:a', 'libvorbis', '-q:a', '3'])
    let status = await scan()
    assert.deepEqual([status.added, status.missing], [1, 1])
    await sameSongPass(db)
    let song = (await db.find(songs, two.id))!
    assert.equal(song.relative_path, 'Band/Record/02 Two.ogg')
    assert.equal(song.status, 'ok')
    assert.equal((await loadPlaylist(db, playlist.id))?.entries[0]?.song_id, two.id)
    assert.equal(await db.query(songs).where({ relative_path: 'Band/Record/02 Two.ogg' }).count(), 1)

    let linked = (await db.findOne(songPairs, { where: { kind: 'linked' } }))!
    await undoLink(db, linked.id)
    assert.equal((await db.find(songs, two.id))?.status, 'missing')
    await scan()
    await sameSongPass(db)
    let separate = await byPath('Band/Record/02 Two.ogg')
    assert.notEqual(separate.id, two.id)
    assert.equal((await db.find(songs, two.id))?.relative_path, 'Band/Record/02 Two.mp3')
  })

  it('"Different songs" is never asked again', async () => {
    tune(path.join(root, 'Band/Copies/Two again.mp3'), TWO, ['-c:a', 'libmp3lame', '-b:a', '128k'])
    await scan()
    await sameSongPass(db)
    let { open } = await loadPairs(db)
    assert.equal(open.length, 1)
    await differentSongs(db, open[0].pair.id)
    await sameSongPass(db)
    assert.equal((await loadPairs(db)).open.length, 0)
  })
})
