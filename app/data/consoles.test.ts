import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { consoleById, consoleForFolder, isGameFile } from './consoles.ts'

describe('console folders', () => {
  it('guesses the console from a folder name', () => {
    assert.equal(consoleForFolder('ps1')?.id, 'ps1')
    assert.equal(consoleForFolder('PlayStation')?.id, 'ps1')
    assert.equal(consoleForFolder('Nintendo 64')?.id, 'n64')
    assert.equal(consoleForFolder('GBA')?.id, 'gba')
    assert.equal(consoleForFolder('nds')?.id, 'nds')
    assert.equal(consoleForFolder('nsw')?.id, 'switch')
    assert.equal(consoleForFolder('Game Boy Color')?.id, 'gbc')
    assert.equal(consoleForFolder('misc'), null)
  })

  it('takes ROMs, packed games and disc images', () => {
    let gba = consoleById('gba')
    assert.ok(isGameFile(gba, 'Golden Sun (U).gba', []))
    assert.ok(isGameFile(gba, 'Golden Sun (U).zip', []))
    assert.ok(isGameFile(gba, 'Golden Sun (U).7z', []))
    assert.ok(!isGameFile(gba, 'readme.txt', []))
    assert.ok(!isGameFile(gba, 'Golden Sun.iso', []))
    let ps1 = consoleById('ps1')
    let files = ['Crash (USA).cue', 'Crash (USA).bin', 'Rayman.bin']
    assert.ok(isGameFile(ps1, 'Crash (USA).cue', files))
    assert.ok(!isGameFile(ps1, 'Crash (USA).bin', files))
    assert.ok(isGameFile(ps1, 'Rayman.bin', files))
    assert.ok(!isGameFile(ps1, 'Crash (USA) (Track 2).bin', ['Crash (USA).cue']))
    assert.ok(isGameFile(ps1, 'Spyro.chd', []))
  })

  it('takes only the first part of a split RAR', () => {
    let gbc = consoleById('gbc')
    assert.ok(isGameFile(gbc, 'Set.rar', []))
    assert.ok(isGameFile(gbc, 'Set.part01.rar', []))
    assert.ok(!isGameFile(gbc, 'Set.part02.rar', []))
    assert.ok(!isGameFile(gbc, 'Set.r00', []))
  })
})
