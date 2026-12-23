import * as fs from 'node:fs'
import * as path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Database } from 'remix/data-table'

import { sections } from '../data/browse.ts'
import { notify } from '../data/notifications.ts'
import {
  collectionLinks,
  collections,
  credits,
  episodeInfo,
  genresByHand,
  images,
  itemInCollection,
  libraries,
  mediaFiles,
  mediaItems,
  mediaTags,
  movieInfo,
  movieSeries,
  onlineMatches,
  people,
  extraVersions,
  gameLibraries,
  sdrVersions,
  settings,
  smallVersions,
  showAliases,
  tags,
  tracks,
} from '../data/tables.ts'
import type { GameLibrary, Library, LibraryType } from '../data/tables.ts'
import { ulid } from '../data/ulid.ts'
import { places } from './drives.ts'
import { exportsOn, KIND_FOLDERS, readManifest } from './export.ts'
import type { ExportItem, ExportKind, ExportManifest } from './export.ts'
import { addGame, driveGames, gamesHere, GAMES_FOLDER, planGame } from './game-transfer.ts'
import type { GamePlan } from './game-transfer.ts'
import { imagesDir } from './images.ts'
import { PREPARED_FOLDER, preparedDirFor } from './prepared-place.ts'
import { enqueue } from './queue.ts'
import { bump } from './versions.ts'

// Import from a USB drive. TMS looks for finished
// exports on the drives plugged in (export.ts), offers them (on the TV by itself, and in Manage › Import), and brings
// in the movies and episodes picked: into a library of the same kind, or kept on the drive, where the export is laid
// out like libraries already, so nothing is copied. Everything about a film goes to the same place (its original,
// prepared versions and SDR copy). Something here already (the same item, or the same film or episode matched online)
// is skipped. Ids stay as they were: they're unique everywhere.

const IMPORTED = 'imported_exports'
const IMAGES = '.tms-images'

export type Destination = { library: string } | { keepOnDrive: true }

export interface FoundExport {
  id: string
  folder: string
  drive: string
  driveName: string
  from: string
  createdAt: number
  videos: ExportManifest['videos']
  items: (ExportManifest['items'][number] & { here: boolean })[]
  imported: boolean
}

export interface ImportJob {
  exportId: string
  status: 'copying' | 'done' | 'failed' | 'stopped'
  bytesTotal: number
  bytesDone: number
  current: string | null
  done: string[]
  skipped: number
  items: number
  startedAt: number
  finishedAt: number | null
  error: string | null
}

let job: ImportJob | null = null
let stopJob: AbortController | null = null
// "Not now" on the TV: not asked again until the drive comes back.
const notNow = new Set<string>()

export function importStatus(): ImportJob | null {
  return job
}

export function stopImport() {
  stopJob?.abort()
}

export function dismissImport(exportId: string) {
  notNow.add(exportId)
}

async function importedIds(db: Database): Promise<Record<string, number>> {
  try {
    return JSON.parse((await db.find(settings, IMPORTED))?.value ?? '{}')
  } catch {
    return {}
  }
}

async function markImported(db: Database, exportId: string) {
  let all = await importedIds(db)
  all[exportId] = Date.now()
  await db.query(settings).upsert({ key: IMPORTED, value: JSON.stringify(all) })
}

type Row = Record<string, unknown>

function rowsOf(manifest: ExportManifest, table: string): Row[] {
  return manifest.rows[table] ?? []
}

// The online match of an item or show: "tmdb:603".
function matchKey(row: { source?: unknown; external_id?: unknown }): string {
  return `${row.source}:${row.external_id}`
}

