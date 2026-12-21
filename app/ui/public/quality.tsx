import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'

// Which prepared version plays: picked by the viewer and remembered on this
// device, like the player's Quality menu (they share the setting). Next to Play on an item whose
// library keeps both versions; the TV box plays the one picked here.
const QUALITY_KEY = 'tms-quality'

function remembered(): string {
  try {
    return localStorage.getItem(QUALITY_KEY) ?? 'full'
  } catch {
    return 'full'
  }
}

export const QualityPick = clientEntry(import.meta.url, function QualityPick(handle: Handle<{ fullLabel: string }>) {
  let picked = 'full'
  if (typeof window !== 'undefined') {
    setTimeout(() => {
      picked = remembered()
      handle.update()
    }, 0)
  }
  let pick = (id: string) => {
    picked = id
    try {
      localStorage.setItem(QUALITY_KEY, id)
    } catch {}
    handle.update()
  }
  return () => (
    <span class="choice-row quality-pick" role="radiogroup" aria-label="Quality">
      {[
        { id: 'full', label: handle.props.fullLabel },
        { id: '720p', label: '720p' },
      ].map((option) => (
        <button
          type="button"
          role="radio"
          aria-checked={picked === option.id ? 'true' : 'false'}
          class={picked === option.id ? 'primary' : 'quiet'}
          mix={on('click', () => pick(option.id))}
        >
          {option.label}
        </button>
      ))}
    </span>
  )
})
