import type { Database } from 'remix/data-table'
import { redirect } from 'remix/response/redirect'

import { resolveList } from '../data/music-player.ts'
import { applyChange, changeRow } from '../data/playlist-changes.ts'
import type { ChangeRow, PlaylistChange } from '../data/playlist-changes.ts'
import { playlistHref } from '../data/playlists.ts'
import { songs } from '../data/tables.ts'
import type { User } from '../data/tables.ts'
import { ulid } from '../data/ulid.ts'
import { routes } from '../routes.ts'

// Changing playlists away from home: the same forms as on the server, applied to what's on
// the phone and kept by the app to send to TMS when it's home (app/data/playlist-changes.ts).

interface Context {
  params: Record<string, string>
  formData: FormData
}

function back(value: FormDataEntryValue | null, fallback: string): string {
  let text = String(value ?? '')
  return text.startsWith('/') && !text.startsWith('//') ? text : fallback
}

export function offlinePlaylistActions(db: Database, user: User | null, keep: (row: ChangeRow) => void) {
  let apply = async (change: PlaylistChange) => {
    if (!user) return
    await applyChange(db, user, change)
    keep(changeRow(user, change))
  }
  // The songs a form asks to add (one, or a list), of those on the phone.
  let songIdsFrom = async (form: FormData): Promise<string[]> => {
    let songId = String(form.get('song') ?? '')
    let list = String(form.get('list') ?? '')
    if (songId) return (await db.find(songs, songId)) ? [songId] : []
    if (list) return ((await resolveList(db, list))?.songs ?? []).map((song) => song.id)
    return []
  }
  let add = async (playlistId: string, songIds: string[]) => {
    if (songIds.length) await apply({ kind: 'add', playlistId, songIds, entryIds: songIds.map(() => ulid()) })
  }

  return {
    async create(context: Context) {
      let name = String(context.formData.get('name') ?? '').trim()
      if (!user || !name) return redirect(routes.musicPlaylists.index.href(), 303)
      let playlistId = ulid()
      await apply({ kind: 'create', playlistId, name: name.slice(0, 200), shared: context.formData.get('shared') === 'yes' })
      await add(playlistId, await songIdsFrom(context.formData))
      let returnTo = context.formData.get('return_to')
      return redirect(returnTo ? back(returnTo, playlistHref(playlistId)) : playlistHref(playlistId), 303)
    },
    async add(context: Context) {
      await add(context.params.playlistId, await songIdsFrom(context.formData))
      return redirect(back(context.formData.get('return_to'), playlistHref(context.params.playlistId)), 303)
    },
    async update(context: Context) {
      let shared = context.formData.get('shared')
      let name = context.formData.get('name')
      await apply({
        kind: 'update',
        playlistId: context.params.playlistId,
        name: name === null ? undefined : String(name).trim() || undefined,
        shared: shared === 'yes' ? true : shared === 'no' ? false : undefined,
      })
      return redirect(playlistHref(context.params.playlistId), 303)
    },
    async remove(context: Context) {
      await apply({ kind: 'remove', playlistId: context.params.playlistId, entryId: context.params.entryId })
      return redirect(playlistHref(context.params.playlistId), 303)
    },
    async move(context: Context) {
      await apply({ kind: 'move', playlistId: context.params.playlistId, entryId: context.params.entryId, to: Number(context.formData.get('to')) })
      return redirect(playlistHref(context.params.playlistId), 303)
    },
    async delete(context: Context) {
      await apply({ kind: 'delete', playlistId: context.params.playlistId })
      return redirect(routes.musicPlaylists.index.href(), 303)
    },
  }
}
