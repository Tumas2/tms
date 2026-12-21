import type { Handle, RemixNode } from 'remix/component'
import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { itemCrumbs } from '../../data/browse.ts'
import { loadItem } from '../../data/items.ts'
import { removeItem } from '../../data/remove.ts'
import { scaleAbove1080p } from '../../data/settings.ts'
import { libraries, mediaFiles, mediaItems } from '../../data/tables.ts'
import type { Library, MediaFile, MediaItem, MusicLibrary, SongTrashEntry, TrashEntry } from '../../data/tables.ts'
import { UserError } from '../../media/images.ts'
import { preparedLoss } from '../../media/process.ts'
import { listSongTrash, purgeSongTrash } from '../../media/music-trash.ts'
import { emptyTrash, listTrash, moveToTrash, TRASH_DAYS } from '../../media/trash.ts'
import { routes } from '../../routes.ts'
import { formatSize } from '../../ui/format.ts'
import { SubmitButton } from '../../ui/public/submit-button.tsx'
import { Document, ManageTabs } from '../document.tsx'
import type { Crumb } from '../document.tsx'
import { reviewHref } from './review/page.tsx'

// Deleting original files: new files you don't want (New files), the original of a prepared
// video (its page), and the trash in Manage. See app/media/trash.ts.

function when(time: number): string {
  return new Date(time).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
}

interface FileLine {
  path: string
  size: number | null
  // Why it can't be deleted, if it can't.
  blocked: string | null
}

function fileLine(file: MediaFile, library: Library | undefined): FileLine {
  return {
    path: library ? `${library.root_path}/${file.relative_path}` : file.relative_path,
    size: file.size,
    blocked: !library
      ? 'Its folder is no longer in Manage › Libraries.'
      : !library.deletable
        ? 'TMS may not delete files in this folder. Allow it in Manage › Libraries.'
        : file.status === 'missing'
          ? "It isn't in its folder any more."
          : null,
  }
}

function ConfirmPage(
  handle: Handle<{ title: string; heading: string; crumbs: Crumb[]; action: string; back: string; files: FileLine[]; hidden: Record<string, string[]>; button: string; children?: RemixNode; error?: string }>,
) {
  return () => {
    let { title, heading, crumbs, action, back, files, hidden, button, error } = handle.props
    let ok = files.filter((file) => !file.blocked)
    let total = ok.reduce((sum, file) => sum + (file.size ?? 0), 0)
    return (
      <Document title={title} nav="manage" crumbs={crumbs}>
        <section class="dialog" aria-labelledby="delete-title">
          <h1 id="delete-title">{heading}</h1>
          {error && <p class="error">{error}</p>}
          {handle.props.children}
          <ul class="file-list">
            {files.map((file) => (
              <li>
                {file.path}
                <span class="muted">
                  {' '}
                  · {formatSize(file.size)}
                  {file.blocked && <strong class="error"> · {file.blocked}</strong>}
                </span>
              </li>
            ))}
          </ul>
          {ok.length > 0 && (
            <div class="notice">
              <strong>
                {ok.length} {ok.length === 1 ? 'file' : 'files'}, {formatSize(total)}, go to the trash.
              </strong>{' '}
              {ok.length === 1 ? 'It is' : 'They are'} deleted for good after {TRASH_DAYS} days. Until then, Manage › Trash can put{' '}
              {ok.length === 1 ? 'it' : 'them'} back.
            </div>
          )}
          <form method="post" action={action} class="actions" style="justify-content: flex-end">
            {Object.entries(hidden).flatMap(([name, values]) => values.map((value) => <input type="hidden" name={name} value={value} />))}
            <a href={back} class="button quiet big">
              Keep {files.length === 1 ? 'it' : 'them'}
            </a>
            {ok.length > 0 && <SubmitButton label={button} pending="Deleting…" class="primary big" />}
          </form>
        </section>
      </Document>
    )
  }
}

// --- New files: delete the ticked ones ---

async function newFiles(db: Database, ids: string[]): Promise<{ item: MediaItem; files: MediaFile[]; libraries: Library[] }[]> {
  if (ids.length === 0) return []
  let items = (await db.findMany(mediaItems, { where: inList(mediaItems.id, ids) })).filter((item) => !item.reviewed)
  let files = items.length ? await db.findMany(mediaFiles, { where: inList(mediaFiles.item_id, items.map((i) => i.id)) }) : []
  let folders = await db.findMany(libraries)
  return items.map((item) => ({ item, files: files.filter((f) => f.item_id === item.id), libraries: folders }))
}