// Which of an export's items this TMS has already: the same item, or the same film or episode matched online.
async function hereAlready(db: Database, manifest: ExportManifest): Promise<Set<string>> {
  let here = await gamesHere(db, rowsOf(manifest, 'game'))
  let matches = await db.findMany(onlineMatches)
  let itemByMatch = new Map(matches.filter((m) => m.item_id).map((m) => [matchKey(m), m.item_id!]))
  let showByMatch = new Map(matches.filter((m) => m.collection_id).map((m) => [matchKey(m), m.collection_id!]))
  let theirMatches = rowsOf(manifest, 'online_match')
  for (let item of manifest.items) {
    if (item.type === 'game') continue
    if (await db.find(mediaItems, item.id)) {
      here.add(item.id)
      continue
    }
    let mine = theirMatches.find((m) => m.item_id === item.id)
    if (mine && itemByMatch.has(matchKey(mine))) {
      here.add(item.id)
      continue
    }
    if (item.type !== 'episode') continue
    // An episode: its show matched here, with the same season and episode number.
    let info = rowsOf(manifest, 'episode_info').find((row) => row.item_id === item.id)
    let showId = showOf(manifest, item.id)
    let showMatch = showId ? theirMatches.find((m) => m.collection_id === showId) : null
    let localShow = (showId && (await db.find(collections, showId)) ? showId : null) ?? (showMatch ? showByMatch.get(matchKey(showMatch)) : null)
    if (!info || !localShow) continue
    let seasons = await db.findMany(collections, { where: { parent_id: localShow, type: 'season' } })
    for (let season of seasons) {
      for (let link of await db.findMany(itemInCollection, { where: { collection_id: season.id } })) {
        let theirs = await db.find(episodeInfo, link.item_id)
        if (theirs && theirs.season === info.season && theirs.episode === info.episode) here.add(item.id)
      }
    }
  }
  return here
}

// The show an episode is in (through its season), in the export's rows.
function showOf(manifest: ExportManifest, itemId: string): string | null {
  let all = rowsOf(manifest, 'collection')
  for (let link of rowsOf(manifest, 'item_in_collection').filter((row) => row.item_id === itemId)) {
    let collection = all.find((c) => c.id === link.collection_id)
    if (collection?.type === 'show') return String(collection.id)
    if (collection?.type === 'season' && collection.parent_id) return String(collection.parent_id)
  }
  return null
}

// The exports on the drives plugged in, newest first, each with what's here already.
export async function findExports(db: Database): Promise<FoundExport[]> {
  let imported = await importedIds(db)
  let found: FoundExport[] = []
  for (let place of await places()) {
    if (place.kind !== 'drive') continue
    for (let { folder, manifest } of await exportsOn(place.path)) {
      let here = await hereAlready(db, manifest)
      found.push({
        id: manifest.id,
        folder,
        drive: place.path,
        driveName: place.name,
        from: manifest.server.name,
        createdAt: manifest.createdAt,
        videos: manifest.videos,
        items: manifest.items.map((item) => ({ ...item, here: here.has(item.id) })),
        imported: Boolean(imported[manifest.id]),
      })
    }
  }
  // An export gone (its drive unplugged) is asked about again when it's back.
  for (let id of notNow) if (!found.some((e) => e.id === id)) notNow.delete(id)
  return found
}

// The one to ask about on the TV: not imported, not "Not now", something left to bring in.
export async function exportToOffer(db: Database): Promise<FoundExport | null> {
  return (await findExports(db)).find((e) => !e.imported && !notNow.has(e.id) && e.items.some((item) => !item.here)) ?? null
}

const kindLabel = (kind: ExportKind) => (kind === 'games' ? 'Games' : sections[kind].label)

// Where each kind can go: this TMS's libraries of that kind, with free space.
export async function destinations(db: Database, kinds: ExportKind[]): Promise<Record<string, { id: string; name: string; path: string; free: number }[]>> {
  let result: Record<string, { id: string; name: string; path: string; free: number }[]> = {}
  for (let kind of kinds) {
    result[kind] = []
    for (let library of kind === 'games' ? await db.findMany(gameLibraries) : await db.findMany(libraries, { where: { type: kind } })) {
      let free = 0
      try {
        let stats = fs.statfsSync(library.root_path)
        free = stats.bavail * stats.bsize
      } catch {
        continue
      }
      result[kind].push({ id: library.id, name: `${kindLabel(kind)} in ${library.root_path}`, path: library.root_path, free })
    }
  }
  return result
}

