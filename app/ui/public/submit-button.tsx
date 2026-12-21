import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'

// A submit button that shows it's working ("Saving…") until the page has updated, so it isn't
// clicked twice. Without JavaScript it's a plain submit button.
// It's never actually disabled: a disabled button's name/value isn't sent with the form,
// which would lose which button was clicked (e.g. Merge vs Import). Extra clicks are ignored instead.
export const SubmitButton = clientEntry(
  import.meta.url,
  function SubmitButton(handle: Handle<{ label: string; pending?: string; name?: string; value?: string; class?: string }>) {
    let pending = false

    handle.frame.addEventListener(
      'reloadComplete',
      () => {
        if (!pending) return
        pending = false
        handle.update()
      },
      { signal: handle.signal },
    )

    return () => {
      let { label, name, value } = handle.props
      return (
        <button
          type="submit"
          class={handle.props.class}
          name={name}
          value={value}
          aria-disabled={pending ? 'true' : undefined}
          mix={on('click', (event) => {
            if (pending) {
              event.preventDefault()
              return
            }
            let button = event.currentTarget as HTMLButtonElement
            // Only once the browser accepts the form (required fields filled in).
            button.form?.addEventListener(
              'submit',
              (submit) => {
                if ((submit as SubmitEvent).submitter !== button) return
                pending = true
                handle.update()
              },
              { once: true },
            )
          })}
        >
          {pending ? (handle.props.pending ?? 'Working…') : label}
        </button>
      )
    }
  },
)
