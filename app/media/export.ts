import * as fs from 'node:fs'
import * as path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { loadExportRows } from '../data/export-rows.ts'
import type { ExportRows } from '../data/export-rows.ts'
import { dataDir } from '../data/db.ts'
import { getCurrentJob } from '../data/current-job.ts'
import { loadServerInfo } from '../data/server-info.ts'
import { extraVersions, gameLibraries, libraries, mediaFiles, mediaItems, sdrVersions, smallVersions, tracks } from '../data/tables.ts'
import type { CopyVersion, LibraryType, MediaFile, Track } from '../data/tables.ts'
import { mainVersion, pickVersions, VERSION_NAMES, versionBytes } from '../ui/public/export-versions.ts'
import type { ExportColour, ExportSize, FileBytes, FileVersions, VersionKey } from '../ui/public/export-versions.ts'
import { FULL_HD_BOX, preparedHeight, SDR_FOLDER, sizeInside, SMALL_BOX, SMALL_FOLDER } from '../data/video-size.ts'
import { isHdr } from './process.ts'
import { ulid } from '../data/ulid.ts'
import { places } from './drives.ts'
import { gameCopies, gameRows, GAMES_FOLDER, gameSizes } from './game-transfer.ts'
import { imagesDir } from './images.ts'
import { extraDir, PREPARED_FOLDER } from './prepared-place.ts'
import { deleteExtra, enqueueExtra, isPaused } from './queue.ts'

// Export to a USB drive. An export is a folder
// on the drive, "TMS export/<server> <date>", laid out like libraries, so another TMS can import it or use it where it
// is ("keep them on this drive"): one folder per kind (Movies, TV shows) with the originals at their paths in the
// library and the prepared versions in its hidden .tms-prepared folder, the pictures in .tms-images, and
// tms-export.json: the films that are completely there and the rows that describe them. It's written now and then while
// copying and at the end, so whatever happens to the drive, what the file lists can be imported.
//
// With "Make missing versions" each film's missing versions are made in the queue (table extra_version, purpose
// 'export'), copied, and then deleted from the server, one film after another. That can take days, so the export is also
// kept in a file: it waits for a drive that was unplugged, and goes on after a restart of TMS.

export const EXPORT_FOLDER = 'TMS export'
export const MANIFEST = 'tms-export.json'
const IMAGES = '.tms-images'
// In the export's folder until it's finished, holding its id: how its drive is recognised when it's back.
const MARKER = '.tms-unfinished'
const STATE_FILE = path.join(dataDir, 'export-job.json')

export type ExportVideos = 'prepared' | 'originals' | 'both'

// The folder each kind of library goes in.
export type ExportKind = LibraryType | 'games'
export const KIND_FOLDERS: Partial<Record<ExportKind, string>> = { movies: 'Movies', shows: 'TV shows', anime: 'Anime', games: GAMES_FOLDER }

export interface ExportItem {
  id: string
  type: 'movie' | 'episode' | 'game'
  title: string
  // The kind of library it came from (and goes to).
  kind: ExportKind
  bytes: number
}

export interface ExportManifest {
  kind: 'tms-export'
  version: 1
  id: string
  server: { id: string; name: string }
  createdAt: number
  videos: ExportVideos
  sdr: boolean
  items: ExportItem[]
  // Written apart from the items, so a TMS from before games were exported still reads the rest; readManifest puts them
  // with the items.
  games?: ExportItem[]
  rows: ExportRows
}

export interface ExportJob {
  id: string
  status: 'copying' | 'done' | 'failed' | 'stopped'
  // While it runs: copying, making a version that's missing, or waiting for the drive to be plugged in again.
  phase: 'copying' | 'making' | 'no-drive'
  // The version being made; its progress is null while the queue is on something else.
  making: { title: string; version: string; progress: number | null } | null
  // Versions still to make, and whether the queue is paused (then none are made).
  toMake: number
  queuePaused: boolean
  folder: string
  drive: string
  bytesTotal: number
  bytesDone: number
  current: string | null
  done: string[]
  items: number
  startedAt: number
  finishedAt: number | null
  error: string | null
  // What didn't work out along the way ("Heat: the 720p version couldn't be made").
  problems: string[]
}