async function copyInto(from: string, to: string, signal: AbortSignal, onBytes: (n: number) => void) {
  await fs.promises.mkdir(path.dirname(to), { recursive: true })
  let counter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      onBytes(chunk.length)
      done(null, chunk)
    },
  })
  await pipeline(fs.createReadStream(from), counter, fs.createWriteStream(`${to}.part`), { signal })
  await fs.promises.rename(`${to}.part`, to)
}

function listFiles(dir: string, under = ''): string[] {
  let out: string[] = []
  for (let entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) out.push(...listFiles(path.join(dir, entry.name), path.join(under, entry.name)))
    else if (entry.isFile() && !entry.name.endsWith('.part')) out.push(path.join(under, entry.name))
  }
  return out
}

function sizeOf(file: string): number {
  try {
    return fs.statSync(file).size
  } catch {
    return 0
  }
}

// The library an export's folder of one kind becomes when it's kept on the drive.
async function driveLibrary(db: Database, root: string, kind: LibraryType): Promise<Library> {
  let existing = (await db.findMany(libraries, { where: { root_path: root } }))[0]
  if (existing) return existing
  let library = { id: ulid(), name: sections[kind].label, type: kind, root_path: root, created_at: Date.now(), deletable: false }
  await db.create(libraries, library)
  return (await db.find(libraries, library.id))!
}

