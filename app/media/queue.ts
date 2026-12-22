import * as fs from 'node:fs'
import * as path from 'node:path'
import type { Database } from 'remix/data-table'

import { dataDir } from '../data/db.ts'
import { notify } from '../data/notifications.ts'
import { extraVersions, libraries, mediaFiles, mediaItems, sdrVersions, smallVersions, tracks } from '../data/tables.ts'
import type { CopyVersion, ExtraPurpose } from '../data/tables.ts'
import { canMakeSdr, canMakeSmall, makeCopy, makeSdrVersion, makeSmallVersion, processFile, SDR_FOLDER, SMALL_AUDIO_BPS, SMALL_BOX, SMALL_FOLDER, SMALL_VIDEO_BPS } from './process.ts'
import { scaleAbove1080p, videoFormat } from '../data/settings.ts'
import { checkPrepared, warnIncomplete } from './incomplete.ts'
import { bump } from './versions.ts'
import { getCurrentJob, setCurrentJob } from '../data/current-job.ts'
import { extraDir, isPreparedDir, preparedDirFor, processedDir } from './prepared-place.ts'
import type { CurrentJob } from '../data/current-job.ts'

// One file at a time. Files enter the queue when imported, or with "Convert now" / "Add them to the queue".
// Smaller 720p versions for downloading (table small_version) are made in the same queue, when the
// app asks for one; they go first, with "Convert now".

export { processedDir }

export { getCurrentJob }

let current: CurrentJob | null = null
let wakeUp: (() => void) | null = null
// Stops the running conversion. "pause" puts it back in the queue; "remove" takes it out.
let stopCurrent: ((reason: 'pause' | 'remove') => void) | null = null

// Paused: nothing is converted until resumed. Kept in a file so it survives restarts.
const pausedFlag = path.join(dataDir, 'queue-paused')

export function isPaused(): boolean {
  return fs.existsSync(pausedFlag)
}

// Pausing also stops the conversion that's running; it starts over when resumed.
export function setPaused(paused: boolean) {
  if (paused) {
    fs.writeFileSync(pausedFlag, '')
    bump('queue')
    stopCurrent?.('pause')
  } else {
    fs.rmSync(pausedFlag, { force: true })
    bump('queue')
    wakeUp?.()
  }
}

// Adds files to the queue. "Convert now" uses a higher priority, so it goes first.
export async function enqueue(db: Database, fileIds: string[], priority: 0 | 1) {
  let now = Date.now()
  for (let id of fileIds) {
    let file = await db.find(mediaFiles, id)
    if (!file || file.process_status === 'processing') continue
    if (file.process_status === 'queued' && file.process_priority >= priority) continue
    await db.update(mediaFiles, id, {
      process_status: 'queued',
      process_priority: priority,
      queued_at: file.process_status === 'queued' ? file.queued_at : now,
      process_error: null,
    })
  }
  bump('queue')
  wakeUp?.()
}

// Asks for a file's smaller 720p version: for a download (goes first), or because its library keeps
// both versions (after the full versions waiting). Nothing happens if it's made or on its way, except
// that a download asking for one its library queued moves it up.
export async function enqueueSmall(db: Database, fileId: string, source: 'download' | 'library' = 'download') {
  let existing = await db.find(smallVersions, fileId)
  if (existing && existing.status !== 'failed') {
    if (source === 'download' && existing.source === 'library' && existing.status === 'queued') {
      await db.update(smallVersions, fileId, { source: 'download' })
      bump('queue')
    }
    return
  }
  await db.query(smallVersions).upsert({ file_id: fileId, status: 'queued', queued_at: Date.now(), done_at: null, size: null, error: null, source })
  bump('queue')
  wakeUp?.()
}

// A library that keeps both versions: a 720p copy for each prepared video bigger than 720p that has
// none yet. Returns how many were queued.
export async function enqueueLibrarySmall(db: Database, libraryId: string): Promise<number> {
  let queued = 0
  for (let file of await db.findMany(mediaFiles, { where: { library_id: libraryId, process_status: 'done' } })) {
    if (await db.find(smallVersions, file.id)) continue
    let fileTracks = await db.findMany(tracks, { where: { file_id: file.id } })
    if (!canMakeSmall(fileTracks)) continue
    await enqueueSmall(db, file.id, 'library')
    queued++
  }
  return queued
}

