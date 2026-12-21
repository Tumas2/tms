import type { Handle } from 'remix/component'

import type { ItemData } from '../../../data/items.ts'
import type { Collection, Track } from '../../../data/tables.ts'
import { getCurrentJob } from '../../../media/queue.ts'
import { routes } from '../../../routes.ts'
import { describeTrack, formatSize, processingLabel } from '../../../ui/format.ts'
import { ImageFields } from '../../../ui/images.tsx'
import { GenreFields } from '../../../ui/genre-fields.tsx'
import type { Crumb, NavKey } from '../../document.tsx'
import { Document } from '../../document.tsx'
import { SubmitButton } from '../../../ui/public/submit-button.tsx'
import { InfoTip } from '../../../ui/cards.tsx'

const kindLabel = { video: 'Video', audio: 'Audio', subtitle: 'Subtitle' } as const

interface Props {
  data: ItemData
  // Where a movie is listed when it has no setting yet (Anime for files in an anime folder).
  defaultMovieSection: 'movies' | 'anime'
  shows: Collection[]
  crumbs: Crumb[]
  nav: NavKey
  returnTo: string
  // Movies: the genres to tick (see GenreFields).
  genres: { all: string[]; current: string[]; byHand: boolean } | null
  errors?: string[]
  form?: FormData
}

