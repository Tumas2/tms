import { clientEntry, ref } from 'remix/component'
import type { Handle } from 'remix/component'

// "/" anywhere on the page (except while typing) jumps into the search box it sits in.
export const SearchKey = clientEntry(import.meta.url, function SearchKey(_handle: Handle) {
  function attach(marker: HTMLElement, signal: AbortSignal) {
    let input = marker.closest('form')?.querySelector('input')
    if (!input) return
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return
        let target = event.target as HTMLElement
        if (target.closest('input, textarea, select, [contenteditable]')) return
        event.preventDefault()
        input.focus()
        input.select()
      },
      { signal },
    )
  }
  return () => <span hidden mix={ref(attach)} />
})
