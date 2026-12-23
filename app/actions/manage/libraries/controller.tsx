import * as fs from 'node:fs/promises'
import type { Handle } from 'remix/component'
import type { Database } from 'remix/data-table'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'
import { getContext } from 'remix/middleware/async-context'

import { sections } from '../../../data/browse.ts'
import { CONSOLES, consoleForFolder } from '../../../data/consoles.ts'
import { removeGameFiles, removeGameLibrary } from '../../../data/remove.ts'
import { gameFiles, gameFolders, gameLibraries, libraries, libraryTypes, libraryColours, libraryVersions, mediaFiles, musicLibraries, sdrVersions, smallVersions, songs, tracks } from '../../../data/tables.ts'
import type { GameLibrary, Library, LibraryColours, LibraryType, LibraryVersions, MusicLibrary } from '../../../data/tables.ts'
import { ulid } from '../../../data/ulid.ts'
import { addLibrary, allFolders } from '../../../media/add-library.ts'
import { checkFolder, folderVisible } from '../../../media/folders.ts'
import { startGameScan } from '../../../media/game-scan.ts'
import { startMusicScan } from '../../../media/music-scan.ts'
import { getScanStatus, startScan } from '../../../media/scan.ts'
import type { ScanStatus } from '../../../media/scan.ts'
import { checkPs2Bios, hasPs2Bios, ps2Bios, removePs2Bios, savePs2Bios } from '../../../media/ps2-bios.ts'
import { checkSwitchKey, isSwitchKeyFile, removeSwitchKeys, saveSwitchKey, SWITCH_KEY_FILES, switchKeys } from '../../../media/switch-keys.ts'
import { smallGuess } from '../../../ui/public/copy-size.ts'
import { canMakeSdr, sdrIsSlow, SMALL_AUDIO_BPS } from '../../../media/process.ts'
import { deleteSdrVersions, deleteSmallVersions, enqueue, enqueueLibrarySdr, enqueueLibrarySmall, removeSdrFromQueue, removeSmallFromQueue } from '../../../media/queue.ts'
import { checkWritable } from '../../../media/trash.ts'
import { routes } from '../../../routes.ts'
import { Icon } from '../../../ui/public/icons.tsx'
import { LiveScan } from '../../../ui/public/live.tsx'
import { formatSize, formKey } from '../../../ui/format.ts'
import { SECTIONS } from '../../../ui/shell.tsx'
import { Document, ManageTabs } from '../../document.tsx'
import { SubmitButton } from '../../../ui/public/submit-button.tsx'

interface LibraryRow {
  // A games folder has its own table (game_library); it's shown like the rest.
  library: Library | (GameLibrary & { type: 'games'; deletable: null }) | (MusicLibrary & { type: 'music'; deletable: null })
  fileCount: number
  // Paths (inside the folder) of files that weren't found in the last scan.
  missing: string[]
  visible: boolean
  scan: ScanStatus | undefined
  // A games folder's folders, each with its console.
  consoles?: ConsoleFolder[]
  // A video library: which versions its videos are prepared in.
  versions?: VersionsInfo
}

// Libraries whose videos are prepared (and so have versions).
const VIDEO_TYPES: LibraryType[] = ['movies', 'shows', 'anime', 'youtube']

interface VersionsInfo {
  // Prepared videos.
  prepared: number
  // Its 720p copies made, and their size.
  smallCount: number
  smallBytes: number
  // About how much 720p copies of every prepared video would take.
  estimate: number
  // Prepared HDR or 10-bit videos (they can get an SDR copy), the SDR copies made and their size, and those waiting.
  sdrCandidates: number
  sdrCount: number
  sdrBytes: number
  sdrWaiting: number
}

// A change that needs a yes first (Manage › Libraries, Versions).
interface VersionsConfirm {
  libraryId: string
  to: LibraryVersions
  // Videos that get prepared again (to or from 720p only).
  reprepare: number
  // The 720p copies that could go (Both → 1080p).
  dropping: { count: number; bytes: number } | null
}

const VERSION_LABELS: Record<LibraryVersions, string> = { full: '1080p', '720p': '720p', both: 'Both' }

async function versionsInfo(db: Database, libraryId: string): Promise<VersionsInfo> {
  let done = await db.findMany(mediaFiles, { where: { library_id: libraryId, process_status: 'done' } })
  let small = (await Promise.all(done.map((file) => db.find(smallVersions, file.id)))).filter((row) => row?.status === 'done')
  let seconds = done.reduce((sum, file) => sum + (Number(file.duration) || 0), 0)
  let sdr = await Promise.all(done.map((file) => db.find(sdrVersions, file.id)))
  let sdrDone = sdr.filter((row) => row?.status === 'done')
  let candidates = 0
  for (let file of done) if (canMakeSdr(await db.findMany(tracks, { where: { file_id: file.id } }))) candidates++
  return {
    sdrCandidates: candidates,
    sdrCount: sdrDone.length,
    sdrBytes: sdrDone.reduce((sum, row) => sum + (row?.size ?? 0), 0),
    sdrWaiting: sdr.filter((row) => row?.status === 'queued' || row?.status === 'processing').length,
    prepared: done.length,
    smallCount: small.length,
    smallBytes: small.reduce((sum, row) => sum + (row?.size ?? 0), 0),
    estimate: Math.round((seconds * (smallGuess(null) + SMALL_AUDIO_BPS)) / 8),
  }
}

interface ConsoleFolder {
  name: string
  // Chosen in Manage; null: not yet (or not games).
  console: string | null
  // From the folder's name, for one not chosen yet.
  guess: string | null
  onDisk: boolean
}

