import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'
import { acoustidKey, setAcoustidKey } from '../../media/acoustid.ts'
import { igdbSettings, setIgdbKeys } from '../../media/igdb.ts'
import { wakeGameLookup } from '../../media/game-lookup.ts'

import { setScaleAbove1080p, setVideoFormat } from '../../data/settings.ts'
import { copyVersions, extraPurposes, smallVersions } from '../../data/tables.ts'
import { routes } from '../../routes.ts'
import { clearQueue, deleteExtra, enqueue, enqueueSdr, enqueueSmall, removeFromQueue, removeSdrFromQueue, removeSmallFromQueue, setPaused } from '../../media/queue.ts'
import { loadQueue, QueuePage } from './queue.tsx'
import { BackupsPage, loadBackups } from './backups.tsx'
import { makeBackup, setBackupFolder } from '../../media/backups.ts'
import { requestUpdate, setUpdateTime, updateStatus } from '../../media/updates.ts'
import { UpdatesPage } from './updates.tsx'
import { OnlineInfoPage } from './online.tsx'
import { TrashPage } from './trash.tsx'
import { listSongTrash } from '../../media/music-trash.ts'
import { listTrash, restoreFromTrash } from '../../media/trash.ts'
import { UserError } from '../../media/images.ts'
import { setTmdbKey, setTmdbLanguage, tmdbSettings } from '../../media/tmdb.ts'

