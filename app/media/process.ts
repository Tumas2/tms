import { spawn } from 'node:child_process'
import { indexFolder } from './mp4-index.ts'
import * as fs from 'node:fs'
import * as path from 'node:path'

import { fitBox, fittedSize, FULL_HD_BOX, preparedHeight, SDR_FOLDER, sizeInside, SMALL_BOX, SMALL_FOLDER } from '../data/video-size.ts'
import type { Fit } from '../data/video-size.ts'
import { sdrCap, smallCap } from '../ui/public/copy-size.ts'
export { SMALL_VIDEO_BPS } from '../ui/public/copy-size.ts'
export { fittedSize, preparedHeight, SDR_FOLDER, sizeInside, SMALL_BOX, SMALL_FOLDER }
export type { Fit }
import type { CopyVersion, MediaFile, Track } from '../data/tables.ts'

// Turns one original file into streaming files (HLS, one file per track) plus WebVTT subtitles.
// The original is only read. Output goes into its own folder, written to a temp folder first.

const COPY_VIDEO = new Set(['hevc', 'h264'])
const COPY_AUDIO = new Set(['aac', 'mp3'])
const TEXT_SUBTITLES = new Set(['subrip', 'ass', 'ssa', 'mov_text', 'webvtt', 'text'])
const STYLED_SUBTITLES = new Set(['ass', 'ssa'])
const RENDER_DEVICE = '/dev/dri/renderD128'

export interface TrackOutput {
  trackId: string
  outputPath: string | null
}

export interface ProcessResult {
  outputs: TrackOutput[]
  notes: string[]
  // The prepared video's height (after any scaling), for labels like "1080p".
  height: number | null
}


export interface ProcessOptions {
  sourcePath: string
  outputDir: string
  file: MediaFile
  tracks: Track[]
  onProgress?: (fraction: number) => void
  // Scale video above 1080p (such as 4K) down to 1080p (the "Scale 4K down" setting in Manage), or
  // to another size (a 720p-only library).
  scaleDown?: Fit
  // Stops the conversion (Pause, or Remove from queue).
  signal?: AbortSignal
  // H.264 or HEVC (the "Prepare videos as" setting); HEVC when not given.
  format?: VideoFormat
  // A library that keeps HDR and 10-bit videos as SDR only: such a video is made SDR, 8-bit.
  sdr?: boolean
}

function details(track: Track): Record<string, unknown> {
  return track.details ? JSON.parse(track.details) : {}
}

// The 720p copy (H.264 or HEVC, as the full one, stereo AAC): by quality, so a calm film takes little and a busy one
// more, but never more than a cap (smallCap: clearly less than the full version). The graphics chip can't do both at once
// well (its QVBR came out about 30% bigger at the same quality), so short samples of the film say which it needs: fixed
// quality, or for the few films over the cap (heavy film grain) a bitrate.
interface Rate {
  chip: string[]
  cpu: string[]
  pi: string[]
}

export function smallRate(format: VideoFormat, cap: number, fits: boolean): Rate {
  return {
    chip: fits ? ['-rc_mode', 'CQP', '-qp', '24'] : ['-rc_mode', 'VBR', '-b:v', String(cap), '-maxrate', String(Math.round(cap * 1.5)), '-bufsize', String(cap * 2)],
    cpu: ['-crf', format === 'h264' ? '22' : '24', '-maxrate', String(cap), '-bufsize', String(cap * 2), '-preset', 'fast'],
    pi: ['-b:v', String(cap)],
  }
}

// An SDR copy: a target bitrate with a quality floor. Plain CQP starved dark scenes at 1080p (a dark HDR film came out
// at 0.6 Mbit/s, blocky).
function sdrRate(format: VideoFormat, cap: number): Rate {
  let h264 = format === 'h264'
  return {
    chip: ['-rc_mode', 'QVBR', '-b:v', String(cap), '-maxrate', String(Math.round((cap * 10) / 6)), '-bufsize', String(cap * 2), '-global_quality', h264 ? '22' : '24'],
    cpu: ['-crf', h264 ? '20' : '23', '-maxrate', String(Math.round((cap * 10) / 6)), '-bufsize', String(cap * 2), '-preset', 'medium'],
    pi: ['-b:v', String(Math.round((cap * 8) / 6))],
  }
}
const SMALL_AUDIO_BITRATE = '128k'
// Bits per second for each sound track of a 720p copy.
export const SMALL_AUDIO_BPS = 128_000

