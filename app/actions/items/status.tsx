import type { Handle } from 'remix/component'

import type { Watched } from '../../data/browse.ts'
import type { MediaFile } from '../../data/tables.ts'
import { getCurrentJob } from '../../data/current-job.ts'
import { routes } from '../../routes.ts'
import { PlayIcon } from '../../ui/public/icons.tsx'
import { LiveProgress } from '../../ui/public/live.tsx'
import { PlayingElsewhere } from '../../ui/public/player-ui.tsx'

// Play / Resume when the item is ready; otherwise where it is in processing, with a "Convert now" button.
// direct: the files play as they are (audio), so no processing is needed.
export function ReadyStatus(
  handle: Handle<{ itemId: string; files: MediaFile[]; direct?: boolean; watched?: Watched; returnTo?: string }>,
) {
  return () => {
    let { itemId, files, direct, watched, returnTo } = handle.props
    let watchHref = routes.watch.show.href({ itemId })
    if (direct || files.some((file) => file.process_status === 'done')) {
      let resume = watched && !watched.finished && watched.position > 5
      return (
        <>
          <PlayingElsewhere itemId={itemId} href={watchHref} />
          <a href={watchHref} class="button primary big">
            <PlayIcon playing={false} size={16} />
            {resume ? 'Resume' : 'Play'}
          </a>
          {resume && (
            <a href={`${watchHref}?from=start`} class="button quiet big">
              Play from the start
            </a>
          )}
        </>
      )
    }

    let job = getCurrentJob()
    let processing = files.find((file) => file.process_status === 'processing')
    if (processing) {
      let percent = job?.fileId === processing.id ? ` ${Math.round(job.progress * 100)}%` : ''
      return (
        <span class="badge big">
          <LiveProgress itemId={itemId} label={`preparing${percent}`} />
        </span>
      )
    }
    let queued = files.find((file) => file.process_status === 'queued')
    let failed = files.find((file) => file.process_status === 'failed')

    return (
      <form method="post" data-rmx-reset-scroll="false" action={routes.items.convert.href({ itemId })}>
        {returnTo && <input type="hidden" name="return_to" value={returnTo} />}
        <span class="actions">
          <span class="muted">
            {queued
              ? `Waiting in the queue${queued.process_priority > 0 ? ', first in line' : ''}.`
              : failed
                ? 'Preparing for streaming failed.'
                : 'Not ready for streaming yet.'}
          </span>
          {!(queued && queued.process_priority > 0) && (
            <button type="submit" class="primary big">
              {failed ? 'Try again' : 'Prepare it next'}
            </button>
          )}
        </span>
        {failed?.process_error && (
          <details>
            <summary>What went wrong</summary>
            <pre class="muted">{failed.process_error}</pre>
          </details>
        )}
      </form>
    )
  }
}
