import type { Handle } from 'remix/component'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { sections } from '../../data/browse.ts'
import { linkLabel, listLinks, parseLinkUrl, saveLinks } from '../../data/links.ts'
import type { LinkInput } from '../../data/links.ts'
import { collections } from '../../data/tables.ts'
import type { Collection, CollectionLink, Image } from '../../data/tables.ts'
import { listImages } from '../../data/images.ts'
import { saveImageChanges } from '../../media/images.ts'
import { routes } from '../../routes.ts'
import { ImageFields } from '../../ui/images.tsx'
import { SubmitButton } from '../../ui/public/submit-button.tsx'
import { Document } from '../document.tsx'

// Empty rows for new links under the saved ones.
const NEW_ROWS = 2

interface LinkRow {
  label: string
  url: string
  remove: boolean
  saved: boolean
}

function ChannelEditPage(handle: Handle<{ channel: Collection; images: Image[]; links: LinkRow[]; errors?: string[]; form?: FormData }>) {
  return () => {
    let { channel, images, links, errors = [], form } = handle.props
    let typed = (name: string, stored: string) => {
      let value = form?.get(name)
      return typeof value === 'string' ? value : stored
    }
    let channelHref = routes.youtubePages.channel.href({ channelId: channel.id })
    let editHref = routes.youtubePages.edit.index.href({ channelId: channel.id })

    return (
      <Document title={`Edit ${channel.title}`} nav="youtube" crumbs={[sections.youtube, { label: channel.title, href: channelHref }, { label: 'Edit' }]}>
        <div class="page-head">
          <div>
            <span class="eyebrow">Edit channel</span>
            <h1>{channel.title}</h1>
          </div>
        </div>
        {errors.length > 0 && (
          <ul class="error notice">
            {errors.map((error) => (
              <li>{error}</li>
            ))}
          </ul>
        )}
        <form method="post" action={editHref} enctype="multipart/form-data">
          <section class="form-card">
            <h2>Details</h2>
            <p>
              <label class="field">
                Name
                <input name="title" size={60} defaultValue={typed('title', channel.title)} required />
              </label>
            </p>
            <p class="muted">New files are put in a channel by name (from their folder). After a rename, use the new name in Manage › New files, or a second channel is made.</p>
            <p>
              <label class="field">
                Description
                <textarea name="description" rows={5} cols={80} defaultValue={typed('description', channel.description ?? '')}></textarea>
              </label>
            </p>
          </section>

          <section class="form-card">
            <h2>Links</h2>
            <p class="muted">For example the channel on YouTube, Patreon or a website. The name is optional: well-known sites are named for you.</p>
            <div class="link-rows">
              {links.flatMap((link, i) => [
                <label key={`label-${i}`} class="field">
                  Name
                  <input name="link_label" defaultValue={link.label} placeholder="Optional" />
                </label>,
                <label key={`url-${i}`} class="field">
                  Address
                  <input name="link_url" defaultValue={link.url} placeholder="youtube.com/@channel" inputMode="url" />
                </label>,
                link.saved ? (
                  <label key={`remove-${i}`} class="link-remove">
                    <input type="checkbox" name="link_remove" value={String(i)} checked={link.remove} />
                    Remove
                  </label>
                ) : (
                  <span key={`remove-${i}`} />
                ),
              ])}
            </div>
            <p class="muted">Need more rows? Save, and new empty rows appear.</p>
          </section>

          <ImageFields
            images={images}
            form={form}
            kinds={['cover']}
            names={{ cover: 'Channel picture' }}
            note="A square picture, shown round. Saved with Save changes. Max 25 MB."
            roundCover
          />

          <div class="sticky-bar">
            <a href={channelHref} class="button quiet">
              Cancel
            </a>
            <SubmitButton label="Save changes" pending="Saving…" class="primary" />
          </div>
        </form>

      </Document>
    )
  }
}

function savedRows(links: CollectionLink[]): LinkRow[] {
  return [
    ...links.map((link) => ({ label: link.label ?? '', url: link.url, remove: false, saved: true })),
    ...Array.from({ length: NEW_ROWS }, () => ({ label: '', url: '', remove: false, saved: false })),
  ]
}

async function loadChannel(db: Parameters<typeof listLinks>[0], id: string) {
  let channel = await db.find(collections, id)
  return channel && channel.type === 'channel' ? channel : null
}

export default createController(routes.youtubePages.edit, {
  actions: {
    async index(context) {
      let channel = await loadChannel(context.db, context.params.channelId)
      if (!channel) return new Response('Channel not found', { status: 404 })
      let [images, links] = await Promise.all([listImages(context.db, { collectionId: channel.id }), listLinks(context.db, channel.id)])
      return context.render(<ChannelEditPage channel={channel} images={images} links={savedRows(links)} />)
    },

    async action(context) {
      let channel = await loadChannel(context.db, context.params.channelId)
      if (!channel) return new Response('Channel not found', { status: 404 })
      let form = context.formData
      let title = String(form.get('title') ?? '').trim()
      let description = String(form.get('description') ?? '').trim()
      let saved = await listLinks(context.db, channel.id)

      // The rows as sent: saved links first (same order), then the new ones.
      let labels = form.getAll('link_label').map(String)
      let urls = form.getAll('link_url').map(String)
      let removed = new Set(form.getAll('link_remove').map(String))
      let rows: LinkRow[] = urls.map((url, i) => ({ label: labels[i] ?? '', url, remove: removed.has(String(i)), saved: i < saved.length }))

      let errors: string[] = []
      if (!title) errors.push('Enter a name.')
      let keep: LinkInput[] = []
      for (let row of rows) {
        if (row.remove) continue
        let label = row.label.trim()
        if (!row.url.trim()) {
          if (row.saved) errors.push(`The link "${label || linkLabel({ label: null, url: saved[rows.indexOf(row)].url })}" has no address. Enter one, or tick Remove.`)
          else if (label) errors.push(`"${label}" has no address.`)
          continue
        }
        let url = parseLinkUrl(row.url)
        if (!url) errors.push(`"${row.url.trim()}" isn't a web address.`)
        else keep.push({ label, url })
      }

      if (errors.length === 0) errors = await saveImageChanges(context.db, { collectionId: channel.id }, form)

      if (errors.length > 0) {
        let images = await listImages(context.db, { collectionId: channel.id })
        return context.render(<ChannelEditPage channel={channel} images={images} links={rows} errors={errors} form={form} />, { status: 400 })
      }

      await context.db.update(collections, channel.id, { title, description: description || null })
      await saveLinks(context.db, channel.id, keep)
      return redirect(channelHref(channel.id), 303)
    },
  },
})

function channelHref(channelId: string) {
  return routes.youtubePages.channel.href({ channelId })
}
