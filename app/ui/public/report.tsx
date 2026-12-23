import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'

import { clientKind, errorText, tmsApp } from './client.ts'

// "Send a report now" (Manage › Reports, app/actions/reports.tsx): one press, then the report's code, big, to pass on.

interface ReportingApp {
  version?: string
  device?: { id?: string }
  // The app's own log (newer apps).
  log?: () => Promise<string>
}

type State = 'making' | 'waiting' | 'refused' | 'later' | 'sent' | 'failed'

const TITLES: Record<State, string> = {
  making: 'Sending…',
  waiting: 'It will be sent soon',
  refused: 'It will be sent soon',
  later: 'It will be sent soon',
  sent: 'Sent!',
  failed: 'That didn’t work',
}

const TEXTS: Record<State, string> = {
  making: 'This takes a few seconds.',
  waiting: 'The internet doesn’t seem to work right now. TMS sends the report by itself when it does; you don’t need to do anything.',
  refused: 'This TMS isn’t on the list for sending reports yet. It’s sent by itself once it is.',
  later: 'TMS has sent many reports today. This one goes by itself later.',
  sent: 'Tell the person who looks after TMS this code.',
  failed: 'The report couldn’t be made. Try again.',
}

export const SendReport = clientEntry(import.meta.url, function SendReport(handle: Handle<{ url: string; stateUrl: string }>) {
  let busy = false
  let failed: string | null = null
  let code: string | null = null
  let state: State = 'making'

  async function send() {
    if (busy) return
    busy = true
    failed = null
    code = null
    handle.update()
    try {
      let app = tmsApp<ReportingApp>()
      let appLog = await Promise.race([app?.log?.().catch(() => ''), new Promise<string>((resolve) => setTimeout(() => resolve(''), 5000))])
      let response = await fetch(handle.props.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appLog: appLog ?? '', app: `${clientKind()} ${app?.version ?? ''}`.trim(), device: app?.device?.id ?? null }),
      })
      let answer = (await response.json()) as { code?: string; error?: string }
      if (!answer.code) throw new Error(answer.error)
      code = answer.code
      state = 'making'
      void follow(answer.code)
    } catch (error) {
      failed = errorText(error, TEXTS.failed)
    }
    busy = false
    handle.update()
  }

  // Until it's sent, for two minutes: after that it goes by itself anyway.
  async function follow(mine: string) {
    for (let i = 0; i < 80 && code === mine && !handle.signal.aborted; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      try {
        let answer = (await (await fetch(handle.props.stateUrl.replace('CODE', mine))).json()) as { state?: State }
        if (code === mine && answer.state && answer.state !== state) {
          state = answer.state
          handle.update()
        }
      } catch {
        // Asked again.
      }
      if (state !== 'making' && state !== 'waiting') return
    }
  }

  return () => (
    <section style="margin: 20px 0">
      <button type="button" class="primary" disabled={busy || (code !== null && state === 'making')} mix={on('click', () => void send())}>
        {busy || (code !== null && state === 'making') ? 'Sending…' : 'Send a report now'}
      </button>
      {failed && <p class="error">{failed}</p>}
      {code && (
        <div role="status" style="margin-top: 16px">
          <h2 style="margin: 0">{TITLES[state]}</h2>
          {state !== 'failed' && (
            <p style="margin: 6px 0">
              Your code is <strong style="font-size: 32px; letter-spacing: 3px">{code}</strong>
            </p>
          )}
          <p class="muted" style="margin: 0">
            {TEXTS[state]}
          </p>
        </div>
      )}
    </section>
  )
})
