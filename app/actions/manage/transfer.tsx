import type { Handle } from 'remix/component'
import type { Database } from 'remix/data-table'
import { createController } from 'remix/router'

import { collections, episodeInfo, itemInCollection, libraries, mediaFiles, mediaItems, movieInfo } from '../../data/tables.ts'
import { consoleById } from '../../data/consoles.ts'
import { places } from '../../media/drives.ts'
import type { ExportKind } from '../../media/export.ts'
import { gameSizes } from '../../media/game-transfer.ts'
import { deleteExport, exportFolders, exportStatus, exportsOn, KIND_FOLDERS, startExport, stopExport, versionInfo } from '../../media/export.ts'
import { EXPORT_COLOURS, EXPORT_SIZES } from '../../ui/public/export-versions.ts'
import type { ExportColour, ExportSize } from '../../ui/public/export-versions.ts'
import { destinations, dismissImport, exportToOffer, findExports, importStatus, startImport, stopImport } from '../../media/import.ts'
import type { Destination } from '../../media/import.ts'
import { routes } from '../../routes.ts'
import { ExportPicker, ImportPicker } from '../../ui/public/transfer.tsx'
import type { ExportItemInfo, ExportRow } from '../../ui/public/transfer.tsx'
import { Document, ManageTabs } from '../document.tsx'

// Manage › Export and Manage › Import, and
// the API the pages and the TV's question use.

// What can be exported: movies one by one, shows whole or by season; each item with its versions and their sizes, so
// the page can add up any choice of sizes and colours and say what's missing.
async function exportRows(db: Database): Promise<{ movies: ExportRow[]; shows: ExportRow[]; games: ExportRow[] }> {
  let libs = new Map((await db.findMany(libraries)).map((library) => [library.id, library]))
  let files = (await db.findMany(mediaFiles)).filter((file) => KIND_FOLDERS[libs.get(file.library_id)?.type ?? 'podcasts'])
  let info = await versionInfo(db, files)
  let byItem = new Map<string, ExportItemInfo>()
  for (let file of files) {
    let entry = byItem.get(file.item_id) ?? { id: file.item_id, files: [] }
    entry.files.push(info.get(file.id)!)
    byItem.set(file.item_id, entry)
  }
  let items = new Map((await db.findMany(mediaItems)).map((item) => [item.id, item]))
  let movies: ExportRow[] = []
  for (let movie of await db.findMany(movieInfo)) {
    let item = items.get(movie.item_id)
    let entry = byItem.get(movie.item_id)
    if (!item || !entry) continue
    movies.push({ id: item.id, title: item.title, sub: movie.year ? String(movie.year) : '', items: [entry], seasons: [] })
  }
  // Episodes by show and season.
  let all = await db.findMany(collections)
  let byId = new Map(all.map((c) => [c.id, c]))
  let episodes = new Map((await db.findMany(episodeInfo)).map((info) => [info.item_id, info]))
  let shows = new Map<string, ExportRow>()
  for (let link of await db.findMany(itemInCollection)) {
    let entry = byItem.get(link.item_id)
    if (!episodes.has(link.item_id) || !entry) continue
    let collection = byId.get(link.collection_id)
    let show = collection?.type === 'show' ? collection : collection?.type === 'season' && collection.parent_id ? byId.get(collection.parent_id) : null
    if (!show) continue
    let row = shows.get(show.id) ?? { id: show.id, title: show.title, sub: '', items: [], seasons: [] }
    if (row.items.some((i) => i.id === entry.id)) continue
    row.items.push(entry)
    let number = episodes.get(link.item_id)?.season ?? null
    let seasonId = collection?.type === 'season' ? collection.id : `${show.id}:other`
    let season = row.seasons.find((x) => x.id === seasonId)
    if (!season) {
      season = { id: seasonId, label: number !== null ? `Season ${number}` : collection?.type === 'season' ? collection.title : 'Other episodes', number: number ?? 9999, itemIds: [] }
      row.seasons.push(season)
    }
    season.itemIds.push(entry.id)
    shows.set(show.id, row)
  }
  for (let row of shows.values()) {
    row.seasons.sort((a, b) => a.number - b.number)
    row.sub = `${row.seasons.length} ${row.seasons.length === 1 ? 'season' : 'seasons'}, ${row.items.length} ${row.items.length === 1 ? 'episode' : 'episodes'}`
  }
  let byTitle = (a: ExportRow, b: ExportRow) => a.title.localeCompare(b.title)
  return { movies: movies.sort(byTitle), shows: [...shows.values()].sort(byTitle), games: await consoleRows(db) }
}

