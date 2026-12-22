import * as os from 'node:os'
import type { Database } from 'remix/data-table'

import { BRIDGE_LEVEL, BRIDGE_OLDEST } from '../ui/public/bridge.ts'
import type { ServerBridge } from '../ui/public/bridge.ts'
import { settings } from './tables.ts'
import { ulid } from './ulid.ts'

// Who this server is, for apps that find it on the network (GET /api/server and the mDNS announcement).

// The release this is (Containerfile); 'dev' for the development version.
export const APP_VERSION = process.env.TMS_VERSION || 'dev'

const ID = 'server_id'
const NAME = 'server_name'

export interface ServerInfo {
  app: 'tms'
  // Stays the same for this server's database, so an app can find it again after its address changes.
  id: string
  name: string
  version: string
  // The bridge level. Servers from before levels leave it out: level 1.
  bridge: ServerBridge
}

// The server's bridge level. TMS_BRIDGE_LEVEL and TMS_BRIDGE_OLDEST pretend otherwise, for trying
// the apps' messages on a test server.
export function serverBridge(): ServerBridge {
  let pretend = (name: string) => {
    let value = Number(process.env[name])
    return Number.isInteger(value) && value >= 1 ? value : null
  }
  let level = pretend('TMS_BRIDGE_LEVEL') ?? BRIDGE_LEVEL
  return { level, oldest: Math.min(pretend('TMS_BRIDGE_OLDEST') ?? BRIDGE_OLDEST, level) }
}

export async function loadServerInfo(db: Database): Promise<ServerInfo> {
  let id = (await db.find(settings, ID))?.value
  if (!id) {
    id = ulid().toLowerCase()
    await db.query(settings).upsert({ key: ID, value: id })
  }
  let name = (await db.find(settings, NAME))?.value || os.hostname()
  return { app: 'tms', id, name, version: APP_VERSION, bridge: serverBridge() }
}