// Whether a smaller version makes sense: the video is bigger than 720p.
export function canMakeSmall(tracks: Track[]): boolean {
  let video = tracks.find((track) => track.kind === 'video' && track.selected)
  return Boolean(video && sizeInside(video, SMALL_BOX))
}

function isTenBit(track: Track): boolean {
  return String(details(track).pix_fmt ?? '').includes('10')
}

// The format videos are prepared in (Manage › Queue, the "Prepare videos as" setting):
// H.264 plays everywhere (the default), HEVC is smaller but some browsers can't play it
// (they get live H.264, app/media/live.ts). HDR (a PQ or HLG transfer) stays HEVC either way: H.264 can't keep it HDR in
// browsers. A 10-bit video probed before the transfer was recorded counts as HDR; one whose file doesn't say is SDR.
export type VideoFormat = 'h264' | 'hevc'
export const FORMAT_NAMES: Record<VideoFormat, string> = { h264: 'H.264', hevc: 'HEVC' }

export function isHdr(track: Track): boolean {
  if (!isTenBit(track)) return false
  let d = details(track)
  // Probed before the transfer was kept: assume HDR, to be safe. Not said in the file (null, 'unknown'): SDR.
  if (!('color_transfer' in d)) return true
  return d.color_transfer === 'smpte2084' || d.color_transfer === 'arib-std-b67'
}

export function formatFor(track: Track, format: VideoFormat): VideoFormat {
  return format === 'h264' && !isHdr(track) ? 'h264' : 'hevc'
}

// The format a video comes out in when prepared now: converted to formatFor, else as it is (copied).
export function preparedFormat(track: Track, format: VideoFormat, scaleDown: Fit = false, sdr = false): string {
  if (sdr && isTenBit(track)) return format
  return videoNeedsEncode(track, scaleDown, format) ? formatFor(track, format) : (track.codec ?? '')
}

// Video that browsers can't play as is (old codecs, 10-bit H.264, interlaced, and HEVC when preparing H.264) is
// converted, and so is video that's scaled down.
function videoNeedsEncode(track: Track, scaleDown: Fit = false, format: VideoFormat = 'hevc', sdr = false): boolean {
  let d = details(track)
  if (sdr && isTenBit(track)) return true
  if (fittedSize(track, scaleDown)) return true
  if (formatFor(track, format) === 'h264' ? track.codec !== 'h264' : !COPY_VIDEO.has(track.codec ?? '')) return true
  if (track.codec === 'h264' && String(d.pix_fmt ?? '').includes('10')) return true
  let field = String(d.field_order ?? 'progressive')
  return field !== 'progressive' && field !== 'unknown'
}

// What preparing a file loses compared with the original: video converted (or scaled down) and
// audio converted to AAC. Neither: the prepared copy is the same as the original, repackaged.
export function preparedLoss(tracks: Track[], scaleDown: Fit = false, format: VideoFormat = 'hevc', sdr = false): { video: boolean; audio: boolean } {
  let selected = tracks.filter((track) => track.selected)
  let video = selected.find((track) => track.kind === 'video')
  return {
    video: video ? videoNeedsEncode(video, scaleDown, format, sdr) : false,
    audio: selected.some((track) => track.kind === 'audio' && !COPY_AUDIO.has(track.codec ?? '')),
  }
}

// What preparing a file involves, for the Queue page: e.g. "repackage only, a few minutes".
export function describeWork(tracks: Track[], scaleDown: Fit = false, format: VideoFormat = 'hevc', sdr = false): string {
  let video = tracks.find((track) => track.kind === 'video' && track.selected)
  if (!video) return 'audio only'
  if (sdr && isTenBit(video)) return `convert to SDR ${FORMAT_NAMES[format]}${isHdr(video) ? ' (tone mapping)' : ''}`
  let name = FORMAT_NAMES[formatFor(video, format)]
  if (fittedSize(video, scaleDown)) return `re-encode to ${name} at ${fitBox(scaleDown)!.height}p`
  if (!videoNeedsEncode(video, scaleDown, format)) return 'repackage only, a few minutes'
  return isInterlaced(video) ? `re-encode to ${name} and deinterlace` : `re-encode to ${name}`
}

function isInterlaced(track: Track): boolean {
  let field = String(details(track).field_order ?? 'progressive')
  return field !== 'progressive' && field !== 'unknown'
}

function audioArgs(track: Track, outIndex: number): string[] {
  if (COPY_AUDIO.has(track.codec ?? '')) return [`-c:a:${outIndex}`, 'copy']
  let channels = Math.min(Number(details(track).channels) || 2, 6)
  let bitrate = channels > 2 ? '384k' : '192k'
  return [`-c:a:${outIndex}`, 'aac', `-ac:a:${outIndex}`, String(channels), `-b:a:${outIndex}`, bitrate]
}

