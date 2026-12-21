import { clientEntry, on, ref } from 'remix/component'
import type { Handle } from 'remix/component'

interface Field {
  // The row inputs are named "<name>:<item id>".
  name: string
  label: string
  size: number
  list?: string
}

interface Props {
  // Text fields copied as they are, e.g. season.
  fields: Field[]
  // A field filled with running numbers (first, first + 1, ...), e.g. episode.
  counter: Field
  // A show picker next to it (see show-picker.tsx): its field's name. The ticked rows get its show.
  picker?: string
  // Without its own strip and heading (they're around it, with the picker).
  bare?: boolean
}

// Fills boxes of the ticked rows. Nothing is saved until "Import selected".
export const FillSelected = clientEntry(import.meta.url, function FillSelected(handle: Handle<Props>) {
  let inputs = new Map<string, HTMLInputElement>()

  function fill(button: HTMLButtonElement) {
    let form = button.form
    if (!form) return
    let { fields, counter } = handle.props
    let ticked = [...form.querySelectorAll<HTMLInputElement>('input[name="selected"]:checked')]
    let start = inputs.get(counter.name)?.value.trim() ?? ''
    let first = Number(start)
    ticked.forEach((box, i) => {
      let set = (name: string, value: string) => {
        let input = form.elements.namedItem(`${name}:${box.value}`)
        if (input instanceof HTMLInputElement && value !== '') input.value = value
      }
      for (let field of fields) set(field.name, inputs.get(field.name)?.value.trim() ?? '')
      if (start && Number.isInteger(first)) set(counter.name, String(first + i))
      // The show: the row's picker shows it when told the field changed.
      let picked = handle.props.picker ? form.elements.namedItem(handle.props.picker) : null
      let showField = form.elements.namedItem(`show_id:${box.value}`)
      if (picked instanceof HTMLInputElement && picked.value && showField instanceof HTMLInputElement) {
        showField.value = picked.value
        showField.dispatchEvent(new Event('change', { bubbles: true }))
      }
    })
  }

  let box = (field: Field) => (
    <input
      size={field.size}
      list={field.list}
      inputMode={field === handle.props.counter ? 'numeric' : undefined}
      aria-label={field.label}
      mix={ref((node) => inputs.set(field.name, node as HTMLInputElement))}
    />
  )

  return () => {
    let { fields, counter } = handle.props
    return (
      <div class={handle.props.bare ? 'fill-strip-rest' : 'fill-strip'}>
        {!handle.props.bare && <strong>Fill the ticked rows</strong>}
        {fields.map((field) => (
          <label key={field.name}>
            {field.label} {box(field)}
          </label>
        ))}
        <label>
          {counter.label} {box(counter)}
        </label>
        <button type="button" mix={on('click', (event) => fill(event.currentTarget as HTMLButtonElement))}>
          Fill
        </button>
      </div>
    )
  }
})