export interface ExportRequest {
  itemIds: string[]
  gameIds?: string[]
  // The prepared versions to take (none: no prepared versions), and the originals or not.
  sizes: ExportSize[]
  colours: ExportColour[]
  originals: boolean
  // Make the versions that are missing.
  make?: boolean
  drive: string
}

interface StepFile {
  id: string
  // The versions it brings, and the ones of those made for this export.
  keys: VersionKey[]
  make: VersionKey[]
  // The full version, for describing the others on the other TMS.
  hdr: boolean
  height: number | null
}

// One film, episode or game (which has no files here: all its versions go).
interface Step {
  item: ExportItem
  files: StepFile[]
  state: 'waiting' | 'done' | 'missed'
  // Once done: the files it wrote (inside the export's folder), with their sizes.
  wrote: [string, number][]
}

// The running export, as kept in STATE_FILE.
interface ExportState {
  id: string
  request: Omit<ExportRequest, 'itemIds' | 'gameIds'>
  server: { id: string; name: string }
  // Its folder, from the top of the drive.
  folder: string
  startedAt: number
  steps: Step[]
  problems: string[]
}

let job: ExportJob | null = null
let making: { fileId: string; version: VersionKey; title: string } | null = null
let stopJob: AbortController | null = null
// TMS is shutting down: the export is left as it is, for the next start.
let suspended = false

export function exportStatus(): ExportJob | null {
  if (!job || job.status !== 'copying') return job
  let now = getCurrentJob()
  let mine = making && now?.kind === 'extra' && now.fileId === making.fileId && now.extra?.version === making.version && now.extra.purpose === 'export'
  return {
    ...job,
    making: making ? { title: making.title, version: VERSION_NAMES[making.version], progress: mine ? now!.progress : null } : null,
    queuePaused: isPaused(),
  }
}

export function stopExport() {
  stopJob?.abort()
}

export function suspendExport() {
  suspended = true
  stopJob?.abort()
}

function filesIn(dir: string): string[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name)
  } catch {
    return []
  }
}

function sizeOf(file: string): number {
  try {
    return fs.statSync(file).size
  } catch {
    return 0
  }
}

// What each file has: its versions (for picking) and their sizes.
export async function versionInfo(db: Database, files: MediaFile[]): Promise<Map<string, { v: FileVersions; b: FileBytes }>> {
  let libs = new Map((await db.findMany(libraries)).map((library) => [library.id, library]))
  let small = new Set((await db.findMany(smallVersions, { where: { status: 'done' } })).map((row) => row.file_id))
  let sdr = new Set((await db.findMany(sdrVersions, { where: { status: 'done' } })).map((row) => row.file_id))
  let kept = new Set((await db.findMany(extraVersions, { where: { purpose: 'kept', status: 'done' } })).map((row) => `${row.file_id} ${row.version}`))
  let videos = new Map<string, Track>()
  let audio = new Map<string, number>()
  if (files.length) {
    for (let track of await db.findMany(tracks, { where: inList(tracks.file_id, files.map((file) => file.id)) })) {
      if (track.kind === 'video' && track.selected) videos.set(track.file_id, track)
      if (track.kind === 'audio' && track.selected) audio.set(track.file_id, (audio.get(track.file_id) ?? 0) + 1)
    }
  }
  let folderBytes = (dir: string) => filesIn(dir).reduce((sum, name) => sum + sizeOf(path.join(dir, name)), 0)
  let info = new Map<string, { v: FileVersions; b: FileBytes }>()
  for (let file of files) {
    let video = videos.get(file.id)
    let prepared = file.process_status === 'done' && Boolean(file.output_dir)
    let hdr = Boolean(video && isHdr(video) && libs.get(file.library_id)?.colours !== 'sdr')
    let height = file.output_height ?? (video ? preparedHeight(video, false) : null)
    let dir = file.output_dir ?? ''
    info.set(file.id, {
      v: {
        full: prepared ? { height, hdr } : null,
        p720: prepared && small.has(file.id) ? { hdr } : null,
        sdr: prepared && sdr.has(file.id),
        p1080: prepared && kept.has(`${file.id} 1080p`) ? { hdr } : null,
        p720sdr: prepared && kept.has(`${file.id} 720p-sdr`),
        canMake: prepared && file.status === 'ok' && Boolean(video),
      },
      b: {
        full: prepared ? folderBytes(dir) : 0,
        p720: prepared ? folderBytes(path.join(dir, SMALL_FOLDER)) : 0,
        sdr: prepared ? folderBytes(path.join(dir, SDR_FOLDER)) : 0,
        p1080: prepared ? folderBytes(path.join(dir, '1080p')) : 0,
        p720sdr: prepared ? folderBytes(path.join(dir, '720p-sdr')) : 0,
        seconds: Number(file.duration ?? 0),
        audioTracks: audio.get(file.id) ?? 0,
        original: file.status === 'ok' ? Number(file.size ?? 0) : 0,
      },
    })
  }
  return info
}

