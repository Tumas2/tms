import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { playCore } from '../data/consoles.ts'
import { router } from '../router.ts'
import { routes } from '../routes.ts'
import { BIOS_SIZE, checkPs2Bios, isPs2BiosName } from './ps2-bios.ts'

// PlayStation 2: plays in the TMS apps only, with the owner's own BIOS.

describe('PS2', () => {
  it('plays in the apps, not in a browser, with save states', () => {
    assert.deepEqual(playCore('ps2'), { core: 'ps2', boxOnly: false, appOnly: true })
    assert.deepEqual(playCore('switch'), { core: 'switch', boxOnly: true, appOnly: true })
    assert.equal(playCore('gba')?.appOnly, false)
  })

  it('takes a BIOS dump, not just any file', () => {
    assert.ok(isPs2BiosName('SCPH-70012_BIOS_V12_USA_200.bin'))
    assert.ok(isPs2BiosName('SCPH-39001.nvm'))
    assert.ok(!isPs2BiosName('../secret.bin'))
    assert.ok(!isPs2BiosName('game.iso'))
    assert.equal(checkPs2Bios([{ name: 'SCPH-70012.bin', size: BIOS_SIZE }, { name: 'SCPH-70012.nvm', size: 1024 }]), null)
    assert.match(checkPs2Bios([{ name: 'SCPH-70012.nvm', size: 1024 }]) ?? '', /4 MB/)
    assert.match(checkPs2Bios([{ name: 'Jak.iso', size: BIOS_SIZE }]) ?? '', /end in/)
  })

  it('serves a BIOS file by its name, with the dot as it is or written %2E (Chromium writes it back)', async () => {
    let href = routes.gamePages.ps2Bios.href({ name: 'SCPH-1.bin' })
    assert.ok(href.endsWith('SCPH-1.bin') || href.endsWith('SCPH-1%2Ebin'), href)
    for (let path of ['/ps2-bios/SCPH-1.bin', '/ps2-bios/SCPH-1%2Ebin', '/switch-keys/prod.keys', '/switch-keys/prod%2Ekeys']) {
      let response = await router.fetch(new Request(new URL(path, 'http://localhost')))
      // No such file in the test data: found by the route (404 from the handler, 'Not found'), not unmatched.
      assert.equal(await response.text(), 'Not found', path)
    }
  })
})
