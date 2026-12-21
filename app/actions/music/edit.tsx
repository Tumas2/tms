import * as fs from 'node:fs/promises'
import type { Handle } from 'remix/component'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { albumArtist, albumHref } from '../../data/music-player.ts'
import { coverHref, formatLength, loadSongs, songPlayable } from '../../data/music.ts'
import { songs } from '../../data/tables.ts'
import type { Song } from '../../data/tables.ts'
import { acoustidKey, identifyAll, identifySong, startIdentifyAll } from '../../media/acoustid.ts'
import { canHoldCover, canWriteTags, writeSongTags } from '../../media/music-scan.ts'
import type { SongTags } from '../../media/music-scan.ts'
import { coverPreview, downloadCover, findAlbums, findAlbumsBySongs, findSongs } from '../../media/musicbrainz.ts'
import type { FoundAlbum, FoundSong } from '../../media/musicbrainz.ts'
import { routes } from '../../routes.ts'
import { Cover } from '../../ui/cards.tsx'
import { MusicPlay } from '../../ui/public/music-ui.tsx'
import { SubmitButton } from '../../ui/public/submit-button.tsx'
import { Document, ManageTabs } from '../document.tsx'
import { MusicManageTabs } from './manage.tsx'

// Editing music. The files are the truth: an edit is written into the file's own tags
// (so other players and sync apps see it too), then TMS reads the file again. Find online looks the song or the
// album up on MusicBrainz and fills the boxes in; nothing is saved until Save.

function back(value: string | null | undefined, fallback: string): string {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : fallback
}

const text = (value: FormDataEntryValue | string | null) => {
  let trimmed = String(value ?? '').trim()
  return trimmed ? trimmed.slice(0, 300) : null
}
const number = (value: FormDataEntryValue | string | null) => {
  let n = Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(n) && n > 0 && n < 10000 ? n : null
}

function Field(handle: Handle<{ name: string; label: string; value: string | number | null; placeholder?: string; size?: 'small' }>) {
  return () => {
    let { name, label, value, placeholder, size } = handle.props
    return (
      <label class={size === 'small' ? 'edit-field small' : 'edit-field'}>
        {label}
        <input name={name} defaultValue={value === null ? '' : String(value)} placeholder={placeholder} />
      </label>
    )
  }
}

// --- One song ---

function songValues(song: Song, params: URLSearchParams): SongTags & { release: string | null } {
  let pick = (key: string, fallback: string | null) => (params.has(key) ? text(params.get(key)) : fallback)
  let pickNumber = (key: string, fallback: number | null) => (params.has(key) ? number(params.get(key)) : fallback)
  return {
    title: pick('title', song.title) ?? song.title,
    artist: pick('artist', song.artist),
    album: pick('album', song.album),
    album_artist: pick('album_artist', song.album_artist),
    track: pickNumber('track', song.track),
    disc: pickNumber('disc', song.disc),
    year: pickNumber('year', song.year),
    release: params.get('release'),
  }
}

