import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import type { Track } from '../data/tables.ts'
import { canMakeSdr, canMakeSmall, describeWork, fittedSize, formatFor, preparedFormat, sizeInside, smallRate  } from './process.ts'
import { sdrCap, smallCap } from '../ui/public/copy-size.ts'

function video(width: number, height: number, codec = 'hevc'): Track {
  return {
    id: 't',
    file_id: 'f',
    stream_index: 0,
    kind: 'video',
    codec,
    details: JSON.stringify({ width, height, pix_fmt: 'yuv420p10le', field_order: 'progressive' }),
    raw_language: null,
    raw_title: null,
    language: null,
    name: null,
    selected: true,
    output_path: null,
  }
}

describe('scaling down to 1080p', () => {
  it('only when the setting is on and the video is larger', () => {
    assert.equal(fittedSize(video(3840, 2160), false), null)
    assert.equal(fittedSize(video(1920, 1080), true), null)
    assert.deepEqual(fittedSize(video(3840, 2160), true), { width: 1920, height: 1080 })
  })

  it('keeps the shape of wide films', () => {
    assert.deepEqual(fittedSize(video(3840, 1600), true), { width: 1920, height: 800 })
  })

  it('says what preparing involves', () => {
    assert.equal(describeWork([video(3840, 2160)], false), 'repackage only, a few minutes')
    assert.equal(describeWork([video(3840, 2160)], true), 're-encode to HEVC at 1080p')
  })
})

describe('the smaller 720p version', () => {
  let box = { width: 1280, height: 720 }

  it('fits inside 1280×720 with the shape kept', () => {
    assert.deepEqual(sizeInside(video(1920, 1080), box), { width: 1280, height: 720 })
    assert.deepEqual(sizeInside(video(1920, 800), box), { width: 1280, height: 534 })
    assert.deepEqual(sizeInside(video(3840, 2160), box), { width: 1280, height: 720 })
  })

  it('is only offered for video bigger than 720p', () => {
    assert.equal(canMakeSmall([video(1920, 1080)]), true)
    assert.equal(canMakeSmall([video(1280, 720)]), false)
    assert.equal(canMakeSmall([video(720, 480)]), false)
  })
})

describe('how big copies get', () => {
  it('keeps a 720p copy well under the full version', () => {
    assert.equal(smallCap(12_000_000), 3_000_000)
    assert.equal(smallCap(2_000_000), 1_200_000)
    assert.equal(smallCap(500_000), 600_000)
    assert.equal(smallCap(null), 3_000_000)
  })

  it('keeps an SDR copy no bigger than the full version', () => {
    assert.equal(sdrCap(2_000_000), 2_000_000)
    assert.equal(sdrCap(20_000_000), 6_000_000)
  })

  it('goes by quality while the film fits, else by bitrate', () => {
    assert.deepEqual(smallRate('hevc', 1_200_000, true).chip, ['-rc_mode', 'CQP', '-qp', '24'])
    assert.ok(smallRate('hevc', 1_200_000, false).chip.includes('1200000'))
  })
})

describe('preparing as H.264 or HEVC', () => {
  let track = (codec: string, pixFmt: string, transfer?: string): Track => ({
    ...video(1920, 1080, codec),
    details: JSON.stringify({ width: 1920, height: 1080, pix_fmt: pixFmt, field_order: 'progressive', ...(transfer ? { color_transfer: transfer } : {}) }),
  })

  it('H.264 copies H.264 and converts HEVC', () => {
    assert.equal(describeWork([track('h264', 'yuv420p', 'bt709')], false, 'h264'), 'repackage only, a few minutes')
    assert.equal(describeWork([track('hevc', 'yuv420p', 'bt709')], false, 'h264'), 're-encode to H.264')
    assert.equal(preparedFormat(track('hevc', 'yuv420p', 'bt709'), 'h264'), 'h264')
  })

  it('HEVC copies both, as before', () => {
    assert.equal(describeWork([track('hevc', 'yuv420p')], false, 'hevc'), 'repackage only, a few minutes')
    assert.equal(preparedFormat(track('h264', 'yuv420p'), 'hevc'), 'h264')
    assert.equal(describeWork([track('mpeg4', 'yuv420p')], false, 'hevc'), 're-encode to HEVC')
  })

  it('keeps HDR as HEVC, and counts an unknown 10-bit video as HDR', () => {
    assert.equal(formatFor(track('hevc', 'yuv420p10le', 'smpte2084'), 'h264'), 'hevc')
    assert.equal(formatFor(track('hevc', 'yuv420p10le'), 'h264'), 'hevc')
    // The file doesn't say (null, or 'unknown'): SDR, so H.264.
    assert.equal(formatFor({ ...track('hevc', 'yuv420p10le'), details: JSON.stringify({ width: 1920, height: 1080, pix_fmt: 'yuv420p10le', color_transfer: null }) }, 'h264'), 'h264')
    assert.equal(formatFor(track('hevc', 'yuv420p10le', 'unknown'), 'h264'), 'h264')
    assert.equal(formatFor(track('hevc', 'yuv420p10le', 'bt709'), 'h264'), 'h264')
    assert.equal(describeWork([track('hevc', 'yuv420p10le', 'smpte2084')], false, 'h264'), 'repackage only, a few minutes')
  })
})

describe('SDR copies', () => {
  it('only for 10-bit (HDR or not) video', () => {
    assert.equal(canMakeSdr([video(1920, 1080)]), true)
    let eightBit = { ...video(1920, 1080, 'h264'), details: JSON.stringify({ width: 1920, height: 1080, pix_fmt: 'yuv420p' }) }
    assert.equal(canMakeSdr([eightBit]), false)
    assert.equal(canMakeSdr([]), false)
  })
})
