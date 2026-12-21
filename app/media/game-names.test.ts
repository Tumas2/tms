import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { gameKey, releaseName, romName } from './game-names.ts'

describe('romName', () => {
  it('tidies GoodTools and No-Intro names, with the region as the label', () => {
    let crystal = romName('Pokemon - Crystal Version (UE) (V1.1) [C][!].zip')
    assert.equal(crystal.title, 'Pokemon: Crystal Version')
    assert.equal(crystal.label, 'USA, Europe · v1.1')
    assert.equal(crystal.hack, false)
    assert.equal(romName('4787 - Pokemon - HeartGold Version (USA).nds').title, 'Pokemon: HeartGold Version')
    assert.equal(romName('4787 - Pokemon - HeartGold Version (USA).nds').label, 'USA')
    assert.equal(romName('0171 - Golden Sun (U)(Mode7).zip').title, 'Golden Sun')
  })

  it('labels the discs of a game', () => {
    let disc = romName('Final Fantasy IX (USA) (Disc 2) (v1.1).7z')
    assert.equal(disc.title, 'Final Fantasy IX')
    assert.equal(disc.label, 'USA · Disc 2 · v1.1')
  })

  it('reads a release name with dashes for spaces', () => {
    assert.equal(releaseName('Xenoblade-Chronicles-X-Definitive-Edition').title, 'Xenoblade Chronicles X Definitive Edition')
    assert.equal(releaseName('Metro.Gravity-TENOKE').title, 'Metro Gravity')
  })

  it('puts a trailing article first', () => {
    assert.equal(romName("Legend of Zelda, The - Link's Awakening DX (U) (V1.2) [C][!].zip").title, "The Legend of Zelda: Link's Awakening DX")
  })

  it('marks hacks, translations and demos', () => {
    let hack = romName('Pokemon Crystal ALL V1.5 (Hack) [C].zip')
    assert.equal(hack.hack, true)
    assert.equal(hack.label, 'Hack')
    assert.equal(romName('Pokemon Card GB (J) [C][T+Eng].zip').label, 'Japan · English translation')
    assert.equal(romName("x091 - Yoshi's Island DS (USA) (Demo) (Kiosk).nds").label, 'USA · Demo')
  })

  it('groups regions of the same game under one key', () => {
    assert.equal(romName('Mario Tennis (U) [C][!].zip').key, romName('Mario Tennis (E) [C][!].zip').key)
    assert.equal(gameKey('Pokémon: Crystal'), 'pokemoncrystal')
  })
})

describe('releaseName', () => {
  it('reads scene releases', () => {
    let silksong = releaseName('Hollow_Knight_Silksong_v1.0.29315-Razor1911')
    assert.equal(silksong.title, 'Hollow Knight Silksong')
    assert.equal(silksong.console, 'pc')
    assert.equal(silksong.update, false)
    assert.equal(releaseName('Haste.v1.7.c-TENOKE').title, 'Haste')
    assert.equal(releaseName('Super.Woden.GP.2-TiNYiSO').title, 'Super Woden GP 2')
  })

  it('puts updates under their game', () => {
    let update = releaseName('Metro.Gravity.Update.v1.1.2-TENOKE')
    assert.equal(update.update, true)
    assert.equal(update.label, 'Update 1.1.2')
    assert.equal(update.key, releaseName('Metro.Gravity-TENOKE').key)
    assert.equal(releaseName('Pipistrello.and.the.Cursed.Yoyo.Update.v20251010-TENOKE').label, 'Update 20251010')
  })

  it('knows Switch releases, repacks and uploader names', () => {
    let zelda = releaseName('The_Legend_Of_Zelda_Echoes_Of_Wisdom_NSW-NiiNTENDO')
    assert.equal(zelda.console, 'switch')
    assert.equal(zelda.title, 'The Legend Of Zelda Echoes Of Wisdom')
    let persona = releaseName('Persona 3 Reload [FitGirl HV Repack]')
    assert.equal(persona.title, 'Persona 3 Reload')
    assert.equal(persona.label, 'Repack')
    assert.equal(releaseName('voices38-sonic.frontiers').title, 'sonic frontiers')
  })
})