// The folders one level inside a games folder, with the consoles chosen for them.
async function consoleFolders(db: Database, library: GameLibrary): Promise<ConsoleFolder[]> {
  let saved = new Map((await db.findMany(gameFolders, { where: { library_id: library.id } })).map((row) => [row.relative_path, row.console]))
  let onDisk = (await fs.readdir(library.root_path, { withFileTypes: true }).catch(() => []))
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
  let names = [...new Set([...onDisk, ...saved.keys()])].sort((a, b) => a.localeCompare(b))
  return names.map((name) => ({
    name,
    console: saved.get(name) ?? null,
    guess: saved.has(name) ? null : (consoleForFolder(name)?.id ?? null),
    onDisk: onDisk.includes(name),
  }))
}

interface FormState {
  // Which form the error belongs to: "new", or the id of the library being changed.
  target: string
  error: string
  values: { type?: string; path: string }
}

async function loadRows(db: Database): Promise<LibraryRow[]> {
  let rows = await db.findMany(libraries, { orderBy: [['type', 'asc'], ['root_path', 'asc']] })
  let media = await Promise.all(
    rows.map(async (library) => ({
      library,
      fileCount: await db.query(mediaFiles).where({ library_id: library.id }).count(),
      missing: (await db.findMany(mediaFiles, { where: { library_id: library.id, status: 'missing' }, orderBy: ['relative_path', 'asc'] })).map(
        (file) => file.relative_path,
      ),
      visible: await folderVisible(library.root_path),
      scan: getScanStatus(library.id),
      versions: VIDEO_TYPES.includes(library.type) ? await versionsInfo(db, library.id) : undefined,
    })),
  )
  let gameRows = await db.findMany(gameLibraries, { orderBy: ['root_path', 'asc'] })
  let games = await Promise.all(
    gameRows.map(async (library) => ({
      library: { ...library, type: 'games' as const, deletable: null },
      fileCount: await db.query(gameFiles).where({ library_id: library.id }).count(),
      missing: (await db.findMany(gameFiles, { where: { library_id: library.id, status: 'missing' }, orderBy: ['relative_path', 'asc'] })).map(
        (file) => file.relative_path,
      ),
      visible: await folderVisible(library.root_path),
      scan: getScanStatus(library.id),
      consoles: await consoleFolders(db, library),
    })),
  )
  // Music folders have their own table too (music_library); a file there is a song.
  let musicRows = await db.findMany(musicLibraries, { orderBy: ['root_path', 'asc'] })
  let music = await Promise.all(
    musicRows.map(async (library) => ({
      library: { ...library, type: 'music' as const, deletable: null },
      fileCount: await db.query(songs).where({ library_id: library.id }).count(),
      missing: (await db.findMany(songs, { where: { library_id: library.id, status: 'missing' }, orderBy: ['relative_path', 'asc'] })).map(
        (song) => song.relative_path,
      ),
      visible: await folderVisible(library.root_path),
      scan: getScanStatus(library.id),
    })),
  )
  return [...media, ...music, ...games]
}


function typeLabel(type: LibraryType | 'games' | 'music'): string {
  return type === 'games' ? 'Games' : type === 'music' ? 'Music' : sections[type].label
}

