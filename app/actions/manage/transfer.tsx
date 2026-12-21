import * as fs from 'node:fs'
import * as path from 'node:path'
import type { Database } from 'remix/data-table'
import { createController } from 'remix/router'

import { collections, episodeInfo, itemInCollection, libraries, mediaFiles, mediaItems, movieInfo, sdrVersions } from '../../data/tables.ts'
import type { LibraryType } from '../../data/tables.ts'
import { places } from '../../media/drives.ts'
import { exportStatus, exportsOn, KIND_FOLDERS, startExport, stopExport } from '../../media/export.ts'
import type { ExportVideos } from '../../media/export.ts'
import { destinations, dismissImport, exportToOffer, findExports, importStatus, startImport, stopImport } from '../../media/import.ts'
import type { Destination } from '../../media/import.ts'
import { routes } from '../../routes.ts'
import { ExportPicker, ImportPicker } from '../../ui/public/transfer.tsx'
import type { ExportRow } from '../../ui/public/transfer.tsx'
import { Document, ManageTabs } from '../document.tsx'

// Manage › Export and Manage › Import, and
// the API the pages and the TV's question use.

function folderBytes(dir: string | null): number {
  if (!dir) return 0
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .reduce((sum, entry) => sum + fs.statSync(path.join(dir, entry.name)).size, 0)
  } catch {
    return 0
  }
}

// What can be exported: movies one by one, shows whole; each with its sizes in every way it can go.
async function exportRows(db: Database): Promise<{ movies: ExportRow[]; shows: ExportRow[] }> {
  let libs = new Map((await db.findMany(libraries)).map((library) => [library.id, library]))
  let files = (await db.findMany(mediaFiles)).filter((file) => KIND_FOLDERS[libs.get(file.library_id)?.type ?? 'podcasts'])
  let sdrDone = new Set((await db.findMany(sdrVersions, { where: { status: 'done' } })).map((row) => row.file_id))
  let sizes = new Map<string, ExportRow['sizes']>()
  for (let file of files) {
    let size = sizes.get(file.item_id) ?? { prepared: 0, original: 0, sdr: 0 }
    size.prepared += file.process_status === 'done' ? folderBytes(file.output_dir) : 0
    size.original += file.status === 'ok' ? Number(file.size ?? 0) : 0
    size.sdr += sdrDone.has(file.id) && file.output_dir ? folderBytes(path.join(file.output_dir, 'sdr')) : 0
    sizes.set(file.item_id, size)
  }
  let items = new Map((await db.findMany(mediaItems)).map((item) => [item.id, item]))
  let movies: ExportRow[] = []
  for (let info of await db.findMany(movieInfo)) {
    let item = items.get(info.item_id)
    let size = sizes.get(info.item_id)
    if (!item || !size) continue
    movies.push({ id: item.id, title: item.title, sub: info.year ? String(info.year) : '', itemIds: [item.id], sizes: size })
  }
  // Episodes by show (through their season).
  let all = await db.findMany(collections)
  let byId = new Map(all.map((c) => [c.id, c]))
  let episodes = new Set((await db.findMany(episodeInfo)).map((info) => info.item_id))
  let shows = new Map<string, ExportRow>()
  for (let link of await db.findMany(itemInCollection)) {
    if (!episodes.has(link.item_id) || !sizes.has(link.item_id)) continue
    let collection = byId.get(link.collection_id)
    let show = collection?.type === 'show' ? collection : collection?.type === 'season' && collection.parent_id ? byId.get(collection.parent_id) : null
    if (!show) continue
    let row = shows.get(show.id) ?? { id: show.id, title: show.title, sub: '', itemIds: [], sizes: { prepared: 0, original: 0, sdr: 0 } }
    if (row.itemIds.includes(link.item_id)) continue
    row.itemIds.push(link.item_id)
    let size = sizes.get(link.item_id)!
    row.sizes.prepared += size.prepared
    row.sizes.original += size.original
    row.sizes.sdr += size.sdr
    shows.set(show.id, row)
  }
  for (let row of shows.values()) row.sub = `${row.itemIds.length} ${row.itemIds.length === 1 ? 'episode' : 'episodes'}`
  let byTitle = (a: ExportRow, b: ExportRow) => a.title.localeCompare(b.title)
  return { movies: movies.sort(byTitle), shows: [...shows.values()].sort(byTitle) }
}

async function exportDrives() {
  let found = (await places()).filter((place) => place.kind === 'drive' && place.writable)
  let onDrive: Record<string, string[]> = {}
  for (let drive of found) onDrive[drive.path] = (await exportsOn(drive.path)).flatMap((e) => e.manifest.items.map((item) => item.id))
  return { drives: found.map((d) => ({ path: d.path, name: d.name, free: d.free })), onDrive }
}

const JSON_HEADERS = { 'Cache-Control': 'no-store' }

export default createController(routes.transfer, {
  actions: {
    async exportPage(context) {
      let { movies, shows } = await exportRows(context.db)
      let { drives, onDrive } = await exportDrives()
      return context.render(
        <Document title="Export" nav="manage" crumbs={[{ label: 'Manage' }]}>
          <h1>Manage</h1>
          <ManageTabs active="export" />
          <p class="muted" style="max-width: 760px; margin-top: 0">
            Copy movies and shows to a USB drive, to put on another TMS: a friend's box, a summer house, a new server. Plug the drive into the
            other TMS and it offers to import them.
          </p>
          <ExportPicker movies={movies} shows={shows} drives={drives} onDrive={onDrive} status={exportStatus()} />
        </Document>,
      )
    },
    async exportStart(context) {
      let body = (await context.request.json().catch(() => null)) as { itemIds?: unknown; videos?: unknown; sdr?: unknown; drive?: unknown } | null
      let videos = (['prepared', 'originals', 'both'] as const).find((v) => v === body?.videos)
      let itemIds = Array.isArray(body?.itemIds) ? body.itemIds.filter((id): id is string => typeof id === 'string') : []
      let drive = typeof body?.drive === 'string' ? body.drive : ''
      // Only a drive from the list.
      if (!videos || !(await places()).some((place) => place.kind === 'drive' && place.path === drive)) return Response.json({ error: 'Pick a drive.' }, { status: 400 })
      try {
        return Response.json(await startExport(context.db, { itemIds, videos: videos as ExportVideos, sdr: Boolean(body?.sdr), drive }), { headers: JSON_HEADERS })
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

    async importPage(context) {
      let found = await findExports(context.db)
      let kinds = [...new Set(found.flatMap((e) => e.items.map((item) => item.kind)))]
      return context.render(
        <Document title="Import" nav="manage" crumbs={[{ label: 'Manage' }]}>
          <h1>Manage</h1>
          <ManageTabs active="import" />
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
      let to: Partial<Record<LibraryType, Destination>> = {}
      for (let [kind, value] of Object.entries(body?.to ?? {})) {
        if (!(kind in KIND_FOLDERS)) continue
        if (value === 'drive') to[kind as LibraryType] = { keepOnDrive: true }
        else if (typeof value === 'string') to[kind as LibraryType] = { library: value }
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
