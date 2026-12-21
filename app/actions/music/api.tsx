import { createController } from 'remix/router'

import { addToPlaylist, createPlaylist, loadPlaylist } from '../../data/playlists.ts'
import { playlists, songs, users } from '../../data/tables.ts'
import { routes } from '../../routes.ts'

// For jobs that run next to TMS (such as a SoundCloud backup). LAN only, like the rest of TMS.
export default createController(routes.musicApi, {
  actions: {
    // { userId, playlistId?, name, songs: [relative paths in the music folder, in order] } → makes the playlist
    // (when playlistId is missing or gone) and adds the songs it doesn't have yet, at the end, in order. Never
    // takes songs out. → { playlistId, added, missing: [paths not found (not scanned yet)] }
    async playlistSync(context) {
      let body = (await context.request.json().catch(() => null)) as { userId?: string; playlistId?: string; name?: string; songs?: string[] } | null
      let user = body?.userId ? await context.db.find(users, body.userId) : null
      if (!body || !user || !body.name || !Array.isArray(body.songs)) return new Response('Need userId, name and songs', { status: 400 })
      let playlist = body.playlistId ? await context.db.find(playlists, body.playlistId) : null
      if (!playlist) playlist = await createPlaylist(context.db, user, body.name, false)
      let have = new Set(((await loadPlaylist(context.db, playlist.id))?.entries ?? []).map((entry) => entry.song_id))
      let missing: string[] = []
      let ids: string[] = []
      for (let relativePath of body.songs) {
        let song = await context.db.findOne(songs, { where: { relative_path: relativePath, status: 'ok' } })
        if (!song) missing.push(relativePath)
        else if (!have.has(song.id) && !ids.includes(song.id)) ids.push(song.id)
      }
      if (ids.length) await addToPlaylist(context.db, playlist.id, ids, user)
      return Response.json({ playlistId: playlist.id, added: ids.length, missing })
    },
  },
})
