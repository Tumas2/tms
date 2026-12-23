import * as http from 'node:http'
import { createRequestListener } from 'remix/node-fetch-server'

import { db, migrateDatabase } from './app/data/db.ts'
import { startAnnouncing } from './app/media/announce.ts'
import { startBackupWorker } from './app/media/backups.ts'
import { startLookupWorker } from './app/media/lookup.ts'
import { startGameLookupWorker } from './app/media/game-lookup.ts'
import { startTrashWorker } from './app/media/trash.ts'
import { startHealthWorker } from './app/media/health.ts'
import { startPodcastWorker } from './app/media/podcasts.ts'
import { startMusicWorker } from './app/media/music-scan.ts'
import { startSongTrashWorker } from './app/media/music-trash.ts'
import { startSameSongWorker } from './app/media/same-song.ts'
import { startDownloadCopySweep } from './app/media/download-copies.ts'
import { resumeExport, suspendExport } from './app/media/export.ts'
import { startWorker, stopForRestore } from './app/media/queue.ts'
import { startScanWorker } from './app/media/scan.ts'
import { attachNowPlaying, closeNowPlaying } from './app/media/now-playing.ts'
import { indexAllPrepared } from './app/media/mp4-index.ts'
import { checkOldPrepared } from './app/media/incomplete.ts'
import { fillColourInfo } from './app/media/colour-info.ts'
import { mediaFiles } from './app/data/tables.ts'
import { startReportWorker, stoppedCleanly } from './app/media/reports.ts'
import { router } from './app/router.ts'
import { loggedFetch, startServerLog } from './app/media/server-log.ts'
import { applyTimeZone } from './app/data/settings.ts'

// TMS's own log file, before anything else prints (app/media/server-log.ts).
startServerLog()
await migrateDatabase()
// The time zone chosen in setup, before anything schedules by the clock.
await applyTimeZone(db)
// Tests import the router directly, so the worker only starts with the real server.
startWorker(db)
// An export that was running when TMS stopped goes on.
void resumeExport(db).catch((error) => console.error('Continuing the export failed:', error))
startDownloadCopySweep(db)
startPodcastWorker(db)
startBackupWorker(db)
startLookupWorker(db)
startGameLookupWorker(db)
startTrashWorker(db)
startHealthWorker(db)
startMusicWorker(db)
startSongTrashWorker(db)
startSameSongWorker(db)
startScanWorker(db)
void startReportWorker(db).catch((error) => console.error('Reports couldn’t start:', error))
// Prepared copies from before the index (app/media/mp4-index.ts) get it, once, in the background.
void db
  .findMany(mediaFiles, { where: { process_status: 'done' } })
  .then((files) => indexAllPrepared(files.flatMap((file) => (file.output_dir ? [file.output_dir] : []))))
  .catch((error) => console.error('Indexing prepared copies failed:', error))
void checkOldPrepared(db).catch((error) => console.error('Looking for incomplete files failed:', error))
void fillColourInfo(db)
  .then((r) => r.checked > 0 && console.log(`Colour info read for ${r.checked} 10-bit videos: ${r.hdr} HDR, ${r.sdr} not HDR`))
  .catch((error) => console.error('Reading colour info failed:', error))

const port = process.env.PORT ? Number.parseInt(process.env.PORT, 10) : 44100
const hmrProxyPort = process.env.HMR_PROXY_PORT
  ? Number.parseInt(process.env.HMR_PROXY_PORT, 10)
  : null
const isHmr = process.env.REMIX_NODE_HMR === '1'

const server = http.createServer(createRequestListener(loggedFetch((request) => router.fetch(request)), { trustProxy: isHmr }))
// What's playing where, live for open tabs (app/media/now-playing.ts).
attachNowPlaying(server, db)

// Announce on the network so apps can find the server (needs host networking, see dev.sh).
const stopAnnouncing = process.env.TMS_ANNOUNCE === '1' ? await startAnnouncing(db, port) : null

server.listen(port, () => {
  if (isHmr) {
    import('remix/node-hmr/runtime').then((nodeHmr) => nodeHmr.emitServerReady())
  }

  console.log(`Server listening on http://localhost:${hmrProxyPort ?? port}`)
})

let shuttingDown = false

function shutdown() {
  if (shuttingDown) {
    return
  }

  shuttingDown = true
  stoppedCleanly()
  // A conversion running is stopped (it's back in the queue at the next start), not left running on its own.
  suspendExport()
  stopForRestore()
  closeNowPlaying()
  server.close(() => (stopAnnouncing?.() ?? Promise.resolve()).then(() => db.close()).finally(() => process.exit(0)))
  server.closeAllConnections()
  // Whatever else is still open: stop anyway.
  setTimeout(() => process.exit(0), 5000).unref()
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
