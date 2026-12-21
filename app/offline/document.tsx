import type { Handle } from 'remix/component'

import { BRIDGE_LEVEL, BRIDGE_OLDEST } from '../ui/public/bridge.ts'
import { Shell } from '../ui/shell.tsx'
import type { DocumentProps } from '../ui/shell.tsx'
import { offlineState } from './state.ts'

// Takes the place of app/actions/document.tsx in the offline pages (see build.ts): the same shell,
// without the server's <head>, plus a note saying what's shown.
export { navForCrumbs } from '../ui/shell.tsx'
export type { Crumb, DocumentProps, NavKey } from '../ui/shell.tsx'

function AwayNote() {
  return () => (
    <p class="note away">
      <span>
        <strong>Away from home.</strong> Showing what's on this device.
      </span>{' '}
      <a href={offlineState.startPage}>Try again</a>
    </p>
  )
}

export function Document(handle: Handle<DocumentProps>) {
  return () => {
    let { title } = handle.props
    let url = offlineState.url
    document.title = title ? `${title} - TMS` : 'TMS'
    // The full-screen video player: only the page itself.
    document.body.classList.toggle('bare', Boolean(handle.props.bare))
    if (handle.props.bare) return <>{handle.props.children}</>
    return (
      <Shell
        {...handle.props}
        live={undefined}
        userName={offlineState.userName}
        newFiles={0}
        notifications={null}
        query={url.pathname === '/search' ? (url.searchParams.get('q') ?? '') : ''}
        path={url.pathname}
        built={null}
        banner={<AwayNote />}
        // The level these pages were built for: an app that's too old for them is told so here too
        // (the app itself refuses pages that are too old for it).
        bridge={{ level: BRIDGE_LEVEL, oldest: BRIDGE_OLDEST }}
      />
    )
  }
}

// Read by shared pages (app/actions/document.tsx has false).
export const AWAY_FROM_HOME = true

// Manage isn't available away from home.
export function ManageTabs() {
  return () => null
}