const VERSION_FOLDER: Record<VersionKey, string> = { full: '', '1080p': '1080p', '720p': SMALL_FOLDER, sdr: SDR_FOLDER, '720p-sdr': '720p-sdr' }

// Where a version goes inside the file's prepared folder on the drive. The main one goes at the top, the others in their
// own folders, as on the server; a 720p SDR copy next to a main version that is SDR or 720p itself is there simply its
// 720p or SDR copy.
function folderOnDrive(key: VersionKey, keys: VersionKey[]): string {
  let main = mainVersion(keys)
  if (key === main) return ''
  if (key === '720p-sdr' && main === 'sdr' && !keys.includes('720p')) return SMALL_FOLDER
  if (key === '720p-sdr' && main === '720p') return SDR_FOLDER
  return VERSION_FOLDER[key]
}

// Where a version is on the server: with the others, or apart when it was made for this export.
function versionDir(outputDir: string, key: VersionKey, wanted: StepFile): string {
  return wanted.make.includes(key) ? extraDir(outputDir, key as CopyVersion, 'export') : path.join(outputDir, VERSION_FOLDER[key])
}

// What one file brings: [from, to inside the export] pairs; subtitles always.
function fileCopies(file: MediaFile, root: string, folder: string, originals: boolean, wanted: StepFile): [string, string][] {
  let copies: [string, string][] = []
  if (originals) copies.push([path.join(root, file.relative_path), path.join(folder, file.relative_path)])
  let main = mainVersion(wanted.keys)
  if (main && file.output_dir) {
    let to = path.join(folder, PREPARED_FOLDER, file.id)
    for (let key of wanted.keys) {
      let from = versionDir(file.output_dir, key, wanted)
      for (let name of filesIn(from)) {
        if (key === 'full' || !name.endsWith('.vtt')) copies.push([path.join(from, name), path.join(to, folderOnDrive(key, wanted.keys), name)])
      }
    }
    if (main !== 'full') {
      for (let name of filesIn(file.output_dir).filter((n) => n.endsWith('.vtt') || n.endsWith('.ass'))) copies.push([path.join(file.output_dir, name), path.join(to, name)])
    }
  }
  return copies
}

function exportName(server: string, at: Date): string {
  let pad = (n: number) => String(n).padStart(2, '0')
  let date = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}.${pad(at.getMinutes())}`
  return `${server.replace(/[/\\:*?"<>|]/g, '-').trim() || 'TMS'} ${date}`
}

async function flush(file: string) {
  let handle = await fs.promises.open(file, 'r+')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

async function writeWhole(file: string, text: string) {
  await fs.promises.writeFile(`${file}.part`, text)
  await flush(`${file}.part`)
  await fs.promises.rename(`${file}.part`, file)
}

async function copyFile(from: string, to: string, signal: AbortSignal, onBytes: (n: number) => void) {
  await fs.promises.mkdir(path.dirname(to), { recursive: true })
  let counter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      onBytes(chunk.length)
      done(null, chunk)
    },
  })
  await pipeline(fs.createReadStream(from), counter, fs.createWriteStream(`${to}.part`), { signal })
  // Really on the drive before it counts as copied: the drive may be unplugged at any moment.
  await flush(`${to}.part`)
  await fs.promises.rename(`${to}.part`, to)
}

// One export at a time.
function readState(): ExportState | null {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as ExportState
  } catch {
    return null
  }
}

