import * as assert from 'remix/assert'
import { before, describe, it } from 'remix/test'

import { db, migrateDatabase } from '../../data/db.ts'
import { saveFileId } from '../../data/games.ts'
import { devices, gameFiles, gameLibraries, games, users } from '../../data/tables.ts'
import type { GameFile } from '../../data/tables.ts'
import { readSave, saveInfo } from '../../media/game-saves.ts'
import { userCookie } from '../../middleware/user.ts'
import { router } from '../../router.ts'
import { routes } from '../../routes.ts'

// A game on several discs shares one memory card: its in-game save is kept under
// Disc 1, whichever disc is played; quick saves stay per disc.

const USER = '01USERDISCSAVES0000000000A'
const disc = (n: number, extra = ''): GameFile => ({
  id: `01DISC${n}${extra}`.padEnd(26, '0'), game_id: 'ff9', library_id: 'lib-g', relative_path: `ff9/Disc ${n}${extra}.7z`,
  kind: 'rom', label: `USA · Disc ${n}${extra} · v1.1`, size: 1, status: 'ok', created_at: 1,
})
const files = [disc(1), disc(2), disc(3)]

describe('discs share one memory card', () => {
  it('keeps every disc’s in-game save under Disc 1', () => {
    assert.equal(saveFileId(files[2], files), files[0].id)
    assert.equal(saveFileId(files[0], files), files[0].id)
  })

  it('leaves single-disc games and other versions alone', () => {
    let single = { ...disc(1), id: '01SINGLE'.padEnd(26, '0'), label: 'USA' }
    assert.equal(saveFileId(single, [single]), single.id)
    // Disc 2 of a version whose Disc 1 isn't there keeps its own.
    let lonely = { ...disc(2), id: '01LONELY'.padEnd(26, '0'), label: 'Europe · Disc 2' }
    assert.equal(saveFileId(lonely, [...files, lonely]), lonely.id)
  })

  describe('through the server', () => {
    let cookie = ''
    before(async () => {
      await migrateDatabase()
      let now = Date.now()
      await db.create(users, { id: USER, name: 'Anna', created_at: now, audio_language: null })
      await db.create(gameLibraries, { id: 'lib-g', root_path: '/nowhere', created_at: now })
      await db.create(games, {
        id: 'ff9', title: 'Final Fantasy IX', console: 'ps1', year: null, description: null, genres: null, igdb_id: null,
        online_checked_at: now, scan_key: 'final fantasy ix', other_names: '', created_at: now, updated_at: now,
      })
      for (let file of files) await db.create(gameFiles, file)
      cookie = (await userCookie.serialize(USER)).split(';')[0]
    })

    it('the play page for Disc 3 reads and writes the shared save, saying which disc', async () => {
      let page = await (await router.fetch(new Request(new URL(`${routes.gamePages.play.href({ gameId: 'ff9' })}?file=${files[2].id}`, 'http://localhost'), { headers: { Cookie: cookie } }))).text()
      let expected = `${routes.gamePages.saveRead.href({ fileId: files[0].id, kind: 'save' })}?file=${files[2].id}`
      assert.ok(page.includes(JSON.stringify(expected).slice(1, -1)), 'the shared save address is on the page')
    })

    it('a save from Disc 3 lands under Disc 1 and remembers Disc 3', async () => {
      let url = new URL(`${routes.gamePages.saveWrite.href({ fileId: files[0].id, kind: 'save' })}?file=${files[2].id}`, 'http://localhost')
      let response = await router.fetch(new Request(url, { method: 'POST', body: new Uint8Array([1, 2, 3]), headers: { Cookie: cookie, 'x-tms-device': 'tv' } }))
      assert.equal(response.status, 204)
      assert.deepEqual([...readSave(USER, files[0].id, 'save')!], [1, 2, 3])
      assert.equal(saveInfo(USER, files[0].id, 'save')!.fileId, files[2].id)
      assert.equal(readSave(USER, files[2].id, 'save'), null)
      // Read back with when TMS got it, for the apps' "newest wins".
      let read = await router.fetch(new Request(new URL(routes.gamePages.saveRead.href({ fileId: files[0].id, kind: 'save' }), 'http://localhost'), { headers: { Cookie: cookie } }))
      assert.equal(read.headers.get('x-tms-saved-at'), String(saveInfo(USER, files[0].id, 'save')!.updatedAt))
    })

    it('keeps save states per device, with their emulator and picture, also by ?user=', async () => {
      let PHONE = 'android-0123456789ab'
      let base = (kind: string, device = PHONE) => `${routes.gamePages.saveWrite.href({ fileId: files[1].id, kind })}?user=${USER}&device=${device}`
      await db.create(devices, { id: PHONE, name: "Anna's Z Fold6", kind: 'phone', created_at: 1, last_seen: 1 })
      let save = await router.fetch(new Request(new URL(base('state-3'), 'http://localhost'), { method: 'POST', body: new Uint8Array([9, 9]), headers: { 'x-tms-device': 'phone', 'x-tms-emulator': 'phone:pcsx_rearmed' } }))
      assert.equal(save.status, 204)
      assert.ok((await db.find(devices, PHONE))!.last_seen > 1, 'saving counts as seen')
      let picture = await router.fetch(new Request(new URL(`${routes.gamePages.pictureWrite.href({ fileId: files[1].id, kind: 'state-3' })}?user=${USER}&device=${PHONE}`, 'http://localhost'), { method: 'POST', body: new Uint8Array([0xff, 0xd8, 1]) }))
      assert.equal(picture.status, 204)
      // A state needs its device; slot 9 doesn't exist.
      assert.equal((await router.fetch(new Request(new URL(`${routes.gamePages.saveWrite.href({ fileId: files[1].id, kind: 'state-1' })}?user=${USER}`, 'http://localhost'), { method: 'POST', body: new Uint8Array([1]) }))).status, 400)
      assert.equal((await router.fetch(new Request(new URL(base('state-9'), 'http://localhost'), { method: 'POST', body: new Uint8Array([1]) }))).status, 404)
      // Asked by the TV: its own (empty) slots first, then the phone's.
      let TV = 'box-aaaaaaaaaaaa'
      let list = await (await router.fetch(new Request(new URL(`${routes.gamePages.states.href({ fileId: files[1].id })}?user=${USER}&device=${TV}`, 'http://localhost')))).json()
      assert.deepEqual(list.devices.map((d: { id: string; current: boolean }) => [d.id, d.current]), [[TV, true], [PHONE, false]])
      assert.equal(list.devices[0].slots.length, 8)
      let three = list.devices[1].slots.find((slot: { slot: number }) => slot.slot === 3)
      assert.equal(list.devices[1].name, "Anna's Z Fold6")
      assert.equal(three.emulator, 'phone:pcsx_rearmed')
      assert.ok(three.picture.includes(`device=${PHONE}`))
      // The TV reads the phone's state by its device.
      let read = await router.fetch(new Request(new URL(base('state-3'), 'http://localhost')))
      assert.deepEqual([...new Uint8Array(await read.arrayBuffer())], [9, 9])
    })

    it('the game page lists the states, folded away, by device', async () => {
      let page = await (await router.fetch(new Request(new URL(routes.gamePages.show.href({ gameId: 'ff9' }), 'http://localhost'), { headers: { Cookie: cookie } }))).text()
      assert.match(page, /Save states · 1/)
      assert.ok(page.includes('state=android-0123456789ab:3'))
    })

    it('a device that comes back as another takes its states over', async () => {
      let response = await router.fetch(new Request(new URL(routes.devicesApi.save.href({ deviceId: 'android-ffffffffffff' }), 'http://localhost'), { method: 'POST', body: JSON.stringify({ claim: 'android-0123456789ab' }), headers: { 'Content-Type': 'text/plain' } }))
      assert.equal(response.status, 200)
      assert.equal((await response.json()).device.name, "Anna's Z Fold6")
      assert.equal(await db.find(devices, 'android-0123456789ab'), null)
      assert.ok(saveInfo(USER, files[1].id, 'state-3', 'android-ffffffffffff'))
    })

    it('the game page says Continue for the disc played last', async () => {
      let page = await (await router.fetch(new Request(new URL(routes.gamePages.show.href({ gameId: 'ff9' }), 'http://localhost'), { headers: { Cookie: cookie } }))).text()
      assert.match(page, /share one memory card/)
      assert.ok(page.includes(`?file=${files[2].id}"`) && /Continue/.test(page))
      assert.equal((page.match(/Continue this version/g) ?? []).length, 1)
    })
  })
})
