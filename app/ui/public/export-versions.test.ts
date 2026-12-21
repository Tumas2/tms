import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { mainVersion, pickVersions } from './export-versions.ts'
import type { FileVersions } from './export-versions.ts'

// A 4K HDR film with a 720p copy (HDR too) and an SDR copy; a 1080p SDR film with nothing else.
const hdr4k: FileVersions = { full: { height: 2160, hdr: true }, p720: { hdr: true }, sdr: true }
const plain: FileVersions = { full: { height: 1080, hdr: false }, p720: null, sdr: false }

describe('picking versions to export', () => {
  it('takes every ticked size that exists, in the ticked colours', () => {
    assert.deepEqual(pickVersions(hdr4k, ['full'], ['hdr']).keys, ['full'])
    assert.deepEqual(pickVersions(hdr4k, ['full'], ['sdr']).keys, ['sdr'])
    assert.deepEqual(pickVersions(hdr4k, ['full', '720p'], ['hdr']).keys.sort(), ['720p', 'full'])
    assert.deepEqual(pickVersions(hdr4k, ['1080p'], ['sdr']).keys, ['sdr'])
  })

  it('takes the other colour when the ticked one is missing at that size', () => {
    assert.deepEqual(pickVersions(plain, ['full'], ['hdr']).keys, ['full'])
    assert.deepEqual(pickVersions(hdr4k, ['720p'], ['sdr']).keys, ['720p'])
  })

  it('reports sizes the film lacks, and makes nothing', () => {
    let picked = pickVersions(plain, ['720p'], ['sdr'])
    assert.deepEqual(picked.keys, [])
    assert.deepEqual(picked.missing, ['720p'])
  })

  it('makes the biggest version taken the main one', () => {
    assert.equal(mainVersion(['720p', 'sdr']), 'sdr')
    assert.equal(mainVersion(['720p']), '720p')
    assert.equal(mainVersion(['full', '720p']), 'full')
  })
})