function saveState(state: ExportState) {
  fs.writeFileSync(`${STATE_FILE}.part`, JSON.stringify(state))
  fs.renameSync(`${STATE_FILE}.part`, STATE_FILE)
}

const leftToMake = (steps: Step[]) => steps.filter((step) => step.state === 'waiting').reduce((sum, step) => sum + step.files.reduce((n, file) => n + file.make.length, 0), 0)

function newJob(state: ExportState): ExportJob {
  let done = state.steps.filter((step) => step.state === 'done')
  return {
    id: state.id,
    status: 'copying',
    phase: 'copying',
    making: null,
    toMake: leftToMake(state.steps),
    queuePaused: false,
    folder: path.join(state.request.drive, state.folder),
    drive: state.request.drive,
    bytesTotal: state.steps.reduce((sum, step) => sum + (step.state === 'missed' ? 0 : step.item.bytes), 0),
    bytesDone: done.reduce((sum, step) => sum + step.item.bytes, 0),
    current: null,
    done: done.map((step) => step.item.title),
    items: state.steps.length,
    startedAt: state.startedAt,
    finishedAt: null,
    error: null,
    problems: state.problems,
  }
}

// Starts copying to `drive` (a folder from Manage › Export's list).
export async function startExport(db: Database, request: ExportRequest): Promise<ExportJob> {
  if (job?.status === 'copying') throw new Error('An export is running already.')
  let items = request.itemIds.length ? await db.findMany(mediaItems, { where: inList(mediaItems.id, request.itemIds) }) : []
  let files = items.length ? await db.findMany(mediaFiles, { where: inList(mediaFiles.item_id, items.map((item) => item.id)) }) : []
  let libs = new Map((await db.findMany(libraries)).map((library) => [library.id, library]))
  let colours = request.colours.length > 0 ? request.colours : (['hdr', 'sdr'] as ExportColour[])
  let info = await versionInfo(db, files)
  let steps: Step[] = []
  for (let item of items) {
    // Only movies and episodes, with something to take.
    if (item.type !== 'movie' && item.type !== 'episode') continue
    let mine = files.filter((file) => file.item_id === item.id)
    if (mine.length === 0 || !mine.every((file) => KIND_FOLDERS[libs.get(file.library_id)?.type ?? 'movies'])) continue
    let bytes = 0
    let wanted = mine.map((file): StepFile => {
      let { v, b } = info.get(file.id)!
      let { keys, make } = pickVersions(v, request.sizes, colours, request.make)
      bytes += versionBytes(b, keys, make) + (request.originals ? b.original : 0)
      return { id: file.id, keys, make, hdr: Boolean(v.full?.hdr), height: v.full?.height ?? null }
    })
    if (!request.originals && wanted.every((file) => file.keys.length === 0)) continue
    let kind = libs.get(mine[0].library_id)?.type ?? 'movies'
    steps.push({ item: { id: item.id, type: item.type, title: item.title, kind, bytes }, files: wanted, state: 'waiting', wrote: [] })
  }
  for (let { game, bytes } of await gameSizes(db, request.gameIds ?? [])) {
    if ((request.gameIds ?? []).includes(game.id)) steps.push({ item: { id: game.id, type: 'game', title: game.title, kind: 'games', bytes }, files: [], state: 'waiting', wrote: [] })
  }
  if (steps.length === 0) throw new Error('Nothing to export: none of these has the versions picked.')
  // The ones that are ready go first, so there's something on the drive early.
  let makes = (step: Step) => step.files.some((file) => file.make.length > 0)
  steps = [...steps.filter((step) => !makes(step)), ...steps.filter(makes)]

  let total = steps.reduce((sum, step) => sum + step.item.bytes, 0)
  let free = (() => {
    try {
      let stats = fs.statfsSync(request.drive)
      return stats.bavail * stats.bsize
    } catch {
      return 0
    }
  })()
  if (free < total + 100e6) throw new Error(`Not enough room on the drive: needs ${Math.ceil(total / 1e9)} GB, ${Math.floor(free / 1e9)} GB free.`)

  let server = await loadServerInfo(db)
  // Two in one minute each get their own folder.
  let name = exportName(server.name, new Date())
  for (let n = 2; fs.existsSync(path.join(request.drive, EXPORT_FOLDER, name)); n++) name = `${exportName(server.name, new Date())} (${n})`
  let state: ExportState = {
    id: ulid(),
    request: { sizes: request.sizes, colours, originals: request.originals, make: request.make, drive: request.drive },
    server: { id: server.id, name: server.name },
    folder: path.join(EXPORT_FOLDER, name),
    startedAt: Date.now(),
    steps,
    problems: [],
  }
  let folder = path.join(request.drive, state.folder)
  await fs.promises.mkdir(folder, { recursive: true })
  await writeWhole(path.join(folder, MARKER), state.id)
  // Someone else's may have started while this one was being worked out.
  if (exportStatus()?.status === 'copying') throw new Error('An export is running already.')
  saveState(state)
  void run(db, state, false)
  return exportStatus()!
}