// Asks for a file's SDR copy (its library keeps them). Nothing happens if it's made or on its way.
export async function enqueueSdr(db: Database, fileId: string) {
  let existing = await db.find(sdrVersions, fileId)
  if (existing && existing.status !== 'failed') return
  await db.query(sdrVersions).upsert({ file_id: fileId, status: 'queued', queued_at: Date.now(), done_at: null, size: null, error: null })
  bump('queue')
  wakeUp?.()
}

// A library that keeps both HDR and SDR: a copy for each prepared HDR or 10-bit video that has none yet. Returns how many.
export async function enqueueLibrarySdr(db: Database, libraryId: string): Promise<number> {
  let queued = 0
  for (let file of await db.findMany(mediaFiles, { where: { library_id: libraryId, process_status: 'done' } })) {
    if (await db.find(sdrVersions, file.id)) continue
    let fileTracks = await db.findMany(tracks, { where: { file_id: file.id } })
    if (!canMakeSdr(fileTracks)) continue
    await enqueueSdr(db, file.id)
    queued++
  }
  return queued
}

// Takes SDR copies out of the queue (or forgets a failed one); stops the one being made.
export async function removeSdrFromQueue(db: Database, fileIds: string[]) {
  if (current?.kind === 'sdr' && fileIds.includes(current.fileId)) stopCurrent?.('remove')
  for (let id of fileIds) {
    let sdr = await db.find(sdrVersions, id)
    if (sdr?.status === 'queued' || sdr?.status === 'failed') await db.delete(sdrVersions, id)
  }
  bump('queue')
}

// Deletes made SDR copies (their folder and row), and those waiting.
export async function deleteSdrVersions(db: Database, fileIds: string[]) {
  await removeSdrFromQueue(db, fileIds)
  for (let id of fileIds) {
    let sdr = await db.find(sdrVersions, id)
    if (sdr?.status !== 'done') continue
    let file = await db.find(mediaFiles, id)
    if (file?.output_dir) {
      let dir = path.resolve(file.output_dir, SDR_FOLDER)
      if (isPreparedDir(path.dirname(dir))) fs.rmSync(dir, { recursive: true, force: true })
    }
    await db.delete(sdrVersions, id)
  }
  bump('queue')
}

// Asks for an extra copy (table extra_version), for an export or a download. Nothing happens if it's made or on its way.
export async function enqueueExtra(db: Database, fileId: string, version: CopyVersion, purpose: ExtraPurpose) {
  let existing = await db.find(extraVersions, { file_id: fileId, version, purpose })
  if (existing && existing.status !== 'failed') return
  await db.query(extraVersions).upsert({ file_id: fileId, version, purpose, status: 'queued', queued_at: Date.now(), done_at: null, size: null, error: null })
  bump('queue')
  wakeUp?.()
}

// Deletes an extra copy: its folder and row, or its place in the queue; stops it when it's being made.
export async function deleteExtra(db: Database, fileId: string, version: CopyVersion, purpose: ExtraPurpose) {
  if (current?.fileId === fileId && current.extra?.version === version && current.extra.purpose === purpose) stopCurrent?.('remove')
  let file = await db.find(mediaFiles, fileId)
  if (file?.output_dir && isPreparedDir(file.output_dir)) {
    let dir = extraDir(path.resolve(file.output_dir), version, purpose)
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(`${dir}.tmp`, { recursive: true, force: true })
    // The for-export folder itself, once empty.
    if (purpose !== 'kept') {
      try {
        fs.rmdirSync(path.dirname(dir))
      } catch {
        // Not empty, or never made.
      }
    }
  }
  await db.delete(extraVersions, { file_id: fileId, version, purpose })
  bump('queue')
}

// Stops the conversion that's running and puts it back in line (before restoring a backup).
export function stopForRestore() {
  stopCurrent?.('pause')
}

// Takes 720p versions out of the queue (or forgets a failed one); stops the one being made.
export async function removeSmallFromQueue(db: Database, fileIds: string[]) {
  if (current?.kind === '720p' && fileIds.includes(current.fileId)) stopCurrent?.('remove')
  for (let id of fileIds) {
    let small = await db.find(smallVersions, id)
    if (small?.status === 'queued' || small?.status === 'failed') await db.delete(smallVersions, id)
  }
  bump('queue')
}

