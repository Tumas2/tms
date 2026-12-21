import { clientEntry, on, ref } from 'remix/component'
import type { Handle } from 'remix/component'

import { errorText } from './client.ts'
import { REMOTE_ACTIONS, actionLabel, boxKeys, buttonLabel, syncRemoteKeys } from './remote-keys.ts'
import type { BoxKeysState, RemoteAction, RemoteKeys } from './remote-keys.ts'

// "Remote buttons" on This box: the remotes plugged in, what their buttons are set to, and changing
// one: the page asks for the button (every button then only reports itself, so even Power is safe to press), then
// what it should do. Saved in TMS per kind of remote, so every box with that remote does the same.

// How long the page waits for a button.
const LEARN_FOR = 20_000

export const BoxRemotePanel = clientEntry(import.meta.url, function BoxRemotePanel(handle: Handle) {
  let mounted = false
  let state: BoxKeysState | null = null
  let all: Record<string, RemoteKeys> = {}
  let failed: string | null = null
  // Asking for a button: when it started; then the button pressed, waiting for its action.
  let learningSince = 0
  let picked: { kind: string; name: string; button: string } | null = null
  let saving = false
  let timer: ReturnType<typeof setTimeout> | null = null

  async function load() {
    let keys = boxKeys()
    if (!keys) return
    try {
      ;[state, all] = await Promise.all([keys.state(), syncRemoteKeys().then((a) => a ?? {})])
      failed = null
    } catch (error) {
      failed = errorText(error)
    }
    handle.update()
  }

  async function stopLearning() {
    if (timer) clearTimeout(timer)
    timer = null
    learningSince = 0
    await boxKeys()?.learn(false).catch(() => {})
  }

  async function startLearning() {
    let keys = boxKeys()
    if (!keys) return
    picked = null
    failed = null
    learningSince = Date.now()
    handle.update()
    try {
      await keys.learn(true)
    } catch (error) {
      learningSince = 0
      failed = errorText(error)
      handle.update()
      return
    }
    let poll = async () => {
      if (!learningSince) return
      let now = await keys.state().catch(() => null)
      if (now?.last && now.last.at >= learningSince) {
        picked = { kind: now.last.kind, name: now.last.name, button: now.last.button }
        state = now
        await stopLearning()
        handle.update()
        // The remote moves on from the first choice.
        setTimeout(() => document.querySelector<HTMLButtonElement>('.remote-choices button')?.focus(), 0)
        return
      }
      if (Date.now() - learningSince > LEARN_FOR) {
        await stopLearning()
        handle.update()
        return
      }
      timer = setTimeout(() => void poll(), 300)
    }
    void poll()
  }

  async function save(kind: string, name: string, buttons: Record<string, RemoteAction>, reset = false) {
    saving = true
    handle.update()
    try {
      let response = await fetch('/api/remote-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reset ? { kind, reset: true } : { kind, name, buttons }),
      })
      if (!response.ok) throw new Error(await response.text())
      all = (await response.json()) as Record<string, RemoteKeys>
      await syncRemoteKeys(all)
      state = (await boxKeys()?.state().catch(() => null)) ?? state
      picked = null
      failed = null
    } catch (error) {
      failed = errorText(error, 'Couldn’t save it')
    }
    saving = false
    handle.update()
  }

  function choose(action: RemoteAction | null) {
    if (!picked) return
    let { kind, name, button } = picked
    let buttons = { ...(all[kind]?.buttons ?? {}) }
    if (action) buttons[button] = action
    else delete buttons[button]
    void save(kind, all[kind]?.name ?? name, buttons)
  }

  return () => {
    if (!mounted)
      return (
        <div
          mix={ref(() => {
            mounted = true
            void load()
          })}
        />
      )
    if (!boxKeys() || (!state && !failed)) return null
    let remotes = state?.devices ?? []
    return (
      <section class="box-section">
        <h2>Remote buttons</h2>
        <p class="muted">
          What the buttons on a remote do. Set for each kind of remote, so every box with the same remote works the same.
          Buttons not changed here work as they are.
        </p>
        {failed && <p class="error">{failed}</p>}
        {state && !state.running && <p class="error">The remote buttons service isn’t running on this box (tms-keys).</p>}

        {learningSince ? (
          <div class="form-card setting-card" role="status">
            <span class="row-main">
              <strong>Press the button you want to change</strong>
              <span class="muted">On the remote, now. Any button is safe to press, even Power. Stops by itself in 20 seconds.</span>
            </span>
          </div>
        ) : picked ? (
          <div class="form-card setting-card">
            <span class="row-main">
              <strong>
                {buttonLabel(picked.button)} on {all[picked.kind]?.name ?? picked.name}
              </strong>
              <span class="muted">
                Now: {all[picked.kind]?.buttons[picked.button] ? actionLabel(all[picked.kind]!.buttons[picked.button]!) : 'as it is'}. What should it do?
              </span>
            </span>
            <div class="choice-row remote-choices" role="radiogroup" aria-label="What the button does">
              {REMOTE_ACTIONS.map((action) => {
                let current = all[picked!.kind]?.buttons[picked!.button] === action.value
                return (
                  <button
                    key={action.value}
                    type="button"
                    role="radio"
                    aria-checked={current ? 'true' : 'false'}
                    class={current ? 'primary' : undefined}
                    disabled={saving}
                    mix={on('click', () => choose(action.value))}
                  >
                    {action.label}
                  </button>
                )
              })}
              <button type="button" disabled={saving} mix={on('click', () => choose(null))}>
                As it is
              </button>
              <button
                type="button"
                class="button quiet"
                disabled={saving}
                mix={on('click', () => {
                  picked = null
                  handle.update()
                })}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <p class="actions">
            <button type="button" disabled={!state?.running} mix={on('click', () => void startLearning())}>
              Change a button
            </button>
          </p>
        )}

        {remotes.length === 0 ? (
          <p class="muted">No remote plugged in.</p>
        ) : (
          remotes.map((remote) => {
            let set = all[remote.kind]
            let buttons = Object.entries(set?.buttons ?? {})
            return (
              <div class="remote-kind" key={remote.kind}>
                <h3>{set?.name ?? remote.name}</h3>
                {buttons.length === 0 ? (
                  <p class="muted">All buttons as they are.</p>
                ) : (
                  <ul class="remote-buttons">
                    {buttons.map(([button, action]) => (
                      <li key={button}>
                        <strong>{buttonLabel(button)}</strong>: {actionLabel(action)}
                      </li>
                    ))}
                  </ul>
                )}
                {set && (
                  <p class="actions">
                    <button type="button" class="button quiet" disabled={saving} mix={on('click', () => void save(remote.kind, set!.name, {}, true))}>
                      Reset this remote
                    </button>
                  </p>
                )}
              </div>
            )
          })
        )}
      </section>
    )
  }
})
