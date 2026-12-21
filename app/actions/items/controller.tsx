import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { loadItem, safeReturnTo } from '../../data/items.ts'
import { enqueue } from '../../media/queue.ts'
import { routes } from '../../routes.ts'
import { itemPage } from './page.tsx'

export default createController(routes.items, {
  actions: {
    show: itemPage,

    // "Convert now": puts the item's files first in the queue.
    async convert(context) {
      let data = await loadItem(context.db, context.params.itemId)
      if (!data) return new Response('Item not found', { status: 404 })
      await enqueue(context.db, data.files.map((file) => file.id), 1)
      let fallback = routes.items.show.href({ itemId: data.item.id })
      return redirect(safeReturnTo(context.formData.get('return_to'), fallback), 303)
    },
  },
})