function SongEditPage(
  handle: Handle<{
    song: Song
    values: SongTags & { release: string | null }
    returnTo: string
    found: FoundSong[] | null
    error?: string | null
    lookupError?: string | null
    // Found by sound (AcoustID) rather than by name; and whether there's a key for that.
    identified?: boolean
    canIdentify?: boolean
  }>,
) {
  return () => {
    let { song, values, returnTo, found, error, lookupError, identified, canIdentify } = handle.props
    let here = routes.musicEdit.song.index.href({ songId: song.id })
    let use = (hit: FoundSong) =>
      `${here}?${new URLSearchParams({
        return_to: returnTo,
        title: hit.title,
        artist: hit.artist ?? '',
        album: hit.album ?? '',
        album_artist: hit.albumArtist && hit.albumArtist !== hit.artist ? hit.albumArtist : '',
        track: hit.track ? String(hit.track) : '',
        disc: hit.disc ? String(hit.disc) : '',
        year: hit.year ? String(hit.year) : '',
        release: hit.releaseId ?? '',
      })}`
    return (
      <Document title={`Edit ${song.title}`} nav="music" crumbs={[{ label: 'Music', href: routes.musicPages.index.href() }, { label: song.title }, { label: 'Edit' }]}>
        <h1>Edit song info</h1>
        <p class="muted">Saved into the file itself, so other players and sync apps see it too. The sound isn't touched.</p>
        <div class="edit-layout">
          <form method="post" class="edit-form">
            <input type="hidden" name="return_to" value={returnTo} />
            {error && <p class="error">{error}</p>}
            <div class="edit-head">
              <span class="edit-cover">
                {values.release ? (
                  <img src={coverPreview(values.release)} alt="" />
                ) : (
                  <Cover title={song.album ?? song.title} shape="square" imageUrl={coverHref(song)} />
                )}
              </span>
              <div class="edit-fields">
                <Field name="title" label="Title" value={values.title} />
                <Field name="artist" label="Artist" value={values.artist} placeholder="Who made it?" />
              </div>
            </div>
            <div class="edit-grid">
              <Field name="album" label="Album" value={values.album} placeholder="None" />
              <Field name="album_artist" label="Album artist" value={values.album_artist} placeholder="Same as the artist" />
              <Field name="track" label="Track" value={values.track} size="small" />
              <Field name="disc" label="Disc" value={values.disc} size="small" />
              <Field name="year" label="Year" value={values.year} size="small" />
            </div>
            {values.release && (
              <label class="choice">
                <input type="checkbox" name="release" value={values.release} checked /> Use the album's cover from MusicBrainz
              </label>
            )}
            <p class="muted" style="font-size: 13px; overflow-wrap: anywhere">
              File: {song.relative_path} · {song.codec?.toUpperCase()} · {formatLength(Number(song.duration ?? 0))}
            </p>
            {canWriteTags(song.relative_path) ? (
              <div class="actions">
                <SubmitButton label="Save" pending="Saving…" class="primary" />
                <a href={returnTo} class="button">
                  Cancel
                </a>
              </div>
            ) : (
              <p class="notice">TMS can't write into this kind of file yet.</p>
            )}
            {!canHoldCover(song.relative_path) && (
              <p class="notice">
                This file ({song.relative_path.split('.').at(-1)?.toUpperCase()}) can't hold a cover, so a cover picked here isn't kept.{' '}
                <a href={`${routes.musicManage.convert.href()}?${new URLSearchParams({ song: song.id, return_to: here })}`}>Convert it…</a>
              </p>
            )}
          </form>
          <section class="edit-lookup" aria-label="Find online">
            <h2>Find online</h2>
            <form method="get" action={here} class="inline-form">
              <input type="hidden" name="return_to" value={returnTo} />
              <input type="hidden" name="lookup" value="1" />
              <input name="q_title" defaultValue={values.title} aria-label="Song name" />
              <input name="q_artist" defaultValue={values.artist ?? ''} placeholder="Artist (if known)" aria-label="Artist" />
              <button type="submit">Search MusicBrainz</button>
            </form>
            {canIdentify ? (
              <form method="get" action={here} class="inline-form">
                <input type="hidden" name="return_to" value={returnTo} />
                <input type="hidden" name="identify" value="1" />
                <SubmitButton label="Identify by sound" pending="Listening…" class="quiet" />
              </form>
            ) : (
              <p class="muted" style="font-size: 13px">
                To find songs by how they sound, add an AcoustID key in <a href={routes.manage.online.href()}>Manage › Online info</a>.
              </p>
            )}
            {lookupError && <p class="error">{lookupError}</p>}
            {found === null ? (
              <p class="muted">Looks the song up on MusicBrainz, a free music database. Pick a result to fill in the boxes; nothing is saved until Save.</p>
            ) : found.length === 0 ? (
              <p class="muted">{identified ? "AcoustID doesn't know this recording. Try searching by name." : 'Nothing found. Try fewer words, or without the artist.'}</p>
            ) : (
              <ul class="lookup-list">
                {found.map((hit) => (
                  <li>
                    <a href={use(hit)} class="lookup-hit">
                      <span class="lookup-cover">{hit.releaseId ? <img src={coverPreview(hit.releaseId)} alt="" loading="lazy" /> : null}</span>
                      <span class="row-main">
                        <strong>{hit.title}</strong>
                        <span class="muted">{[hit.artist, hit.album, hit.year].filter(Boolean).join(' · ')}</span>
                        <span class="muted" style="font-size: 12px">
                          {hit.length ? `${formatLength(hit.length)} (this file: ${formatLength(Number(song.duration ?? 0))})` : ''}
                        </span>
                      </span>
                      <span class="button quiet">Use this</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </Document>
    )
  }
}

export const songEditController = createController(routes.musicEdit.song, {
  actions: {
    async index(context) {
      let song = await context.db.find(songs, context.params.songId)
      if (!song) return new Response('Song not found', { status: 404 })
      let params = context.url.searchParams
      let returnTo = back(params.get('return_to'), song.album ? albumHref(albumArtist(song), song.album) : routes.musicPages.index.href())
      let found: FoundSong[] | null = null
      let lookupError: string | null = null
      let identified = params.get('identify') === '1'
      if (params.get('lookup') || identified) {
        try {
          found = identified ? await identifySong(context.db, song) : await findSongs(params.get('q_title') || song.title, params.get('q_artist') || null)
        } catch (error) {
          lookupError = (error as Error).message
        }
      }
      return context.render(
        <SongEditPage
          song={song}
          values={songValues(song, params)}
          returnTo={returnTo}
          found={found}
          lookupError={lookupError}
          identified={identified}
          canIdentify={Boolean(await acoustidKey(context.db))}
        />,
      )
    },

    async action(context) {
      let song = await context.db.find(songs, context.params.songId)
      if (!song) return new Response('Song not found', { status: 404 })
      let form = context.formData
      let returnTo = back(String(form.get('return_to') ?? ''), routes.musicPages.index.href())
      let tags: SongTags = {
        title: text(form.get('title')) ?? song.title,
        artist: text(form.get('artist')),
        album: text(form.get('album')),
        album_artist: text(form.get('album_artist')),
        track: number(form.get('track')),
        disc: number(form.get('disc')),
        year: number(form.get('year')),
      }
      let cover = form.get('release') ? await downloadCover(String(form.get('release'))) : null
      try {
        await writeSongTags(context.db, song, tags, cover)
      } catch (error) {
        return context.render(<SongEditPage song={song} values={{ ...tags, release: null }} returnTo={returnTo} found={null} error={(error as Error).message} />, { status: 400 })
      } finally {
        if (cover) await fs.rm(cover, { force: true })
      }
      return redirect(returnTo, 303)
    },
  },
})

// --- A whole album ---

function AlbumEditPage(
  handle: Handle<{ artist: string; album: string; list: Song[]; values: { album: string; album_artist: string | null; year: number | null; release: string | null }; found: FoundAlbum[] | null; error?: string | null; lookupError?: string | null }>,
) {
  return () => {
    let { artist, album, list, values, found, error, lookupError } = handle.props
    let here = `${routes.musicEdit.album.index.href()}?${new URLSearchParams({ artist, album })}`
    let use = (hit: FoundAlbum) => `${here}&${new URLSearchParams({ new_album: hit.title, new_artist: hit.artist ?? '', year: hit.year ? String(hit.year) : '', release: hit.id })}`
    return (
      <Document title={`Edit ${album}`} nav="music" crumbs={[{ label: 'Music', href: routes.musicPages.index.href() }, { label: album, href: albumHref(artist || null, album) }, { label: 'Edit' }]}>
        <h1>Edit album</h1>
        <p class="muted">
          Changes the album's {list.length} songs: their album, album artist and year, and the cover if you pick one. Each song keeps its own title, artist and
          track. Written into the files.
        </p>
        <div class="edit-layout">
          <form method="post" class="edit-form">
            {error && <p class="error">{error}</p>}
            <div class="edit-head">
              <span class="edit-cover">
                {values.release ? <img src={coverPreview(values.release)} alt="" /> : <Cover title={album} shape="square" imageUrl={list.find((s) => s.cover) ? coverHref(list.find((s) => s.cover)!) : null} />}
              </span>
              <div class="edit-fields">
                <Field name="album" label="Album" value={values.album} />
                <Field name="album_artist" label="Album artist" value={values.album_artist} placeholder="Empty: each song's artist" />
                <Field name="year" label="Year" value={values.year} size="small" />
              </div>
            </div>
            {values.release && (
              <label class="choice">
                <input type="checkbox" name="release" value={values.release} checked /> Use this cover from MusicBrainz for all its songs
              </label>
            )}
            {list.some((song) => !canHoldCover(song.relative_path)) && (
              <p class="notice">
                {list.filter((song) => !canHoldCover(song.relative_path)).length} of its songs are in a format that can't hold a cover (WMA), so a cover
                picked here isn't kept for them. <a href={routes.musicManage.convert.href()}>Convert them…</a>
              </p>
            )}
            <div class="actions">
              <SubmitButton label={`Save ${list.length} songs`} pending="Saving…" class="primary" />
              <a href={albumHref(artist || null, album)} class="button">
                Cancel
              </a>
            </div>
          </form>
          <section class="edit-lookup" aria-label="Find online">
            <h2>Find online</h2>
            <form method="get" action={routes.musicEdit.album.index.href()} class="inline-form">
              <input type="hidden" name="artist" value={artist} />
              <input type="hidden" name="album" value={album} />
              <input type="hidden" name="lookup" value="1" />
              <input name="q_album" defaultValue={album} aria-label="Album name" />
              <input name="q_artist" defaultValue={artist} placeholder="Artist" aria-label="Artist" />
              <button type="submit">Search MusicBrainz</button>
            </form>
            {lookupError && <p class="error">{lookupError}</p>}
            {found === null ? (
              <p class="muted">Finds the albums this album's songs are on, and albums by the name you type. Pick one to fill in the boxes.</p>
            ) : found.length === 0 ? (
              <p class="muted">Nothing found. Try another spelling, or without the artist.</p>
            ) : (
              <ul class="lookup-list">
                {found.map((hit) => (
                  <li>
                    <a href={use(hit)} class="lookup-hit">
                      <span class="lookup-cover">
                        <img src={coverPreview(hit.id)} alt="" loading="lazy" />
                      </span>
                      <span class="row-main">
                        <strong>{hit.title}</strong>
                        <span class="muted">{[hit.artist, hit.year, hit.tracks ? `${hit.tracks} songs` : null].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span class="button quiet">Use this</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </Document>
    )
  }
}

async function albumSongs(db: Parameters<typeof loadSongs>[0], artist: string, album: string): Promise<Song[]> {
  let same = (a: string | null, b: string) => (a ?? '').toLowerCase() === b.toLowerCase()
  return (await loadSongs(db)).filter((song) => same(song.album, album) && same(albumArtist(song), artist))
}

export const albumEditController = createController(routes.musicEdit.album, {
  actions: {
    async index(context) {
      let params = context.url.searchParams
      let artist = params.get('artist') ?? ''
      let album = params.get('album') ?? ''
      let list = await albumSongs(context.db, artist, album)
      if (list.length === 0) return new Response('Album not found', { status: 404 })
      let found: FoundAlbum[] | null = null
      let lookupError: string | null = null
      if (params.get('lookup')) {
        let query = params.get('q_album') ?? ''
        let by = params.get('q_artist') || null
        try {
          // The albums its songs are on first (surest when the name is wrong), then albums by the name typed in.
          let bySongs = await findAlbumsBySongs(list.map((song) => song.title), by)
          let byName = query.trim() ? await findAlbums(query, by) : []
          found = [...bySongs, ...byName.filter((hit) => !bySongs.some((other) => other.title === hit.title && other.artist === hit.artist))]
        } catch (error) {
          lookupError = (error as Error).message
        }
      }
      let first = list[0]
      let values = {
        album: params.get('new_album') || album,
        album_artist: params.has('new_artist') ? text(params.get('new_artist')) : first.album_artist,
        year: params.has('year') ? number(params.get('year')) : (list.find((song) => song.year)?.year ?? null),
        release: params.get('release'),
      }
      return context.render(<AlbumEditPage artist={artist} album={album} list={list} values={values} found={found} lookupError={lookupError} />)
    },

    async action(context) {
      let params = context.url.searchParams
      let artist = params.get('artist') ?? ''
      let album = params.get('album') ?? ''
      let list = await albumSongs(context.db, artist, album)
      if (list.length === 0) return new Response('Album not found', { status: 404 })
      let form = context.formData
      let newAlbum = text(form.get('album')) ?? album
      let newArtist = text(form.get('album_artist'))
      let year = number(form.get('year'))
      let cover = form.get('release') ? await downloadCover(String(form.get('release'))) : null
      let problems: string[] = []
      try {
        for (let song of list) {
          try {
            await writeSongTags(
              context.db,
              song,
              { title: song.title, artist: song.artist, album: newAlbum, album_artist: newArtist, track: song.track, disc: song.disc, year: year ?? song.year },
              cover,
            )
          } catch (error) {
            problems.push(`${song.title}: ${(error as Error).message}`)
          }
        }
      } finally {
        if (cover) await fs.rm(cover, { force: true })
      }
      if (problems.length) {
        let values = { album: newAlbum, album_artist: newArtist, year, release: null }
        return context.render(<AlbumEditPage artist={artist} album={album} list={list} values={values} found={null} error={`Some songs couldn't be saved: ${problems.join('; ')}`} />, {
          status: 400,
        })
      }
      return redirect(albumHref(newArtist ?? list[0].artist, newAlbum), 303)
    },
  },
})

// --- Manage › Music: songs missing info ---

export default createController(routes.musicEdit, {
  actions: {
    async missing(context) {
      let all = await loadSongs(context.db)
      let missing = all.filter((song) => !song.artist)
      let here = routes.musicEdit.missing.href()
      let canIdentify = Boolean(await acoustidKey(context.db))
      let job = identifyAll
      let suggested = missing.filter((song) => job.found.get(song.id)).length
      return context.render(
        <Document title="Music · Manage" nav="manage" crumbs={[{ label: 'Manage', href: routes.manage.index.href() }, { label: 'Music' }]} live={job.running ? ['scans'] : undefined}>
          <h1>Manage</h1>
          <ManageTabs active="music" />
          <MusicManageTabs active="missing" />
          <h2>Missing info · {missing.length}</h2>
          <p class="muted">
            Songs without an artist. They already play and show up in Music; filling them in puts them under the right artist. Edit… also looks them up
            online.
          </p>
          {missing.length > 0 && (
            <div class="actions" style="margin-bottom: 12px">
              {canIdentify ? (
                <form method="post" action={routes.musicEdit.identifyAll.href()} class="inline-form">
                  <SubmitButton label={job.running ? `Listening… ${job.done} of ${job.total}` : 'Identify all by sound'} pending="Starting…" class="quiet" />
                </form>
              ) : (
                <p class="muted" style="margin: 0; font-size: 14px">
                  Add an AcoustID key in <a href={routes.manage.online.href()}>Manage › Online info</a> to identify these by sound.
                </p>
              )}
              {job.found.size > 0 && !job.running && (
                <span class="muted" style="font-size: 14px">
                  {suggested} of {missing.length} found by sound. Nothing is changed until you pick "Use this".
                </span>
              )}
            </div>
          )}
          {job.problem && <p class="error notice">{job.problem}</p>}
          {missing.length === 0 ? (
            <p>Every song has an artist.</p>
          ) : (
            <ol class="rows">
              {missing.map((song) => (
                <li key={song.id} class="row missing-row">
                  {songPlayable(song) && <MusicPlay list={`song:${song.id}`} songId={song.id} title={song.title} />}
                  <span class="row-main">
                    <strong>{song.title}</strong>
                    <span class="muted" style="font-size: 13px; overflow-wrap: anywhere">
                      {song.relative_path} · {formatLength(Number(song.duration ?? 0))}
                    </span>
                  </span>
                  <form method="post" action={routes.musicEdit.quickSave.href({ songId: song.id })} class="inline-form" data-rmx-reset-scroll="false">
                    <label class="visually-hidden" for={`artist-${song.id}`}>
                      Artist for {song.title}
                    </label>
                    <input id={`artist-${song.id}`} name="artist" placeholder="Artist" required />
                    <button type="submit">Save</button>
                    <a href={`${routes.musicEdit.song.index.href({ songId: song.id })}?${new URLSearchParams({ return_to: here, lookup: '1' })}`} class="button quiet">
                      Edit…
                    </a>
                  </form>
                  <Suggestion songId={song.id} found={job.found.get(song.id)} />
                </li>
              ))}
            </ol>
          )}
          <p class="muted">
            Browse the music by <a href={routes.musicPages.artists.href()}>artist</a> or <a href={routes.musicPages.albums.href()}>album</a> to fix other
            songs: Edit song info is in each song's ⋯ menu, Edit album on an album's page.
          </p>
        </Document>,
      )
    },

    async identifyAll(context) {
      let missing = (await loadSongs(context.db)).filter((song) => !song.artist)
      startIdentifyAll(context.db, missing)
      return redirect(routes.musicEdit.missing.href(), 303)
    },

    // "Use this" on a suggestion: its title, artist, album, year, track and cover written into the file.
    async useSuggestion(context) {
      let song = await context.db.find(songs, context.params.songId)
      let hit = song ? identifyAll.found.get(song.id) : null
      if (!song || !hit || !canWriteTags(song.relative_path)) return redirect(routes.musicEdit.missing.href(), 303)
      let cover = hit.releaseId ? await downloadCover(hit.releaseId) : null
      try {
        await writeSongTags(
          context.db,
          song,
          { title: hit.title, artist: hit.artist, album: hit.album, album_artist: hit.albumArtist, track: hit.track, disc: hit.disc, year: hit.year },
          cover,
        )
        identifyAll.found.delete(song.id)
      } catch {
        // Shown again in the list; Edit… tells why.
      } finally {
        if (cover) await fs.rm(cover, { force: true })
      }
      return redirect(routes.musicEdit.missing.href(), 303)
    },

    // The artist typed in on the Missing info list, written into the file.
    async quickSave(context) {
      let song = await context.db.find(songs, context.params.songId)
      let artist = text(context.formData.get('artist'))
      if (song && artist && canWriteTags(song.relative_path)) {
        try {
          await writeSongTags(context.db, song, { title: song.title, artist, album: song.album, album_artist: song.album_artist, track: song.track, disc: song.disc, year: song.year })
        } catch {
          // Shown again in the list; Edit… tells why.
        }
      }
      return redirect(routes.musicEdit.missing.href(), 303)
    },
  },
})


// Under a song in Missing info: what AcoustID heard (after "Identify all by sound").
function Suggestion(handle: Handle<{ songId: string; found: FoundSong | null | undefined }>) {
  return () => {
    let { songId, found } = handle.props
    if (found === undefined) return null
    if (found === null) return <p class="muted suggestion">Not found by sound.</p>
    return (
      <div class="suggestion">
        <span class="lookup-cover">{found.releaseId ? <img src={coverPreview(found.releaseId)} alt="" loading="lazy" /> : null}</span>
        <span class="row-main">
          <span class="muted" style="font-size: 12px">Sounds like</span>
          <strong>{found.title}</strong>
          <span class="muted">{[found.artist, found.album, found.year].filter(Boolean).join(' · ')}</span>
        </span>
        <form method="post" action={routes.musicEdit.useSuggestion.href({ songId })} data-rmx-reset-scroll="false">
          <SubmitButton label="Use this" pending="Saving…" class="quiet" />
        </form>
      </div>
    )
  }
}