// Deletes made 720p versions (their folder and row). Only by hand: Manage → 720p versions, or the
// phone's Delete with "Also delete the 720p version from the server" ticked.
export async function deleteSmallVersions(db: Database, fileIds: string[]) {
  for (let id of fileIds) {
    let small = await db.find(smallVersions, id)
    if (small?.status !== 'done') continue
    let file = await db.find(mediaFiles, id)
    if (file?.output_dir) {
      let dir = path.resolve(file.output_dir, SMALL_FOLDER)
      if (isPreparedDir(path.dirname(dir))) fs.rmSync(dir, { recursive: true, force: true })
    }
    await db.delete(smallVersions, id)
  }
  bump('queue')
}

// Takes files out of the queue, including the one being converted right now.
export async function removeFromQueue(db: Database, fileIds: string[]) {
  if (current?.kind === 'full' && fileIds.includes(current.fileId)) stopCurrent?.('remove')
  for (let id of fileIds) {
    let file = await db.find(mediaFiles, id)
    if (file?.process_status === 'queued') {
      await db.update(mediaFiles, id, { process_status: file.output_dir ? 'done' : 'none', queued_at: null })
    }
  }
  bump('queue')
}

// Takes every waiting file out of the queue. The one being converted keeps going.
export async function clearQueue(db: Database) {
  for (let file of await db.findMany(mediaFiles, { where: { process_status: 'queued' } })) {
    await db.update(mediaFiles, file.id, { process_status: file.output_dir ? 'done' : 'none', queued_at: null })
  }
  await db.deleteMany(smallVersions, { where: { status: 'queued' } })
  await db.deleteMany(sdrVersions, { where: { status: 'queued' } })
  await db.deleteMany(extraVersions, { where: { status: 'queued' } })
  bump('queue')
}

// What runs next: "Convert now" files and 720p versions for downloads first (oldest first), then copies for an export
// or a download (someone is waiting, and an export asks for one film's at a time), then the rest, then SDR copies, then
// 720p copies for libraries that keep both (so a whole library doesn't hold up new videos).
export async function nextJob(db: Database): Promise<{ kind: 'full' | '720p' | 'sdr' | 'extra'; fileId: string; extra?: CurrentJob['extra'] } | null> {
  let full = await db.findOne(mediaFiles, {
    where: { process_status: 'queued' },
    orderBy: [
      ['process_priority', 'desc'],
      ['queued_at', 'asc'],
    ],
  })
  let small = await db.findOne(smallVersions, { where: { status: 'queued', source: 'download' }, orderBy: ['queued_at', 'asc'] })
  let extra = small ? null : await db.findOne(extraVersions, { where: { status: 'queued' }, orderBy: ['queued_at', 'asc'] })
  if (extra && !(full && full.process_priority > 0)) return { kind: 'extra', fileId: extra.file_id, extra: { version: extra.version, purpose: extra.purpose } }
  if (full && (!small || (full.process_priority > 0 && (full.queued_at ?? 0) <= (small.queued_at ?? 0)))) return { kind: 'full', fileId: full.id }
  if (small) return { kind: '720p', fileId: small.file_id }
  let sdr = await db.findOne(sdrVersions, { where: { status: 'queued' }, orderBy: ['queued_at', 'asc'] })
  if (sdr) return { kind: 'sdr', fileId: sdr.file_id }
  let forLibrary = await db.findOne(smallVersions, { where: { status: 'queued', source: 'library' }, orderBy: ['queued_at', 'asc'] })
  if (forLibrary) return { kind: '720p', fileId: forLibrary.file_id }
  return null
}

export function startWorker(db: Database) {
  void (async () => {
    // A file left "processing" means the server stopped mid-job; put it back in the queue.
    await db.updateMany(mediaFiles, { process_status: 'queued' }, { where: { process_status: 'processing' } })
    await db.updateMany(smallVersions, { status: 'queued' }, { where: { status: 'processing' } })
    await db.updateMany(sdrVersions, { status: 'queued' }, { where: { status: 'processing' } })
    await db.updateMany(extraVersions, { status: 'queued' }, { where: { status: 'processing' } })
    fs.mkdirSync(processedDir, { recursive: true })

    while (true) {
      let next = isPaused() ? null : await nextJob(db)
      if (!next) {
        await new Promise<void>((resolve) => {
          wakeUp = resolve
          setTimeout(resolve, 30_000)
        })
        wakeUp = null
        continue
      }
      if (next.kind === '720p') await runSmallJob(db, next.fileId)
      else if (next.kind === 'sdr') await runSdrJob(db, next.fileId)
      else if (next.extra) await runExtraJob(db, next.fileId, next.extra)
      else await runJob(db, next.fileId)
    }
  })().catch((error) => console.error('Processing worker stopped:', error))
}

