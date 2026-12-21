import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'

// Whether a playlist plays the next video by itself. Remembered per device (on by default).
const KEY = 'tms-autoplay'

export function autoPlayOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off'
  } catch {
    return true
  }
}

export const AutoPlaySwitch = clientEntry(import.meta.url, function AutoPlaySwitch(handle: Handle) {
  let on_ = typeof window === 'undefined' ? true : autoPlayOn()
  return () => (
    <label class="switch">
      <input
        type="checkbox"
        checked={on_}
        mix={on('change', (event) => {
          on_ = (event.currentTarget as HTMLInputElement).checked
          try {
            localStorage.setItem(KEY, on_ ? 'on' : 'off')
          } catch {}
          handle.update()
        })}
      />
      Play the next video automatically
    </label>
  )
})
