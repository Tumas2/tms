import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'

import { dataDir } from '../data/db.ts'
import { piEncoder } from './process.ts'

// Live H.264 for browsers that can't play HEVC. The prepared
// copy (HEVC video, its audio) is converted while it plays, in 6-second pieces (HLS, MPEG-TS): a VOD playlist with every
// piece is given up front, and the converter starts at whichever piece is asked for. Seeking far away restarts it
// there (a second or two), instead of waiting for it to get there. Pieces stay while someone's watching, and are
// deleted an hour after the last request. Video on the server's GPU (VAAPI), the CPU if that fails; audio as AAC
// stereo (one track: the one picked, else the default).

const PIECE = 6
const RENDER_DEVICE = '/dev/dri/renderD128'
const liveDir = path.join(dataDir, 'live')

interface Encoder {
  key: string
  dir: string
  start: number
  process: ChildProcess | null
  lastRequest: number
  // Set when the GPU failed, so restarts go straight to the CPU.
  cpu: boolean
}

const encoders = new Map<string, Encoder>()

// The prepared copy's folder (the full version or 720p), and its length from the video playlist.
async function videoLength(variantDir: string): Promise<number> {
  let text = await fsp.readFile(path.join(variantDir, 'stream_video.m3u8'), 'utf8')
  return [...text.matchAll(/#EXTINF:([\d.]+)/g)].reduce((sum, m) => sum + Number(m[1]), 0)
}

// The audio renditions in the prepared master: their playlist files, and which is the default.
async function audioFiles(variantDir: string): Promise<{ files: string[]; preferred: number }> {
  let master = await fsp.readFile(path.join(variantDir, 'master.m3u8'), 'utf8')
  let lines = master.split('\n').filter((line) => line.startsWith('#EXT-X-MEDIA:TYPE=AUDIO'))
  let files = lines.map((line) => /URI="([^"]+)"/.exec(line)?.[1] ?? '').map((uri) => uri.replace(/\.m3u8$/, '.m4s'))
  let preferred = Math.max(0, lines.findIndex((line) => line.includes('DEFAULT=YES')))
  return { files, preferred }
}

export function liveMaster(audio: number | null): string {
  let query = audio === null ? '' : `?audio=${audio}`
  return `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=8000000,CODECS="avc1.640028,mp4a.40.2"\nindex.m3u8${query}\n`
}

export async function liveIndex(variantDir: string, audio: number | null): Promise<string> {
  let length = await videoLength(variantDir)
  let count = Math.max(1, Math.ceil(length / PIECE))
  let query = audio === null ? '' : `?audio=${audio}`
  let lines = ['#EXTM3U', '#EXT-X-VERSION:3', `#EXT-X-TARGETDURATION:${PIECE}`, '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD']
  for (let n = 0; n < count; n++) {
    let duration = n === count - 1 ? length - n * PIECE : PIECE
    lines.push(`#EXTINF:${duration.toFixed(3)},`, `seg-${n}.ts${query}`)
  }
  lines.push('#EXT-X-ENDLIST', '')
  return lines.join('\n')
}

function segmentPath(encoder: Encoder, n: number): string {
  return path.join(encoder.dir, `seg-${n}.ts`)
}

// A piece is ready once it's there and not empty (a failed run can leave an empty file).
function ready(file: string): boolean {
  try {
    return fs.statSync(file).size > 0
  } catch {
    return false
  }
}

function highestReady(encoder: Encoder): number {
  let n = encoder.start - 1
  while (ready(segmentPath(encoder, n + 1))) n++
  return n
}

function startEncoder(encoder: Encoder, variantDir: string, audioFile: string | null, from: number) {
  encoder.process?.kill('SIGKILL')
  encoder.start = from
  let at = from * PIECE
  // A Raspberry Pi: its H.264 chip (about 2× real time at 1080p), decoding on the CPU.
  let pi = !encoder.cpu && piEncoder() !== null
  let gpu = !encoder.cpu && !pi
  let args = [
    '-v', 'error', '-nostdin',
    // Frames the GPU can't decode come from the CPU and are uploaded (format=nv12|vaapi,hwupload).
    ...(gpu ? ['-init_hw_device', `vaapi=va:${RENDER_DEVICE}`, '-filter_hw_device', 'va', '-hwaccel', 'vaapi', '-hwaccel_device', 'va', '-hwaccel_output_format', 'vaapi'] : []),
    '-ss', String(at), '-i', path.join(variantDir, 'stream_video.m4s'),
    ...(audioFile ? ['-ss', String(at), '-i', path.join(variantDir, audioFile)] : []),
    '-map', '0:v:0', ...(audioFile ? ['-map', '1:a:0'] : []),
    ...(gpu
      ? ['-vf', 'format=nv12|vaapi,hwupload,scale_vaapi=format=nv12', '-c:v', 'h264_vaapi', '-rc_mode', 'CQP', '-qp', '23']
      : pi
        ? ['-vf', 'format=yuv420p', '-c:v', 'h264_v4l2m2m', '-b:v', '8M']
        : ['-vf', 'format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22']),
    '-force_key_frames', `expr:gte(t,n_forced*${PIECE})`,
    ...(audioFile ? ['-c:a', 'aac', '-ac', '2', '-b:a', '192k'] : []),
    '-output_ts_offset', String(at),
    '-f', 'hls', '-hls_time', String(PIECE), '-hls_segment_type', 'mpegts', '-hls_list_size', '0',
    '-hls_flags', 'temp_file+independent_segments', '-start_number', String(from),
    '-hls_segment_filename', path.join(encoder.dir, 'seg-%d.ts'),
    path.join(encoder.dir, 'run.m3u8'),
  ]
  let child = spawn('nice', ['-n', '5', 'ffmpeg', ...args], { stdio: ['ignore', 'ignore', 'pipe'] })
  let errors = ''
  child.stderr?.on('data', (chunk) => (errors = (errors + String(chunk)).slice(-2000)))
  child.on('exit', (code) => {
    if (encoder.process !== child) return
    encoder.process = null
    // The GPU couldn't do it (e.g. a format it can't decode): the CPU from the same piece.
    if (code !== 0 && (gpu || pi) && highestReady(encoder) < from) {
      console.error(`Live conversion on the ${pi ? 'Pi chip' : 'GPU'} failed, using the CPU:`, errors.trim().split('\n').at(-1))
      encoder.cpu = true
      startEncoder(encoder, variantDir, audioFile, from)
    } else if (code !== 0 && code !== null) {
      console.error('Live conversion failed:', errors.trim().split('\n').at(-1))
    }
  })
  encoder.process = child
}

// One piece: made already, made soon by the running converter, or the converter (re)started there. Null if it
// couldn't be made in time.
export async function liveSegment(key: string, variantDir: string, n: number, audio: number | null): Promise<string | null> {
  let id = `${key}|${audio ?? 'default'}`
  let encoder = encoders.get(id)
  if (!encoder) {
    let dir = path.join(liveDir, crypto.createHash('sha1').update(id).digest('hex').slice(0, 16))
    await fsp.mkdir(dir, { recursive: true })
    encoder = { key: id, dir, start: 0, process: null, lastRequest: Date.now(), cpu: false }
    encoders.set(id, encoder)
  }
  encoder.lastRequest = Date.now()
  // Past the end: there's no such piece.
  if (n * PIECE >= (await videoLength(variantDir))) return null
  let file = segmentPath(encoder, n)
  if (ready(file)) return file
  let { files, preferred } = await audioFiles(variantDir)
  let audioFile = files[audio ?? preferred] ?? files[preferred] ?? null
  // Far from where the converter is (behind it, or more than a few pieces ahead): start it at this piece.
  let made = highestReady(encoder)
  if (!encoder.process || n < encoder.start || n > made + 4) startEncoder(encoder, variantDir, audioFile, n)
  for (let waited = 0; waited < 30_000; waited += 200) {
    if (ready(file)) return file
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  return null
}

// Converters nobody asks anything of stop after 2 minutes; their pieces go an hour after the last request.
setInterval(() => {
  let now = Date.now()
  for (let [id, encoder] of encoders) {
    if (encoder.process && now - encoder.lastRequest > 2 * 60_000) {
      encoder.process.kill('SIGKILL')
      encoder.process = null
    }
    if (now - encoder.lastRequest > 60 * 60_000) {
      encoders.delete(id)
      void fsp.rm(encoder.dir, { recursive: true, force: true })
    }
  }
}, 60_000).unref()
// Pieces left from before a restart.
void fsp.rm(liveDir, { recursive: true, force: true }).catch(() => {})