async function runJob(db: Database, fileId: string) {
  let file = await db.find(mediaFiles, fileId)
  if (!file) return
  let library = await db.find(libraries, file.library_id)
  let fileTracks = await db.findMany(tracks, { where: { file_id: file.id }, orderBy: ['stream_index', 'asc'] })
  current = { fileId, kind: 'full', progress: 0, startedAt: Date.now() }
  setCurrentJob(current)
  await db.update(mediaFiles, fileId, { process_status: 'processing', process_error: null })
  bump('queue')
  let controller = new AbortController()
  let stop: { reason: 'pause' | 'remove' | null } = { reason: null }
  stopCurrent = (reason) => {
    stop.reason = reason
    controller.abort()
  }

  try {
    if (!library) throw new Error('Library not found.')
    let sourcePath = path.join(library.root_path, file.relative_path)
    if (!fs.existsSync(sourcePath)) throw new Error(`Original file not found: ${sourcePath}`)

    // With its library (prepared-place.ts). Don't fill that drive: need roughly the original's size, plus margin.
    let outputDir = preparedDirFor(library, file.id)
    fs.mkdirSync(path.dirname(outputDir), { recursive: true })
    let disk = fs.statfsSync(path.dirname(outputDir))
    let free = disk.bavail * disk.bsize
    if (file.size && free < file.size * 1.2 + 1e9) {
      throw new Error(`Not enough free space (${Math.round(free / 1e9)} GB free).`)
    }
    let result = await processFile({
      sourcePath,
      outputDir,
      file,
      tracks: fileTracks,
      onProgress: (fraction) => {
        if (current) current.progress = fraction
      },
      signal: controller.signal,
      // A 720p-only library: the prepared version is 720p at most.
      scaleDown: library.versions === '720p' ? SMALL_BOX : await scaleAbove1080p(db),
      // H.264 or HEVC (Manage › Queue, "Prepare videos as").
      format: await videoFormat(db),
      // HDR and 10-bit videos as SDR only (Manage › Libraries).
      sdr: library.colours === 'sdr',
    })

    // A damaged original is prepared as far as it goes: said, not kept quiet.
    let incomplete = checkPrepared(outputDir, Number(file.duration ?? 0))
    if (incomplete) result.notes.push(incomplete)

    await db.transaction(async (tx) => {
      for (let output of result.outputs) await tx.update(tracks, output.trackId, { output_path: output.outputPath })
      await tx.update(mediaFiles, fileId, {
        process_status: 'done',
        processed_at: Date.now(),
        output_dir: outputDir,
        output_height: result.height,
        // Notes aren't errors, but they're useful to see (e.g. skipped image subtitles).
        process_error: result.notes.length > 0 ? result.notes.join('\n') : null,
      })
      // Preparing again replaced the folder, and with it any other version (they would be out of date).
      await tx.delete(smallVersions, fileId)
      await tx.delete(sdrVersions, fileId)
      await tx.deleteMany(extraVersions, { where: { file_id: fileId } })
    })
    // Prepared again somewhere new (its library's folder now): the old copy goes.
    if (file.output_dir && path.resolve(file.output_dir) !== path.resolve(outputDir) && isPreparedDir(file.output_dir)) {
      fs.rmSync(file.output_dir, { recursive: true, force: true })
    }
    // A library that keeps both versions: its 720p copy, made after the full versions waiting.
    if (library.versions === 'both' && canMakeSmall(fileTracks)) await enqueueSmall(db, fileId, 'library')
    // A library that keeps both HDR and SDR: the SDR copy of an HDR or 10-bit video.
    if (library.colours === 'both' && canMakeSdr(fileTracks)) await enqueueSdr(db, fileId)
    // "Ready to watch" once, when the item's first file is ready.
    let item = await db.find(mediaItems, file.item_id)
    let doneFiles = await db.query(mediaFiles).where({ item_id: file.item_id, process_status: 'done' }).count()
    if (item && doneFiles === 1) await notify(db, { kind: 'ready', title: item.title, itemIds: [item.id] })
    if (incomplete) await warnIncomplete(db, file.item_id, incomplete)
  } catch (error) {
    if (stop.reason) {
      // Stopped on purpose: back in line (pause), or out of the queue (remove).
      await db.update(mediaFiles, fileId, {
        process_status: stop.reason === 'pause' ? 'queued' : file.output_dir ? 'done' : 'none',
        queued_at: stop.reason === 'pause' ? file.queued_at : null,
        process_error: null,
      })
      return
    }
    console.error(`Processing ${file.relative_path} failed:`, error)
    await db.update(mediaFiles, fileId, {
      process_status: 'failed',
      process_error: (error as Error).message.slice(0, 2000),
    })
    let item = await db.find(mediaItems, file.item_id)
    await notify(db, { kind: 'failed', title: item?.title ?? file.relative_path, itemIds: item ? [item.id] : [] })
  } finally {
    current = null
    setCurrentJob(null)
    stopCurrent = null
    bump('queue')
  }
}

