import type { Handle } from 'remix/component'

import { sections } from '../../../data/browse.ts'
import type { LibraryType, OnlineSuggestion, ShowSection } from '../../../data/tables.ts'
import { guessEpisode } from '../../../media/guess.ts'
import { OnlineChange, suggestionView } from '../public/online-change.tsx'
import { NewShowButton, ShowListData, ShowPicker } from '../public/show-picker.tsx'
import type { ShowChoice } from '../public/show-picker.tsx'
import type { RowShow } from './show-list.ts'
import { routes } from '../../../routes.ts'
import { formKey, formatSize, summarizeTracks } from '../../../ui/format.ts'
import { Document, ManageTabs } from '../../document.tsx'
import { FillSelected } from '../public/fill-selected.tsx'
import { SelectAll } from '../public/select-all.tsx'
import { looksLikeMovie } from '../../../data/movies.ts'
import { isShowType } from './data.ts'
import type { BookRow, ReviewRow } from './data.ts'
import { BookForm } from './books.tsx'
import { SubmitButton } from '../../../ui/public/submit-button.tsx'

export interface ReviewPageProps {
  type: LibraryType | null
  counts: { type: LibraryType; folders: number; newItems: number }[]
  rows: ReviewRow[]
  books: BookRow[]
  // Shows and Anime: the shows to pick from, and each row's show at first.
  showChoices: { shows: ShowChoice[]; recent: string[] } | null
  rowShows: Record<string, RowShow>
  knownChannels: string[]
  knownPlaylists: string[]
  // What was found online per new file (item id), and whether new files are looked up by themselves.
  suggestions: Record<string, OnlineSuggestion>
  online: 'auto' | 'manual' | 'off'
  imported?: number
  // Files just moved to the trash.
  deleted?: number
  errors?: string[]
  form?: FormData
}

export function reviewHref(type: LibraryType, imported?: number): string {
  return `${routes.manage.review.index.href()}?type=${type}${imported ? `&imported=${imported}` : ''}`
}

