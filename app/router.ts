import { createRouter, type MiddlewareContext } from 'remix/router'
import { asyncContext } from 'remix/middleware/async-context'
import { formData } from 'remix/middleware/form-data'
import { render } from 'remix/middleware/render'
import { staticFiles } from 'remix/middleware/static'

import controller from './actions/controller.tsx'
import imagesController from './actions/images/controller.tsx'
import itemsController from './actions/items/controller.tsx'
import itemEditController from './actions/items/edit/controller.tsx'
import itemRemoveController from './actions/items/remove/controller.tsx'
import manageController from './actions/manage/controller.tsx'
import transferController from './actions/manage/transfer.tsx'
import { restoreController } from './actions/manage/backups.tsx'
import { reportsController } from './actions/reports.tsx'
import notificationsController from './actions/notifications.tsx'
import { movieOnlineController, showOnlineController } from './actions/online/controller.tsx'
import offlineController, { emulatorsController } from './actions/offline.tsx'
import librariesController, { gameLibrariesController, musicLibrariesController, ps2BiosController, switchKeysController } from './actions/manage/libraries/controller.tsx'
import gamesController from './actions/games/controller.tsx'
import { gameEditController } from './actions/games/edit.tsx'
import { deviceDeleteController, devicesApiController, devicesController } from './actions/manage/devices.tsx'
import { gameOnlineController } from './actions/games/online.tsx'
import reviewController from './actions/manage/review/controller.tsx'
import { reviewOnlineController } from './actions/manage/review/online.tsx'
import { showsApiController } from './actions/manage/review/shows.tsx'
import { deleteFilesController, deleteOriginalController, emptyTrashController } from './actions/manage/trash.tsx'
import showPagesController from './actions/show-pages/controller.tsx'
import showEditController from './actions/show-pages/edit/controller.tsx'
import podcastsController, { addPodcastController, removePodcastController } from './actions/podcasts/controller.tsx'
import episodesController from './actions/podcasts/episodes.tsx'
import upNextController, { clearUpNextController } from './actions/up-next/controller.tsx'
import setupController from './actions/setup/controller.tsx'
import usersController from './actions/users/controller.tsx'
import channelEditController from './actions/youtube/edit.tsx'
import youtubeController, { removePlaylistController } from './actions/youtube/controller.tsx'
import { removeChannelController } from './actions/youtube/remove-channel.tsx'
import watchController from './actions/watch/controller.tsx'
import musicController from './actions/music/controller.tsx'
import playlistsController, { playlistDeleteController } from './actions/music/playlists.tsx'
import musicEditController, { albumEditController, songEditController } from './actions/music/edit.tsx'
import musicManageController from './actions/music/manage.tsx'
import musicApiController from './actions/music/api.tsx'
import appDownloadsController from './actions/app-downloads.tsx'
import { assets } from './assets.ts'
import { loadDatabase } from './middleware/database.ts'
import { loadShellCounts } from './middleware/shell.ts'
import { loadUser } from './middleware/user.ts'
import { routes } from './routes.ts'

const databaseMiddleware = loadDatabase()
const userMiddleware = loadUser()
const shellMiddleware = loadShellCounts()
// Files are kept in memory until handled (images are at most 25 MB). maxParts allows large bulk-edit forms.
const formDataMiddleware = formData({ maxFiles: 20, maxFileSize: 25 * 1024 * 1024, maxParts: 20000 })
const renderMiddleware = render({ assets })
export type AppContext = MiddlewareContext<
  [typeof databaseMiddleware, typeof userMiddleware, typeof shellMiddleware, typeof formDataMiddleware, typeof renderMiddleware]
>

declare module 'remix' {
  interface RouterTypes {
    context: AppContext
  }
}

export const router = createRouter<AppContext>({
  middleware: [
    staticFiles('./public', { index: false }),
    // Lets the page shell read the active user (see document.tsx).
    asyncContext(),
    databaseMiddleware,
    userMiddleware,
    shellMiddleware,
    formDataMiddleware,
    renderMiddleware,
  ],
})

router.map(routes, controller)
router.map(routes.items, itemsController)
router.map(routes.items.edit, itemEditController)
router.map(routes.items.remove, itemRemoveController)
router.map(routes.items.online, movieOnlineController)
router.map(routes.showPages, showPagesController)
router.map(routes.showPages.edit, showEditController)
router.map(routes.showPages.online, showOnlineController)
router.map(routes.manage, manageController)
router.map(routes.transfer, transferController)
router.map(routes.reports, reportsController)
router.map(routes.manage.review, reviewController)
router.map(routes.gamePages, gamesController)
router.map(routes.musicPages, musicController)
router.map(routes.musicPlaylists, playlistsController)
router.map(routes.musicPlaylists.delete, playlistDeleteController)
router.map(routes.musicEdit, musicEditController)
router.map(routes.musicManage, musicManageController)
router.map(routes.musicApi, musicApiController)
router.map(routes.appDownloads, appDownloadsController)
router.map(routes.musicEdit.song, songEditController)
router.map(routes.musicEdit.album, albumEditController)
router.map(routes.gamePages.online, gameOnlineController)
router.map(routes.gamePages.edit, gameEditController)
router.map(routes.devicesPages, devicesController)
router.map(routes.devicesPages.remove, deviceDeleteController)
router.map(routes.devicesApi, devicesApiController)
router.map(routes.manage.gameLibraries, gameLibrariesController)
router.map(routes.manage.musicLibraries, musicLibrariesController)
router.map(routes.manage.switchKeys, switchKeysController)
router.map(routes.manage.ps2Bios, ps2BiosController)
router.map(routes.manage.reviewOnline, reviewOnlineController)
router.map(routes.manage.showsApi, showsApiController)
router.map(routes.manage.deleteFiles, deleteFilesController)
router.map(routes.manage.emptyTrash, emptyTrashController)
router.map(routes.items.deleteOriginal, deleteOriginalController)
router.map(routes.manage.libraries, librariesController)
router.map(routes.manage.restoreBackup, restoreController)
router.map(routes.podcastPages, podcastsController)
router.map(routes.podcastPages.add, addPodcastController)
router.map(routes.podcastPages.remove, removePodcastController)
router.map(routes.episodes, episodesController)
router.map(routes.upNext, upNextController)
router.map(routes.upNext.clear, clearUpNextController)
router.map(routes.youtubePages, youtubeController)
router.map(routes.youtubePages.edit, channelEditController)
router.map(routes.youtubePages.removePlaylist, removePlaylistController)
router.map(routes.youtubePages.removeChannel, removeChannelController)
router.map(routes.watch, watchController)
router.map(routes.users, usersController)
router.map(routes.setup, setupController)
router.map(routes.notifications, notificationsController)
router.map(routes.images, imagesController)
router.map(routes.offlineApi, offlineController)
router.map(routes.emulators, emulatorsController)