// How to encode: 'gpu' decodes, scales and encodes on the graphics chip (fastest, only used for
// scaling down); 'hardware' encodes on it; 'cpu' does everything in software (slow, the fallback).
// 'pi': the Raspberry Pi's H.264 chip (piEncoder), H.264 only, up to 1080p; decoding on the CPU.
type EncodeMode = 'gpu' | 'hardware' | 'cpu' | 'pi'

// The Raspberry Pi 4's H.264 encoder (bcm2835-codec, a V4L2 memory-to-memory device), when TMS can reach it (Docker:
// the device passed in, see compose.yaml). On a Pi 4: 1080p at about 2× real time, the same
// quality as libx264 crf 20 (PSNR) at about 1.3× the size; the CPU manages about 0.37× real time.
let piDevice: string | null | undefined
export function piEncoder(): string | null {
  if (piDevice !== undefined) return piDevice
  piDevice = null
  try {
    for (let name of fs.readdirSync('/sys/class/video4linux')) {
      let label = fs.readFileSync(`/sys/class/video4linux/${name}/name`, 'utf8').trim()
      if (label === 'bcm2835-codec-encode' && fs.existsSync(`/dev/${name}`)) piDevice = `/dev/${name}`
    }
  } catch {
    // Not Linux, or no video devices.
  }
  return piDevice
}

function videoArgs(track: Track, mode: EncodeMode, scaleDown: Fit, format: VideoFormat = 'hevc', sdr = false): { input: string[]; output: string[] } {
  if (sdr && isTenBit(track)) return sdrVideoArgs(track, mode, fittedSize(track, scaleDown), format)
  if (!videoNeedsEncode(track, scaleDown, format)) {
    return { input: [], output: ['-c:v', 'copy', ...(track.codec === 'hevc' ? ['-tag:v', 'hvc1'] : [])] }
  }
  if (formatFor(track, format) === 'h264') return h264Args(track, mode, fittedSize(track, scaleDown), ['-rc_mode', 'CQP', '-qp', '22'], ['-crf', '20', '-preset', 'medium'])
  let deinterlace = isInterlaced(track) ? 'bwdif=mode=send_frame,' : ''
  let size = fittedSize(track, scaleDown)
  if (size) {
    // Scaled copies keep 10-bit video 10-bit, so HDR stays HDR.
    let tenBit = isTenBit(track)
    let profile = tenBit ? ['-profile:v', 'main10'] : []
    let qp = ['-rc_mode', 'CQP', '-qp', '24', '-tag:v', 'hvc1']
    if (mode === 'gpu') {
      return {
        input: ['-hwaccel', 'vaapi', '-hwaccel_device', RENDER_DEVICE, '-hwaccel_output_format', 'vaapi'],
        output: ['-vf', `scale_vaapi=w=${size.width}:h=${size.height}:format=${tenBit ? 'p010' : 'nv12'}`, '-c:v', 'hevc_vaapi', ...profile, ...qp],
      }
    }
    let scale = `scale=w=${size.width}:h=${size.height}:flags=lanczos`
    if (mode === 'hardware') {
      return {
        input: ['-vaapi_device', RENDER_DEVICE],
        output: ['-vf', `${deinterlace}${scale},format=${tenBit ? 'p010' : 'nv12'},hwupload`, '-c:v', 'hevc_vaapi', ...profile, ...qp],
      }
    }
    return {
      input: [],
      output: ['-vf', `${deinterlace}${scale}`, '-c:v', 'libx265', '-crf', '23', '-preset', 'medium', ...(tenBit ? ['-pix_fmt', 'yuv420p10le'] : []), '-tag:v', 'hvc1'],
    }
  }
  if (mode !== 'cpu') {
    return {
      input: ['-vaapi_device', RENDER_DEVICE],
      output: ['-vf', `${deinterlace}format=nv12,hwupload`, '-c:v', 'hevc_vaapi', '-rc_mode', 'CQP', '-qp', '24', '-tag:v', 'hvc1'],
    }
  }
  let filters = deinterlace ? ['-vf', deinterlace.slice(0, -1)] : []
  return { input: [], output: [...filters, '-c:v', 'libx265', '-crf', '23', '-preset', 'medium', '-tag:v', 'hvc1'] }
}