// Games by console, picked as shows are: a whole console, or some of its games.
async function consoleRows(db: Database): Promise<ExportRow[]> {
  let rows = new Map<string, ExportRow>()
  for (let { game, bytes } of (await gameSizes(db)).sort((a, b) => a.game.title.localeCompare(b.game.title))) {
    let row = rows.get(game.console) ?? { id: game.console, title: consoleById(game.console).name, sub: '', items: [], seasons: [] }
    row.items.push({ id: game.id, files: [], game: bytes })
    row.seasons.push({ id: game.id, label: game.title, number: row.seasons.length, itemIds: [game.id] })
    rows.set(game.console, row)
  }
  for (let row of rows.values()) row.sub = `${row.items.length} ${row.items.length === 1 ? 'game' : 'games'}`
  return [...rows.values()].sort((a, b) => a.title.localeCompare(b.title))
}

async function exportDrives() {
  let found = (await places()).filter((place) => place.kind === 'drive' && place.writable)
  let onDrive: Record<string, string[]> = {}
  for (let drive of found) onDrive[drive.path] = (await exportsOn(drive.path)).flatMap((e) => e.manifest.items.map((item) => item.id))
  let drives = await Promise.all(found.map(async (d) => ({ path: d.path, name: d.name, free: d.free, exports: await exportFolders(d.path) })))
  return { drives, onDrive }
}

// One tab in Manage, two pages.
function TransferTabs(handle: Handle<{ active: 'export' | 'import' }>) {
  return () => (
    <nav aria-label="Export or import" class="segmented">
      <a href={routes.transfer.exportPage.href()} aria-current={handle.props.active === 'export' ? 'page' : undefined}>
        Export
      </a>
      <a href={routes.transfer.importPage.href()} aria-current={handle.props.active === 'import' ? 'page' : undefined}>
        Import
      </a>
    </nav>
  )
}

const JSON_HEADERS = { 'Cache-Control': 'no-store' }

