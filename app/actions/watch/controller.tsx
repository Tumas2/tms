import * as fs from 'node:fs'
import * as path from 'node:path'
import { openLazyFile } from 'remix/fs'
import { createFileResponse } from 'remix/response/file'
import { createController } from 'remix/router'

import { libraries, mediaFiles } from '../../data/tables.ts'
import { liveIndex, liveMaster, liveSegment } from '../../media/live.ts'
import { routes } from '../../routes.ts'
import { audioSession, positionNow, saveProgress, watchPage } from './page.tsx'

// Original audio files, played as they are.
const AUDIO_TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.m4b': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
}

const CONTENT_TYPES: Record<string, string> = {
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.m4s': 'video/mp4',
  '.vtt': 'text/vtt',
  '.ass': 'text/plain',
}

export default createController(routes.watch, {
  actions: {
    show: watchPage,
    session: audioSession,
    progress: saveProgress,
    position: positionNow,

    // Serves an original audio file from its library folder (audiobooks play these directly).
    async original(context) {
      let file = await context.db.find(mediaFiles, context.params.fileId)
      let library = file ? await context.db.find(libraries, file.library_id) : null
      let contentType = file ? AUDIO_TYPES[path.extname(file.relative_path).toLowerCase()] : undefined
      if (!file || !library || !contentType) return new Response('Not found', { status: 404 })
      let fullPath = path.resolve(library.root_path, file.relative_path)
      if (!fullPath.startsWith(library.root_path + path.sep)) return new Response('Not found', { status: 404 })
      try {
        // Same as stream below: ignore If-Range so a range request never turns into the whole file.
        let headers = new Headers(context.request.headers)
        headers.delete('if-range')
        let request = new Request(context.request.url, { method: context.request.method, headers })
        return await createFileResponse(openLazyFile(fullPath, { type: contentType }), request, {
          acceptRanges: true,
          cacheControl: 'no-store',
          etag: false,
          lastModified: false,
        })
      } catch {
        return new Response('Not found', { status: 404 })
      }
    },

    // Serves processed streaming files, only from inside that file's own output folder.
    async stream(context) {
      let file = await context.db.find(mediaFiles, context.params.fileId)
      if (!file?.output_dir || file.process_status !== 'done') return new Response('Not found', { status: 404 })

      // Live H.264 for browsers without HEVC (app/media/live.ts): <version>/live/master.m3u8, index.m3u8, seg-<n>.ts.
      let live = /^(?:(1080p|720p|sdr|720p-sdr)\/)?live\/(master\.m3u8|index\.m3u8|seg-(\d+)\.ts)$/.exec(context.params.path)
      if (live) {
        let variantDir = live[1] ? path.join(file.output_dir, live[1]) : file.output_dir
        if (!fs.existsSync(path.join(variantDir, 'stream_video.m4s'))) return new Response('Not found', { status: 404 })
        let audioParam = context.url.searchParams.get('audio')
        let audio = audioParam !== null && /^\d+$/.test(audioParam) ? Number(audioParam) : null
        let playlist = { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' }
        if (live[2] === 'master.m3u8') return new Response(liveMaster(audio), { headers: playlist })
        if (live[2] === 'index.m3u8') return new Response(await liveIndex(variantDir, audio), { headers: playlist })
        let piece = await liveSegment(`${file.id}|${live[1] ?? 'full'}`, variantDir, Number(live[3]), audio)
        if (!piece) return new Response('Not ready', { status: 503 })
        return new Response(fs.readFileSync(piece), { headers: { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-store' } })
      }

      let fullPath = path.resolve(file.output_dir, context.params.path)
      let contentType = CONTENT_TYPES[path.extname(fullPath)]
      if (!fullPath.startsWith(file.output_dir + path.sep) || !contentType) {
        return new Response('Not found', { status: 404 })
      }
      try {
        // No caching and no ETag/Last-Modified: otherwise the browser re-requests pieces with If-Range,
        // and with a weak ETag the server must ignore the range and send the whole file (gigabytes).
        // If-Range is also dropped, for browsers that still remember an old ETag.
        let headers = new Headers(context.request.headers)
        headers.delete('if-range')
        let request = new Request(context.request.url, { method: context.request.method, headers })
        return await createFileResponse(openLazyFile(fullPath, { type: contentType }), request, {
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
