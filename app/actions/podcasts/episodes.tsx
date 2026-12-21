import * as path from 'node:path'
import { openLazyFile } from 'remix/fs'
import { redirect } from 'remix/response/redirect'
import { createFileResponse } from 'remix/response/file'
import { createController } from 'remix/router'

import { safeReturnTo } from '../../data/items.ts'
import { podcastInfo, progress } from '../../data/tables.ts'
import { removeFromUpNext } from '../../data/up-next.ts'
import { deleteDownload, podcastsDir, queueDownloads } from '../../media/podcasts.ts'
import { routes } from '../../routes.ts'

const TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
}

function back(context: { formData: FormData; request: Request }): string {
  return safeReturnTo(context.formData.get('return_to'), routes.podcasts.href())
}

export default createController(routes.episodes, {
  actions: {
    async download(context) {
      await queueDownloads(context.db, [context.params.itemId])
      return redirect(back(context), 303)
    },

    async deleteDownload(context) {
      await deleteDownload(context.db, context.params.itemId)
      return redirect(back(context), 303)
    },

    // Marking an episode listened (heard elsewhere), or not. Back where it was, with
    // marked=<id> so a list that hides listened episodes keeps this one until it's opened again (Undo).
    async listened(context) {
      let user = context.user
      let itemId = context.params.itemId
      let to = back(context)
      if (!user || !(await context.db.find(podcastInfo, itemId))) return redirect(to, 303)
      let yes = context.formData.get('listened') === 'yes'
      let current = await context.db.find(progress, { user_id: user.id, item_id: itemId })
      await context.db.query(progress).upsert({
        user_id: user.id,
        item_id: itemId,
        position: yes ? Number(current?.position ?? 0) : 0,
        finished: yes,
        updated_at: Date.now(),
      })
      if (yes) await removeFromUpNext(context.db, user.id, itemId)
      let [path, hash] = to.split('#')
      let url = new URL(path, 'http://x')
      url.searchParams.set('marked', itemId)
      return redirect(`${url.pathname}${url.search}${hash ? `#${hash}` : ''}`, 303)
    },

    // A downloaded episode, from the podcasts folder only.
    async audio(context) {
      let info = await context.db.find(podcastInfo, context.params.itemId)
      if (info?.download_status !== 'done' || !info.download_path) return new Response('Not found', { status: 404 })
      let fullPath = path.resolve(podcastsDir, info.download_path)
      let type = TYPES[path.extname(fullPath).toLowerCase()]
      if (!fullPath.startsWith(podcastsDir + path.sep) || !type) return new Response('Not found', { status: 404 })
      try {
        let headers = new Headers(context.request.headers)
        headers.delete('if-range')
        let request = new Request(context.request.url, { method: context.request.method, headers })
        return await createFileResponse(openLazyFile(fullPath, { type }), request, {
          acceptRanges: true,
          cacheControl: 'no-store',
          etag: false,
          lastModified: false,
        })
      } catch {
        return new Response('Not found', { status: 404 })
      }
    },
  },
})