export default createController(routes.transfer, {
  actions: {
    async exportPage(context) {
      let { movies, shows, games } = await exportRows(context.db)
      let { drives, onDrive } = await exportDrives()
      return context.render(
        <Document title="Export" nav="manage" crumbs={[{ label: 'Manage' }]}>
          <h1>Manage</h1>
          <ManageTabs active="transfer" />
          <TransferTabs active="export" />
          <p class="muted" style="max-width: 760px; margin-top: 0">
            Copy movies, shows and games to a USB drive, to put on another TMS: a friend's box, a summer house, a new server. Plug the drive into the
            other TMS and it offers to import them.
          </p>
          <ExportPicker movies={movies} shows={shows} games={games} drives={drives} onDrive={onDrive} status={exportStatus()} />
        </Document>,
      )
    },
    async exportStart(context) {
      let body = (await context.request.json().catch(() => null)) as { itemIds?: unknown; gameIds?: unknown; sizes?: unknown; colours?: unknown; originals?: unknown; make?: unknown; drive?: unknown } | null
      let list = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [])
      let sizes = list(body?.sizes).filter((v): v is ExportSize => EXPORT_SIZES.some((s) => s.value === v))
      let colours = list(body?.colours).filter((v): v is ExportColour => EXPORT_COLOURS.some((c) => c.value === v))
      let itemIds = list(body?.itemIds)
      let gameIds = list(body?.gameIds)
      let drive = typeof body?.drive === 'string' ? body.drive : ''
      let originals = Boolean(body?.originals)
      // Only a drive from the list.
      if (!(await places()).some((place) => place.kind === 'drive' && place.path === drive)) return Response.json({ error: 'Pick a drive.' }, { status: 400 })
      if (itemIds.length > 0 && sizes.length === 0 && !originals) return Response.json({ error: 'Pick at least one size, or the originals.' }, { status: 400 })
      try {
        return Response.json(await startExport(context.db, { itemIds, gameIds, sizes, colours, originals, make: body?.make === true, drive }), { headers: JSON_HEADERS })
      } catch (error) {
        return Response.json({ error: (error as Error).message }, { status: 409 })
      }
    },
    exportStatus() {
      return Response.json(exportStatus(), { headers: JSON_HEADERS })
    },
    exportStop() {
      stopExport()
      return Response.json(exportStatus(), { headers: JSON_HEADERS })
    },

    // Body: { drive, name } → { ok }
    async exportDelete(context) {
      let body = (await context.request.json().catch(() => null)) as { drive?: unknown; name?: unknown } | null
      let drive = (await places()).find((place) => place.kind === 'drive' && place.path === body?.drive)
      if (!drive) return Response.json({ error: 'The drive isn’t plugged in.' }, { status: 400 })
      try {
        await deleteExport(context.db, drive.path, String(body?.name ?? ''))
        return Response.json({ ok: true }, { headers: JSON_HEADERS })
      } catch (error) {
        return Response.json({ error: (error as Error).message }, { status: 409 })
      }
    },

    async importPage(context) {
      let found = await findExports(context.db)
      let kinds = [...new Set(found.flatMap((e) => e.items.map((item) => item.kind)))]
      return context.render(
        <Document title="Import" nav="manage" crumbs={[{ label: 'Manage' }]}>
          <h1>Manage</h1>
          <ManageTabs active="transfer" />
          <TransferTabs active="import" />
          <ImportPicker found={found} places={await destinations(context.db, kinds)} status={importStatus()} />
        </Document>,
      )
    },
    // → { offer, found, places }: the export to ask about on the TV (or null), every export found, where each kind
    // can go.
    async importFound(context) {
      let found = await findExports(context.db)
      let offer = await exportToOffer(context.db)
      let kinds = [...new Set(found.flatMap((e) => e.items.map((item) => item.kind)))]
      return Response.json({ offer, found, places: await destinations(context.db, kinds), status: importStatus() }, { headers: JSON_HEADERS })
    },
    async importStart(context) {
      let body = (await context.request.json().catch(() => null)) as { exportId?: unknown; itemIds?: unknown; to?: Record<string, unknown> } | null
      let found = (await findExports(context.db)).find((e) => e.id === body?.exportId)
      if (!found) return Response.json({ error: 'That export is gone. Is the drive plugged in?' }, { status: 404 })
      let itemIds = Array.isArray(body?.itemIds) ? body.itemIds.filter((id): id is string => typeof id === 'string') : found.items.map((item) => item.id)
      let to: Partial<Record<ExportKind, Destination>> = {}
      for (let [kind, value] of Object.entries(body?.to ?? {})) {
        if (!(kind in KIND_FOLDERS)) continue
        if (value === 'drive') to[kind as ExportKind] = { keepOnDrive: true }
        else if (typeof value === 'string') to[kind as ExportKind] = { library: value }
      }
      try {
        return Response.json(await startImport(context.db, { folder: found.folder, itemIds, to }), { headers: JSON_HEADERS })
      } catch (error) {
        return Response.json({ error: (error as Error).message }, { status: 409 })
      }
    },
    importStatus() {
      return Response.json(importStatus(), { headers: JSON_HEADERS })
    },
    importStop() {
      stopImport()
      return Response.json(importStatus(), { headers: JSON_HEADERS })
    },
    importDismiss(context) {
      dismissImport(context.params.exportId)
      return Response.json({ ok: true }, { headers: JSON_HEADERS })
    },
  },
})