export function ItemEditPage(handle: Handle<Props>) {
  return () => {
    let { data, shows, crumbs, nav, returnTo, genres, errors = [], form, defaultMovieSection } = handle.props
    let { item, files, year, episode } = data
    // Whether there's a prepared copy already ("Prepare the video again") or not ("Prepare it next").
    let prepared = files.some((file) => file.output_dir !== null)
    let job = getCurrentJob()
    // After a failed save, show what the user typed instead of the stored value.
    let typed = (name: string, stored: string) => {
      let value = form?.get(name)
      return typeof value === 'string' ? value : stored
    }
    let isChecked = (track: Track) => (form ? form.getAll('selected').includes(track.id) : track.selected)
    let showId = typed('show_id', episode?.show?.id ?? data.movieShowId ?? '')
    let kind = typed('kind', item.type)
    let movieSection = typed('movie_section', data.movieSection ?? defaultMovieSection)
    let editHref = routes.items.edit.index.href({ itemId: item.id })

    return (
      <Document title={`Edit ${item.title}`} nav={nav} crumbs={[...crumbs.slice(0, -1), { label: item.title, href: routes.items.show.href({ itemId: item.id }) }, { label: 'Edit' }]}>
        <div class="page-head">
          <div>
            <span class="eyebrow">Edit</span>
            <h1>{item.title}</h1>
          </div>
          {item.type === 'movie' && (
            <a href={routes.items.online.index.href({ itemId: item.id })} class="button quiet">
              Find online
            </a>
          )}
        </div>

        {errors.length > 0 && (
          <ul class="error notice">
            {errors.map((error) => (
              <li>{error}</li>
            ))}
          </ul>
        )}

        <form method="post" action={editHref} enctype="multipart/form-data">
          <input type="hidden" name="return_to" value={returnTo} />
          <section class="form-card">
          <h2>Details</h2>
          <p>
            <label class="field">
              Title
              <input name="title" size={80} defaultValue={typed('title', item.title)} required />
            </label>
          </p>
          {item.type === 'audiobook' && (
            <p>
              <label class="field">
                Author
                <input name="author" size={50} defaultValue={typed('author', data.author ?? '')} />
              </label>
              <label class="field">
                Narrator
                <input name="narrator" size={50} defaultValue={typed('narrator', data.narrator ?? '')} />
              </label>
            </p>
          )}
          {(item.type === 'movie' || item.type === 'episode') && (
            <div class="kind-fields">
              <fieldset class="kind-choice">
                <legend>This is</legend>
                <label>
                  <input type="radio" name="kind" value="episode" checked={kind === 'episode'} /> An episode
                </label>
                <label>
                  <input type="radio" name="kind" value="movie" checked={kind === 'movie'} /> A movie
                </label>
              </fieldset>
              <p>
                <label>
                  Show <span class="muted movie-only">(optional)</span>{' '}
                  <select name="show_id">
                    <option value="" selected={showId === ''}>
                      (none)
                    </option>
                    {shows.map((show) => (
                      <option value={show.id} selected={showId === show.id}>
                        {show.title}
                        {show.year !== null ? ` (${show.year})` : ''}
                      </option>
                    ))}
                  </select>
                </label>{' '}
                <label>
                  or a new show <input name="new_show" size={30} defaultValue={typed('new_show', '')} />
                </label>
              </p>
              <p class="episode-only">
                <label>
                  Season <input name="season" size={2} inputMode="numeric" defaultValue={typed('season', episode?.season == null ? '' : String(episode.season))} />
                </label>{' '}
                <label>
                  Episode <input name="episode" size={3} inputMode="numeric" defaultValue={typed('episode', episode?.episode == null ? '' : String(episode.episode))} />
                </label>
              </p>
              <p class="movie-only">
                <label>
                  Year <input name="year" size={4} inputMode="numeric" defaultValue={typed('year', year === null ? '' : String(year))} />
                </label>{' '}
                <label>
                  Listed under{' '}
                  <select name="movie_section">
                    <option value="movies" selected={movieSection === 'movies'}>
                      Movies
                    </option>
                    <option value="anime" selected={movieSection === 'anime'}>
                      Anime
                    </option>
                  </select>
                </label>
              </p>
              <p class="muted movie-only">
                A movie in a show is on the show's page under Movies, apart from the seasons. A movie in an anime show is listed under Anime.
              </p>
            </div>
          )}
          <p>
            <label class="field">
              Description
              <textarea name="description" rows={5} cols={80} defaultValue={typed('description', item.description ?? '')}></textarea>
            </label>
          </p>
          </section>

          {data.direct && (
            <section class="form-card">
              <h2>Files</h2>
              <p class="muted">These play as they are, in this order. Nothing needs converting.</p>
              <ol>
                {files.map((file) => (
                  <li key={file.id}>{file.relative_path}</li>
                ))}
              </ol>
            </section>
          )}
          {!data.direct && files.map((file) => (
            <section key={file.id} class="form-card">
              <h2>Audio and subtitles</h2>
              <p class="muted">
                {file.relative_path} ({formatSize(file.size)}
                {file.duration ? `, ${Math.round(Number(file.duration) / 60)} min` : ''}).{' '}
                Processing: {processingLabel(file, job?.fileId === file.id ? job.progress : null)}
              </p>
              {file.process_error && (
                <details>
                  <summary>What went wrong</summary>
                  <pre class={file.process_status === 'failed' ? 'error' : 'muted'} style="white-space: pre-wrap">{file.process_error}</pre>
                </details>
              )}
              <p class="muted">Unchecked tracks are left out when the file is processed. The original file is not changed.</p>
              <table class="tracks-table">
                <thead>
                  <tr>
                    <th>Use</th>
                    <th>Type</th>
                    <th>Format</th>
                    <th>In file</th>
                    <th>Language</th>
                    <th>Name</th>
                  </tr>
                </thead>
                <tbody>
                  {file.tracks.map((track) => (
                    <tr key={track.id}>
                      <td>
                        <input type="checkbox" name="selected" value={track.id} checked={isChecked(track)} aria-label="Use this track" />
                      </td>
                      <td>{kindLabel[track.kind]}</td>
                      <td>{describeTrack(track)}</td>
                      <td>{[track.raw_language, track.raw_title].filter(Boolean).join(' / ') || <span class="muted">(nothing)</span>}</td>
                      <td>
                        {track.kind !== 'video' && (
                          <input name={`language:${track.id}`} size={8} defaultValue={typed(`language:${track.id}`, track.language ?? '')} />
                        )}
                      </td>
                      <td>
                        {track.kind !== 'video' && (
                          <input name={`name:${track.id}`} size={30} defaultValue={typed(`name:${track.id}`, track.name ?? '')} />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}

          {genres && <GenreFields all={genres.all} current={genres.current} byHand={genres.byHand} form={form} />}
          <ImageFields images={data.images} form={form} />

          <div class="sticky-bar">
            {!data.direct && (
              <span class="sticky-option">
                <label>
                  <input type="checkbox" name="convert_now" value="yes" checked={form?.get('convert_now') === 'yes'} />{' '}
                  {prepared ? 'Prepare the video again' : 'Prepare it next'}
                </label>
                {prepared ? (
                  <InfoTip label="What does Prepare the video again do?">
                    <p>TMS plays a copy of the original file, made so it works on phones and in browsers.</p>
                    <p>
                      Tick this after changing the audio tracks or subtitles above, so the copy gets your changes. It goes first in the queue
                      after saving, and can't be played until it's done: minutes for most files, longer for 4K or old formats.
                    </p>
                    <p>The original file isn't touched.</p>
                  </InfoTip>
                ) : (
                  <InfoTip label="What does Prepare it next do?">
                    <p>TMS plays a copy of the original file, made so it works on phones and in browsers. This one isn't made yet.</p>
                    <p>Tick this to move it to the front of the queue after saving, so it's ready to play sooner. The original file isn't touched.</p>
                  </InfoTip>
                )}
              </span>
            )}
            <a href={returnTo} class="button quiet">
              Cancel
            </a>
            <SubmitButton label="Save changes" pending="Saving…" class="primary" />
          </div>
        </form>
      </Document>
    )
  }
}
