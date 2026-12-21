import * as assert from 'remix/assert'
import { before, describe, it } from 'remix/test'

import { db, migrateDatabase } from '../../data/db.ts'
import { readFacts, saveDevice } from '../../data/devices.ts'
import { devices } from '../../data/tables.ts'
import { router } from '../../router.ts'
import { routes } from '../../routes.ts'

// Device profiles: TMS serves the rules, and the apps report their facts.
describe('device profiles', () => {
  before(async () => {
    await migrateDatabase()
    await saveDevice(db, 'box-0123456789abcdef', 'Living room TV', 'box')
  })

  it('serves the rules from native/profiles.json', async () => {
    let response = await router.fetch(new Request(new URL(routes.profiles.href(), 'http://localhost')))
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('access-control-allow-origin'), '*')
    let profiles = (await response.json()) as { version: number; rules: { id: string; set: Record<string, string> }[] }
    assert.ok(profiles.version >= 1)
    assert.ok(profiles.rules.some((rule) => rule.id === 'ps1-gl' && rule.set['retroarch.video_driver'] === 'gl'))
  })

  it('keeps what an app reports about its device, tidied', async () => {
    let post = (id: string, body: unknown) =>
      router.fetch(new Request(new URL(routes.devicesApi.facts.href({ deviceId: id }), 'http://localhost'), { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain' } }))
    let body = {
      facts: { os: 'linux', arch: 'x86_64', kind: 'box', display: 'gamescope', gpu: 'intel', gpu_driver: 'i915', 'Bad Key': 'x', count: 3 },
      profile: { version: 1, applied: ['linux', 'tv-full-screen'] },
    }
    assert.equal((await post('box-0123456789abcdef', body)).status, 200)
    let saved = readFacts((await db.find(devices, 'box-0123456789abcdef'))!)
    assert.deepEqual(saved?.facts, { os: 'linux', arch: 'x86_64', kind: 'box', display: 'gamescope', gpu: 'intel', gpu_driver: 'i915' })
    assert.deepEqual(saved?.profile, { version: 1, applied: ['linux', 'tv-full-screen'] })
    assert.equal((await post('box-ffffffffffffffff', body)).status, 404)
    assert.equal((await post('box-0123456789abcdef', { nothing: true })).status, 400)
  })

  it('shows them in Manage › Devices', async () => {
    let page = await (await router.fetch(new Request(new URL(routes.devicesPages.index.href(), 'http://localhost')))).text()
    assert.ok(page.includes('linux, x86_64, gamescope, intel · i915'))
    assert.ok(page.includes('Profile 1: linux, tv-full-screen'))
  })
})
