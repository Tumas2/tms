import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'

import { clientBridge, compareBridge } from './bridge.ts'
import type { BridgeResult, ServerBridge } from './bridge.ts'

// Tells the phone app or the TV box when it and this server don't fit: a full page
// when it can't work, a banner when the app only lacks the newest things. In a plain browser nothing
// shows: the pages and the server always match there.

const APP_DOWNLOAD = 'https://github.com/Tumas2/tms/releases/download/app-latest/tms.apk'
const DISMISSED_KEY = 'tms-bridge-dismissed'

interface Client {
  kind: 'app' | 'box'
  result: BridgeResult
  chooseServer: string | null
}

function readClient(server: ServerBridge): Client | null {
  let app = (window as { tmsApp?: { bridge?: unknown; chooseServer?: string; box?: { bridge?: unknown } } }).tmsApp
  if (!app) return null
  let kind: Client['kind'] = app.box ? 'box' : 'app'
  let result = compareBridge(server, clientBridge(kind === 'box' ? app.box?.bridge : app.bridge))
  return { kind, result, chooseServer: app.chooseServer ?? null }
}

function dismissed(level: number): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === String(level)
  } catch {
    return false
  }
}

export const BridgeNotice = clientEntry(import.meta.url, function BridgeNotice(handle: Handle<{ server: ServerBridge; manageUpdates: string }>) {
  let client: Client | null = null
  let hidden = false
  if (typeof window !== 'undefined') {
    setTimeout(() => {
      client = readClient(handle.props.server)
      hidden = dismissed(handle.props.server.level)
      if (client && client.result !== 'ok') handle.update()
    }, 0)
  }

  return () => {
    if (!client || client.result === 'ok') return null
    let { kind, result, chooseServer } = client
    let other = chooseServer && (
      <a href={chooseServer} class="button quiet">
        Choose another server
      </a>
    )

    if (result === 'missing') {
      if (hidden) return null
      return (
        <div class="bridge-banner notice" role="status">
          <span>
            {kind === 'app' ? (
              <>
                There's a newer TMS app with things this one can't do yet. <a href={APP_DOWNLOAD}>Get the newest app</a>
              </>
            ) : (
              "There's an update for the TV box, with things this one can't do yet."
            )}
          </span>
          <button
            type="button"
            class="link-button"
            mix={[
              on('click', () => {
                try {
                  localStorage.setItem(DISMISSED_KEY, String(handle.props.server.level))
                } catch {}
                hidden = true
                handle.update()
              }),
            ]}
          >
            Not now
          </button>
        </div>
      )
    }

    return (
      <div class="bridge-block" role="alertdialog" aria-labelledby="bridge-title">
        <div class="bridge-card">
          {result === 'update-client' ? (
            kind === 'app' ? (
              <>
                <h1 id="bridge-title">Update the TMS app</h1>
                <p>This app is too old for this TMS. Get the newest app to keep using it. Your downloads stay on the phone.</p>
                <a href={APP_DOWNLOAD} class="button primary big" autofocus>
                  Get the newest app
                </a>
                {other}
              </>
            ) : (
              <>
                <h1 id="bridge-title">Update the TV box</h1>
                <p>The TV box's software is too old for this TMS. Update the box to keep using it.</p>
              </>
            )
          ) : (
            <>
              <h1 id="bridge-title">Update TMS</h1>
              <p>
                This {kind === 'app' ? 'app' : 'TV box'} is newer than TMS on this server. Update TMS to keep using it: on a computer, open
                Manage › Updates and press Update now.
              </p>
              <a href={handle.props.manageUpdates} class="button primary big" autofocus>
                Manage › Updates
              </a>
              {other}
            </>
          )}
        </div>
      </div>
    )
  }
})
