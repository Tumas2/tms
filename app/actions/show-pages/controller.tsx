import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { progress } from '../../data/tables.ts'
import { enqueue } from '../../media/queue.ts'
import { routes } from '../../routes.ts'
import { loadShow } from './data.ts'
import { showPage } from './page.tsx'

export default createController(routes.showPages, {
  actions: {
    show: showPage,

    // Queues every episode that isn't processed yet (normal priority, in order).
    async convert(context) {
      let data = await loadShow(context.db, context.params.showId, context.user)
      if (!data) return new Response('Show not found', { status: 404 })
      await enqueue(context.db, data.unprocessedFileIds, 0)
      return redirect(routes.showPages.show.href({ showId: data.show.id }), 303)
    },

    // Already watched elsewhere: one episode, or a whole season, marked watched
    // (as if played to the end) or not (back to not started). For the active user.
    async watched(context) {
      let data = await loadShow(context.db, context.params.showId, context.user)
      if (!data) return new Response('Show not found', { status: 404 })
      let item = context.formData.get('item')
      let season = context.formData.get('season')
      let back = `${routes.showPages.show.href({ showId: data.show.id })}${season !== null ? `?season=${season}` : ''}`
      let user = context.user
      if (!user) return redirect(back, 303)
      let yes = context.formData.get('watched') === 'yes'
      let targets = item !== null ? data.episodes.filter((e) => e.item.id === item) : data.episodes.filter((e) => String(e.season) === season)
      let now = Date.now()
      for (let episode of targets) {
        await context.db.query(progress).upsert({
          user_id: user.id,
          item_id: episode.item.id,
          position: yes ? (episode.duration ?? Number(episode.watched?.position ?? 0)) : 0,
          finished: yes,
          updated_at: now,
        })
      }
      if (item !== null) {
        let episode = targets[0]
        if (episode) back = `${routes.showPages.show.href({ showId: data.show.id })}?season=${episode.season}`
      }
      return redirect(back, 303)
    },
  },
})
