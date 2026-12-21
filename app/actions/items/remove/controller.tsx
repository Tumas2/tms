import type { Handle } from 'remix/component'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { itemCrumbs } from '../../../data/browse.ts'
import { loadItem } from '../../../data/items.ts'
import type { ItemData } from '../../../data/items.ts'
import { removeItem } from '../../../data/remove.ts'
import { UserError } from '../../../media/images.ts'
import { moveToTrash } from '../../../media/trash.ts'
import type { Crumb } from '../../document.tsx'
import { Document } from '../../document.tsx'
import { routes } from '../../../routes.ts'
import { SubmitButton } from '../../../ui/public/submit-button.tsx'

function RemovePage(handle: Handle<{ data: ItemData; crumbs: Crumb[]; error?: string }>) {
  return () => {
    let { data, crumbs, error } = handle.props
    let { item, files, library } = data
    let itemHref = routes.items.show.href({ itemId: item.id })
    return (
      <Document
        title={`Remove ${item.title}`}
        crumbs={[...crumbs.slice(0, -1), { label: item.title, href: itemHref }, { label: 'Remove' }]}
      >
        <section class="dialog" aria-labelledby="remove-title">
          <h1 id="remove-title">Remove "{item.title}" from TMS?</h1>
          {error && <p class="error">{error}</p>}
          <p>This removes its title and other details, watch progress for every user, the prepared copy and its images.</p>
          <div class="notice">
            <strong>The original {files.length === 1 ? 'file' : 'files'}:</strong>
            <ul class="file-list">
              {files.map((file) => (
                <li key={file.id}>
                  {library ? `${library.root_path}/` : ''}
                  {file.relative_path}
                </li>
              ))}
            </ul>
          </div>
          <form method="post" action={routes.items.remove.action.href({ itemId: item.id })}>
            {library?.deletable && files.some((file) => file.status === 'ok') ? (
              <label class="setting-row" style="margin: 0 0 12px">
                <input type="checkbox" name="delete_originals" value="yes" />
                <span>
                  <strong>Also delete the original {files.length === 1 ? 'file' : 'files'}</strong>
                  <span class="muted">
                    {' '}
                    To the trash: deleted for good after 7 days, until then Manage › Trash can put {files.length === 1 ? 'it' : 'them'} back.
                    Unticked, {files.length === 1 ? 'it stays' : 'they stay'}, and the next scan finds {files.length === 1 ? 'it' : 'them'} again
                    as new.
                  </span>
                </span>
              </label>
            ) : (
              <p class="muted">
                {files.length === 1 ? 'It stays' : 'They stay'} in the folder, so the next scan finds {files.length === 1 ? 'it' : 'them'} again as
                new. {library && !library.deletable && 'To delete originals from TMS, allow it for the folder in Manage › Libraries.'}
              </p>
            )}
            <div class="actions" style="justify-content: flex-end">
            <a href={itemHref} class="button quiet big">
              Keep it
            </a>
            <SubmitButton label="Remove from TMS" pending="Removing…" class="primary big" />
            </div>
          </form>
        </section>
      </Document>
    )
  }
}

// Where to go afterwards: the page the item was listed on (show, channel, section).
function afterRemove(crumbs: Crumb[]): string {
  let parent = [...crumbs.slice(0, -1)].reverse().find((crumb) => crumb.href)
  return parent?.href ?? routes.home.href()
}

export default createController(routes.items.remove, {
  actions: {
    async index(context) {
      let data = await loadItem(context.db, context.params.itemId)
      if (!data) return new Response('Item not found', { status: 404 })
      return context.render(<RemovePage data={data} crumbs={await itemCrumbs(context.db, data.item)} />)
    },

    async action(context) {
      let data = await loadItem(context.db, context.params.itemId)
      if (!data) return new Response('Item not found', { status: 404 })
      let crumbs = await itemCrumbs(context.db, data.item)
      if (data.files.some((file) => file.process_status === 'processing')) {
        let error = "It's being converted right now. Try again when that's done, or after it moves on in the queue."
        return context.render(<RemovePage data={data} crumbs={crumbs} error={error} />, { status: 400 })
      }
      if (context.formData.get('delete_originals') === 'yes') {
        try {
          for (let file of data.files) if (file.status === 'ok') await moveToTrash(context.db, file, data.item.title)
        } catch (error) {
          if (!(error instanceof UserError)) throw error
          return context.render(<RemovePage data={data} crumbs={crumbs} error={`Nothing was removed. ${error.message}`} />, { status: 400 })
        }
      }
      await removeItem(context.db, data.item.id)
      return redirect(afterRemove(crumbs), 303)
    },
  },
})