// At TMS's start: goes on with an export that was running. Without one, copies left over from an export are deleted.
export async function resumeExport(db: Database) {
  let state = readState()
  if (state) {
    void run(db, state, true)
    return
  }
  await dropAllMade(db)
}

async function dropAllMade(db: Database) {
  for (let row of await db.findMany(extraVersions, { where: { purpose: 'export' } })) await deleteExtra(db, row.file_id, row.version, 'export')
}

const DRIVE_CHECK_MS = 2000
const MANIFEST_EVERY_MS = 30_000
const COPY_TRIES = 5

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    let stop = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    let timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })
}

async function run(db: Database, state: ExportState, resumed: boolean) {
  let running = newJob(state)
  job = running
  making = null
  suspended = false
  let controller = new AbortController()
  stopJob = controller
  let { signal } = controller
  let folder = () => path.join(state.request.drive, state.folder)
  // After the drive was away (or TMS was off), what was copied is checked before going on.
  let mustCheck = resumed
  let manifestAt = Date.now()
  let manifestDone = 0

  let marked = async (drive: string) => (await fs.promises.readFile(path.join(drive, state.folder, MARKER), 'utf8').catch(() => '')) === state.id
  // Whether the export's drive is plugged in; it may be back under another name.
  let driveHere = async () => {
    if (await marked(state.request.drive)) return true
    for (let place of await places()) {
      if (place.kind !== 'drive' || !(await marked(place.path))) continue
      state.request.drive = place.path
      running.drive = place.path
      running.folder = folder()
      saveState(state)
      return true
    }
    return false
  }
  let waitForDrive = async () => {
    while (!(await driveHere())) {
      running.phase = 'no-drive'
      mustCheck = true
      await pause(DRIVE_CHECK_MS, signal)
    }
    running.phase = 'copying'
    if (!mustCheck) return
    mustCheck = false
    // A film with a file missing or cut short is done again.
    for (let step of state.steps) {
      if (step.state === 'done' && step.wrote.some(([name, size]) => sizeOf(path.join(folder(), name)) !== size)) step.state = 'waiting'
    }
    saveState(state)
    count()
  }

  // The totals; `now`: the film being copied, with its real size and how far it is.
  let count = (now?: { step: Step; bytes: number; copied: number }) => {
    let done = state.steps.filter((step) => step.state === 'done')
    running.done = done.map((step) => step.item.title)
    running.toMake = leftToMake(state.steps)
    running.bytesDone = done.reduce((sum, step) => sum + step.item.bytes, 0) + (now?.copied ?? 0)
    running.bytesTotal = state.steps.reduce((sum, step) => sum + (step.state === 'missed' ? 0 : step === now?.step ? now.bytes : step.item.bytes), 0)
  }

  let writeManifest = async () => {
    let done = state.steps.filter((step) => step.state === 'done')
    if (done.length === 0) return
    let rows = await manifestRows(db, done)
    let there = new Set([...(rows.media_item ?? []), ...(rows.game ?? [])].map((row) => String(row.id)))
    let items = done.map((step) => step.item).filter((item) => there.has(item.id))
    let { request } = state
    let manifest: ExportManifest = {
      kind: 'tms-export',
      version: 1,
      id: state.id,
      server: state.server,
      createdAt: Date.now(),
      videos: request.originals ? (request.sizes.length ? 'both' : 'originals') : 'prepared',
      sdr: request.sizes.length > 0 && request.colours.includes('sdr'),
      items: items.filter((item) => item.type !== 'game'),
      games: items.filter((item) => item.type === 'game'),
      rows,
    }
    await writeWhole(path.join(folder(), MANIFEST), JSON.stringify(manifest))
    manifestAt = Date.now()
    manifestDone = done.length
  }

  let dropMade = async (step: Step) => {
    for (let file of step.files) for (let key of file.make) await deleteExtra(db, file.id, key as CopyVersion, 'export')
  }

  let unmade = new Set<string>()

  // Makes a film's missing versions, one after another. One that can't be made is left out.
  let makeVersions = async (step: Step) => {
    for (let file of step.files) {
      for (let key of [...file.make]) {
        let version = key as CopyVersion
        await waitForDrive()
        making = { fileId: file.id, version: key, title: step.item.title }
        running.phase = 'making'
        await enqueueExtra(db, file.id, version, 'export')
        let problem: string | null = null
        for (let turn = 0; ; turn++) {
          let row = await db.find(extraVersions, { file_id: file.id, version, purpose: 'export' })
          if (row?.status === 'done') break
          if (!row) problem = 'it was taken out of the queue'
          else if (row.status === 'failed') problem = row.error ?? 'it failed'
          if (problem) break
          // The drive may go meanwhile: this version is still finished, and the page says it.
          if (turn % 4 === 0) {
            let here = await driveHere()
            if (!here) mustCheck = true
            running.phase = here ? 'making' : 'no-drive'
          }
          await pause(500, signal)
        }
        making = null
        if (problem) {
          unmade.add(file.id)
          state.problems.push(`${step.item.title}: the ${VERSION_NAMES[key]} version couldn't be made (${problem})`)
          await deleteExtra(db, file.id, version, 'export')
          file.keys = file.keys.filter((k) => k !== key)
          file.make = file.make.filter((k) => k !== key)
          saveState(state)
        }
      }
    }
    running.phase = 'copying'
  }

  // Everything a film brings: [from, to inside the export's folder].
  let stepCopies = async (step: Step): Promise<[string, string][]> => {
    let isGame = step.item.type === 'game'
    let copies: [string, string][] = isGame ? await gameCopies(db, step.item.id) : []
    for (let wanted of step.files) {
      let file = await db.find(mediaFiles, wanted.id)
      let library = file ? await db.find(libraries, file.library_id) : null
      if (!file || !library) continue
      // A version deleted since the export started can't go.
      wanted.keys = wanted.keys.filter((key) => file.output_dir && filesIn(versionDir(file.output_dir, key, wanted)).length > 0)
      copies.push(...fileCopies(file, library.root_path, KIND_FOLDERS[step.item.kind]!, state.request.originals, wanted))
    }
    copies = copies.filter(([from]) => fs.existsSync(from))
    if (copies.length === 0) return []
    let rows = isGame ? await gameRows(db, [step.item.id]) : await loadExportRows(db, [step.item.id])
    for (let image of rows.image ?? []) {
      let dir = path.join(imagesDir, String(image.id))
      for (let name of filesIn(dir)) copies.push([path.join(dir, name), path.join(IMAGES, String(image.id), name)])
    }
    return copies
  }

  let copyStep = async (step: Step) => {
    for (let tries = 1; ; tries++) {
      await waitForDrive()
      let copies = await stepCopies(step)
      if (copies.length === 0) {
        step.state = 'missed'
        // Already said when its versions couldn't be made.
        if (!step.files.some((file) => unmade.has(file.id))) state.problems.push(`${step.item.title}: nothing to copy`)
        return
      }
      let now = { step, bytes: copies.reduce((sum, [from]) => sum + sizeOf(from), 0), copied: 0 }
      count(now)
      let wrote: [string, number][] = []
      try {
        for (let [from, to] of copies) {
          let size = sizeOf(from)
          let target = path.join(folder(), to)
          // There already: a picture shared with another episode, or copied before the drive was unplugged.
          if (sizeOf(target) !== size || size === 0) {
            if (!(await marked(state.request.drive))) throw new Error('The drive was disconnected.')
            await copyFile(from, target, signal, (n) => {
              now.copied += n
              count(now)
            })
          } else {
            now.copied += size
            count(now)
          }
          wrote.push([to, size])
        }
        step.wrote = wrote
        step.item.bytes = now.bytes
        step.state = 'done'
        return
      } catch (error) {
        if (signal.aborted || (error as NodeJS.ErrnoException).code === 'ENOSPC') throw error
        // An unplugged drive can take a moment to be gone; then it's waited for. Other errors are tried a few times.
        await pause(DRIVE_CHECK_MS, signal)
        if (!(await driveHere())) tries = 0
        else if (tries >= COPY_TRIES) throw error
      }
    }
  }

  // Stopped or failed: the film that wasn't finished goes from the drive, the finished ones stay.
  let tidyDrive = async () => {
    if (!(await driveHere())) return
    let done = state.steps.filter((step) => step.state === 'done')
    if (done.length === 0) {
      await fs.promises.rm(folder(), { recursive: true, force: true })
      return
    }
    let keep = new Set(done.flatMap((step) => step.wrote.map(([name]) => name)))
    for (let step of state.steps.filter((s) => s.state !== 'done')) {
      // What it would bring, and what it brought before it had to be done again.
      for (let to of [...(await stepCopies(step)).map(([, name]) => name), ...step.wrote.map(([name]) => name)]) {
        if (keep.has(to)) continue
        let target = path.join(folder(), to)
        await fs.promises.rm(target, { force: true })
        await fs.promises.rm(`${target}.part`, { force: true })
        // And its folders, once empty.
        for (let dir = path.dirname(target); dir.length > folder().length; dir = path.dirname(dir)) {
          if (!(await fs.promises.rmdir(dir).then(() => true, () => false))) break
        }
      }
    }
    await writeManifest()
    await fs.promises.rm(path.join(folder(), MARKER), { force: true })
  }

  try {
    // Until none is waiting: a film can be up again after the drive was away.
    for (;;) {
      await waitForDrive()
      let step = state.steps.find((s) => s.state === 'waiting')
      if (!step) {
        await writeManifest()
        break
      }
      running.current = step.item.title
      // Before something that takes long, and now and then, the drive is brought up to date.
      let behind = manifestDone < running.done.length
      if (behind && (step.files.some((file) => file.make.length > 0) || Date.now() - manifestAt > MANIFEST_EVERY_MS)) await writeManifest().catch(() => {})
      await makeVersions(step)
      await copyStep(step)
      saveState(state)
      await dropMade(step)
      count()
    }
    running.current = null
    if (!state.steps.some((step) => step.state === 'done')) throw new Error(state.problems[0] ?? 'Nothing could be copied.')
    await fs.promises.rm(path.join(folder(), MARKER), { force: true })
    fs.rmSync(STATE_FILE, { force: true })
    await dropAllMade(db)
    running.status = 'done'
  } catch (error) {
    if (suspended) return
    let stopped = signal.aborted
    if (!stopped) console.error('The export failed:', error)
    making = null
    fs.rmSync(STATE_FILE, { force: true })
    await tidyDrive().catch((e) => console.error('Tidying the drive failed:', e))
    await dropAllMade(db).catch((e) => console.error('Deleting the export’s copies failed:', e))
    running.error = stopped ? null : (error as Error).message
    running.status = stopped ? 'stopped' : 'failed'
  } finally {
    running.current = null
    running.finishedAt = Date.now()
    if (stopJob === controller) stopJob = null
  }
}

