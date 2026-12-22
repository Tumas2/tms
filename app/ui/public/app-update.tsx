import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'

import { errorText } from './client.ts'

// "There's a new version of the TMS app" in the desktop app, which looks for one itself (tmsApp.update,
// native/src-tauri/src/desktop/app_update.rs). "Not now" hides that version. Nothing in a browser.

const RELEASES = 'https://github.com/Tumas2/tms/releases/latest'
const DISMISSED_KEY = 'tms-app-update-dismissed'

interface NewVersion {
  version: string
  // Whether the app can install it itself (not the Linux packages).
  installs: boolean
}

interface UpdateApi {
  check(): Promise<NewVersion | null>
  install(): Promise<void>
}

export const AppUpdate = clientEntry(import.meta.url, function AppUpdate(handle: Handle) {
  let found: NewVersion | null = null
  let state: 'offered' | 'installing' | 'hidden' = 'offered'
  let problem: string | null = null
  let api = () => (window as { tmsApp?: { update?: UpdateApi } }).tmsApp?.update

  if (typeof window !== 'undefined') {
    setTimeout(async () => {
      found = (await api()?.check().catch(() => null)) ?? null
      if (!found) return
      try {
        if (localStorage.getItem(DISMISSED_KEY) === found.version) state = 'hidden'
      } catch {}
      handle.update()
    }, 0)
  }

  async function install() {
    state = 'installing'
    problem = null
    handle.update()
    try {
      await api()?.install()
    } catch (error) {
      state = 'offered'
      problem = errorText(error, 'The update didn’t work')
      handle.update()
    }
  }

  return () => {
    if (!found || state === 'hidden') return null
    if (state === 'installing') {
      return (
        <div class="bridge-banner notice" role="status">
          Updating the TMS app to {found.version}. It closes and opens again by itself.
        </div>
      )
    }
    return (
      <div class="bridge-banner notice" role="status">
        <span>
          The TMS app {found.version} is out.
          {problem && ` ${problem}.`}
        </span>
        <span class="actions">
          {found.installs ? (
            <button type="button" class="primary" mix={on('click', () => void install())}>
              Update
            </button>
          ) : (
            <a href={RELEASES} class="button">
              Get it
            </a>
          )}
          <button
            type="button"
            class="link-button"
            mix={on('click', () => {
              try {
                localStorage.setItem(DISMISSED_KEY, found!.version)
              } catch {}
              state = 'hidden'
              handle.update()
            })}
          >
            Not now
          </button>
        </span>
      </div>
    )
  }
})
