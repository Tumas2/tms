import type { Handle } from 'remix/component'

import type { Extras } from '../data/extras.ts'
import { routes } from '../routes.ts'

// Genres, people, studio and film series on a movie's or show's page (from TMDB or AniList).

// Under the title: genre chips (each opens the section filtered by it), then who made it and
// the film series it's part of.
export function ExtrasLine(handle: Handle<{ extras: Extras; sectionHref: string }>) {
  return () => {
    let { extras, sectionHref } = handle.props
    let made = [
      extras.directors.length > 0 && `Directed by ${listed(extras.directors)}`,
      extras.creators.length > 0 && `Created by ${listed(extras.creators)}`,
      extras.studios.length > 0 && `Studio: ${listed(extras.studios)}`,
    ].filter((part): part is string => Boolean(part))
    if (extras.genres.length === 0 && made.length === 0 && !extras.series && extras.cast.length === 0) return null
    return (
      <div class="extras">
        {extras.genres.length > 0 && (
          <p class="genre-chips">
            {extras.genres.map((genre) => (
              <a href={`${sectionHref}?genre=${encodeURIComponent(genre)}`}>{genre}</a>
            ))}
          </p>
        )}
        {made.length > 0 && <p class="muted">{made.join(' · ')}</p>}
        <CastLine extras={extras} />
        {extras.series && (
          <p class="muted">
            Part of <a href={routes.series.href({ seriesId: extras.series.id })}>{extras.series.title}</a>
          </p>
        )}
      </div>
    )
  }
}

// The cast as one line under who made it (cast cards took too much room): the first three
// in billing order, "and N more" opening everyone with who they play.
function CastLine(handle: Handle<{ extras: Extras }>) {
  return () => {
    let { cast } = handle.props.extras
    if (cast.length === 0) return null
    let first = cast.slice(0, 3).map((person) => person.name)
    let more = cast.length - first.length
    return (
      <details class="cast-line">
        <summary class="muted">
          Starring {more > 0 ? first.join(', ') : listed(first)}
          {more > 0 ? ' ' : ' · '}
          <span class="cast-more">{more > 0 ? `and ${more} more` : 'roles'}</span>
        </summary>
        <ul class="cast-compact">
          {cast.map((person) => (
            <li>
              <strong>{person.name}</strong>
              {person.character && <span class="muted"> as {person.character}</span>}
            </li>
          ))}
        </ul>
      </details>
    )
  }
}

function listed(names: string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}