// Makes a file's smaller 720p version, in its prepared folder (see makeSmallVersion).
async function runSmallJob(db: Database, fileId: string) {
  let file = await db.find(mediaFiles, fileId)
  if (!file) {
    await db.delete(smallVersions, fileId)
    return
  }
  let library = await db.find(libraries, file.library_id)
  let fileTracks = await db.findMany(tracks, { where: { file_id: file.id }, orderBy: ['stream_index', 'asc'] })
  current = { fileId, kind: '720p', progress: 0, startedAt: Date.now() }
  setCurrentJob(current)
  await db.update(smallVersions, fileId, { status: 'processing', error: null })
  bump('queue')
  let controller = new AbortController()
  let stop: { reason: 'pause' | 'remove' | null } = { reason: null }
  stopCurrent = (reason) => {
    stop.reason = reason
    controller.abort()
  }

  try {
    if (file.process_status !== 'done' || !file.output_dir) throw new Error('The file isn’t prepared yet.')
    if (!library) throw new Error('Library not found.')
    let sourcePath = path.join(library.root_path, file.relative_path)
    if (!fs.existsSync(sourcePath)) throw new Error(`Original file not found: ${sourcePath}`)
    let audioTracks = fileTracks.filter((track) => track.kind === 'audio' && track.selected).length
    let expected = (Number(file.duration ?? 0) * (SMALL_VIDEO_BPS * 1.5 + SMALL_AUDIO_BPS * audioTracks)) / 8
    let disk = fs.statfsSync(file.output_dir)
    let free = disk.bavail * disk.bsize
    if (free < expected + 1e9) throw new Error(`Not enough free space (${Math.round(free / 1e9)} GB free).`)

    let size = await makeSmallVersion({
      sourcePath,
      outputDir: file.output_dir,
      file,
      tracks: fileTracks,
      onProgress: (fraction) => {
        if (current) current.progress = fraction
      },
      signal: controller.signal,
      format: await videoFormat(db),
      sdr: library.colours === 'sdr',
    })
    await db.update(smallVersions, fileId, { status: 'done', done_at: Date.now(), size, error: null })
  } catch (error) {
    if (stop.reason === 'pause') await db.update(smallVersions, fileId, { status: 'queued' })
    else if (stop.reason === 'remove') await db.delete(smallVersions, fileId)
    else {
      console.error(`Making the 720p version of ${file.relative_path} failed:`, error)
      await db.update(smallVersions, fileId, { status: 'failed', error: (error as Error).message.slice(0, 2000) })
    }
  } finally {
    current = null
    setCurrentJob(null)
    stopCurrent = null
    bump('queue')
  }
}

