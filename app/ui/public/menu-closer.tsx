import { clientEntry, ref } from 'remix/component'
import type { Handle } from 'remix/component'

// Closes the fold-out it sits in (a <details>) on a click outside it, on Escape, or after
// following a link inside it.
export const MenuCloser = clientEntry(import.meta.url, function MenuCloser(_handle: Handle) {
  function attach(marker: HTMLElement, signal: AbortSignal) {
    let menu = marker.closest('details')
    if (!menu) return
    let close = () => menu.removeAttribute('open')
    document.addEventListener('click', (event) => !menu.contains(event.target as Node) && close(), { signal })
    document.addEventListener('keydown', (event) => event.key === 'Escape' && close(), { signal })
    menu.addEventListener('click', (event) => (event.target as HTMLElement).closest('a') && close(), { signal })
  }
  return () => <span hidden mix={ref(attach)} />
})
