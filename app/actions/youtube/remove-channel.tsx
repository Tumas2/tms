import type { Handle } from 'remix/component'
import { and, eq, inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { sections } from '../../data/browse.ts'
import { removeChannel } from '../../data/remove.ts'
import { mediaFiles } from '../../data/tables.ts'
import type { Collection, User } from '../../data/tables.ts'
import { listPlaylists } from '../../data/youtube.ts'
import { routes } from '../../routes.ts'
import { SubmitButton } from '../../ui/public/submit-button.tsx'
import { Document } from '../document.tsx'
import { channelVideoIds, loadCollection, videoRows } from './controller.tsx'

// Server only (it deletes files), so it's kept out of the channel page module, which the app's
// offline pages also use.

// --- Removing a channel: asks first; its videos and playlists go too, the original files stay ---

function RemoveChannelPage(handle: Handle<{ channel: Collection; videos: number; playlists: number; error?: string }>) {
  return () => {
    let { channel, videos, playlists, error } = handle.props
    let back = routes.youtubePages.channel.href({ channelId: channel.id })
    let what = [
      `${videos} ${videos === 1 ? 'video' : 'videos'}`,
      playlists > 0 && `${playlists} ${playlists === 1 ? 'playlist' : 'playlists'}`,
    ].filter(Boolean)
    return (
      <Document title={`Remove ${channel.title}`} nav="youtube" crumbs={[sections.youtube, { label: channel.title, href: back }, { label: 'Remove' }]}>
        <section class="dialog" aria-labelledby="remove-title">
          <h1 id="remove-title">Remove "{channel.title}" from TMS?</h1>
          {error && <p class="error">{error}</p>}
          <p>
            This removes the channel with its {what.join(' and ')}: their details, watch progress for every user, the prepared copies and
            the pictures.
          </p>
          <div class="notice">
            <strong>The original video files stay where they are.</strong>
          </div>
          <p class="muted">
            If they're still in a library folder, the next scan finds them again as new files. Delete or move the files too if you don't
            want them back.
          </p>
          <form method="post" action={routes.youtubePages.removeChannel.action.href({ channelId: channel.id })} class="actions" style="justify-content: flex-end">
            <a href={back} class="button quiet big">
              Keep it
            </a>
            <SubmitButton label="Remove from TMS" pending="Removing…" class="primary big" />
          </form>
        </section>
      </Document>
    )
  }
}

async function removeChannelPage(db: Database, user: User | null, channel: Collection, error?: string) {
  let videos = await videoRows(db, user, await channelVideoIds(db, channel.id))
  let playlists = await listPlaylists(db, channel.id)
  return <RemoveChannelPage channel={channel} videos={videos.length} playlists={playlists.length} error={error} />
}

export const removeChannelController = createController(routes.youtubePages.removeChannel, {
  actions: {
    async index(context) {
      let channel = await loadCollection(context.db, context.params.channelId, 'channel')
      if (!channel) return new Response('Channel not found', { status: 404 })
      return context.render(await removeChannelPage(context.db, context.user, channel))
    },
    async action(context) {
      let channel = await loadCollection(context.db, context.params.channelId, 'channel')
      if (!channel) return new Response('Channel not found', { status: 404 })
      let ids = await channelVideoIds(context.db, channel.id)
      let busy = ids.length ? await context.db.findOne(mediaFiles, { where: and(inList(mediaFiles.item_id, ids), eq(mediaFiles.process_status, 'processing')) }) : null
      if (busy) {
        let error = "One of its videos is being converted right now. Try again when that's done, or after it moves on in the queue."
        return context.render(await removeChannelPage(context.db, context.user, channel, error), { status: 400 })
      }
      await removeChannel(context.db, channel.id)
      return redirect(routes.youtube.href(), 303)
    },
  },
})