// Brings in `itemIds` from the export at `folder`; `to`: where each kind goes.
export async function startImport(db: Database, request: { folder: string; itemIds: string[]; to: Partial<Record<ExportKind, Destination>> }): Promise<ImportJob> {
  if (job?.status === 'copying') throw new Error('An import is running already.')
  let manifest = readManifest(request.folder)
  if (!manifest) throw new Error('That export can’t be read.')
  let list = manifest
  let here = await hereAlready(db, manifest)
  let picked = manifest.items.filter((item) => request.itemIds.includes(item.id))
  let wanted = picked.filter((item) => !here.has(item.id))

  // The library for each kind, made now for "keep them on this drive".
  let target = new Map<string, Library>()
  let gamesTarget: GameLibrary | null = null
  for (let kind of new Set(wanted.map((item) => item.kind))) {
    let to = request.to[kind]
    if (!to) throw new Error(`Where should the ${kindLabel(kind).toLowerCase()} go?`)
    if (kind === 'games') {
      gamesTarget = 'keepOnDrive' in to ? await driveGames(db, path.join(request.folder, GAMES_FOLDER)) : await db.find(gameLibraries, to.library)
      if (!gamesTarget) throw new Error('That games folder is gone.')
    } else if ('keepOnDrive' in to) target.set(kind, await driveLibrary(db, path.join(request.folder, KIND_FOLDERS[kind]!), kind))
    else {
      let library = await db.find(libraries, to.library)
      if (!library || library.type !== kind) throw new Error('That library is gone.')
      target.set(kind, library)
    }
  }

  // What to copy for each item (nothing when it stays on the drive).
  let files = rowsOf(manifest, 'media_file')
  let plan: { item: ExportItem; root: string; copies: [string, string][]; library?: Library; game?: GamePlan }[] = wanted.filter((item) => item.type !== 'game').map((item) => {
    let library = target.get(item.kind)!
    let source = path.join(request.folder, KIND_FOLDERS[item.kind]!)
    let inPlace = path.resolve(library.root_path) === path.resolve(source)
    let copies: [string, string][] = []
    for (let file of files.filter((f) => f.item_id === item.id)) {
      let original = path.join(source, String(file.relative_path))
      if (!inPlace && fs.existsSync(original)) copies.push([original, path.join(library.root_path, String(file.relative_path))])
      let prepared = path.join(source, PREPARED_FOLDER, String(file.id))
      let goes = inPlace ? prepared : preparedDirFor(library, String(file.id))
      if (!inPlace && fs.existsSync(prepared)) for (let name of listFiles(prepared)) copies.push([path.join(prepared, name), path.join(goes, name)])
    }
    return { item, root: library.root_path, library, copies }
  })
  let gamePlans: GamePlan[] = []
  for (let item of wanted.filter((i) => i.type === 'game')) {
    let row = rowsOf(manifest, 'game').find((game) => game.id === item.id)
    if (!row || !gamesTarget) continue
    let game = await planGame(db, path.join(request.folder, GAMES_FOLDER), manifest.rows, row, gamesTarget, gamePlans)
    gamePlans.push(game)
    plan.push({ item, root: gamesTarget.root_path, copies: game.copies, game })
  }
  let total = plan.reduce((sum, step) => sum + step.copies.reduce((s, [from]) => s + sizeOf(from), 0), 0)
  // Room on each drive it goes to.
  let needs = new Map<string, number>()
  for (let step of plan) needs.set(step.root, (needs.get(step.root) ?? 0) + step.copies.reduce((s, [from]) => s + sizeOf(from), 0))
  for (let [root, bytes] of needs) {
    // Kept on the drive: nothing is copied, however full it is.
    if (bytes === 0) continue
    let stats = fs.statfsSync(root)
    if (stats.bavail * stats.bsize < bytes + 1e9) throw new Error(`Not enough room in ${root}: needs ${Math.ceil(bytes / 1e9)} GB.`)
  }

  job = {
    exportId: manifest.id,
    status: 'copying',
    bytesTotal: total,
    bytesDone: 0,
    current: null,
    done: [],
    skipped: picked.length - wanted.length,
    items: wanted.length,
    startedAt: Date.now(),
    finishedAt: null,
    error: null,
  }
  let controller = new AbortController()
  stopJob = controller
  let running = job
  void (async () => {
    let added: string[] = []
    try {
      let ids = new Ids(db, list)
      for (let step of plan) {
        running.current = step.item.title
        for (let [from, to] of step.copies) await copyInto(from, to, controller.signal, (n) => (running.bytesDone += n))
        if (step.game) await addGame(db, step.game, list.rows, (image) => addImage(db, request.folder, image))
        else if (step.library) await addItem(db, list, ids, request.folder, step.item.id, step.library)
        added.push(step.item.id)
        running.done.push(step.item.title)
        bump('queue')
      }
      running.current = null
      running.status = 'done'
      if (picked.length === list.items.length || list.items.every((item) => here.has(item.id) || added.includes(item.id))) await markImported(db, list.id)
    } catch (error) {
      running.status = controller.signal.aborted ? 'stopped' : 'failed'
      running.error = controller.signal.aborted ? null : (error as Error).message
    } finally {
      running.finishedAt = Date.now()
      if (stopJob === controller) stopJob = null
      // Games have no notification of their own.
      let films = added.filter((id) => !gamePlans.some((plan) => plan.game.id === id))
      if (films.length > 0) await notify(db, { kind: 'ready', title: `${films.length} from ${list.server.name}`, itemIds: films, count: films.length })
    }
  })()
  return job
}

// Ids for rows that may exist here already under other ids: a show or season matched online, a tag by its name, a
// person by TMDB id, a film series by TMDB id. Everything else keeps its id.
class Ids {
  map = new Map<string, string>()
  constructor(
    private db: Database,
    private manifest: ExportManifest,
  ) {}
  get(id: unknown): string | null {
    if (id === null || id === undefined) return null
    return this.map.get(String(id)) ?? String(id)
  }
  async collection(row: Row): Promise<string> {
    let id = String(row.id)
    if (this.map.has(id)) return this.map.get(id)!
    if (await this.db.find(collections, id)) return this.keep(id, id)
    if (row.type === 'show') {
      let match = rowsOf(this.manifest, 'online_match').find((m) => m.collection_id === id)
      if (match) {
        let local = await this.db.findOne(onlineMatches, { where: { source: String(match.source) as 'tmdb', external_id: String(match.external_id) } })
        if (local?.collection_id) return this.keep(id, local.collection_id)
      }
    }
    if (row.type === 'season' && row.parent_id) {
      let parent = this.map.get(String(row.parent_id))
      if (parent) {
        let local = await this.db.findOne(collections, { where: { parent_id: parent, type: 'season', number: row.number as number } })
        if (local) return this.keep(id, local.id)
      }
    }
    return id
  }
  keep(theirs: string, mine: string): string {
    this.map.set(theirs, mine)
    return mine
  }
}

