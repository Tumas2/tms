import type { Database } from 'remix/data-table'

import { REMOTE_ACTIONS } from '../ui/public/remote-keys.ts'
import type { RemoteAction, RemoteKeys } from '../ui/public/remote-keys.ts'
import { settings } from './tables.ts'

// Remote buttons on the TV box: what a button does, per kind of remote, so every
// box with the same remote does the same (remotes differ,
// so nothing is changed for remotes nobody set). The box's service (box/tms-keys.py) does the work; the box keeps
// a copy, so the buttons work before TMS is reached. A kind is "<bus>:<vendor>:<product>" ("usb:1915:1025"), a
// button the name Linux gives it ("KEY_POWER", "BTN_RIGHT").

// Ready-made, for known remotes. The "XING WEI 2.4G" air mouse: Power would turn the box off,
// and the house/back button is a right click.
export const REMOTE_PRESETS: Record<string, RemoteKeys> = {
  'usb:1915:1025': { name: 'XING WEI 2.4G remote', buttons: { KEY_POWER: 'tv-power', BTN_RIGHT: 'back' } },
}

const KEY = 'remote_keys'
const ACTIONS = new Set<string>(REMOTE_ACTIONS.map((a) => a.value))

export function validKind(kind: unknown): kind is string {
  return typeof kind === 'string' && /^[a-z0-9]{1,12}:[0-9a-f]{4}:[0-9a-f]{4}$/.test(kind)
}

export function tidyButtons(value: unknown): Record<string, RemoteAction> {
  let buttons: Record<string, RemoteAction> = {}
  if (!value || typeof value !== 'object') return buttons
  for (let [button, action] of Object.entries(value)) {
    if (/^(KEY|BTN)_[A-Z0-9_]{1,30}$|^\d{1,4}$/.test(button) && ACTIONS.has(String(action))) buttons[button] = action as RemoteAction
  }
  return buttons
}

async function saved(db: Database): Promise<Record<string, RemoteKeys>> {
  try {
    let value = JSON.parse((await db.find(settings, KEY))?.value ?? '{}')
    return value && typeof value === 'object' ? value : {}
  } catch {
    return {}
  }
}

// Every kind of remote with settings: the saved ones over the ready-made ones.
export async function remoteKeys(db: Database): Promise<Record<string, RemoteKeys>> {
  return { ...REMOTE_PRESETS, ...(await saved(db)) }
}

// Saves one kind's buttons (all of them); none left: back to the ready-made ones, if it has some.
export async function saveRemoteKeys(db: Database, kind: string, name: string, buttons: Record<string, RemoteAction>) {
  let all = await saved(db)
  if (Object.keys(buttons).length === 0 && !REMOTE_PRESETS[kind]) delete all[kind]
  else all[kind] = { name: name.slice(0, 100) || kind, buttons }
  await db.query(settings).upsert({ key: KEY, value: JSON.stringify(all) })
  return remoteKeys(db)
}

export async function resetRemoteKeys(db: Database, kind: string) {
  let all = await saved(db)
  delete all[kind]
  await db.query(settings).upsert({ key: KEY, value: JSON.stringify(all) })
  return remoteKeys(db)
}