// Makes a file's SDR copy, in its prepared folder (see makeSdrVersion).
async function runSdrJob(db: Database, fileId: string) {
  let file = await db.find(mediaFiles, fileId)
  if (!file) {
    await db.delete(sdrVersions, fileId)
    return
  }
  let library = await db.find(libraries, file.library_id)
  let fileTracks = await db.findMany(tracks, { where: { file_id: file.id }, orderBy: ['stream_index', 'asc'] })
  current = { fileId, kind: 'sdr', progress: 0, startedAt: Date.now() }
  setCurrentJob(current)
  await db.update(sdrVersions, fileId, { status: 'processing', error: null })
  bump('queue')
  let controller = new AbortController()
  let stop: { reason: 'pause' | 'remove' | null } = { reason: null }
  stopCurrent = (reason) => {
    stop.reason = reason
    controller.abort()
  }

  try {
    if (file.process_status !== 'done' || !file.output_dir) throw new Error('The file isn’t prepared yet.')
    if (!library) throw new Error('Library not found.')
    let sourcePath = path.join(library.root_path, file.relative_path)
    if (!fs.existsSync(sourcePath)) throw new Error(`Original file not found: ${sourcePath}`)
    // About as big as the full version at most, on the full version's drive.
    let disk = fs.statfsSync(file.output_dir)
    let free = disk.bavail * disk.bsize
    if (file.size && free < file.size + 1e9) throw new Error(`Not enough free space (${Math.round(free / 1e9)} GB free).`)

    let size = await makeSdrVersion({
      sourcePath,
      outputDir: file.output_dir,
      file,
      tracks: fileTracks,
      onProgress: (fraction) => {
        if (current) current.progress = fraction
      },
      signal: controller.signal,
      format: await videoFormat(db),
    })
    await db.update(sdrVersions, fileId, { status: 'done', done_at: Date.now(), size, error: null })
  } catch (error) {
    if (stop.reason === 'pause') await db.update(sdrVersions, fileId, { status: 'queued' })
    else if (stop.reason === 'remove') await db.delete(sdrVersions, fileId)
    else {
      console.error(`Making the SDR copy of ${file.relative_path} failed:`, error)
      await db.update(sdrVersions, fileId, { status: 'failed', error: (error as Error).message.slice(0, 2000) })
    }
  } finally {
    current = null
    setCurrentJob(null)
    stopCurrent = null
    bump('queue')
  }
}

// Makes an extra copy, in its own folder (extraDir). Removed from the queue meanwhile: its row goes, which is how the
// export waiting for it knows.
async function runExtraJob(db: Database, fileId: string, extra: NonNullable<CurrentJob['extra']>) {
  let key = { file_id: fileId, ...extra }
  let file = await db.find(mediaFiles, fileId)
  if (!file) {
    await db.delete(extraVersions, key)
    return
  }
  let library = await db.find(libraries, file.library_id)
  let fileTracks = await db.findMany(tracks, { where: { file_id: file.id }, orderBy: ['stream_index', 'asc'] })
  current = { fileId, kind: 'extra', extra, progress: 0, startedAt: Date.now() }
  setCurrentJob(current)
  await db.update(extraVersions, key, { status: 'processing', error: null })
  bump('queue')
  let controller = new AbortController()
  let stop: { reason: 'pause' | 'remove' | null } = { reason: null }
  stopCurrent = (reason) => {
    stop.reason = reason
    controller.abort()
  }

  try {
    if (file.process_status !== 'done' || !file.output_dir) throw new Error('The file isn’t prepared yet.')
    if (!library) throw new Error('Library not found.')
    let sourcePath = path.join(library.root_path, file.relative_path)
    if (!fs.existsSync(sourcePath)) throw new Error(`Original file not found: ${sourcePath}`)
    let disk = fs.statfsSync(file.output_dir)
    let free = disk.bavail * disk.bsize
    let small = extra.version === '720p' || extra.version === '720p-sdr'
    let expected = small ? (Number(file.duration ?? 0) * (SMALL_VIDEO_BPS * 1.5 + SMALL_AUDIO_BPS * 2)) / 8 : Number(file.size ?? 0)
    if (free < expected + 1e9) throw new Error(`Not enough free space (${Math.round(free / 1e9)} GB free).`)

    let size = await makeCopy({
      version: extra.version,
      dir: extraDir(file.output_dir, extra.version, extra.purpose),
      sourcePath,
      file,
      tracks: fileTracks,
      onProgress: (fraction) => {
        if (current) current.progress = fraction
      },
      signal: controller.signal,
      format: await videoFormat(db),
      sdr: library.colours === 'sdr',
    })
    await db.update(extraVersions, key, { status: 'done', done_at: Date.now(), size, error: null })
  } catch (error) {
    if (stop.reason === 'pause') await db.update(extraVersions, key, { status: 'queued' })
    else if (stop.reason === 'remove') await db.delete(extraVersions, key)
    else {
      console.error(`Making the ${extra.version} copy of ${file.relative_path} failed:`, error)
      await db.update(extraVersions, key, { status: 'failed', error: (error as Error).message.slice(0, 2000) })
    }
  } finally {
    current = null
    setCurrentJob(null)
    stopCurrent = null
    bump('queue')
  }
}
