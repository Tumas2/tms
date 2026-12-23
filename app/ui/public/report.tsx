import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'

import { clientKind, errorText, tmsApp } from './client.ts'

// "Something's wrong?" (app/actions/reports.tsx): pick what it's about, maybe write something, send. Made for a remote: two
// presses are enough. Then the report's code, big, to pass on.

interface ReportingApp {
  version?: string
  device?: { id?: string }
  // The app's own log (newer apps).
  log?: () => Promise<string>
}

type State = 'making' | 'waiting' | 'refused' | 'later' | 'sent' | 'failed'

export const ReportForm = clientEntry(import.meta.url, function ReportForm(handle: Handle<{ kinds: { value: string; label: string }[]; url: string; stateUrl: string; code?: string }>) {
  let kind: string | null = null
  let note = ''
  let busy = false
  let failed: string | null = null
  // Given when the report is made already (Send a report now in Manage).
  let code: string | null = handle.props.code ?? null
  let state: State = 'making'

  async function send() {
    if (!kind || busy) return
    busy = true
    failed = null
    handle.update()
    try {
      let app = tmsApp<ReportingApp>()
      let appLog = await Promise.race([app?.log?.().catch(() => ''), new Promise<string>((resolve) => setTimeout(() => resolve(''), 5000))])
      let response = await fetch(handle.props.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, note, appLog: appLog ?? '', app: `${clientKind()} ${app?.version ?? ''}`.trim(), device: app?.device?.id ?? null, from: document.referrer }),
      })
      let answer = (await response.json()) as { code?: string; error?: string }
      if (!answer.code) throw new Error(answer.error)
      code = answer.code
      state = 'making'
      void follow()
    } catch (error) {
      failed = errorText(error, 'The report couldn’t be made. Try again.')
    }
    busy = false
    handle.update()
  }

  // Until it's sent, for two minutes: after that it goes by itself anyway.
  async function follow() {
    for (let i = 0; i < 60 && code; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2000))
      try {
        let answer = (await (await fetch(handle.props.stateUrl.replace('CODE', code))).json()) as { state?: State }
        if (answer.state && answer.state !== state) {
          state = answer.state
          handle.update()
        }
      } catch {
        // Asked again.
      }
      if (state === 'sent' || state === 'failed' || state === 'refused' || state === 'later') return
    }
  }

  if (code && typeof window !== 'undefined') setTimeout(() => void follow(), 0)

  return () => {
    if (code) {
      return (
        <section class="box-section" role="status">
          <h2>
            {state === 'sent' ? 'Sent!' : state === 'failed' ? 'That didn’t work' : state === 'making' ? 'Sending…' : 'It will be sent soon'}
          </h2>
          {state === 'failed' ? (
            <p>The report couldn’t be made. Go back and try again.</p>
          ) : (
            <>
              <p>
                Your code is <strong style="font-size: 32px; letter-spacing: 3px">{code}</strong>
              </p>
              <p class="muted">
                {state === 'waiting'
                  ? 'The internet doesn’t seem to work right now. TMS sends the report by itself when it does; you don’t need to do anything.'
                  : state === 'refused'
                    ? 'This TMS isn’t on the list for sending reports yet. It’s sent by itself once it is.'
                    : state === 'later'
                      ? 'TMS has sent many reports today. This one goes by itself later.'
                      : 'Tell the person who helps you with TMS this code.'}
              </p>
            </>
          )}
        </section>
      )
    }
    return (
      <section class="box-section">
        <h2>What is it about?</h2>
        <div class="choice-row" role="radiogroup" aria-label="What is it about?">
          {handle.props.kinds.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={kind === option.value ? 'true' : 'false'}
              class={kind === option.value ? 'primary' : undefined}
              mix={on('click', () => {
                kind = option.value
                handle.update()
              })}
            >
              {option.label}
            </button>
          ))}
        </div>
        {/* Not in the TV view: typing with a remote is no fun, and nobody needs to. */}
        <p class="report-note">
          <label>
            What happened? You can leave this empty.
            <textarea
              rows={3}
              maxLength={2000}
              style="display: block; width: 100%; max-width: 560px; margin-top: 6px"
              mix={on('input', (event) => {
                note = (event.currentTarget as HTMLTextAreaElement).value
              })}
            />
          </label>
        </p>
        <button type="button" class="primary" disabled={!kind || busy} mix={on('click', () => void send())}>
          {busy ? 'Sending…' : 'Send'}
        </button>
        {failed && <p class="error">{failed}</p>}
      </section>
    )
  }
})
