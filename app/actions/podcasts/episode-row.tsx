import type { Handle, RemixNode } from 'remix/component'

import { formatDate } from '../../data/podcast-data.ts'
import type { EpisodeRow } from '../../data/podcast-data.ts'
import { routes } from '../../routes.ts'
import { Cover, formatDuration, timeLeft } from '../../ui/cards.tsx'
import { watchedLabel } from '../../ui/format.ts'
import { Icon } from '../../ui/public/icons.tsx'
import { PlayHere } from '../../ui/public/player-ui.tsx'
import { EpisodeDownload } from '../../ui/public/downloads.tsx'

// One podcast episode in a list: on its podcast's page, and in Latest episodes (with the podcast shown). Roomy,
// with the show notes' first lines and Listened.
// The Download button keeps it on the server, or in the app also puts it on the phone (downloads.tsx).

// The words of the Play button: Resume a started episode, Play again a listened one.
function playText(row: EpisodeRow): string {
  if (row.watched?.finished) return 'Play again'
  if (row.watched && row.watched.position > 5) return 'Resume'
  return 'Play'
}

export function EpisodeItem(
  handle: Handle<{
    row: EpisodeRow
    // Episodes added after this time (and not started) are marked New.
    newAfter: number | null
    // The active user, or null when none is picked.
    userId: string | null
    // This page, to come back to after a button.
    here: string
    // Shown when the list mixes podcasts.
    podcast?: { id: string; title: string; imageUrl: string | null }
    // Just marked as listened in a list that hides listened ones: it says so, with Undo, until the page is opened again.
    marked?: boolean
  }>,
) {
  return () => {
    let { row, newAfter, userId, here, podcast, marked } = handle.props
    let hasUser = userId !== null
    let back = `${here}#e-${row.item.id}`
    let duration = Number(row.info.duration ?? 0)
    let listened = Boolean(row.watched?.finished)
    let started = !listened && !!row.watched && row.watched.position > 5
    let isNew = !listened && !started && newAfter !== null && !row.watched && row.item.created_at > newAfter
    let code = [row.info.season !== null && `S${row.info.season}`, row.info.episode !== null && `E${row.info.episode}`].filter(Boolean).join(' ')
    let meta = [formatDate(row.info.release_date), duration ? formatDuration(duration) : null].filter(Boolean).join(' · ')
    let classes = ['row episode-row', listened && 'dim', podcast && 'with-thumb'].filter(Boolean).join(' ')
    let listenedForm = (yes: boolean, content: RemixNode, attrs: { class: string; label?: string }) => (
      <form method="post" data-rmx-reset-scroll="false" action={routes.episodes.listened.href({ itemId: row.item.id })} class="inline-form">
        <input type="hidden" name="listened" value={yes ? 'yes' : 'no'} />
        <input type="hidden" name="return_to" value={back} />
        <button type="submit" class={attrs.class} aria-label={attrs.label} title={attrs.label}>
          {content}
        </button>
      </form>
    )
    return (
      <li id={`e-${row.item.id}`} class={classes}>
        {podcast && (
          <span class="row-thumb">
            <Cover title={podcast.title} shape="square" imageUrl={podcast.imageUrl} />
          </span>
        )}
        <span class="episode-main">
          <span class="episode-meta">
            {podcast && (
              <>
                <a href={routes.podcastPages.show.href({ podcastId: podcast.id })}>{podcast.title}</a>
                {' · '}
              </>
            )}
            {meta}
          </span>
          <strong class="episode-title">
            {code && <span class="muted">{code} </span>}
            {row.item.title}
          </strong>
          {isNew && <span class="episode-chip new">New</span>}
          {started && (
            <span class="episode-progress">
              <span class="episode-bar">
                <span style={`width: ${duration ? Math.min(100, Math.round((row.watched!.position / duration) * 100)) : 0}%`} />
              </span>
              {duration ? timeLeft(row.watched!.position, duration) : watchedLabel(row.watched)}
            </span>
          )}
          {!listened && !started && row.queued && <span class="episode-meta">In your queue</span>}
          {listened && (
            <span class="episode-listened">
              <Icon name="check" size={14} />
              Listened
              {marked && hasUser && (
                <>
                  <span class="muted"> · leaves the list next time ·</span>
                  {listenedForm(false, 'Undo', { class: 'link-button' })}
                </>
              )}
            </span>
          )}
          {row.item.description && !listened && (
            <details class="episode-notes">
              <summary>
                <span class="episode-excerpt">{row.item.description}</span>
                <span class="episode-more">More</span>
              </summary>
              <p>{row.item.description}</p>
            </details>
          )}
        </span>
        <span class="episode-actions">
          <PlayHere
            itemId={row.item.id}
            href={routes.watch.show.href({ itemId: row.item.id })}
            title={row.item.title}
            text={playText(row)}
            class={listened ? 'button episode-play' : 'button primary episode-play'}
          />
          {hasUser &&
            (listened
              ? listenedForm(false, <Icon name="check-filled" />, { class: 'icon-action listened on', label: 'Mark as not listened' })
              : listenedForm(true, <Icon name="check-circle" />, { class: 'icon-action listened', label: 'Mark as listened' }))}
          {hasUser &&
            (row.queued ? (
              <form method="post" data-rmx-reset-scroll="false" action={routes.upNext.remove.href({ itemId: row.item.id })} class="inline-form">
                <input type="hidden" name="return_to" value={back} />
                <button type="submit" class="icon-action on" aria-label="Remove from Up next" title="Remove from Up next">
                  <Icon name="queue" />
                </button>
              </form>
            ) : (
              <form method="post" data-rmx-reset-scroll="false" action={routes.upNext.add.href({ itemId: row.item.id })} class="inline-form">
                <input type="hidden" name="return_to" value={back} />
                <button type="submit" class="icon-action" aria-label="Add to Up next" title="Add to Up next">
                  <Icon name="queue" />
                </button>
              </form>
            ))}
          <EpisodeDownload
            itemId={row.item.id}
            userId={userId}
            server={{
              status: row.info.download_status,
              downloadHref: routes.episodes.download.href({ itemId: row.item.id }),
              deleteHref: routes.episodes.deleteDownload.href({ itemId: row.item.id }),
              back,
            }}
          />
        </span>
      </li>
    )
  }
}