export default createController(routes.manage, {
  actions: {
    // Manage opens on New files.
    index() {
      return redirect(routes.manage.review.index.href(), 302)
    },
    async queue(context) {
      return context.render(<QueuePage data={await loadQueue(context.db)} />)
    },
    pauseQueue() {
      setPaused(true)
      return redirect(routes.manage.queue.href(), 303)
    },
    resumeQueue() {
      setPaused(false)
      return redirect(routes.manage.queue.href(), 303)
    },
    async clearQueue(context) {
      await clearQueue(context.db)
      return redirect(routes.manage.queue.href(), 303)
    },
    async settings(context) {
      await setScaleAbove1080p(context.db, context.formData.get('scale_down') === 'yes')
      let format = context.formData.get('video_format')
      if (format === 'h264' || format === 'hevc') await setVideoFormat(context.db, format)
      return redirect(routes.manage.queue.href(), 303)
    },
    async prepareAgain(context) {
      let data = await loadQueue(context.db)
      await enqueue(context.db, data.otherFormat, 0)
      return redirect(routes.manage.queue.href(), 303)
    },
    async removeFromQueue(context) {
      await removeFromQueue(context.db, [context.params.fileId])
      return redirect(routes.manage.queue.href(), 303)
    },
    async removeSmall(context) {
      await removeSmallFromQueue(context.db, [context.params.fileId])
      return redirect(routes.manage.queue.href(), 303)
    },
    async removeSdr(context) {
      await removeSdrFromQueue(context.db, [context.params.fileId])
      return redirect(routes.manage.queue.href(), 303)
    },
    async removeExtra(context) {
      let version = copyVersions.find((v) => v === context.params.version)
      let purpose = extraPurposes.find((p) => p === context.params.purpose)
      if (version && purpose && purpose !== 'kept') await deleteExtra(context.db, context.params.fileId, version, purpose)
      return redirect(routes.manage.queue.href(), 303)
    },
    async retrySdr(context) {
      await enqueueSdr(context.db, context.params.fileId)
      return redirect(routes.manage.queue.href(), 303)
    },
    async backups(context) {
      let data = await loadBackups(context.db)
      let params = context.url.searchParams
      let from = data.backups.find((b) => b.name === params.get('restored'))
      let before = data.backups.find((b) => b.name === params.get('before'))
      let restored = from && before ? { from, before } : undefined
      return context.render(<BackupsPage data={{ ...data, made: params.has('made'), restored }} />)
    },
    async backupFolder(context) {
      let typed = String(context.formData.get('folder') ?? '').trim()
      let useDefault = context.formData.get('default') === 'yes'
      let problem = useDefault ? null : typed ? await setBackupFolder(context.db, typed) : 'Type the folder\'s full path, or keep the default.'
      if (useDefault) await setBackupFolder(context.db, null)
      if (problem) {
        let data = await loadBackups(context.db)
        return context.render(<BackupsPage data={{ ...data, typed, problem }} />, { status: 400 })
      }
      return redirect(routes.manage.backups.href(), 303)
    },
    async backupNow(context) {
      // A failure is shown on the page (saved as the last error).
      let made = await makeBackup(context.db, 'by hand').then(() => true, () => false)
      return redirect(`${routes.manage.backups.href()}${made ? '?made' : ''}`, 303)
    },
    async updates(context) {
      return context.render(<UpdatesPage status={await updateStatus(context.db)} asked={context.url.searchParams.has('asked')} />)
    },
    async updateTime(context) {
      let problem = await setUpdateTime(context.db, String(context.formData.get('time') ?? ''))
      if (problem) return context.render(<UpdatesPage status={await updateStatus(context.db)} problem={problem} />, { status: 400 })
      return redirect(routes.manage.updates.href(), 303)
    },
    async updateNow(context) {
      await requestUpdate(context.db)
      return redirect(`${routes.manage.updates.href()}?asked`, 303)
    },
    async online(context) {
      let saved = context.url.searchParams.has('saved')
      return context.render(<OnlineInfoPage settings={await tmdbSettings(context.db)} igdb={await igdbSettings(context.db)} acoustid={await acoustidKey(context.db)} saved={saved} />)
    },
    async onlineSettings(context) {
      let form = context.formData
      let language = form.get('language')
      if (typeof language === 'string') await setTmdbLanguage(context.db, language)
      if (form.get('igdb_remove') === 'yes') {
        await setIgdbKeys(context.db, null, null)
      } else if (form.has('igdb_client_id')) {
        let clientId = String(form.get('igdb_client_id') ?? '').trim()
        let secret = String(form.get('igdb_client_secret') ?? '').trim() || null
        let problem = clientId ? await setIgdbKeys(context.db, clientId, secret) : 'Paste the Client ID first.'
        if (problem) {
          return context.render(
            <OnlineInfoPage settings={await tmdbSettings(context.db)} igdb={await igdbSettings(context.db)} acoustid={await acoustidKey(context.db)} igdbProblem={problem} igdbTyped={clientId} />,
            { status: 400 },
          )
        }
        // Games waiting for their info get it now.
        wakeGameLookup()
      }
      if (form.get('acoustid_remove') === 'yes') {
        await setAcoustidKey(context.db, null)
      } else if (String(form.get('acoustid_key') ?? '').trim()) {
        let problem = await setAcoustidKey(context.db, String(form.get('acoustid_key')).trim())
        if (problem) {
          return context.render(
            <OnlineInfoPage settings={await tmdbSettings(context.db)} igdb={await igdbSettings(context.db)} acoustid={await acoustidKey(context.db)} acoustidProblem={problem} />,
            { status: 400 },
          )
        }
      }
      if (form.get('remove') === 'yes') {
        await setTmdbKey(context.db, null)
      } else if (form.has('key')) {
        let typed = String(form.get('key') ?? '').trim()
        let problem = typed ? await setTmdbKey(context.db, typed) : 'Paste the key first.'
        if (problem) {
          return context.render(<OnlineInfoPage settings={await tmdbSettings(context.db)} igdb={await igdbSettings(context.db)} acoustid={await acoustidKey(context.db)} problem={problem} typed={typed} />, {
            status: 400,
          })
        }
      }
      return redirect(`${routes.manage.online.href()}?saved`, 303)
    },
    async trash(context) {
      let params = context.url.searchParams
      return context.render(
        <TrashPage entries={await listTrash(context.db)} songEntries={await listSongTrash(context.db)} restored={params.has('restored')} problem={params.get('problem')} />,
      )
    },
    async restoreTrash(context) {
      try {
        await restoreFromTrash(context.db, context.params.trashId)
      } catch (error) {
        if (!(error instanceof UserError)) throw error
        return context.render(<TrashPage entries={await listTrash(context.db)} songEntries={await listSongTrash(context.db)} problem={error.message} />, {
          status: 400,
        })
      }
      return redirect(`${routes.manage.trash.href()}?restored`, 303)
    },
    // The old 720p page: its copies are on the library cards now.
    async smallVersions() {
      return redirect(routes.manage.libraries.index.href(), 301)
    },
    async retrySmall(context) {
      // Keeps why it's made: a library's copy stays behind the full versions.
      let existing = await context.db.find(smallVersions, context.params.fileId)
      await enqueueSmall(context.db, context.params.fileId, existing?.source ?? 'download')
      return redirect(routes.manage.queue.href(), 303)
    },
  },
})
