import { clientEntry } from 'remix/component'
import type { Handle } from 'remix/component'

import { Icon } from './icons.tsx'

// Links that only make sense inside the TMS app (native/). The app puts `window.tmsApp` on every
// page; in a normal browser it's missing and nothing shows.
interface TmsApp {
  // The app's own page for choosing another server (a plain link; Back returns here).
  chooseServer?: string
}

function tmsApp(): TmsApp | null {
  return typeof window === 'undefined' ? null : ((window as { tmsApp?: TmsApp }).tmsApp ?? null)
}

export const SwitchServerTile = clientEntry(import.meta.url, function SwitchServerTile(handle: Handle) {
  let href = tmsApp()?.chooseServer ?? null
  return () =>
    href ? (
      <a href={href} class="tile">
        <Icon name="server" size={28} />
        <span>
          <strong>Switch server</strong>
          <span class="muted">Connect to another TMS</span>
        </span>
      </a>
    ) : null
})
