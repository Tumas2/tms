import * as path from 'node:path'
import { openLazyFile } from 'remix/fs'
import { createFileResponse } from 'remix/response/file'
import type { Database } from 'remix/data-table'
import { createController } from 'remix/router'

import { songPlayable } from '../../data/music.ts'
import { musicLibraries, songs } from '../../data/tables.ts'
import { convertedPath, coversDir } from '../../media/music-scan.ts'
import { routes } from '../../routes.ts'
import { musicPages } from './pages.tsx'

// Music on the server: its pages (pages.tsx), plus the songs' sound and covers from the music folder.

// Audio types for files that play as they are (anything else plays from its AAC copy).
const AUDIO_TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.webm': 'audio/webm',
  '.mka': 'audio/x-matroska',
}

// Ranges, and no caching or ETags (as for the other media files, see watch/controller.tsx).
async function sendFile(request: Request, fullPath: string, type: string, cache = 'no-store') {
  let headers = new Headers(request.headers)
  headers.delete('if-range')
  let plain = new Request(request.url, { method: request.method, headers })
  return createFileResponse(openLazyFile(fullPath, { type }), plain, { acceptRanges: true, cacheControl: cache, etag: false, lastModified: false })
}

// Where a song's sound is on the server, and its type: the file as it is, or its AAC copy.
export async function songFile(db: Database, songId: string): Promise<{ fullPath: string; type: string } | null> {
  let song = await db.find(songs, songId)
  let library = song ? await db.find(musicLibraries, song.library_id) : null
  if (!song || !library || !songPlayable(song)) return null
  if (song.convert_status === 'done') return { fullPath: convertedPath(song), type: 'audio/mp4' }
  let fullPath = path.resolve(library.root_path, song.relative_path)
  let type = AUDIO_TYPES[path.extname(fullPath).toLowerCase()]
  if (!type || !fullPath.startsWith(library.root_path + path.sep)) return null
  return { fullPath, type }
}

export default createController(routes.musicPages, {
  actions: {
    ...musicPages.actions,

    // The song's sound: the file as it is, or its AAC copy for files browsers can't play.
    async audio(context) {
      let found = await songFile(context.db, context.params.songId)
      if (!found) return new Response('Not found', { status: 404 })
      try {
        return await sendFile(context.request, found.fullPath, found.type)
      } catch {
        return new Response('Not found', { status: 404 })
      }
    },

    // A cover from the covers folder (named after a hash, so it never changes: cached for a day).
    async cover(context) {
      let name = context.params.name
      if (!/^[0-9a-f]{20}\.(jpg|png)$/.test(name)) return new Response('Not found', { status: 404 })
      try {
        return await sendFile(context.request, path.join(coversDir, name), name.endsWith('.png') ? 'image/png' : 'image/jpeg', 'max-age=86400')
      } catch {
        return new Response('Not found', { status: 404 })
      }
    },
  },
})