// H.264 (8-bit, so 10-bit video is turned into 8-bit): on the graphics chip, else libx264. size: scaled to it, or not.
function h264Args(
  track: Track,
  mode: EncodeMode,
  size: { width: number; height: number } | null,
  chipRate: string[],
  cpuRate: string[],
  piRate: string[] = ['-b:v', '10M'],
): { input: string[]; output: string[] } {
  let deinterlace = isInterlaced(track) ? 'bwdif=mode=send_frame,' : ''
  let scale = size ? `scale=w=${size.width}:h=${size.height}:flags=lanczos,` : ''
  if (mode === 'pi') {
    return { input: [], output: ['-vf', `${deinterlace}${scale}format=yuv420p`, '-c:v', 'h264_v4l2m2m', ...piRate, '-g', '48'] }
  }
  if (mode === 'gpu' && size) {
    return {
      input: ['-hwaccel', 'vaapi', '-hwaccel_device', RENDER_DEVICE, '-hwaccel_output_format', 'vaapi'],
      output: ['-vf', `scale_vaapi=w=${size.width}:h=${size.height}:format=nv12`, '-c:v', 'h264_vaapi', '-profile:v', 'high', ...chipRate],
    }
  }
  if (mode !== 'cpu') {
    return {
      input: ['-vaapi_device', RENDER_DEVICE],
      output: ['-vf', `${deinterlace}${scale}format=nv12,hwupload`, '-c:v', 'h264_vaapi', '-profile:v', 'high', ...chipRate],
    }
  }
  let filters = `${deinterlace}${scale}`.replace(/,$/, '')
  return { input: [], output: [...(filters ? ['-vf', filters] : []), '-c:v', 'libx264', ...cpuRate, '-pix_fmt', 'yuv420p', '-profile:v', 'high'] }
}

function runFfmpeg(
  args: string[],
  duration: number | null,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Stopped.'))
    // Lowest CPU and disk priority, so the rest of the server stays responsive.
    // nice and ionice hand over to ffmpeg, so stopping the child stops ffmpeg.
    let child = spawn('nice', ['-n', '19', 'ionice', '-c', '3', 'ffmpeg', '-v', 'error', '-nostats', '-progress', 'pipe:1', ...args], {
      signal,
      killSignal: 'SIGKILL',
    })
    let stderr = ''
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-4000)
    })
    child.stdout.on('data', (chunk: Buffer) => {
      let match = /out_time_us=(\d+)/.exec(chunk.toString())
      if (match && duration && onProgress) onProgress(Math.min(1, Number(match[1]) / 1e6 / duration))
    })
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(stderr.trim() || `ffmpeg exited with ${code}`))))
  })
}

// ffmpeg writes HEVC codec labels like "hvc1.1.4.L93.B01". The last part is malformed, so browsers
// reject the stream even when they can play HEVC. Rewrite it to the standard form, e.g. "hvc1.1.6.L93.B0".
export function fixHevcCodecLabels(text: string): string {
  return text.replace(/hvc1\.(\d+)\.([0-9A-Fa-f]+)\.([LH]\d+)\.[0-9A-Fa-f.]+/g, (_match, profile, compat, tierLevel) => {
    let flags = profile === '1' ? '6' : profile === '2' ? '4' : compat
    return `hvc1.${profile}.${flags}.${tierLevel}.B0`
  })
}

// Fixes codec labels and gives the audio entries readable names instead of ffmpeg's "audio_1".
function fixMasterPlaylist(masterPath: string, labels: string[]) {
  let text = fixHevcCodecLabels(fs.readFileSync(masterPath, 'utf8'))
  labels.forEach((label, i) => {
    text = text.replace(`NAME="audio_${i + 1}"`, `NAME="${label.replace(/"/g, "'")}"`)
  })
  fs.writeFileSync(masterPath, text)
}

export function trackLabel(track: Track, fallback: string): string {
  return track.name || track.language || fallback
}

// HLS output, one file per track, the same for the full and the small version.
function hlsOutput(dir: string, audio: Track[]): string[] {
  let streamMap = ['v:0,agroup:audio,name:video']
  audio.forEach((track, i) => {
    let parts = [`a:${i}`, 'agroup:audio', `name:audio${i + 1}`]
    if (track.language) parts.push(`language:${track.language.replace(/[^A-Za-z-]/g, '')}`)
    if (i === 0) parts.push('default:yes')
    streamMap.push(parts.join(','))
  })
  return [
    '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod',
    '-hls_segment_type', 'fmp4', '-hls_flags', 'single_file',
    '-master_pl_name', 'master.m3u8',
    '-var_stream_map', streamMap.join(' '),
    path.join(dir, 'stream_%v.m3u8'),
  ]
}