// The rows of the finished films. A file whose main version on the other TMS isn't the full one: its rows say what it is
// now (size, colours), so the other TMS labels it right; SDR copies that come along are written as made there.
async function manifestRows(db: Database, steps: Step[]): Promise<ExportRows> {
  let ids = (game: boolean) => steps.filter((step) => (step.item.type === 'game') === game).map((step) => step.item.id)
  let rows = await loadExportRows(db, ids(false))
  let gamesToo = await gameRows(db, ids(true))
  let wanted = new Map(steps.flatMap((step) => step.files.map((file) => [file.id, file])))
  for (let row of rows.media_file ?? []) {
    let file = wanted.get(String(row.id))
    let main = file ? mainVersion(file.keys) : null
    if (!file || !main || main === 'full') continue
    let small = main === '720p' || main === '720p-sdr'
    let video = (rows.track ?? []).find((t) => t.file_id === file.id && t.kind === 'video' && t.selected) as unknown as Track | undefined
    let size = video ? sizeInside(video, small ? SMALL_BOX : FULL_HD_BOX) : null
    row.output_height = size?.height ?? Math.min(file.height ?? 1080, small ? 720 : 1080)
    let sdr = main === 'sdr' || main === '720p-sdr' || !file.hdr
    if (video) {
      let details = JSON.parse(String((video as { details?: unknown }).details ?? '{}')) as Record<string, unknown>
      if (size) Object.assign(details, size)
      if (sdr) Object.assign(details, { pix_fmt: 'yuv420p', color_transfer: 'bt709' })
      ;(video as unknown as Record<string, unknown>).details = JSON.stringify(details)
    }
  }
  rows.sdr_version = (rows.sdr_version ?? []).filter((row) => {
    let keys = wanted.get(String(row.file_id))?.keys ?? []
    return keys.includes('sdr') && mainVersion(keys) !== 'sdr'
  })
  return { ...rows, ...gamesToo, image: [...(rows.image ?? []), ...(gamesToo.image ?? [])] }
}

