import { createController } from 'remix/router'

import { assets } from '../assets.ts'
import { loadServerInfo } from '../data/server-info.ts'
import { remoteKeys, resetRemoteKeys, saveRemoteKeys, tidyButtons, validKind } from '../data/remote-keys.ts'
import { loadLiveStatus } from '../data/status.ts'
import { askUpdate, previewUpdate } from '../media/updates.ts'
import { deviceNameFor, report, takePendingPause, tidyReport } from '../media/now-playing.ts'
import { isDeviceId } from '../data/devices.ts'
import { users } from '../data/tables.ts'
import { routes } from '../routes.ts'
import { TV_KEY } from '../ui/public/tv-boot.ts'
import { boxPage } from './box.tsx'
import { browsePages } from './browse-pages.tsx'
import { offlineFiles, podcastArt, profilesAction } from './offline.tsx'

export default createController(routes, {
  actions: {
    async assets(context) {
      return (await assets.fetch(context.request)) ?? new Response('Not Found', { status: 404 })
    },
    async status(context) {
      return Response.json(await loadLiveStatus(context.db), { headers: { 'Cache-Control': 'no-store' } })
    },
    async serverInfo(context) {
      // Any origin: the app's own start page asks before it knows the server.
      return Response.json(await loadServerInfo(context.db), { headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } })
    },
    async nowPlaying(context) {
      let body = (await context.request.json().catch(() => null)) as Record<string, unknown> | null
      let user = context.user ?? (await context.db.find(users, String(body?.user ?? '')).catch(() => null))
      let deviceId = body?.device
      if (!user || !isDeviceId(deviceId)) return new Response('Who?', { status: 400 })
      let name = typeof body?.deviceName === 'string' && body.deviceName ? body.deviceName.slice(0, 80) : await deviceNameFor(context.db, deviceId, context.request.headers.get('User-Agent') ?? '')
      report(user.id, deviceId, name, body?.entry ? tidyReport(body.entry) : null)
      return Response.json({ pause: takePendingPause(user.id, deviceId) }, { headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } })
    },
    async remoteKeys(context) {
      return Response.json(await remoteKeys(context.db), { headers: { 'Cache-Control': 'no-store' } })
    },
    async remoteKeysSave(context) {
      if (!context.user) return new Response('Who?', { status: 401 })
      let body = (await context.request.json().catch(() => null)) as Record<string, unknown> | null
      if (!validKind(body?.kind)) return new Response('Which remote?', { status: 400 })
      let all = body.reset
        ? await resetRemoteKeys(context.db, body.kind)
        : await saveRemoteKeys(context.db, body.kind, String(body.name ?? ''), tidyButtons(body.buttons))
      return Response.json(all, { headers: { 'Cache-Control': 'no-store' } })
    },
    tv() {
      let html = `<!doctype html><meta charset="utf-8"><title>TMS</title><script>try{localStorage.setItem(${JSON.stringify(TV_KEY)},'on')}catch(e){}location.replace('/')</script>`
      return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
    },
    async updateStatus(context) {
      return Response.json(await previewUpdate(context.db), { headers: { 'Cache-Control': 'no-store' } })
    },
    async updateCheck(context) {
      return Response.json(await askUpdate(context.db), { headers: { 'Cache-Control': 'no-store' } })
    },
    box: boxPage,
    ...browsePages,
    offlineFiles,
    podcastArt,
    profiles: profilesAction,
  },
})