// Tries each way in turn (fastest first) until one works; returns the one that did.
async function runFirstWorking(
  modes: EncodeMode[],
  buildArgs: (mode: EncodeMode) => string[] | Promise<string[]>,
  duration: number | null,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<number> {
  for (let [i, mode] of modes.entries()) {
    try {
      await runFfmpeg(await buildArgs(mode), duration, onProgress, signal)
      return i
    } catch (error) {
      if (signal?.aborted || i === modes.length - 1) throw error
    }
  }
  return modes.length - 1
}

// Whether the film fits under `cap` (bits a second) at fixed quality on the graphics chip: eight short samples spread over
// it, made the same way.
async function fitsAtQuality(
  sourcePath: string,
  track: Track,
  video: { input: string[]; output: string[] },
  duration: number | null,
  cap: number,
  tmpDir: string,
  signal?: AbortSignal,
): Promise<boolean> {
  if (!duration) return false
  let samples = 8
  let seconds = Math.min(8, duration / samples)
  let sample = path.join(tmpDir, 'sample.mp4')
  let bits = 0
  let taken = 0
  for (let i = 0; i < samples; i++) {
    let start = ((i + 0.5) * duration) / samples - seconds / 2
    await runFfmpeg(['-y', '-ss', start.toFixed(2), ...video.input, '-i', sourcePath, '-map', `0:${track.stream_index}`, '-t', String(seconds), ...video.output, '-f', 'mp4', sample], null, undefined, signal)
    let size = fs.statSync(sample).size
    fs.rmSync(sample)
    // Nothing there: past the end of a file that stops early.
    if (size < 3000) continue
    bits += size * 8
    taken++
  }
  return taken > 0 && bits / (taken * seconds) <= cap
}

export async function processFile(options: ProcessOptions): Promise<ProcessResult> {
  let { sourcePath, outputDir, file, tracks, onProgress, signal } = options
  let notes: string[] = []
  let outputs: TrackOutput[] = tracks.map((track) => ({ trackId: track.id, outputPath: null }))
  let setOutput = (track: Track, outputPath: string) => {
    outputs.find((o) => o.trackId === track.id)!.outputPath = outputPath
  }

  let video = tracks.find((t) => t.kind === 'video' && t.selected)
  let audio = tracks.filter((t) => t.kind === 'audio' && t.selected)
  let subtitles = tracks.filter((t) => t.kind === 'subtitle' && t.selected)
  if (!video) throw new Error('No video track selected.')

  let tmpDir = `${outputDir}.tmp`
  fs.rmSync(tmpDir, { recursive: true, force: true })
  fs.mkdirSync(tmpDir, { recursive: true })

  try {
    let duration = file.duration ? Number(file.duration) : null
    let hardware = fs.existsSync(RENDER_DEVICE)
    let scaleDown = options.scaleDown ?? false
    let size = fittedSize(video, scaleDown)
    let format = options.format ?? 'hevc'
    let sdr = Boolean(options.sdr) && isTenBit(video)
    let encode = videoNeedsEncode(video, scaleDown, format, sdr)

    let buildArgs = (mode: EncodeMode) => {
      let v = videoArgs(video!, mode, scaleDown, format, sdr)
      return [
        ...v.input,
        '-i', sourcePath,
        '-map', `0:${video!.stream_index}`,
        ...audio.flatMap((track) => ['-map', `0:${track.stream_index}`]),
        ...v.output,
        ...audio.flatMap((track, i) => audioArgs(track, i)),
        ...hlsOutput(tmpDir, audio),
      ]
    }

    // Fastest first; when a way fails (e.g. the chip can't decode this video), the next one is tried.
    // On a Raspberry Pi, H.264 goes to its chip (it has no VAAPI); 4K, which the chip can't take, ends up on the CPU.
    let modes: EncodeMode[] = sdr
      ? sdrModes(video, format)
      : encode && formatFor(video, format) === 'h264' && piEncoder() ? ['pi', 'cpu'] : !encode || !hardware ? ['cpu'] : size ? ['gpu', 'hardware', 'cpu'] : ['hardware', 'cpu']
    let used = await runFirstWorking(modes, buildArgs, duration, onProgress, signal)
    if (used > 0) notes.push(modes[used] === 'cpu' ? 'Hardware encoding failed, used the CPU instead.' : 'Hardware decoding failed, decoded on the CPU instead.')
    else if (modes[0] === 'pi') notes.push("Converted on the Raspberry Pi's H.264 chip.")
    if (size) {
      let d = details(video)
      if (sdr) notes.push(`Video converted to SDR ${FORMAT_NAMES[format]}.`)
      notes.push(`Video scaled down to ${size.width}×${size.height} (was ${d.width}×${d.height}).`)
    } else if (sdr) notes.push(`Video converted to SDR ${FORMAT_NAMES[format]} (was ${isHdr(video) ? 'HDR' : '10-bit'} ${video.codec}).`)
    else if (encode) notes.push(`Video converted to ${FORMAT_NAMES[formatFor(video, format)]} (was ${video.codec}).`)

    fixMasterPlaylist(
      path.join(tmpDir, 'master.m3u8'),
      audio.map((track, i) => trackLabel(track, `Audio ${i + 1}`)),
    )
    setOutput(video, 'stream_video.m3u8')
    audio.forEach((track, i) => setOutput(track, `stream_audio${i + 1}.m3u8`))

    for (let track of subtitles) {
      if (!TEXT_SUBTITLES.has(track.codec ?? '')) {
        notes.push(`Subtitle ${track.stream_index} (${track.codec}) is image-based and was skipped for now.`)
        continue
      }
      let name = `sub_${track.stream_index}.vtt`
      await runFfmpeg(['-i', sourcePath, '-map', `0:${track.stream_index}`, '-c:s', 'webvtt', path.join(tmpDir, name)], null, undefined, signal)
      // Styled anime subtitles: keep the original too, for rendering with full styling later.
      if (STYLED_SUBTITLES.has(track.codec ?? '')) {
        await runFfmpeg(['-i', sourcePath, '-map', `0:${track.stream_index}`, '-c:s', 'copy', path.join(tmpDir, `sub_${track.stream_index}.ass`)], null, undefined, signal)
      }
      setOutput(track, name)
    }

    // The index at the end of each file, for players opening the file itself (mp4-index.ts).
    await indexFolder(tmpDir)
    fs.rmSync(outputDir, { recursive: true, force: true })
    fs.renameSync(tmpDir, outputDir)
    return { outputs, notes, height: preparedHeight(video, scaleDown) }
  } catch (error) {
    fs.rmSync(tmpDir, { recursive: true, force: true })
    throw error
  }
}

export interface SmallOptions {
  sourcePath: string
  // The file's prepared folder; the small version goes in its 720p/ folder.
  outputDir: string
  file: MediaFile
  tracks: Track[]
  onProgress?: (fraction: number) => void
  signal?: AbortSignal
  format?: VideoFormat
  // SDR only (as the full version, see ProcessOptions.sdr).
  sdr?: boolean
}


function smallVideoArgs(track: Track, mode: EncodeMode, size: { width: number; height: number }, format: VideoFormat, rate: Rate): { input: string[]; output: string[] } {
  if (formatFor(track, format) === 'h264') return h264Args(track, mode, size, rate.chip, rate.cpu, rate.pi)
  let tenBit = isTenBit(track)
  let deinterlace = isInterlaced(track) ? 'bwdif=mode=send_frame,' : ''
  let scale = `scale=w=${size.width}:h=${size.height}:flags=lanczos`
  let profile = tenBit ? ['-profile:v', 'main10'] : []
  if (mode === 'gpu') {
    return {
      input: ['-hwaccel', 'vaapi', '-hwaccel_device', RENDER_DEVICE, '-hwaccel_output_format', 'vaapi'],
      output: ['-vf', `scale_vaapi=w=${size.width}:h=${size.height}:format=${tenBit ? 'p010' : 'nv12'}`, '-c:v', 'hevc_vaapi', ...profile, ...rate.chip, '-tag:v', 'hvc1'],
    }
  }
  if (mode === 'hardware') {
    return {
      input: ['-vaapi_device', RENDER_DEVICE],
      output: ['-vf', `${deinterlace}${scale},format=${tenBit ? 'p010' : 'nv12'},hwupload`, '-c:v', 'hevc_vaapi', ...profile, ...rate.chip, '-tag:v', 'hvc1'],
    }
  }
  return {
    input: [],
    output: [
      '-vf', `${deinterlace}${scale}`,
      '-c:v', 'libx265', ...rate.cpu,
      ...(tenBit ? ['-pix_fmt', 'yuv420p10le'] : []),
      '-tag:v', 'hvc1',
    ],
  }
}

// --- SDR copies ---
// HDR and 10-bit videos also as 1080p, 8-bit, normal colours (SDR), in <outputDir>/sdr/, for devices that can't play
// them smoothly: the Raspberry Pi 4 draws 10-bit video at about 19 frames a second (films stutter), the SDR copy at
// about 54. In the "Prepare videos as" format (8-bit), with the full version's sound. Made from the original.

export function canMakeSdr(tracks: Track[]): boolean {
  let video = tracks.find((track) => track.kind === 'video' && track.selected)
  return Boolean(video && isTenBit(video))
}

// Colours marked as normal HD (BT.709), so players don't guess.
const SDR_COLOURS = ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709']

function sdrVideoArgs(
  track: Track,
  mode: EncodeMode,
  size: { width: number; height: number } | null,
  format: VideoFormat,
  rate: Rate = sdrRate(format, sdrCap(null)),
): { input: string[]; output: string[] } {
  let hdr = isHdr(track)
  let h264 = format === 'h264'
  let encoder = h264 ? ['-c:v', 'h264_vaapi', '-profile:v', 'high', ...rate.chip] : ['-c:v', 'hevc_vaapi', '-profile:v', 'main', ...rate.chip, '-tag:v', 'hvc1']
  if (mode === 'gpu' && hdr) {
    // HDR: libplacebo's tone mapping (mpv's) on the graphics chip through Vulkan, encoded on the chip. Intel's own
    // (tonemap_vaapi) was 3× faster but much too dark. About real time on an Intel GPU.
    let scale = size ? `:w=${size.width}:h=${size.height}` : ''
    return {
      input: ['-init_hw_device', `vaapi=va:${RENDER_DEVICE}`, '-init_hw_device', 'vulkan=vk:0', '-filter_hw_device', 'va'],
      output: ['-vf', `libplacebo=tonemapping=auto:peak_detect=0:colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv:format=nv12${scale},hwupload`, ...encoder],
    }
  }
  if (mode === 'gpu') {
    // 10-bit SDR: only made 8-bit (and scaled) on the chip. No colour flags here: with them ffmpeg tries to convert
    // the chip's frames and fails ("Function not implemented").
    return {
      input: ['-hwaccel', 'vaapi', '-hwaccel_device', RENDER_DEVICE, '-hwaccel_output_format', 'vaapi'],
      output: ['-vf', size ? `scale_vaapi=w=${size.width}:h=${size.height}:format=nv12` : 'scale_vaapi=format=nv12', ...encoder],
    }
  }
  // On the CPU: tone mapping with zscale (Hable), deinterlacing when needed.
  let steps = [
    ...(isInterlaced(track) ? ['bwdif=mode=send_frame'] : []),
    ...(hdr ? ['zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709', 'tonemap=tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv'] : []),
    ...(size ? [`scale=w=${size.width}:h=${size.height}:flags=lanczos`] : []),
    'format=yuv420p',
  ]
  if (mode === 'hardware') {
    return { input: ['-vaapi_device', RENDER_DEVICE], output: ['-vf', [...steps.slice(0, -1), 'format=nv12', 'hwupload'].join(','), ...encoder, ...SDR_COLOURS] }
  }
  // A Raspberry Pi: tone mapped on the CPU (slow: hours for a film), encoded on its H.264 chip.
  if (mode === 'pi') {
    return { input: [], output: ['-vf', steps.join(','), '-c:v', 'h264_v4l2m2m', ...rate.pi, '-g', '48', ...SDR_COLOURS] }
  }
  let cpu = h264 ? ['-c:v', 'libx264', ...rate.cpu, '-profile:v', 'high'] : ['-c:v', 'libx265', ...rate.cpu, '-tag:v', 'hvc1']
  return { input: [], output: ['-vf', steps.join(','), ...cpu, '-pix_fmt', 'yuv420p', ...SDR_COLOURS] }
}

// The ways to make SDR video, fastest first: the graphics chip (Intel VA-API, with Vulkan for HDR), the chip encoding
// what the CPU converted, a Pi's H.264 chip, the CPU alone.
function sdrModes(video: Track, format: VideoFormat): EncodeMode[] {
  if (piEncoder()) return format === 'h264' ? ['pi', 'cpu'] : ['cpu']
  if (!fs.existsSync(RENDER_DEVICE)) return ['cpu']
  return isInterlaced(video) ? ['hardware', 'cpu'] : ['gpu', 'hardware', 'cpu']
}

// Turning HDR into SDR runs on the processor here (no usable graphics chip, or a Pi): hours for a film.
export function sdrIsSlow(): boolean {
  return Boolean(piEncoder()) || !fs.existsSync(RENDER_DEVICE)
}

// The bits a second of a prepared version's picture; null when it isn't there.
function pictureBps(dir: string, duration: number): number | null {
  try {
    return (fs.statSync(path.join(dir, 'stream_video.m4s')).size * 8) / duration
  } catch {
    return null
  }
}

export interface CopyOptions extends Omit<SmallOptions, 'outputDir'> {
  version: CopyVersion
  // The folder it's made in.
  dir: string
}

// Makes one copy of a video from the original: '1080p' and '720p' in the full version's colours, 'sdr' (1080p at most)
// and '720p-sdr' in normal ones. The full version's subtitles are used as they are. Returns its size in bytes.
export async function makeCopy(options: CopyOptions): Promise<number> {
  let { sourcePath, dir, version, file, tracks, onProgress, signal, format = 'hevc' } = options
  let video = tracks.find((t) => t.kind === 'video' && t.selected)
  let audio = tracks.filter((t) => t.kind === 'audio' && t.selected)
  if (!video) throw new Error('No video track selected.')
  let small = version === '720p' || version === '720p-sdr'
  let asSdr = version === 'sdr' || version === '720p-sdr'
  if (asSdr && !isTenBit(video)) throw new Error('The video is 8-bit SDR already.')
  let sdr = asSdr || (Boolean(options.sdr) && isTenBit(video))
  let size = sizeInside(video, small ? SMALL_BOX : FULL_HD_BOX)
  if (!size && version !== 'sdr') throw new Error(`The video is ${small ? '720p' : '1080p'} or smaller already.`)

  let tmpDir = `${dir}.tmp`
  fs.rmSync(tmpDir, { recursive: true, force: true })
  fs.mkdirSync(tmpDir, { recursive: true })
  try {
    let duration = file.duration ? Number(file.duration) : null
    let fullBps = duration && file.output_dir ? pictureBps(file.output_dir, duration) : null
    let cap = smallCap(fullBps)
    let made = sdr ? format : formatFor(video, format)
    let smallArgs = (mode: EncodeMode, rate: Rate) => (sdr ? sdrVideoArgs(video!, mode, size, format, rate) : smallVideoArgs(video!, mode, size!, format, rate))
    let buildArgs = async (mode: EncodeMode) => {
      let v = sdr ? sdrVideoArgs(video!, mode, size, format, sdrRate(format, sdrCap(fullBps))) : videoArgs(video!, mode, true, format)
      if (small) {
        v = smallArgs(mode, smallRate(made, cap, true))
        let onChip = mode === 'gpu' || mode === 'hardware'
        if (onChip && !(await fitsAtQuality(sourcePath, video!, v, duration, cap, tmpDir, signal))) v = smallArgs(mode, smallRate(made, cap, false))
      }
      return [
        ...v.input,
        '-i', sourcePath,
        '-map', `0:${video!.stream_index}`,
        ...audio.flatMap((track) => ['-map', `0:${track.stream_index}`]),
        ...v.output,
        ...audio.flatMap((track, i) => (small ? [`-c:a:${i}`, 'aac', `-ac:a:${i}`, '2', `-b:a:${i}`, SMALL_AUDIO_BITRATE] : audioArgs(track, i))),
        ...hlsOutput(tmpDir, audio),
      ]
    }
    // The GPU path can't deinterlace, so interlaced video starts with the next one.
    let modes: EncodeMode[] = sdr
      ? sdrModes(video, format)
      : formatFor(video, format) === 'h264' && piEncoder() ? ['pi', 'cpu'] : !fs.existsSync(RENDER_DEVICE) ? ['cpu'] : isInterlaced(video) ? ['hardware', 'cpu'] : ['gpu', 'hardware', 'cpu']
    await runFirstWorking(modes, buildArgs, duration, onProgress, signal)
    fixMasterPlaylist(
      path.join(tmpDir, 'master.m3u8'),
      audio.map((track, i) => trackLabel(track, `Audio ${i + 1}`)),
    )
    await indexFolder(tmpDir)
    fs.rmSync(dir, { recursive: true, force: true })
    fs.renameSync(tmpDir, dir)
    return fs.readdirSync(dir).reduce((sum, name) => sum + fs.statSync(path.join(dir, name)).size, 0)
  } catch (error) {
    fs.rmSync(tmpDir, { recursive: true, force: true })
    throw error
  }
}

// The 720p copy, in <outputDir>/720p/ (see smallRate).
export function makeSmallVersion(options: SmallOptions): Promise<number> {
  return makeCopy({ ...options, version: '720p', dir: path.join(options.outputDir, SMALL_FOLDER) })
}

// The SDR copy, in <outputDir>/sdr/.
export function makeSdrVersion(options: SmallOptions): Promise<number> {
  return makeCopy({ ...options, version: 'sdr', dir: path.join(options.outputDir, SDR_FOLDER) })
}
