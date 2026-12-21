import type { Handle } from 'remix/component'
import { inList } from 'remix/data-table'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { searchWords, matchesSearch } from '../../data/music-player.ts'
import { formatLength, loadSongs, songPlayable } from '../../data/music.ts'
import { songFingerprints, songs } from '../../data/tables.ts'
import type { Song } from '../../data/tables.ts'
import { UserError } from '../../media/images.ts'
import { COPY_PROTECTED } from '../../media/music-scan.ts'
import { convertAll, convertibleSongs, convertSong, startConvertAll } from '../../media/music-convert.ts'
import type { ConvertTo } from '../../media/music-convert.ts'
import { deleteSongs, restoreSong } from '../../media/music-trash.ts'
import { differentSongs, loadPairs, sameSong, undoLink } from '../../media/same-song.ts'
import type { PairView } from '../../media/same-song.ts'
import { TRASH_DAYS } from '../../media/trash.ts'
import { routes } from '../../routes.ts'
import { formatSize } from '../../ui/format.ts'
import { MusicPlay } from '../../ui/public/music-ui.tsx'
import { SubmitButton } from '../../ui/public/submit-button.tsx'
import { Document, ManageTabs } from '../document.tsx'
import { unplayable } from './pages.tsx'

// Manage › Music: Delete songs (a step of its own, so nothing is deleted by accident) and Same song?
// (app/media/same-song.ts). Put back is in Manage › Trash.

// Where in Manage › Music.
export function MusicManageTabs(handle: Handle<{ active: 'missing' | 'delete' | 'same' | 'convert'; same?: number }>) {
  return () => {
    let { active, same } = handle.props
    let tab = (key: typeof active, label: string, href: string, count?: number) => (
      <a href={href} aria-current={active === key ? 'page' : undefined}>
        {label}
        {count ? <span class="chip-count on">{count}</span> : null}
      </a>
    )
    return (
      <nav aria-label="Music in Manage" class="segmented scroll-row" style="margin-bottom: 16px">
        {tab('missing', 'Missing info', routes.musicEdit.missing.href())}
        {tab('delete', 'Delete songs', routes.musicManage.deleteSongs.href())}
        {tab('same', 'Same song?', routes.musicManage.same.href(), same)}
        {tab('convert', 'Convert', routes.musicManage.convert.href())}
      </nav>
    )
  }
}

const crumbs = [{ label: 'Manage', href: routes.manage.index.href() }, { label: 'Music', href: routes.musicEdit.missing.href() }]