// The confirm page for the ticked new files.
async function newFilesPage(db: Database, ids: string[], type: string) {
  let found = await newFiles(db, ids)
  let back = type ? reviewHref(type as Library['type']) : routes.manage.review.index.href()
  let lines = found.flatMap(({ files, libraries: folders }) => files.map((file) => fileLine(file, folders.find((l) => l.id === file.library_id))))
  return (
    <ConfirmPage
      title="Delete new files"
      heading={lines.length === 0 ? 'Tick the files to delete first' : `Delete ${lines.length === 1 ? 'this file' : `these ${lines.length} files`}?`}
      crumbs={[{ label: 'Manage', href: routes.manage.index.href() }, { label: 'New files', href: back }, { label: 'Delete' }]}
      action={routes.manage.deleteFiles.action.href()}
      back={back}
      files={lines}
      hidden={{ selected: found.map(({ item }) => item.id), type: [type], confirmed: ['yes'] }}
      button="Delete"
    >
      <p>{lines.length === 1 ? "It's" : "They're"} deleted from {lines.length === 1 ? 'its' : 'their'} folder, and leave New files.</p>
    </ConfirmPage>
  )
}

export const deleteFilesController = createController(routes.manage.deleteFiles, {
  actions: {
    async index(context) {
      let params = context.url.searchParams
      return context.render(await newFilesPage(context.db, params.getAll('selected'), params.get('type') ?? ''))
    },

    // From New files ("Delete ticked…"): the confirm page. From the confirm page: delete.
    async action(context) {
      let form = context.formData
      let type = String(form.get('type') ?? '')
      let ids = form.getAll('selected').map(String)
      if (form.get('confirmed') !== 'yes') return context.render(await newFilesPage(context.db, ids, type))
      let found = await newFiles(context.db, ids)
      let moved = 0
      for (let { item, files } of found) {
        try {
          for (let file of files) await moveToTrash(context.db, file, item.title)
          moved += files.length
          await removeItem(context.db, item.id)
        } catch (error) {
          if (!(error instanceof UserError)) throw error
          // Left as it is (shown again on New files).
        }
      }
      let back = type ? reviewHref(type as Library['type']) : routes.manage.review.index.href()
      return redirect(`${back}${back.includes('?') ? '&' : '?'}deleted=${moved}`, 303)
    },
  },
})

// --- A prepared video: delete its original ---

export const deleteOriginalController = createController(routes.items.deleteOriginal, {
  actions: {
    async index(context) {
      return context.render(await originalPage(context.db, context.params.itemId))
    },

    async action(context) {
      let data = await loadItem(context.db, context.params.itemId)
      if (!data) return new Response('Item not found', { status: 404 })
      try {
        for (let file of data.files) if (file.status === 'ok') await moveToTrash(context.db, file, data.item.title)
      } catch (error) {
        if (!(error instanceof UserError)) throw error
        return context.render(await originalPage(context.db, data.item.id, error.message), { status: 400 })
      }
      return redirect(routes.items.show.href({ itemId: data.item.id }), 303)
    },
  },
})

async function originalPage(db: Database, itemId: string, error?: string) {
  let data = (await loadItem(db, itemId))!
  let folders = await db.findMany(libraries)
  let back = routes.items.show.href({ itemId })
  let crumbs = await itemCrumbs(db, data.item)
  let notPrepared = data.files.some((file) => file.process_status !== 'done')
  let scaleDown = await scaleAbove1080p(db)
  let loss = data.files.map((file) => preparedLoss(file.tracks, scaleDown, 'hevc', folders.find((f) => f.id === file.library_id)?.colours === 'sdr'))
  let video = loss.some((l) => l.video)
  let audio = loss.some((l) => l.audio)
  return (
    <ConfirmPage
      title={`Delete the original of ${data.item.title}`}
      heading={`Delete the original of "${data.item.title}"?`}
      crumbs={[...crumbs.slice(0, -1), { label: data.item.title, href: back }, { label: 'Delete the original' }]}
      action={routes.items.deleteOriginal.action.href({ itemId })}
      back={back}
      files={notPrepared ? [] : data.files.map((file) => fileLine(file, folders.find((l) => l.id === file.library_id)))}
      hidden={{}}
      button="Delete the original"
      error={error}
    >
      {notPrepared ? (
        <p class="error">It isn't prepared yet. Without the original it couldn't play, so it can't be deleted until it's prepared.</p>
      ) : (
        <>
          <p>It keeps playing from its prepared copy. Without the original, TMS can't prepare it again (for example in a better format later).</p>
          <p class={video || audio ? 'notice' : 'muted'}>
            {video || audio ? (
              <>
                <strong>The prepared copy is a little lower quality:</strong> {video && 'the video was converted'}
                {video && audio && ' and '}
                {audio && 'some audio was converted to AAC'}.
              </>
            ) : (
              'The prepared copy is the same quality: it was only repackaged.'
            )}
          </p>
        </>
      )}
    </ConfirmPage>
  )
}