// New files: fill in the rows, tick them, "Import selected". Imported files leave this list.
export function ReviewPage(handle: Handle<ReviewPageProps>) {
  return () => {
    let { type, counts, rows, books, showChoices, rowShows, knownChannels, knownPlaylists, suggestions, online, imported, deleted, errors = [], form } = handle.props
    let withFolders = counts.filter((count) => count.folders > 0)
    // After a failed import, show what the user typed instead of the stored value.
    let typed = (name: string, stored: string) => {
      let value = form?.get(name)
      return typeof value === 'string' ? value : stored
    }

    if (!type) {
      return (
        <Document title="New files" nav="manage" crumbs={[{ label: 'Manage' }]}>
          <h1>Manage</h1>
          <ManageTabs active="review" />
          <p>
            No media folders yet. Add one in <a href={routes.manage.libraries.index.href()}>Libraries</a>.
          </p>
        </Document>
      )
    }

    let section = sections[type].label
    let isMovies = type === 'movies'
    let isShows = isShowType(type)
    let isYoutube = type === 'youtube'
    // Suggestions for the channel and playlist boxes: existing ones plus what the rows already say.
    let channels = [...new Set([...knownChannels, ...rows.map((row) => row.video?.channel ?? '')].filter(Boolean))].sort()
    let playlists = [...new Set([...knownPlaylists, ...rows.map((row) => row.video?.playlist ?? '')].filter(Boolean))].sort()
    let severalFolders = new Set(rows.map((row) => row.library.id)).size > 1
    let movieRowOf = (row: ReviewRow) => isMovies || (isShows && looksLikeMovie(row.file.relative_path))
    let lookingUp = rows.filter((row) => movieRowOf(row) && !suggestions[row.item.id]).length
    let choiceOf = (id: string | null | undefined) => showChoices?.shows.find((show) => show.id === id) ?? null
    // "These files go into Show A (51) and Show B (57). 36 have no show yet."
    let goingInto = (() => {
      let episodes = rows.filter((row) => !movieRowOf(row))
      let counts = new Map<string, number>()
      for (let row of episodes) {
        let id = rowShows[row.item.id]?.showId
        if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
      }
      let named = [...counts].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${choiceOf(id)?.title ?? '?'} (${n})`)
      let none = episodes.length - [...counts.values()].reduce((sum, n) => sum + n, 0)
      let list = named.length > 4 ? [...named.slice(0, 4), `${named.length - 4} more shows`] : named
      let into = list.length === 0 ? '' : `These files go into ${list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0]}. `
      return `${into}${none > 0 ? `${none} ${none === 1 ? 'has' : 'have'} no show yet.` : ''}`.trim()
    })()

    return (
      <Document title="New files" nav="manage" crumbs={[{ label: 'Manage' }]}>
        <h1>Manage</h1>
        <ManageTabs active="review" />

        <nav aria-label="Type" class="chips scroll-row">
          {withFolders.map((count) => (
            <a key={count.type} href={reviewHref(count.type)} aria-current={count.type === type ? 'page' : undefined}>
              {sections[count.type].label}
              <span class={count.newItems > 0 ? 'chip-count on' : 'chip-count'}>{count.newItems}</span>
            </a>
          ))}
        </nav>

        {imported ? (
          <p class="notice">
            <strong>
              Imported {imported} {type === 'audiobooks' ? (imported === 1 ? 'book' : 'books') : imported === 1 ? 'file' : 'files'}.
            </strong>{' '}
            {imported === 1 ? 'It is' : 'They are'} now in <a href={sections[type].href}>{section}</a>
            {type !== 'audiobooks' && (
              <span>
                {' '}
                and in the <a href={routes.manage.queue.href()}>queue</a> to be prepared for streaming
              </span>
            )}
            .
          </p>
        ) : null}

        {deleted ? (
          <p class="notice">
            <strong>
              Deleted {deleted} {deleted === 1 ? 'file' : 'files'}.
            </strong>{' '}
            {deleted === 1 ? 'It waits' : 'They wait'} in <a href={routes.manage.trash.href()}>Manage › Trash</a> for 7 days, in case you want{' '}
            {deleted === 1 ? 'it' : 'them'} back.
          </p>
        ) : null}

        {errors.length > 0 && (
          <div class="notice">
            <p class="error">Nothing was imported. Fix these first:</p>
            <ul class="error">
              {errors.map((error) => (
                <li>{error}</li>
              ))}
            </ul>
          </div>
        )}

        {type === 'audiobooks' && books.length > 0 ? (
          <BookForm action={reviewHref(type)} books={books} form={form} />
        ) : rows.length === 0 ? (
          <p>
            No new {section} files. To find more, scan a folder in <a href={routes.manage.libraries.index.href()}>Libraries</a>.
          </p>
        ) : (
          <form method="post" class="review-form" data-rmx-key={formKey(rows.map((row) => [row.item.id, row.item.title]))} action={reviewHref(type)}>
            <input type="hidden" name="type" value={type} />
            {/* How the page works: folded on a phone, always shown on bigger screens (styles.ts). */}
            <details class="review-help">
              <summary>How this works</summary>
              <p class="muted">
                Fill in the rows, tick them and click <strong>Import selected</strong>. Imported files move to {section}, leave
                this list and go into the queue to be prepared for streaming.
              </p>
              {isMovies && online !== 'off' && (
                <p class="muted">
                  Rows start with the movie TMS thinks it is, on TMDB. When you import them, its description and pictures are filled in too.
                  Change a title by hand and the TMDB info isn't used for that row.
                </p>
              )}
              {isShows && (
                <p class="muted">
                  Each episode goes in a show picked from the list. <strong>New show</strong> makes one first, found on{' '}
                  {type === 'anime' ? 'AniList' : 'TMDB'} or not. Shift+click a box to tick every row up to the one ticked before.{' '}
                  {type === 'anime'
                    ? 'AniList has no episode names, so anime episodes keep the titles given here.'
                    : 'When you import, episodes of a show found on TMDB get their names, descriptions and pictures from it.'}{' '}
                  Tick <strong>Movie</strong> for a movie: it needs no season or episode, and the show is optional. Files in a folder named
                  Movies or Film are ticked for you.
                </p>
              )}
              {isYoutube && (
                <p class="muted">
                  Channel and playlist start out from the folders (youtube/channel/playlist/). A leading number in the file name
                  is the number in the playlist. Leave the playlist empty for a video that's only in the channel.
                </p>
              )}
            </details>
            {(isMovies || isShows) && online === 'auto' && lookingUp > 0 && (
              <p class="note">
                Looking up {lookingUp} new {lookingUp === 1 ? 'movie' : 'movies'} on TMDB. <a href={reviewHref(type)}>Reload</a> in a minute to see what
                was found.
              </p>
            )}
            {(isMovies || isShows) && online === 'off' && (
              <p class="note">
                Add a TMDB key in <a href={routes.manage.online.href()}>Manage › Online info</a> and new movies are looked up online, and new
                shows can be found there.
              </p>
            )}

            {isYoutube && (
              <div>
                <datalist id="channel-names">
                  {channels.map((channel) => (
                    <option value={channel} />
                  ))}
                </datalist>
                <datalist id="playlist-names">
                  {playlists.map((playlist) => (
                    <option value={playlist} />
                  ))}
                </datalist>
                <FillSelected
                  fields={[
                    { name: 'channel', label: 'channel', size: 25, list: 'channel-names' },
                    { name: 'playlist', label: 'playlist', size: 25, list: 'playlist-names' },
                  ]}
                  counter={{ name: 'number', label: 'numbers from', size: 3 }}
                />
              </div>
            )}

            {isShows && showChoices && (
              <div>
                <ShowListData section={type as ShowSection} shows={showChoices.shows} recent={showChoices.recent} />
                <div class="shows-going">
                  <span class="muted">{goingInto}</span>
                  <NewShowButton />
                </div>
                <div class="fill-strip">
                  <strong>Fill the ticked rows</strong>
                  <label>
                    show <ShowPicker name="fill-show" selected={null} reason={null} guess="" compact />
                  </label>
                  <FillSelected
                    bare
                    picker="fill-show"
                    fields={[{ name: 'season', label: 'season', size: 2 }]}
                    counter={{ name: 'episode', label: 'episodes from', size: 3 }}
                  />
                </div>
              </div>
            )}

            <table class="review-table">
              <thead>
                <tr>
                  <th>
                    <SelectAll />
                  </th>
                  <th>Title</th>
                  {isMovies && <th>Year</th>}
                  {isShows && <th>Movie</th>}
                  {isShows && <th>Show</th>}
                  {isShows && <th>Season</th>}
                  {isShows && <th>Episode</th>}
                  {isYoutube && <th>Channel</th>}
                  {isYoutube && <th>Playlist</th>}
                  {isYoutube && <th>Number</th>}
                  <th>File</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ item, file, library, tracks, year, episode, video }) => {
                  let found = suggestions[item.id]
                  let movieRow = isMovies || (isShows && looksLikeMovie(file.relative_path))
                  // Episodes: season and number guessed from the file name; movies: the movie found on TMDB.
                  let guess = isShows && !movieRow ? guessEpisode(file.relative_path) : null
                  let foundTitle = movieRow && found?.status === 'found' && found.title && found.season === null ? found.title : null
                  let numberText = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n))
                  let rowShow = rowShows[item.id]
                  let typedShow = form?.get(`show_id:${item.id}`)
                  let pickedShow = choiceOf(typeof typedShow === 'string' ? typedShow : rowShow?.showId)
                  let seasonText = numberText(episode?.season ?? guess?.season)
                  let episodeText = numberText(episode?.episode ?? guess?.episode)
                  return (
                  <tr key={item.id}>
                    <td class="review-tick">
                      <input
                        type="checkbox"
                        name="selected"
                        value={item.id}
                        checked={form ? form.getAll('selected').includes(item.id) : false}
                        aria-label={`Select ${item.title}`}
                      />
                    </td>
                    <td class="review-title">
                      <input name={`title:${item.id}`} size={50} aria-label="Title" defaultValue={typed(`title:${item.id}`, foundTitle ?? item.title)} />
                      {movieRow && online !== 'off' && (
                        <OnlineChange
                          itemId={item.id}
                          file={file.relative_path.split('/').at(-1) ?? file.relative_path}
                          suggestion={found ? suggestionView(found) : null}
                          online={online}
                          href={routes.manage.reviewOnline.index.href({ itemId: item.id })}
                        />
                      )}
                    </td>
                    {isMovies && (
                      <td data-label="Year" class="review-short">
                        <input
                          name={`year:${item.id}`}
                          size={4}
                          inputMode="numeric"
                          aria-label="Year"
                          defaultValue={typed(`year:${item.id}`, numberText(year ?? (found?.status === 'found' ? found.year : null)))}
                        />
                      </td>
                    )}
                    {isShows && (
                      <td data-label="It's a movie" class="review-movie">
                        <input
                          type="checkbox"
                          name={`movie:${item.id}`}
                          value="yes"
                          aria-label="This is a movie"
                          checked={form ? form.get(`movie:${item.id}`) === 'yes' : looksLikeMovie(file.relative_path)}
                        />
                      </td>
                    )}
                    {isShows && (
                      <td data-label="Show">
                        <ShowPicker
                          name={`show_id:${item.id}`}
                          itemId={item.id}
                          selected={pickedShow}
                          reason={typeof typedShow === 'string' ? null : (rowShow?.reason ?? null)}
                          guess={rowShow?.guess ?? ''}
                        />
                      </td>
                    )}
                    {isShows && (
                      <td data-label="Season" class="review-short">
                        <input
                          name={`season:${item.id}`}
                          size={2}
                          inputMode="numeric"
                          aria-label="Season"
                          defaultValue={typed(`season:${item.id}`, movieRow ? '' : seasonText)}
                        />
                      </td>
                    )}
                    {isShows && (
                      <td data-label="Episode" class="review-short">
                        <input
                          name={`episode:${item.id}`}
                          size={3}
                          inputMode="numeric"
                          aria-label="Episode"
                          defaultValue={typed(`episode:${item.id}`, movieRow ? '' : episodeText)}
                        />
                      </td>
                    )}
                    {isYoutube && (
                      <td data-label="Channel">
                        <input name={`channel:${item.id}`} size={18} list="channel-names" aria-label="Channel" defaultValue={typed(`channel:${item.id}`, video?.channel ?? '')} />
                      </td>
                    )}
                    {isYoutube && (
                      <td data-label="Playlist">
                        <input name={`playlist:${item.id}`} size={22} list="playlist-names" aria-label="Playlist" defaultValue={typed(`playlist:${item.id}`, video?.playlist ?? '')} />
                      </td>
                    )}
                    {isYoutube && (
                      <td data-label="Number" class="review-short">
                        <input
                          name={`number:${item.id}`}
                          size={3}
                          inputMode="numeric"
                          aria-label="Number in playlist"
                          defaultValue={typed(`number:${item.id}`, video?.number == null ? '' : String(video.number))}
                        />
                      </td>
                    )}
                    <td class="review-file">
                      {file.relative_path}
                      <div class="muted">
                        {severalFolders && `${library.root_path} · `}
                        {formatSize(file.size)} · {summarizeTracks(tracks)}
                      </div>
                    </td>
                  </tr>
                  )
                })}
              </tbody>
            </table>

            <div class="sticky-bar">
              <span class="muted">Only ticked rows are imported.</span>
              <button type="submit" formaction={routes.manage.deleteFiles.action.href()} class="quiet">
                Delete ticked…
              </button>
              <SubmitButton label="Import selected" pending="Importing…" class="primary" />
            </div>
            <p class="muted">Description, images and tracks can be edited later on the item's page.</p>
          </form>
        )}
      </Document>
    )
  }
}