async function create(db: Database, table: Parameters<Database['create']>[0], row: Row) {
  try {
    await db.create(table, row as never)
  } catch {
    // There already (an earlier import, or shared with another item): fine.
  }
}

async function addImage(db: Database, folder: string, image: Row) {
  if (await db.find(images, String(image.id))) return
  let from = path.join(folder, IMAGES, String(image.id))
  if (!fs.existsSync(from)) return
  fs.cpSync(from, path.join(imagesDir, String(image.id)), { recursive: true })
  await create(db, images, image)
}

// Adds one item with everything it needs, after its files are in place.
async function addItem(db: Database, manifest: ExportManifest, ids: Ids, folder: string, itemId: string, library: Library) {
  let rows = (table: string, where: (row: Row) => boolean) => rowsOf(manifest, table).filter(where)
  let links = rows('item_in_collection', (row) => row.item_id === itemId)
  let movie = rows('movie_info', (row) => row.item_id === itemId)[0]
  // Its collections, parents first: shows, then seasons.
  let wanted = new Set(links.map((link) => String(link.collection_id)))
  if (movie?.show_id) wanted.add(String(movie.show_id))
  for (let id of [...wanted]) {
    let row = rows('collection', (c) => c.id === id)[0]
    if (row?.parent_id) wanted.add(String(row.parent_id))
  }
  let collectionRows = rows('collection', (c) => wanted.has(String(c.id))).sort((a, b) => (a.type === 'show' ? -1 : 0) - (b.type === 'show' ? -1 : 0))
  let newImages: Row[] = []
  for (let row of collectionRows) {
    let mine = await ids.collection(row)
    if (mine !== row.id || (await db.find(collections, mine))) continue
    await create(db, collections, { ...row, parent_id: ids.get(row.parent_id), owner_id: null })
    for (let link of rows('collection_link', (r) => r.collection_id === row.id)) await create(db, collectionLinks, link)
    for (let alias of rows('show_alias', (r) => r.collection_id === row.id)) await create(db, showAliases, alias)
    for (let match of rows('online_match', (r) => r.collection_id === row.id)) await create(db, onlineMatches, match)
    newImages.push(...rows('image', (r) => r.collection_id === row.id))
    await addPeopleAndTags(db, manifest, ids, { collection_id: String(row.id) })
  }
  for (let series of rows('movie_series', (row) => row.id === movie?.series_id)) {
    let local = await db.findOne(movieSeries, { where: { tmdb_id: series.tmdb_id as number } })
    if (local) ids.keep(String(series.id), local.id)
    else await create(db, movieSeries, series)
  }

  await db.transaction(async (tx) => {
    for (let row of rows('media_item', (r) => r.id === itemId)) await create(tx, mediaItems, { ...row, reviewed: true })
    if (movie) await create(tx, movieInfo, { ...movie, show_id: ids.get(movie.show_id), series_id: ids.get(movie.series_id) })
    for (let row of rows('episode_info', (r) => r.item_id === itemId)) await create(tx, episodeInfo, row)
    for (let link of links) await create(tx, itemInCollection, { ...link, collection_id: ids.get(link.collection_id) })
    for (let match of rows('online_match', (r) => r.item_id === itemId)) await create(tx, onlineMatches, match)
    for (let file of rows('media_file', (r) => r.item_id === itemId)) {
      let source = path.join(folder, KIND_FOLDERS[library.type]!)
      let inPlace = path.resolve(library.root_path) === path.resolve(source)
      let prepared = inPlace ? path.join(source, PREPARED_FOLDER, String(file.id)) : preparedDirFor(library, String(file.id))
      let hasPrepared = fs.existsSync(path.join(prepared, 'master.m3u8'))
      let hasOriginal = fs.existsSync(path.join(library.root_path, String(file.relative_path)))
      await create(tx, mediaFiles, {
        ...file,
        library_id: library.id,
        status: hasOriginal ? 'ok' : 'missing',
        process_status: hasPrepared ? 'done' : 'none',
        process_priority: 0,
        queued_at: null,
        process_error: null,
        output_dir: hasPrepared ? prepared : null,
      })
      for (let track of rows('track', (r) => r.file_id === file.id)) await create(tx, tracks, hasPrepared ? track : { ...track, output_path: null })
      // The 720p and SDR copies that came along (as on the server, in the version's own folder).
      let folderBytes = (dir: string) => (fs.existsSync(dir) ? listFiles(dir).reduce((sum, name) => sum + sizeOf(path.join(dir, name)), 0) : 0)
      let now = Date.now()
      if (hasPrepared && fs.existsSync(path.join(prepared, '720p', 'master.m3u8'))) {
        await create(tx, smallVersions, { file_id: file.id, status: 'done', queued_at: now, done_at: now, size: folderBytes(path.join(prepared, '720p')), error: null, source: 'download' })
      }
      if (hasPrepared && fs.existsSync(path.join(prepared, 'sdr', 'master.m3u8'))) {
        await create(tx, sdrVersions, { file_id: file.id, status: 'done', queued_at: now, done_at: now, size: folderBytes(path.join(prepared, 'sdr')), error: null })
      }
      for (let version of ['1080p', '720p-sdr'] as const) {
        if (!hasPrepared || !fs.existsSync(path.join(prepared, version, 'master.m3u8'))) continue
        await create(tx, extraVersions, { file_id: file.id, version, purpose: 'kept', status: 'done', queued_at: now, done_at: now, size: folderBytes(path.join(prepared, version)), error: null })
      }
    }
  })
  await addPeopleAndTags(db, manifest, ids, { item_id: itemId })
  newImages.push(...rows('image', (r) => r.item_id === itemId))
  for (let image of newImages) await addImage(db, folder, image)
  // Brought without prepared versions (originals only): prepared here, in the background.
  let unprepared = rows('media_file', (r) => r.item_id === itemId).map((r) => String(r.id))
  let waiting: string[] = []
  for (let id of unprepared) if ((await db.find(mediaFiles, id))?.process_status === 'none') waiting.push(id)
  if (waiting.length > 0) await enqueue(db, waiting, 0)
}

