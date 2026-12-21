import { clientEntry, on, ref } from 'remix/component'
import type { Handle } from 'remix/component'

// A checkbox that ticks or unticks every "selected" checkbox in its form. It also makes Shift+click
// on a row's box tick (or untick) every row between it and the box clicked before.
export const SelectAll = clientEntry(import.meta.url, function SelectAll(handle: Handle) {
  let watching: HTMLFormElement | null = null
  let last: HTMLInputElement | null = null

  function watch(form: HTMLFormElement | null) {
    if (!form || form === watching) return
    watching = form
    form.addEventListener(
      'click',
      (event) => {
        let box = event.target
        if (!(box instanceof HTMLInputElement) || box.name !== 'selected') return
        let boxes = [...form.querySelectorAll<HTMLInputElement>('input[name="selected"]')]
        if (event instanceof MouseEvent && event.shiftKey && last && boxes.includes(last)) {
          let [from, to] = [boxes.indexOf(last), boxes.indexOf(box)].sort((a, b) => a - b)
          for (let other of boxes.slice(from, to + 1)) other.checked = box.checked
          // Shift+click also selects the text between; that isn't wanted here.
          window.getSelection()?.removeAllRanges()
        }
        last = box
      },
      { signal: handle.signal },
    )
  }

  return () => (
    <input
      type="checkbox"
      aria-label="Select all"
      title="Select all (Shift+click a row's box to tick every row up to the one clicked before)"
      mix={[
        ref((node) => watch((node as HTMLInputElement).form)),
        on('change', (event) => {
          let box = event.currentTarget as HTMLInputElement
          for (let other of box.form?.querySelectorAll<HTMLInputElement>('input[name="selected"]') ?? []) other.checked = box.checked
        }),
      ]}
    />
  )
})
