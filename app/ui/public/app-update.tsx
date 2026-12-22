import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'

import { deviceWord, errorText } from './client.ts'

// "There's a new version of the TMS app" in the phone and desktop apps, which look for one themselves (tmsApp.update,
// native/src-tauri/src/android_update.rs and desktop/app_update.rs). "Not now" hides that version. Nothing in a browser.

const RELEASES = 'https://github.com/Tumas2/tms/releases/latest'
const DISMISSED_KEY = 'tms-app-update-dismissed'

interface NewVersion {
  version: string
  // Whether the app can install it itself (not the Linux packages).
  installs: boolean
}

interface UpdateApi {
  check(): Promise<NewVersion | null>
  // The desktop app closes and opens again; on Android it comes back when the phone has asked whether to install it, or
  // the app closes for the update without a question.
  install(): Promise<unknown>
}

export const AppUpdate = clientEntry(import.meta.url, function AppUpdate(handle: Handle) {
  let found: NewVersion | null = null
  let state: 'offered' | 'installing' | 'asked' | 'hidden' = 'offered'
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
      state = 'asked'
      handle.update()
    } catch (error) {
      state = 'offered'
      problem = errorText(error, 'The update didn’t work')
      handle.update()
    }
  }

  return () => {
    if (!found || state === 'hidden') return null
    if (state === 'asked') {
      return (
        <div class="bridge-banner notice" role="status">
          <span>
            Your {deviceWord()} asks whether to install it. TMS closes for the update; open it again after. Downloads stay.
          </span>
          <button type="button" class="link-button" mix={on('click', () => void install())}>
            Ask again
          </button>
        </div>
      )
    }
    if (state === 'installing') {
      return (
        <div class="bridge-banner notice" role="status">
          {deviceWord() === 'phone' || deviceWord() === 'tablet'
            ? `Downloading the TMS app ${found.version}… TMS closes when it’s installed; open it again after.`
            : `Updating the TMS app to ${found.version}. It closes and opens again by itself.`}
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