// An export's list, or null when it isn't one.
export function readManifest(folder: string): ExportManifest | null {
  let manifest = JSON.parse(fs.readFileSync(path.join(folder, MANIFEST), 'utf8')) as ExportManifest
  if (manifest.kind !== 'tms-export' || manifest.version !== 1) return null
  return { ...manifest, items: [...manifest.items, ...(manifest.games ?? [])] }
}

// The exports in a drive's "TMS export" folder.
export async function exportsOn(drive: string): Promise<{ folder: string; manifest: ExportManifest }[]> {
  let base = path.join(drive, EXPORT_FOLDER)
  let found: { folder: string; manifest: ExportManifest }[] = []
  for (let name of await fs.promises.readdir(base).catch(() => [] as string[])) {
    let folder = path.join(base, name)
    try {
      let manifest = readManifest(folder)
      if (manifest) found.push({ folder, manifest })
    } catch {
      // Not an export, or one with nothing finished yet.
    }
  }
  return found.sort((a, b) => b.manifest.createdAt - a.manifest.createdAt)
}

export interface DriveExport {
  // Its folder's name in the drive's "TMS export" folder.
  name: string
  titles: string[]
  // Null when it never finished: what it takes isn't known.
  bytes: number | null
}

// Everything TMS exported to a drive, also exports that never got anything finished, newest first; not the running one.
export async function exportFolders(drive: string): Promise<DriveExport[]> {
  let base = path.join(drive, EXPORT_FOLDER)
  let whole = new Map((await exportsOn(drive)).map((e) => [path.basename(e.folder), e.manifest]))
  let found: DriveExport[] = []
  for (let name of await fs.promises.readdir(base).catch(() => [] as string[])) {
    if (job?.status === 'copying' && path.basename(job.folder) === name) continue
    let manifest = whole.get(name)
    if (manifest) found.push({ name, titles: manifest.items.map((item) => item.title), bytes: manifest.items.reduce((sum, item) => sum + item.bytes, 0) })
    else if (fs.existsSync(path.join(base, name, MARKER))) found.push({ name, titles: [], bytes: null })
  }
  return found.sort((a, b) => b.name.localeCompare(a.name))
}

// Deletes one of a drive's exports, only a folder that exportFolders lists.
export async function deleteExport(db: Database, drive: string, name: string) {
  if (!(await exportFolders(drive)).some((e) => e.name === name)) throw new Error('That export is gone, or still being made.')
  let folder = path.join(drive, EXPORT_FOLDER, name)
  let onIt = (library: { root_path: string }) => path.resolve(library.root_path).startsWith(folder + path.sep)
  let used = (await db.findMany(libraries)).find(onIt)?.name ?? ((await db.findMany(gameLibraries)).some(onIt) ? 'Games' : null)
  if (used) throw new Error(`This TMS plays it from the drive (the library ${used}). Remove that library first.`)
  await fs.promises.rm(folder, { recursive: true, force: true })
}