function ScanCell(handle: Handle<{ row: LibraryRow }>) {
  return () => {
    let { library, scan, visible } = handle.props.row
    return (
      <div class="scan-cell">
        {scan?.running ? (
          <span class="badge">
            <LiveScan libraryId={library.id} label={`Scanning: ${scan.added} added of ${scan.found} found`} />
          </span>
        ) : (
          <form
            method="post"
            data-rmx-reset-scroll="false"
            action={
              library.type === 'games'
                ? routes.manage.gameLibraries.scan.href({ libraryId: library.id })
                : library.type === 'music'
                  ? routes.manage.musicLibraries.scan.href({ libraryId: library.id })
                  : routes.manage.libraries.scan.href({ libraryId: library.id })
            }
          >
            <button type="submit" disabled={!visible}>
              Scan for new files
            </button>
          </form>
        )}
        {scan && !scan.running && (
          <div class="muted" style="font-size: 13px">
            Last scan: {scan.added} new, {scan.found} found
            {scan.missing > 0 && `, ${scan.missing} gone missing`}
            {scan.returned > 0 && `, ${scan.returned} back`}
            {scan.failed.length > 0 && `, ${scan.failed.length} problems`}
          </div>
        )}
        {scan && scan.failed.length > 0 && (
          <details>
            <summary>Problems</summary>
            <ul>
              {scan.failed.map((line) => (
                <li>{line}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    )
  }
}

// Which console each folder inside a games folder is. Open until every folder is chosen.
function ConsolePicker(handle: Handle<{ libraryId: string; folders: ConsoleFolder[] }>) {
  return () => {
    let { libraryId, folders } = handle.props
    let open = folders.some((folder) => folder.console === null && folder.onDisk)
    let chosen = folders.filter((folder) => folder.console !== null).length
    return (
      <details open={open} class="console-picker">
        <summary>
          Consoles <span class="muted">({chosen} of {folders.length} folders)</span>
        </summary>
        {folders.length === 0 ? (
          <p class="muted">No folders inside yet. Make one per console, like ps1, gba or n64, and put the games in it.</p>
        ) : (
          <form method="post" data-rmx-reset-scroll="false" action={routes.manage.gameLibraries.folders.href({ libraryId })}>
            <p class="muted">
              Choose the console of each folder. Everything inside is a game for it: zipped (zip, 7z, RAR) or not. Zipped games
              take less space; unzipped ones start a little faster. Folders set to "Not games" are skipped.
            </p>
            <div class="console-folders">
              {folders.map((folder) => (
                <label>
                  <span class="console-folder-name">
                    {folder.name}
                    {!folder.onDisk && <span class="muted"> (not found)</span>}
                  </span>
                  <input type="hidden" name="folder" value={folder.name} />
                  <select name="console">
                    <option value="">Not games</option>
                    {CONSOLES.map((console) => (
                      <option value={console.id} selected={(folder.console ?? folder.guess) === console.id}>
                        {console.name}
                      </option>
                    ))}
                  </select>
                  {folder.console === null && folder.guess && <span class="muted">guessed</span>}
                </label>
              ))}
            </div>
            <p>
              <SubmitButton label="Save and scan" pending="Saving…" class="primary" />
            </p>
          </form>
        )}
      </details>
    )
  }
}

// The owner's Switch keys: from their own Switch, for playing Switch games on the TMS box.
function SwitchKeys(handle: Handle<{ error: string | null }>) {
  return () => {
    let added = switchKeys()
    let has = (name: string) => added.find((key) => key.name === name)
    return (
      <section class="form-card switch-keys">
        <h2>Switch keys</h2>
        <p class="muted">
          Switch games play on the TMS box, and need the keys from your own Switch: <code>prod.keys</code>, and{' '}
          <code>title.keys</code> if you have it. TMS doesn't come with them. They're kept on this server and copied to the box
          when a Switch game starts.
        </p>
        {handle.props.error && <p class="error">{handle.props.error}</p>}
        <ul class="switch-key-list">
          {SWITCH_KEY_FILES.map((name) => (
            <li>
              <code>{name}</code>{' '}
              <span class="muted">{has(name) ? `added ${new Date(has(name)!.addedAt).toLocaleDateString('en-GB')}` : 'not added'}</span>
            </li>
          ))}
        </ul>
        <form method="post" encType="multipart/form-data" action={routes.manage.switchKeys.save.href()} class="inline-form">
          <label>
            prod.keys <input type="file" name="prod.keys" accept=".keys" />
          </label>
          <label>
            title.keys <input type="file" name="title.keys" accept=".keys" />
          </label>
          <SubmitButton label={added.length ? 'Replace' : 'Add keys'} pending="Saving…" class="primary" />
        </form>
        {added.length > 0 && (
          <form method="post" action={routes.manage.switchKeys.remove.href()} data-rmx-reset-scroll="false">
            <button type="submit" class="quiet">
              Remove the keys
            </button>
          </form>
        )}
      </section>
    )
  }
}

// The owner's PS2 BIOS: dumped from their own PS2, for playing PS2 games in the TMS apps.
function Ps2Bios(handle: Handle<{ error: string | null }>) {
  return () => {
    let added = ps2Bios()
    return (
      <section class="form-card switch-keys">
        <h2>PS2 BIOS</h2>
        <p class="muted">
          PlayStation 2 games play in the TMS apps (phone, computer, TV box), and need the BIOS dumped from your own PS2: the 4 MB{' '}
          <code>.bin</code>, and its other files (<code>.rom1</code>, <code>.nvm</code>…) if you have them. One from the same region as
          your games is safest. TMS doesn't come with it. It's kept on this server and copied to the app when a PS2 game starts.
        </p>
        {handle.props.error && <p class="error">{handle.props.error}</p>}
        <ul class="switch-key-list">
          {added.length === 0 && <li class="muted">Not added</li>}
          {added.map((file) => (
            <li>
              <code>{file.name}</code> <span class="muted">added {new Date(file.addedAt).toLocaleDateString('en-GB')}</span>
            </li>
          ))}
        </ul>
        <form method="post" encType="multipart/form-data" action={routes.manage.ps2Bios.save.href()} class="inline-form">
          <label>
            BIOS files <input type="file" name="files" multiple accept=".bin,.rom0,.rom1,.rom2,.erom,.nvm,.mec" />
          </label>
          <SubmitButton label={hasPs2Bios() ? 'Replace' : 'Add BIOS'} pending="Saving…" class="primary" />
        </form>
        {added.length > 0 && (
          <form method="post" action={routes.manage.ps2Bios.remove.href()} data-rmx-reset-scroll="false">
            <button type="submit" class="quiet">
              Remove the BIOS
            </button>
          </form>
        )}
      </section>
    )
  }
}

// "HDR and 10-bit videos kept as: As they are · SDR · Both" on a video library: its HDR and 10-bit videos
// as they are, as SDR only (8-bit, normal colours: weak boxes like the Raspberry Pi play it, and it takes the least
// space), or both (an SDR copy next to the full version, which weak boxes pick by themselves).
const COLOUR_LABELS: Record<LibraryColours, string> = { hdr: 'As they are', sdr: 'SDR', both: 'Both' }

interface ColoursConfirm {
  libraryId: string
  to: LibraryColours
  // Videos prepared again (to or from SDR only).
  reprepare: number
}

function ColoursForm(handle: Handle<{ library: Library; info: VersionsInfo; confirm: ColoursConfirm | null }>) {
  return () => {
    let { library, info, confirm } = handle.props
    let action = routes.manage.libraries.colours.href({ libraryId: library.id })
    let note: Record<LibraryColours, string> = {
      hdr: 'As they are: the best picture on HDR TVs and phones; weak boxes like the Raspberry Pi stutter on them.',
      sdr: 'SDR: made 8-bit with normal colours. Plays everywhere, also on weak boxes, and takes the least space. HDR is lost.',
      both: 'Both: an 8-bit SDR copy next to each, which weak boxes play by themselves. Takes the most space.',
    }
    return (
      <div class="library-sdr">
        <form method="post" data-rmx-reset-scroll="false" action={action} class="inline-form">
          <span class="muted">HDR and 10-bit videos kept as</span>
          <span class="choice-row" role="radiogroup" aria-label="HDR and 10-bit videos kept as">
            {libraryColours.map((value) => (
              <button
                type="submit"
                name="colours"
                value={value}
                role="radio"
                aria-checked={library.colours === value ? 'true' : 'false'}
                class={library.colours === value ? 'primary' : 'quiet'}
              >
                {COLOUR_LABELS[value]}
              </button>
            ))}
          </span>
        </form>
        <p class="muted">
          {note[library.colours]} {info.sdrCandidates} HDR or 10-bit {info.sdrCandidates === 1 ? 'video' : 'videos'} here.
          {info.sdrCount > 0 && ` ${info.sdrCount} SDR ${info.sdrCount === 1 ? 'copy' : 'copies'} made (${formatSize(info.sdrBytes)}).`}
          {info.sdrWaiting > 0 && ` ${info.sdrWaiting} waiting in the queue.`}
          {library.colours !== 'hdr' && sdrIsSlow() && ' This server converts on its processor, so it can take many hours per film.'}
        </p>
        {info.sdrCount > 0 && library.colours !== 'both' && (
          <details class="library-small">
            <summary>
              {info.sdrCount} SDR {info.sdrCount === 1 ? 'copy' : 'copies'} ({formatSize(info.sdrBytes)})
            </summary>
            <form method="post" data-rmx-reset-scroll="false" action={routes.manage.libraries.deleteSdr.href({ libraryId: library.id })} class="inline-form">
              <span class="muted">Left from Both. Weak boxes then play the full version.</span>
              <SubmitButton label={`Delete ${info.sdrCount === 1 ? 'it' : `all ${info.sdrCount}`}`} pending="Deleting…" class="quiet" />
            </form>
          </details>
        )}
        {confirm && (
          <form method="post" data-rmx-reset-scroll="false" action={action} class="form-card">
            <input type="hidden" name="colours" value={confirm.to} />
            <input type="hidden" name="confirm" value="yes" />
            <strong>Keep HDR and 10-bit videos {confirm.to === 'hdr' ? 'as they are' : `as ${COLOUR_LABELS[confirm.to]}`}?</strong>
            <p>
              {confirm.reprepare} {confirm.reprepare === 1 ? 'video is' : 'videos are'} prepared again, in the background, after the videos
              already waiting{sdrIsSlow() ? ' (on this server that can take many hours each)' : ''}. Until then they play as they are.
              {confirm.to === 'sdr' && ' Their prepared versions are replaced by SDR ones; the originals stay.'}
            </p>
            <span class="row-actions">
              <SubmitButton label={confirm.to === 'hdr' ? 'Keep them as they are' : `Change to ${COLOUR_LABELS[confirm.to]}`} pending="Changing…" class="primary" />
              <a href={routes.manage.libraries.index.href()} class="button quiet">
                Cancel
              </a>
            </span>
          </form>
        )}
      </div>
    )
  }
}

// "Prepared as 1080p · 720p · Both" on a video library, and the question before a change that prepares
// its videos again or could delete its 720p copies.
function VersionsForm(handle: Handle<{ library: Library; info: VersionsInfo; confirm: VersionsConfirm | null; coloursConfirm: ColoursConfirm | null }>) {
  return () => {
    let { library, info, confirm, coloursConfirm } = handle.props
    let action = routes.manage.libraries.versions.href({ libraryId: library.id })
    let note: Record<LibraryVersions, string> = {
      full: '1080p (or the original size): the best picture. A 720p copy is made only when someone downloads one.',
      '720p': '720p only: the least space. Plays more easily on weak devices; less sharp on a big TV.',
      both: `Both: pick 1080p or 720p when playing. The 720p copies take about ${formatSize(info.estimate)} more.`,
    }
    return (
      <div class="library-versions">
        <form method="post" data-rmx-reset-scroll="false" action={action} class="inline-form">
          <span class="muted">Prepared as</span>
          <span class="choice-row" role="radiogroup" aria-label="Prepared as">
            {libraryVersions.map((value) => (
              <button
                type="submit"
                name="versions"
                value={value}
                role="radio"
                aria-checked={library.versions === value ? 'true' : 'false'}
                class={library.versions === value ? 'primary' : 'quiet'}
              >
                {VERSION_LABELS[value]}
              </button>
            ))}
          </span>
        </form>
        <p class="muted">
          {note[library.versions]}
          {info.smallCount > 0 && library.versions === 'both' && ` ${info.smallCount} 720p ${info.smallCount === 1 ? 'copy' : 'copies'} made (${formatSize(info.smallBytes)}).`}
        </p>
        {info.smallCount > 0 && library.versions !== 'both' && (
          // Copies made for downloads: they stay (a download of the same video is then quick) until deleted here.
          <details class="library-small">
            <summary>
              {info.smallCount} 720p {info.smallCount === 1 ? 'copy' : 'copies'} made for downloads ({formatSize(info.smallBytes)})
            </summary>
            <form method="post" data-rmx-reset-scroll="false" action={routes.manage.libraries.deleteSmall.href({ libraryId: library.id })} class="inline-form">
              <span class="muted">They're only used for downloading; a download can make one again.</span>
              <SubmitButton label={`Delete ${info.smallCount === 1 ? 'it' : `all ${info.smallCount}`}`} pending="Deleting…" class="quiet" />
            </form>
          </details>
        )}
        <ColoursForm library={library} info={info} confirm={coloursConfirm} />
        {confirm && (
          <form method="post" data-rmx-reset-scroll="false" action={action} class="form-card">
            <input type="hidden" name="versions" value={confirm.to} />
            <input type="hidden" name="confirm" value="yes" />
            <strong>Change to {VERSION_LABELS[confirm.to]}?</strong>
            {confirm.reprepare > 0 && (
              <p>
                {confirm.reprepare} {confirm.reprepare === 1 ? 'video is' : 'videos are'} prepared again, in the background, after the
                videos already waiting. Until then they play as they are.
              </p>
            )}
            {confirm.dropping && (
              <label class="check-line">
                <input type="checkbox" name="delete_small" value="yes" checked />
                Delete the {confirm.dropping.count} 720p {confirm.dropping.count === 1 ? 'copy' : 'copies'} (frees{' '}
                {formatSize(confirm.dropping.bytes)}). Unticked, they stay and can still be picked when playing.
              </label>
            )}
            <span class="row-actions">
              <SubmitButton label={`Change to ${VERSION_LABELS[confirm.to]}`} pending="Changing…" class="primary" />
              <a href={routes.manage.libraries.index.href()} class="button quiet">
                Cancel
              </a>
            </span>
          </form>
        )}
      </div>
    )
  }
}

// The sections left out of the menu (app/data/empty-sections.ts).
function hiddenSections() {
  let empty: string[] = getContext().shell?.empty ?? []
  return SECTIONS.filter((section) => empty.includes(section.key))
}

function LibrariesPage(handle: Handle<{ rows: LibraryRow[]; state?: FormState; confirm?: VersionsConfirm; coloursConfirm?: ColoursConfirm }>) {
  return () => {
    let { rows, state, confirm, coloursConfirm } = handle.props
    let hidden = hiddenSections()
    let errorFor = (target: string) => (state?.target === target ? state.error : null)
    let deleteErrorFor = (target: string) => (state?.target === `delete:${target}` ? state.error : null)
    let pathFor = (target: string, stored: string) => (state?.target === target ? state.values.path : stored)

    return (
      <Document title="Libraries" nav="manage" crumbs={[{ label: 'Manage' }]} live={['scans']}>
        <h1>Manage</h1>
        <ManageTabs active="libraries" />

        <h2>Libraries</h2>
        <p class="muted">
          A library is a folder with media of one type. Several folders of the same type show up together, e.g. all Movies
          folders appear under Movies.
        </p>
        {hidden.length > 0 && (
          <p class="muted">
            Not in the menu, because there's nothing in them yet:{' '}
            {hidden.map((section, i) => (
              <span key={section.label}>
                {i > 0 && ', '}
                <a href={section.href}>{section.label}</a>
              </span>
            ))}
            {hidden.some((section) => section.key === 'podcasts' || section.key === 'youtube') ? '. Podcasts and YouTube channels are added on their own pages.' : '.'}
          </p>
        )}
        {rows.length === 0 ? (
          <p>No libraries yet. Add one below.</p>
        ) : (
          <div class="library-cards">
            {rows.map((row) => (
              <div key={row.library.id} class="library-card">
                <span class="library-icon" aria-hidden="true">
                  <Icon name={row.library.type} size={22} />
                </span>
                <div class="row-main">
                  <span class="eyebrow">{typeLabel(row.library.type)}</span>
                  <strong class="library-path">{row.library.root_path}</strong>
                  <span class="muted">
                    {row.fileCount} {row.fileCount === 1 ? 'file' : 'files'}
                  </span>
                  {!row.visible && (
                    <span class="notice" style="margin-top: 6px">
                      <strong>Can't see this folder right now</strong> (unplugged or moved?). Everything already in TMS is kept.
                    </span>
                  )}
                  {row.missing.length > 0 && (
                    <details>
                      <summary>{row.missing.length} missing</summary>
                      <p class="muted">
                        Not found in the last scan. Their titles and progress are kept, and files that were already prepared still play.
                        If they come back, the next scan finds them again.
                      </p>
                      <ul>
                        {row.missing.map((relativePath) => (
                          <li>{relativePath}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {row.library.deletable !== null && (
                  <form
                    method="post"
                    data-rmx-reset-scroll="false"
                    action={routes.manage.libraries.deletable.href({ libraryId: row.library.id })}
                    class="inline-form library-delete"
                  >
                    <span class="muted">
                      {row.library.deletable ? 'TMS may delete files here (to its trash, after you confirm).' : "TMS doesn't delete files here."}
                    </span>
                    <input type="hidden" name="deletable" value={row.library.deletable ? 'no' : 'yes'} />
                    <button type="submit" class="quiet">
                      {row.library.deletable ? 'Stop allowing deletes' : 'Allow deleting files'}
                    </button>
                    {deleteErrorFor(row.library.id) && <span class="error">{deleteErrorFor(row.library.id)}</span>}
                  </form>
                  )}
                  {row.library.type === 'music' && (
                    <details open={state?.target === `remove:${row.library.id}`}>
                      <summary>Remove folder</summary>
                      <form method="post" action={routes.manage.musicLibraries.remove.href({ libraryId: row.library.id })}>
                        {state?.target === `remove:${row.library.id}` && <p class="error">{state.error}</p>}
                        <p class="muted">Removes this folder and its songs from TMS. The files on disk aren't touched.</p>
                        <SubmitButton label="Remove folder" pending="Removing…" class="primary" />
                      </form>
                    </details>
                  )}
                  {row.versions && row.library.type !== 'games' && row.library.type !== 'music' && (
                    <VersionsForm
                      library={row.library}
                      info={row.versions}
                      confirm={confirm?.libraryId === row.library.id ? confirm : null}
                      coloursConfirm={coloursConfirm?.libraryId === row.library.id ? coloursConfirm : null}
                    />
                  )}
                  {row.consoles && <ConsolePicker libraryId={row.library.id} folders={row.consoles} />}
                  {row.library.type === 'games' && (
                    <details open={state?.target === `remove:${row.library.id}`}>
                      <summary>Remove folder</summary>
                      <form method="post" action={routes.manage.gameLibraries.remove.href({ libraryId: row.library.id })}>
                        {state?.target === `remove:${row.library.id}` && <p class="error">{state.error}</p>}
                        <p class="muted">
                          Removes this folder and its games from TMS. The files on disk aren't touched. Games that also have files in
                          another folder stay.
                        </p>
                        <SubmitButton label="Remove folder" pending="Removing…" class="primary" />
                      </form>
                    </details>
                  )}
                  <details open={errorFor(row.library.id) !== null}>
                    <summary>Change folder</summary>
                    <form
                      method="post"
                      data-rmx-key={formKey(row.library.root_path)}
                      action={
                        row.library.type === 'games'
                          ? routes.manage.gameLibraries.update.href({ libraryId: row.library.id })
                          : row.library.type === 'music'
                            ? routes.manage.musicLibraries.update.href({ libraryId: row.library.id })
                            : routes.manage.libraries.update.href({ libraryId: row.library.id })
                      }
                    >
                      {errorFor(row.library.id) && <p class="error">{errorFor(row.library.id)}</p>}
                      <p class="muted">
                        Use this when you've moved the folder. Files are matched by their path inside the folder, so titles, edits and
                        progress are kept as long as the files inside stay the same.
                      </p>
                      <span class="inline-form">
                        <input name="path" size={50} defaultValue={pathFor(row.library.id, row.library.root_path)} />
                        <button type="submit">Save</button>
                      </span>
                    </form>
                  </details>
                </div>
                <ScanCell row={row} />
              </div>
            ))}
          </div>
        )}

        {rows.some((row) => row.library.type === 'games') && <SwitchKeys error={state?.target === 'switch-keys' ? state.error : null} />}
        {rows.some((row) => row.library.type === 'games') && <Ps2Bios error={state?.target === 'ps2-bios' ? state.error : null} />}

        <h2>Add a library</h2>
        {errorFor('new') && <p class="error">{errorFor('new')}</p>}
        <form method="post" data-rmx-key={formKey(rows.length)} action={routes.manage.libraries.create.href()} class="form-card">
          <p>
            <label>
              Type{' '}
              <select name="type">
                {[...libraryTypes, 'music' as const, 'games' as const].map((type) => (
                  <option value={type} selected={state?.target === 'new' && state.values.type === type}>
                    {typeLabel(type)}
                  </option>
                ))}
              </select>
            </label>
          </p>
          <p>
            <label>
              Folder <span class="muted">(the full path on the server, e.g. /srv/media/movies)</span>
              <br />
              <input name="path" size={60} defaultValue={pathFor('new', '')} required style="width: 100%; max-width: 560px; margin-top: 6px" />
            </label>
          </p>
          <p>
            <SubmitButton label="Add library" pending="Adding…" class="primary" />
          </p>
        </form>
        <p class="muted">After adding a library, click "Scan for new files". New files then show up in New files for review.</p>
      </Document>
    )
  }
}

export default createController(routes.manage.libraries, {
  actions: {
    async index(context) {
      return context.render(<LibrariesPage rows={await loadRows(context.db)} />)
    },

    async create(context) {
      let type = String(context.formData.get('type') ?? '')
      let input = String(context.formData.get('path') ?? '')
      let error = await addLibrary(context.db, type, input)
      if (error) {
        return context.render(<LibrariesPage rows={await loadRows(context.db)} state={{ target: 'new', error, values: { type, path: input } }} />, {
          status: 400,
        })
      }
      return redirect(routes.manage.libraries.index.href(), 303)
    },

    // Points a library at a new folder. Files keep their relative paths.
    async update(context) {
      let library = await context.db.find(libraries, context.params.libraryId)
      if (library === null) return new Response('Library not found', { status: 404 })
      let input = String(context.formData.get('path') ?? '')
      let others = (await allFolders(context.db)).filter((other) => other.id !== library.id)
      let check = await checkFolder(input, others)
      if (!check.ok) {
        return context.render(
          <LibrariesPage rows={await loadRows(context.db)} state={{ target: library.id, error: check.error, values: { path: input } }} />,
          { status: 400 },
        )
      }
      await context.db.update(libraries, library.id, { root_path: check.path })
      return redirect(routes.manage.libraries.index.href(), 303)
    },

    async deletable(context) {
      let library = await context.db.find(libraries, context.params.libraryId)
      if (library === null) return new Response('Library not found', { status: 404 })
      let on = context.formData.get('deletable') === 'yes'
      // Only when TMS can write there: else it can't move files to the trash.
      let problem = on ? checkWritable(library.root_path) : null
      if (problem) {
        return context.render(
          <LibrariesPage rows={await loadRows(context.db)} state={{ target: `delete:${library.id}`, error: problem, values: { path: library.root_path } }} />,
          { status: 400 },
        )
      }
      await context.db.update(libraries, library.id, { deletable: on })
      return redirect(routes.manage.libraries.index.href(), 303)
    },

    // Which versions the library's videos are prepared in. Asks first when its
    // videos would be prepared again (to or from 720p only) or its 720p copies could go (Both → 1080p).
    async versions(context) {
      let library = await context.db.find(libraries, context.params.libraryId)
      if (library === null) return new Response('Library not found', { status: 404 })
      let to = context.formData.get('versions') as LibraryVersions
      if (!libraryVersions.includes(to)) return new Response('Not a choice', { status: 400 })
      let from = library.versions
      if (to === from) return redirect(routes.manage.libraries.index.href(), 303)
      let files = await context.db.findMany(mediaFiles, { where: { library_id: library.id, process_status: 'done' } })
      let reprepare = (from === '720p') !== (to === '720p') ? files.length : 0
      // Only the copies made because the library kept both; ones a download asked for stay.
      let made = (await Promise.all(files.map((file) => context.db.find(smallVersions, file.id)))).filter(
        (row) => row?.status === 'done' && row.source === 'library',
      )
      let dropping = from === 'both' && to === 'full' && made.length > 0 ? { count: made.length, bytes: made.reduce((sum, row) => sum + (row?.size ?? 0), 0) } : null
      if ((reprepare > 0 || dropping) && context.formData.get('confirm') !== 'yes') {
        return context.render(<LibrariesPage rows={await loadRows(context.db)} confirm={{ libraryId: library.id, to, reprepare, dropping }} />)
      }
      await context.db.update(libraries, library.id, { versions: to })
      // Leaving Both: the library's 720p copies still waiting come out of the queue (ones a download
      // asked for stay), so switching by mistake doesn't leave them to be stopped by hand.
      if (from === 'both') {
        let all = await context.db.findMany(mediaFiles, { where: { library_id: library.id } })
        let rows = await Promise.all(all.map((file) => context.db.find(smallVersions, file.id)))
        let waiting = rows.filter((row) => row?.status === 'queued' && row.source === 'library').map((row) => row!.file_id)
        if (waiting.length > 0) await removeSmallFromQueue(context.db, waiting)
      }
      if (reprepare > 0) await enqueue(context.db, files.map((file) => file.id), 0)
      else if (to === 'both') await enqueueLibrarySmall(context.db, library.id)
      if (dropping && context.formData.get('delete_small') === 'yes') await deleteSmallVersions(context.db, made.map((row) => row!.file_id))
      return redirect(routes.manage.libraries.index.href(), 303)
    },

    // How HDR and 10-bit videos are kept. To or from SDR only prepares those videos again, after
    // a yes. Both: an SDR copy for each; leaving Both takes those waiting out of the queue (the ones made stay until
    // deleted, below).
    async colours(context) {
      let library = await context.db.find(libraries, context.params.libraryId)
      if (library === null) return new Response('Library not found', { status: 404 })
      let to = context.formData.get('colours') as LibraryColours
      if (!libraryColours.includes(to)) return new Response('Not a choice', { status: 400 })
      let from = library.colours
      if (to === from) return redirect(routes.manage.libraries.index.href(), 303)
      let files = await context.db.findMany(mediaFiles, { where: { library_id: library.id, process_status: 'done' } })
      let tenBit: string[] = []
      for (let file of files) if (canMakeSdr(await context.db.findMany(tracks, { where: { file_id: file.id } }))) tenBit.push(file.id)
      let reprepare = (from === 'sdr') !== (to === 'sdr') ? tenBit : []
      if (reprepare.length > 0 && context.formData.get('confirm') !== 'yes') {
        return context.render(<LibrariesPage rows={await loadRows(context.db)} coloursConfirm={{ libraryId: library.id, to, reprepare: reprepare.length }} />)
      }
      await context.db.update(libraries, library.id, { colours: to })
      if (from === 'both') {
        let all = await context.db.findMany(mediaFiles, { where: { library_id: library.id } })
        await removeSdrFromQueue(context.db, all.map((file) => file.id))
      }
      // Prepared again first; Both then queues the SDR copies as each one is done.
      if (reprepare.length > 0) await enqueue(context.db, reprepare, 0)
      else if (to === 'both') await enqueueLibrarySdr(context.db, library.id)
      return redirect(routes.manage.libraries.index.href(), 303)
    },

    async deleteSdr(context) {
      let library = await context.db.find(libraries, context.params.libraryId)
      if (library === null) return new Response('Library not found', { status: 404 })
      if (library.colours === 'both') return redirect(routes.manage.libraries.index.href(), 303)
      let files = await context.db.findMany(mediaFiles, { where: { library_id: library.id } })
      await deleteSdrVersions(context.db, files.map((file) => file.id))
      return redirect(routes.manage.libraries.index.href(), 303)
    },

    // Deletes the library's 720p copies made for downloads (a library that keeps both: change it first).
    async deleteSmall(context) {
      let library = await context.db.find(libraries, context.params.libraryId)
      if (library === null) return new Response('Library not found', { status: 404 })
      if (library.versions === 'both') return redirect(routes.manage.libraries.index.href(), 303)
      let files = await context.db.findMany(mediaFiles, { where: { library_id: library.id } })
      await deleteSmallVersions(context.db, files.map((file) => file.id))
      return redirect(routes.manage.libraries.index.href(), 303)
    },

    async scan(context) {
      let library = await context.db.find(libraries, context.params.libraryId)
      if (library === null) return new Response('Library not found', { status: 404 })
      startScan(context.db, library)
      return redirect(routes.manage.libraries.index.href(), 303)
    },
  },
})

// Games folders: changing the folder and scanning (adding one is above, type "Games").
export const gameLibrariesController = createController(routes.manage.gameLibraries, {
  actions: {
    async update(context) {
      let library = await context.db.find(gameLibraries, context.params.libraryId)
      if (library === null) return new Response('Library not found', { status: 404 })
      let input = String(context.formData.get('path') ?? '')
      let others = (await allFolders(context.db)).filter((other) => other.id !== library.id)
      let check = await checkFolder(input, others)
      if (!check.ok) {
        return context.render(
          <LibrariesPage rows={await loadRows(context.db)} state={{ target: library.id, error: check.error, values: { path: input } }} />,
          { status: 400 },
        )
      }
      await context.db.update(gameLibraries, library.id, { root_path: check.path })
      return redirect(routes.manage.libraries.index.href(), 303)
    },

    async scan(context) {
      let library = await context.db.find(gameLibraries, context.params.libraryId)
      if (library === null) return new Response('Library not found', { status: 404 })
      startGameScan(context.db, library)
      return redirect(routes.manage.libraries.index.href(), 303)
    },

    // Saves the consoles of the folders inside, then scans. A folder whose console changed (or that
    // isn't games any more) has its games removed first; the scan finds them again as the new console.
    async folders(context) {
      let library = await context.db.find(gameLibraries, context.params.libraryId)
      if (library === null) return new Response('Library not found', { status: 404 })
      if (getScanStatus(library.id)?.running) return redirect(routes.manage.libraries.index.href(), 303)
      let names = context.formData.getAll('folder').map(String)
      let chosen = context.formData.getAll('console').map(String)
      let saved = await context.db.findMany(gameFolders, { where: { library_id: library.id } })
      let files = await context.db.findMany(gameFiles, { where: { library_id: library.id } })
      for (let [index, name] of names.entries()) {
        if (!name || name.includes('/') || name.startsWith('.')) continue
        let console = CONSOLES.some((known) => known.id === chosen[index]) ? chosen[index] : null
        let row = saved.find((folder) => folder.relative_path === name)
        if ((row?.console ?? null) === console) continue
        await removeGameFiles(context.db, files.filter((file) => file.relative_path === name || file.relative_path.startsWith(`${name}/`)))
        if (row) await context.db.delete(gameFolders, row.id)
        if (console) await context.db.create(gameFolders, { id: ulid(), library_id: library.id, relative_path: name, console, created_at: Date.now() })
      }
      startGameScan(context.db, library)
      return redirect(routes.manage.libraries.index.href(), 303)
    },

    // Removes the folder from TMS (asked first on the page); the files on disk stay.
    async remove(context) {
      let library = await context.db.find(gameLibraries, context.params.libraryId)
      if (library === null) return new Response('Library not found', { status: 404 })
      if (getScanStatus(library.id)?.running) {
        return context.render(
          <LibrariesPage
            rows={await loadRows(context.db)}
            state={{ target: `remove:${library.id}`, error: 'Wait for the scan to finish first.', values: { path: library.root_path } }}
          />,
          { status: 400 },
        )
      }
      await removeGameLibrary(context.db, library.id)
      return redirect(routes.manage.libraries.index.href(), 303)
    },
  },
})

// Music folders: changing the folder, scanning and removing (adding one is above, type "Music").
export const musicLibrariesController = createController(routes.manage.musicLibraries, {
  actions: {
    async update(context) {
      let library = await context.db.find(musicLibraries, context.params.libraryId)
      if (library === null) return new Response('Library not found', { status: 404 })
      let input = String(context.formData.get('path') ?? '')
      let others = (await allFolders(context.db)).filter((other) => other.id !== library.id)
      let check = await checkFolder(input, others)
      if (!check.ok) {
        return context.render(
          <LibrariesPage rows={await loadRows(context.db)} state={{ target: library.id, error: check.error, values: { path: input } }} />,
          { status: 400 },
        )
      }
      await context.db.update(musicLibraries, library.id, { root_path: check.path })
      return redirect(routes.manage.libraries.index.href(), 303)
    },

    async scan(context) {
      let library = await context.db.find(musicLibraries, context.params.libraryId)
      if (library === null) return new Response('Library not found', { status: 404 })
      startMusicScan(context.db, library)
      return redirect(routes.manage.libraries.index.href(), 303)
    },

    // Removes the folder and its songs from TMS (asked first on the page); the files on disk stay.
    async remove(context) {
      let library = await context.db.find(musicLibraries, context.params.libraryId)
      if (library === null) return new Response('Library not found', { status: 404 })
      if (getScanStatus(library.id)?.running) {
        return context.render(
          <LibrariesPage
            rows={await loadRows(context.db)}
            state={{ target: `remove:${library.id}`, error: 'Wait for the scan to finish first.', values: { path: library.root_path } }}
          />,
          { status: 400 },
        )
      }
      await context.db.delete(musicLibraries, library.id)
      return redirect(routes.manage.libraries.index.href(), 303)
    },
  },
})

// The owner's PS2 BIOS: added from files (a new BIOS replaces the old one's files), or removed.
export const ps2BiosController = createController(routes.manage.ps2Bios, {
  actions: {
    async save(context) {
      let files = context.formData.getAll('files').filter((file): file is File => file instanceof File && file.size > 0)
      let problem = checkPs2Bios(files.map((file) => ({ name: file.name, size: file.size })))
      if (problem) {
        return context.render(<LibrariesPage rows={await loadRows(context.db)} state={{ target: 'ps2-bios', error: problem, values: { path: '' } }} />, {
          status: 400,
        })
      }
      if (files.some((file) => file.size === 4 * 1024 * 1024)) removePs2Bios()
      for (let file of files) savePs2Bios(file.name, Buffer.from(await file.arrayBuffer()))
      return redirect(routes.manage.libraries.index.href(), 303)
    },

    async remove() {
      removePs2Bios()
      return redirect(routes.manage.libraries.index.href(), 303)
    },
  },
})

// The owner's Switch keys: added from files, or removed.
export const switchKeysController = createController(routes.manage.switchKeys, {
  actions: {
    async save(context) {
      let fail = async (error: string) =>
        context.render(<LibrariesPage rows={await loadRows(context.db)} state={{ target: 'switch-keys', error, values: { path: '' } }} />, {
          status: 400,
        })
      let uploads: { name: string; data: Buffer }[] = []
      for (let name of SWITCH_KEY_FILES) {
        let file = context.formData.get(name)
        if (!(file instanceof File) || file.size === 0) continue
        if (file.size > 1024 * 1024) return fail(`${name} is too big for a keys file.`)
        let data = Buffer.from(await file.arrayBuffer())
        let problem = checkSwitchKey(data.toString('utf8'))
        if (problem) return fail(`${name}: ${problem}`)
        uploads.push({ name, data })
      }
      if (uploads.length === 0) return fail('Choose prod.keys (and title.keys if you have it).')
      if (!uploads.some((upload) => upload.name === 'prod.keys') && !switchKeys().some((key) => key.name === 'prod.keys')) {
        return fail('prod.keys is needed too.')
      }
      for (let upload of uploads) if (isSwitchKeyFile(upload.name)) saveSwitchKey(upload.name, upload.data)
      return redirect(routes.manage.libraries.index.href(), 303)
    },

    async remove() {
      removeSwitchKeys()
      return redirect(routes.manage.libraries.index.href(), 303)
    },
  },
})