function day(time: number): string {
  return new Date(time).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

function where(song: Song): string {
  return [song.artist ?? 'Unknown artist', song.album].filter(Boolean).join(' · ')
}

// What a file is: its format and quality.
function format(song: Song): string {
  let ext = song.relative_path.split('.').at(-1)?.toUpperCase() ?? ''
  return [ext, song.bitrate ? `${Math.round(song.bitrate / 1000)} kb/s` : null].filter(Boolean).join(' · ')
}

const SHOWN = 200

export default createController(routes.musicManage, {
  actions: {
    // Search, tick, and "Delete ticked…".
    async deleteSongs(context) {
      let params = context.url.searchParams
      let query = (params.get('q') ?? '').trim()
      // ?protected=1: every copy-protected song (to tick the ones replaced by a normal copy).
      let protectedOnly = params.get('protected') === '1'
      let found = protectedOnly
        ? (await loadSongs(context.db)).filter((song) => song.convert_error === COPY_PROTECTED)
        : query
          ? (await loadSongs(context.db)).filter((song) => matchesSearch(song, searchWords(query)))
          : []
      let protectedCount = protectedOnly ? found.length : (await loadSongs(context.db)).filter((song) => song.convert_error === COPY_PROTECTED).length
      let deleted = Number(params.get('deleted') ?? 0)
      let problems = params.getAll('problem')
      return context.render(
        <Document title="Delete songs · Manage" nav="manage" crumbs={[...crumbs, { label: 'Delete songs' }]}>
          <h1>Manage</h1>
          <ManageTabs active="music" />
          <MusicManageTabs active="delete" />
          <p class="muted">
            Find the songs to delete, tick them, then confirm. They go to the trash for {TRASH_DAYS} days, where Manage › Trash can put them back
            (with their playlists).
          </p>
          {deleted > 0 && (
            <p class="notice">
              <strong>
                {deleted} {deleted === 1 ? 'song' : 'songs'} moved to the trash.
              </strong>{' '}
              <a href={routes.manage.trash.href()}>Manage › Trash</a> puts {deleted === 1 ? 'it' : 'them'} back.
            </p>
          )}
          {problems.length > 0 && (
            <div class="error notice">
              {problems.map((problem) => (
                <p style="margin: 0">{problem}</p>
              ))}
            </div>
          )}
          <form method="get" action={routes.musicManage.deleteSongs.href()} class="inline-form" style="margin-bottom: 16px">
            <label class="visually-hidden" for="delete-search">
              Find songs
            </label>
            <input id="delete-search" type="search" name="q" value={query} placeholder="Title, artist, album or file" size={36} />
            <button type="submit">Find</button>
            {protectedCount > 0 && !protectedOnly && (
              <a href={`${routes.musicManage.deleteSongs.href()}?protected=1`} class="button quiet">
                Show copy-protected songs ({protectedCount})
              </a>
            )}
          </form>
          {protectedOnly && (
            <p class="muted">
              Copy-protected songs can't be played or converted (their sound is locked, e.g. Zune's WMAs). Once you have a normal copy, delete these.
            </p>
          )}
          {query && !protectedOnly && found.length === 0 && <p class="muted">No songs match. Try fewer words.</p>}
          {found.length > 0 && (
            <form method="post" action={routes.musicManage.deleteSongsAction.href()}>
              <input type="hidden" name="q" value={query} />
              {protectedOnly && <input type="hidden" name="protected" value="1" />}
              <p class="muted">
                {found.length} {found.length === 1 ? 'song' : 'songs'}
                {found.length > SHOWN && `; the first ${SHOWN} are shown, try more words`}.
              </p>
              <ol class="rows">
                {found.slice(0, SHOWN).map((song) => (
                  <li key={song.id} class="row delete-row">
                    <input type="checkbox" name="song" value={song.id} id={`del-${song.id}`} aria-label={`Tick ${song.title}`} />
                    <label class="row-main" for={`del-${song.id}`}>
                      <strong>{song.title}</strong>
                      <span class="muted">{where(song)}</span>
                      <span class="muted" style="font-size: 13px; overflow-wrap: anywhere">
                        {song.relative_path} · {formatLength(Number(song.duration ?? 0))} · {formatSize(song.size)}
                      </span>
                      {!songPlayable(song) && <span class="row-status">{unplayable(song)}</span>}
                    </label>
                    {songPlayable(song) && <MusicPlay list={`song:${song.id}`} songId={song.id} title={song.title} />}
                  </li>
                ))}
              </ol>
              <p class="actions">
                <button type="submit" class="button">
                  Delete ticked…
                </button>
              </p>
            </form>
          )}
        </Document>,
      )
    },

    // Without confirmed=yes: asks first. With it: to the trash.
    async deleteSongsAction(context) {
      let form = context.formData
      let ids = form.getAll('song').map(String)
      let query = String(form.get('q') ?? '')
      // Back to the same list: the search, or the copy-protected songs.
      let listParams: Record<string, string> = form.get('protected') === '1' ? { protected: '1' } : { q: query }
      let back = `${routes.musicManage.deleteSongs.href()}?${new URLSearchParams(listParams)}`
      if (form.get('confirmed') === 'yes') {
        let { deleted, problems } = await deleteSongs(context.db, ids, context.user)
        let params = new URLSearchParams({ ...listParams, deleted: String(deleted) })
        for (let problem of problems) params.append('problem', problem)
        return redirect(`${routes.musicManage.deleteSongs.href()}?${params}`, 303)
      }
      let ticked = ids.length ? (await context.db.findMany(songs, { where: inList(songs.id, ids) })).filter((song) => song.status === 'ok') : []
      let total = ticked.reduce((sum, song) => sum + Number(song.size ?? 0), 0)
      return context.render(
        <Document title="Delete songs" nav="manage" crumbs={[...crumbs, { label: 'Delete songs', href: back }, { label: 'Confirm' }]}>
          <section class="dialog" aria-labelledby="delete-title">
            <h1 id="delete-title">{ticked.length === 0 ? 'Tick the songs to delete first' : `Delete ${ticked.length === 1 ? 'this song' : `these ${ticked.length} songs`}?`}</h1>
            <ul class="file-list">
              {ticked.map((song) => (
                <li>
                  <strong>{song.title}</strong> · {song.artist ?? 'Unknown artist'}
                  <span class="muted"> · {song.relative_path}</span>
                </li>
              ))}
            </ul>
            {ticked.length > 0 && (
              <div class="notice" style="margin-top: 12px">
                <strong>
                  {ticked.length} {ticked.length === 1 ? 'file' : 'files'}, {formatSize(total)}, go to the trash.
                </strong>{' '}
                {ticked.length === 1 ? "It's" : "They're"} taken out of every playlist, and deleted for good after {TRASH_DAYS} days. Until then, Manage ›
                Trash can put {ticked.length === 1 ? 'it' : 'them'} back, playlists and all.
              </div>
            )}
            <form method="post" action={routes.musicManage.deleteSongsAction.href()} class="actions" style="justify-content: flex-end">
              {ticked.map((song) => (
                <input type="hidden" name="song" value={song.id} />
              ))}
              <input type="hidden" name="q" value={query} />
              {form.get('protected') === '1' && <input type="hidden" name="protected" value="1" />}
              <input type="hidden" name="confirmed" value="yes" />
              <a href={back} class="button quiet big">
                Keep {ticked.length === 1 ? 'it' : 'them'}
              </a>
              {ticked.length > 0 && <SubmitButton label="Delete" pending="Deleting…" class="primary big" />}
            </form>
          </section>
        </Document>,
      )
    },

    async same(context) {
      let { open, done } = await loadPairs(context.db)
      let total = await context.db.query(songs).where({ status: 'ok' }).count()
      let listened = await context.db.query(songFingerprints).count()
      let problem = context.url.searchParams.get('problem')
      return context.render(
        <Document title="Same song? · Manage" nav="manage" crumbs={[...crumbs, { label: 'Same song?' }]}>
          <h1>Manage</h1>
          <ManageTabs active="music" />
          <MusicManageTabs active="same" same={open.length} />
          <p class="muted">
            Songs in two files that sound the same (TMS listens to the first two minutes of each). Nothing is joined unless you say so.
            {listened < total && ` Listened to ${Math.min(listened, total)} of ${total} songs so far; more show up as it goes.`}
          </p>
          {problem && <p class="error notice">{problem}</p>}
          {open.length === 0 ? (
            <p>Nothing to look at.</p>
          ) : (
            open.map((view) => <PairCard key={view.pair.id} view={view} />)
          )}
          {done.length > 0 && (
            <section>
              <h2>Lately</h2>
              <ul class="rows">
                {done.map((view) => (
                  <DoneRow key={view.pair.id} view={view} />
                ))}
              </ul>
            </section>
          )}
        </Document>,
      )
    },

    async sameDecide(context) {
      let form = context.formData
      let pairId = context.params.pairId
      try {
        if (form.get('undo') === 'yes') await undoLink(context.db, pairId)
        else if (form.get('different') === 'yes') await differentSongs(context.db, pairId)
        else await sameSong(context.db, pairId, String(form.get('keep') ?? ''), context.user)
      } catch (error) {
        if (!(error instanceof UserError)) throw error
        return redirect(`${routes.musicManage.same.href()}?${new URLSearchParams({ problem: error.message })}`, 303)
      }
      return redirect(routes.musicManage.same.href(), 303)
    },

    async convert(context) {
      let songId = context.url.searchParams.get('song')
      let all = await convertibleSongs(context.db)
      let list = songId ? all.filter((song) => song.id === songId) : all
      let back = context.url.searchParams.get('return_to') ?? ''
      let job = convertAll
      return context.render(
        <Document title="Convert · Manage" nav="manage" crumbs={[...crumbs, { label: 'Convert' }]} live={job.running ? ['scans'] : undefined}>
          <h1>Manage</h1>
          <ManageTabs active="music" />
          <MusicManageTabs active="convert" />
          <p class="muted">
            Some files can't hold a cover inside (WMA). Converted, they can, like MP3, M4A and FLAC. Each song keeps its playlists and plays; its old
            file goes to the trash for {TRASH_DAYS} days.
          </p>
          {job.running && (
            <p class="notice">
              Converting… {job.done} of {job.total}
            </p>
          )}
          {!job.running && job.total > 0 && (
            <p class="notice">
              Converted {job.done - job.problems.length} of {job.total}.
            </p>
          )}
          {job.problems.length > 0 && (
            <div class="error notice">
              {job.problems.map((problem) => (
                <p style="margin: 0">{problem}</p>
              ))}
            </div>
          )}
          {list.length === 0 ? (
            <p>{songId ? 'That song is converted already.' : 'Every song can hold a cover.'}</p>
          ) : (
            <form method="post" action={routes.musicManage.convertAction.href()} class="form-card">
              {songId && <input type="hidden" name="song" value={songId} />}
              {back && <input type="hidden" name="return_to" value={back} />}
              <h2>
                Convert {list.length === 1 ? `"${list[0].title}"` : `${list.length} songs`}
              </h2>
              <ul class="file-list">
                {list.map((song) => (
                  <li>
                    {song.relative_path}
                    <span class="muted"> · {formatSize(song.size)}</span>
                  </li>
                ))}
              </ul>
              <fieldset class="choices" style="margin: 16px 0">
                <legend>Convert to</legend>
                <label class="choice">
                  <input type="radio" name="to" value="m4a" checked /> <strong>M4A (AAC, 256 kb/s)</strong>
                  <span class="muted"> · sounds the same, about as big. Suggested.</span>
                </label>
                <label class="choice">
                  <input type="radio" name="to" value="flac" /> <strong>FLAC</strong>
                  <span class="muted"> · loses nothing at all, about four times as big.</span>
                </label>
              </fieldset>
              <p class="muted" style="font-size: 14px">
                A sync next to TMS is told too (the music folder's list of converted songs), so the new file replaces the old one elsewhere too
                (in a cloud folder, for example).
              </p>
              <div class="actions">
                <SubmitButton label={list.length === 1 ? 'Convert' : `Convert ${list.length} songs`} pending="Starting…" class="primary" />
                {back && (
                  <a href={back} class="button quiet">
                    Cancel
                  </a>
                )}
              </div>
            </form>
          )}
        </Document>,
      )
    },

    async convertAction(context) {
      let form = context.formData
      let to: ConvertTo = form.get('to') === 'flac' ? 'flac' : 'm4a'
      let songId = String(form.get('song') ?? '')
      let all = await convertibleSongs(context.db)
      let list = songId ? all.filter((song) => song.id === songId) : all
      if (songId && list.length === 1) {
        try {
          await convertSong(context.db, list[0], to, context.user)
        } catch (error) {
          if (!(error instanceof UserError)) throw error
          convertAll.problems = [`${list[0].title}: ${error.message}`]
          return redirect(`${routes.musicManage.convert.href()}?${new URLSearchParams({ song: songId })}`, 303)
        }
        let back = String(form.get('return_to') ?? '')
        return redirect(back.startsWith('/') && !back.startsWith('//') ? back : routes.musicManage.convert.href(), 303)
      }
      startConvertAll(context.db, list, to, context.user)
      return redirect(routes.musicManage.convert.href(), 303)
    },

    async restoreSong(context) {
      try {
        await restoreSong(context.db, context.params.entryId)
      } catch (error) {
        if (!(error instanceof UserError)) throw error
        return redirect(`${routes.manage.trash.href()}?${new URLSearchParams({ problem: error.message })}`, 303)
      }
      return redirect(`${routes.manage.trash.href()}?restored`, 303)
    },
  },
})

function PairCard(handle: Handle<{ view: PairView; key?: string }>) {
  return () => {
    let { pair, a, b } = handle.props.view
    let action = routes.musicManage.sameDecide.href({ pairId: pair.id })
    let side = (song: Song) => (
      <div class="same-side">
        <strong>{song.title}</strong>
        <span class="muted">{where(song)}</span>
        <span class="muted" style="font-size: 13px; overflow-wrap: anywhere">
          {song.relative_path}
        </span>
        <span class="muted" style="font-size: 13px">
          {format(song)} · {formatLength(Number(song.duration ?? 0))} · {formatSize(song.size)} · added {day(song.created_at)}
        </span>
        <span class="actions" style="margin-top: 8px">
          {songPlayable(song) && <MusicPlay list={`song:${song.id}`} songId={song.id} title={song.title} />}
          <form method="post" action={action} class="inline-form">
            <input type="hidden" name="keep" value={song.id} />
            <SubmitButton label="Same song: keep this one" pending="Joining…" class="quiet" />
          </form>
        </span>
      </div>
    )
    return (
      <section class="form-card same-card">
        <p class="muted" style="margin-top: 0">Sound {Math.round(pair.score * 100)}% alike</p>
        <div class="same-sides">
          {side(a!)}
          {side(b!)}
        </div>
        <p class="muted" style="font-size: 13px">
          "Same song" moves the other file's playlists and plays to the one kept, and the other file goes to the trash ({TRASH_DAYS} days).
        </p>
        <form method="post" action={action} class="inline-form">
          <input type="hidden" name="different" value="yes" />
          <SubmitButton label="Different songs" pending="Saving…" class="quiet" />
        </form>
      </section>
    )
  }
}

function DoneRow(handle: Handle<{ view: PairView; key?: string }>) {
  return () => {
    let { pair, a, b } = handle.props.view
    let title = a?.title ?? b?.title ?? 'A song'
    let text =
      pair.kind === 'linked'
        ? pair.decision === 'different'
          ? `Undone: ${pair.new_path} is a song of its own.`
          : `${pair.new_path} took the place of ${pair.old_path} (its file was gone), keeping its playlists.`
        : pair.decision === 'same'
          ? 'Joined: one file kept, the other in the trash.'
          : 'Different songs.'
    return (
      <li class="row">
        <span class="row-main">
          <strong>{title}</strong>
          <span class="muted" style="overflow-wrap: anywhere">
            {text} {pair.decided_at ? day(pair.decided_at) : day(pair.created_at)}
          </span>
        </span>
        {pair.kind === 'linked' && !pair.decision && (
          <form method="post" action={routes.musicManage.sameDecide.href({ pairId: pair.id })} class="inline-form">
            <input type="hidden" name="undo" value="yes" />
            <SubmitButton label="Undo" pending="Undoing…" class="quiet" />
          </form>
        )}
      </li>
    )
  }
}
