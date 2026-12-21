import { clientEntry, ref } from 'remix/component'
import type { Handle } from 'remix/component'

// Drag to reorder the list this sits in (put it right after the <ol>). Rows are <li data-id="…">
// with a [data-drag-handle] grip; works with mouse and touch. On drop, the new order is posted to
// saveUrl as ids=…&ids=… and the page refreshes. Without JavaScript the Up/Down buttons remain.
// moveUrl instead (with "{id}" for the row's id): only the row dragged is posted, as to=<its new place, from 0>,
// the same as a Move form (so it works where those do, e.g. a playlist away from home).
export const DragList = clientEntry(import.meta.url, function DragList(handle: Handle<{ saveUrl?: string; moveUrl?: string }>) {
  function attach(marker: HTMLElement, signal: AbortSignal) {
    let list = marker.previousElementSibling
    if (!(list instanceof HTMLElement)) return
    let dragged: HTMLElement | null = null
    let before: string[] = []
    let order = () => [...list.children].map((li) => (li as HTMLElement).dataset.id ?? '')

    list.addEventListener(
      'pointerdown',
      (event) => {
        let grip = (event.target as HTMLElement).closest('[data-drag-handle]')
        let row = grip?.closest('li')
        if (!grip || !row || row.parentElement !== list) return
        event.preventDefault()
        dragged = row
        before = order()
        row.classList.add('dragging')
        ;(grip as HTMLElement).setPointerCapture(event.pointerId)
      },
      { signal },
    )
    list.addEventListener(
      'pointermove',
      (event) => {
        if (!dragged) return
        // Move the row past whichever row the pointer is over.
        for (let other of list.children) {
          if (other === dragged) continue
          let box = other.getBoundingClientRect()
          if (event.clientY < box.top || event.clientY > box.bottom) continue
          let after = event.clientY > box.top + box.height / 2
          list.insertBefore(dragged, after ? other.nextSibling : other)
          break
        }
      },
      { signal },
    )
    let drop = async () => {
      if (!dragged) return
      let row = dragged
      row.classList.remove('dragging')
      dragged = null
      let now = order()
      if (now.join() === before.join()) return
      let body = new URLSearchParams()
      let { saveUrl, moveUrl } = handle.props
      let id = row.dataset.id ?? ''
      if (moveUrl) body.set('to', String(now.indexOf(id)))
      else for (let id of now) body.append('ids', id)
      let url = moveUrl ? moveUrl.replace(/\{id\}|%7Bid%7D/i, encodeURIComponent(id)) : saveUrl!
      await fetch(url, { method: 'POST', body }).catch(() => null)
      await handle.frame.reload()
    }
    list.addEventListener('pointerup', () => void drop(), { signal })
    list.addEventListener('pointercancel', () => void drop(), { signal })
  }
  return () => <span hidden mix={ref(attach)} />
})