// Genres, studios and people of an item or show: tags by kind and name, people by TMDB id (else name).
async function addPeopleAndTags(db: Database, manifest: ExportManifest, ids: Ids, owner: { item_id?: string; collection_id?: string }) {
  let mine = (row: Row) => (owner.item_id ? row.item_id === owner.item_id : row.collection_id === owner.collection_id)
  let target = { item_id: owner.item_id ?? null, collection_id: owner.collection_id ? ids.get(owner.collection_id) : null }
  for (let link of rowsOf(manifest, 'media_tag').filter(mine)) {
    let tag = rowsOf(manifest, 'tag').find((t) => t.id === link.tag_id)
    if (!tag) continue
    let local = await db.findOne(tags, { where: { kind: tag.kind as 'genre', name: String(tag.name) } })
    if (!local) await create(db, tags, tag)
    await create(db, mediaTags, { ...link, ...target, tag_id: local?.id ?? tag.id })
  }
  for (let row of rowsOf(manifest, 'genre_by_hand').filter(mine)) await create(db, genresByHand, { ...row, ...target })
  for (let credit of rowsOf(manifest, 'credit').filter(mine)) {
    let person = rowsOf(manifest, 'person').find((p) => p.id === credit.person_id)
    if (!person) continue
    let local = person.tmdb_id
      ? await db.findOne(people, { where: { tmdb_id: person.tmdb_id as number } })
      : await db.findOne(people, { where: { name: String(person.name), tmdb_id: null } })
    if (!local) await create(db, people, person)
    await create(db, credits, { ...credit, ...target, person_id: local?.id ?? person.id })
  }
}