// --- Manage › Trash ---

export function TrashPage(
  handle: Handle<{
    entries: (TrashEntry & { library: Library | null })[]
    // Songs deleted in Manage › Music (app/media/music-trash.ts).
    songEntries: (SongTrashEntry & { library: MusicLibrary | null })[]
    restored?: boolean
    problem?: string | null
  }>,
) {
  return () => {
    let { songEntries, restored, problem } = handle.props
    let entries = [...handle.props.entries.map((entry) => ({ ...entry, song: false })), ...songEntries.map((entry) => ({ ...entry, song: true }))].sort(
      (a, b) => b.deleted_at - a.deleted_at,
    )
    let total = entries.reduce((sum, entry) => sum + (entry.size ?? 0), 0)
    return (
      <Document title="Trash" nav="manage" crumbs={[{ label: 'Manage' }]}>
        <h1>Manage</h1>
        <ManageTabs active="trash" />
        <div class="page-head">
          <div>
            <h2 style="margin: 0">Trash</h2>
            <p>
              Deleted files wait here for {TRASH_DAYS} days, then they're deleted for good.{' '}
              {entries.length > 0 && `${entries.length} ${entries.length === 1 ? 'file' : 'files'}, ${formatSize(total)}.`}
            </p>
          </div>
          {entries.length > 0 && (
            <a href={routes.manage.emptyTrash.index.href()} class="button quiet">
              Empty trash…
            </a>
          )}
        </div>
        {restored && (
          <p class="notice">
            <strong>Put back.</strong> Its folder is being scanned, so it shows up again in a moment.
          </p>
        )}
        {problem && <p class="error notice">{problem}</p>}
        {entries.length === 0 ? (
          <p class="muted">The trash is empty.</p>
        ) : (
          <ul class="rows">
            {entries.map((entry) => (
              <li key={entry.id} class="row">
                <span class="row-main">
                  <strong>
                    {entry.title ?? entry.relative_path}
                    {entry.song && 'artist' in entry && entry.artist ? ` · ${entry.artist}` : ''}
                  </strong>
                  <span class="muted">
                    {entry.library ? `${entry.library.root_path}/` : ''}
                    {entry.relative_path}
                  </span>
                  <span class="muted">
                    {formatSize(entry.size)} · deleted {when(entry.deleted_at)} · gone for good {when(entry.deleted_at + TRASH_DAYS * 24 * 3600_000)}
                  </span>
                </span>
                <form
                  method="post"
                  action={entry.song ? routes.musicManage.restoreSong.href({ entryId: entry.id }) : routes.manage.restoreTrash.href({ trashId: entry.id })}
                  class="inline-form"
                >
                  <SubmitButton label="Put back" pending="Putting back…" class="quiet" />
                </form>
              </li>
            ))}
          </ul>
        )}
      </Document>
    )
  }
}

export const emptyTrashController = createController(routes.manage.emptyTrash, {
  actions: {
    async index(context) {
      let entries = [...(await listTrash(context.db)), ...(await listSongTrash(context.db))]
      let total = entries.reduce((sum, entry) => sum + (entry.size ?? 0), 0)
      let back = routes.manage.trash.href()
      return context.render(
        <Document title="Empty the trash" nav="manage" crumbs={[{ label: 'Manage' }, { label: 'Trash', href: back }, { label: 'Empty' }]}>
          <section class="dialog" aria-labelledby="empty-title">
            <h1 id="empty-title">Empty the trash?</h1>
            <p>
              {entries.length} {entries.length === 1 ? 'file' : 'files'}, {formatSize(total)}, are deleted for good. They can't be put back.
            </p>
            <form method="post" action={routes.manage.emptyTrash.action.href()} class="actions" style="justify-content: flex-end">
              <a href={back} class="button quiet big">
                Keep them
              </a>
              <SubmitButton label="Delete for good" pending="Deleting…" class="primary big" />
            </form>
          </section>
        </Document>,
      )
    },
    async action(context) {
      await emptyTrash(context.db)
      await purgeSongTrash(context.db)
      return redirect(routes.manage.trash.href(), 303)
    },
  },
})
