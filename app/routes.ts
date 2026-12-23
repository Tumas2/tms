import { form, get, post, route } from 'remix/routes'

export const routes = route({
  assets: get('/assets/*path'),
  home: get('/'),
  // Search across everything: ?q=words, ?in=a group of results.
  search: get('/search'),
  // Background status as JSON, for live pages.
  status: get('/status'),
  // What's playing where (app/media/now-playing.ts): a player without the live socket (the phone app's own player)
  // reports here, JSON { user, device, entry | null }; the answer says whether it was asked to pause.
  nowPlaying: post('/api/now-playing'),
  // Who this server is (JSON), for apps finding TMS on the network.
  serverInfo: get('/api/server'),
  // Downloads in the app (see app/actions/offline.tsx): the offline pages, each item's pack, progress.
  offlineApi: {
    app: get('/api/offline/app'),
    pack: get('/api/offline/pack/:itemId'),
    sizes: get('/api/offline/sizes'),
    small: post('/api/offline/small/:itemId'),
    // Asks for the item's SDR copy (an HDR or 10-bit video, for weak devices).
    sdr: post('/api/offline/sdr/:itemId'),
    smallSdr: post('/api/offline/small-sdr/:itemId'),
    // The device has the version made for it, or stopped wanting it (?quality=, ?device=): the server deletes its copy.
    downloaded: post('/api/offline/downloaded/:itemId'),
    // Deletes the item's 720p version from the server (the phone's "Also delete … from the server").
    deleteSmall: post('/api/offline/small/:itemId/delete'),
    progress: post('/api/offline/progress'),
    // A music list's songs now (?list=playlist:<id>, album:…, artist:…; ?user=), for a list kept on the device: the
    // app's background sync downloads songs added to it and removes those taken out.
    list: get('/api/offline/list'),
  },
  offlineFiles: get('/offline-app/*path'),
  // Turns the TV view on for this device, then goes Home (handy to bookmark on a TV's browser).
  tv: get('/tv'),
  // The TMS box's own settings (Bluetooth); only shows anything on the box.
  box: get('/box'),
  // Reports about problems (app/media/reports.ts): "Something's wrong?", sending one (JSON) and how far it is, Manage ›
  // Reports, and where pages send their errors for the log.
  reports: {
    index: get('/report'),
    send: post('/api/report'),
    state: get('/api/report/:code'),
    manage: get('/manage/reports'),
    save: post('/manage/reports'),
    // What TMS sends by itself (by_itself=off|crashes|daily), and one right away.
    byItself: post('/manage/reports/by-itself'),
    now: post('/manage/reports/now'),
    pageError: post('/api/page-error'),
  },
  // Export to a USB drive and import from one: the Manage pages, and JSON for them and the TV.
  transfer: {
    exportPage: get('/manage/export'),
    exportStart: post('/api/export'),
    exportStatus: get('/api/export/status'),
    exportStop: post('/api/export/stop'),
    // Deletes an export from its drive.
    exportDelete: post('/api/export/delete'),
    importPage: get('/manage/import'),
    importFound: get('/api/import'),
    importStart: post('/api/import'),
    importStatus: get('/api/import/status'),
    importStop: post('/api/import/stop'),
    importDismiss: post('/api/import/dismiss/:exportId'),
  },
  // Remote buttons per kind of remote (app/data/remote-keys.ts): all of them (GET); one kind's, JSON
  // { kind, name, buttons } or { kind, reset: true } (POST). Both answer with all of them.
  remoteKeys: get('/api/remote-keys'),
  remoteKeysSave: post('/api/remote-keys'),
  // The first-run setup: Home sends here until it's done. The current step (GET); a step's
  // answer (POST /setup/<step>, or /setup/back); the QR code's address on a phone; the step as JSON, so the TV
  // follows a phone along.
  setup: {
    index: get('/setup'),
    phone: get('/setup/phone'),
    save: post('/setup/:step'),
    state: get('/api/setup'),
  },
  // For the updater next to TMS (compose.yaml), see app/media/updates.ts. GET only looks; POST is
  // the updater asking, and takes the update when it's due.
  updateStatus: get('/api/update'),
  updateCheck: post('/api/update'),
  // A podcast's art (its feed's image), at the same address the app uses for its downloaded copy.
  podcastArt: get('/podcast-art/:podcastId'),
  // The emulators the TMS apps play games with (app/media/emulators.ts): the manifest, and a file.
  emulators: {
    manifest: get('/api/emulators'),
    // *file: the file's own name, dots and all (a plain :file stops at a dot).
    file: get('/emulators/:snapshot/*file'),
  },
  // The device profile rules for the TMS apps (native/profiles.json).
  profiles: get('/api/profiles'),

  // Browsing, one page per section. Libraries of the same type are merged.
  movies: get('/movies'),
  shows: get('/shows'),
  anime: get('/anime'),
  audiobooks: get('/audiobooks'),
  podcasts: get('/podcasts'),
  youtube: get('/youtube'),
  // Phone tabs that group the sections.
  watchSections: get('/browse/watch'),
  listenSections: get('/browse/listen'),
  offline: get('/offline'),
  more: get('/more'),
  // The TMS apps to download (APK, AppImage…), from <data>/apps; *name: the file's own name, dots and all.
  appDownloads: {
    index: get('/apps'),
    file: get('/apps/*name'),
  },

  // One playable thing (movie, episode, audiobook...).
  items: {
    show: get('/items/:itemId'),
    edit: form('/items/:itemId/edit'),
    convert: post('/items/:itemId/convert'),
    // Asks first (GET), then removes the item from the app (POST). The original file stays.
    remove: form('/items/:itemId/remove'),
    // Asks first (GET), then moves the original files to the trash (POST); the prepared copy stays.
    deleteOriginal: form('/items/:itemId/delete-original'),
    // Movies: look it up on TMDB (?q= searches, ?tmdb= shows what it would fill in), then fill it in (POST).
    online: form('/items/:itemId/online'),
  },
  // Games: every game (?console=gbc, ?sort=), and a page per game.
  // Music: the songs, each song's sound (the original, or its AAC copy), and covers.
  musicPages: {
    index: get('/music'),
    songs: get('/music/songs'),
    albums: get('/music/albums'),
    artists: get('/music/artists'),
    // ?artist=&album= and ?name= (names can have any character in them).
    album: get('/music/album'),
    artist: get('/music/artist'),
    audio: get('/music/songs/:songId/audio'),
    // The player (JSON): start a list (list, song, shuffle), the next and previous song, shuffle and
    // repeat, where the user is in a song, and Continue.
    play: post('/music/play'),
    next: post('/music/next'),
    previous: post('/music/previous'),
    // A song further down the list (?at= its place in the list's order).
    jump: post('/music/jump'),
    mode: post('/music/mode'),
    position: post('/music/position/:songId'),
    continue: post('/music/continue'),
    // Away from home: the list from the song playing on, as one long session for the app's player.
    mix: post('/music/mix'),
    // The music queue: its panel (JSON), add (song or list, next or end; a form), remove, clear, play one now.
    queue: get('/music/queue'),
    queueAdd: post('/music/queue/add'),
    queueRemove: post('/music/queue/:queueId/remove'),
    queueClear: post('/music/queue/clear'),
    queuePlay: post('/music/queue/:queueId/play'),
    // *name: a cover's file name, dot and all.
    cover: get('/music/covers/*name'),
  },
  // Editing music: a song's info, a whole album's, both with Find online (MusicBrainz);
  // Manage › Music lists songs missing info, with a quick save per song.
  musicEdit: {
    song: form('/music/songs/:songId/edit'),
    album: form('/music/album-edit'),
    missing: get('/manage/music'),
    quickSave: post('/manage/music/songs/:songId'),
    // Identify by sound (AcoustID) every song in Missing info, in the background; then "Use this" on a suggestion.
    identifyAll: post('/manage/music/identify'),
    useSuggestion: post('/manage/music/songs/:songId/suggestion'),
  },
  // Deleting songs and Same song?: Delete songs (search and tick; POST asks first, then
  // with confirmed=yes moves them to the trash), Same song? (POST: keep=<song id>, different=yes or undo=yes), and
  // putting a deleted song back from Manage › Trash.
  musicManage: {
    deleteSongs: get('/manage/music/delete'),
    deleteSongsAction: post('/manage/music/delete'),
    same: get('/manage/music/same'),
    sameDecide: post('/manage/music/same/:pairId'),
    restoreSong: post('/manage/trash/songs/:entryId/restore'),
    // Converting files that can't hold a cover (WMA) to M4A or FLAC: the choice (?song= one, else all), then do it.
    convert: get('/manage/music/convert'),
    convertAction: post('/manage/music/convert'),
  },
  // For jobs next to TMS (such as a SoundCloud backup): fill a playlist from song files, by
  // their place in the music folder (JSON).
  musicApi: {
    playlistSync: post('/api/music/playlist-sync'),
  },
  // Playlists.
  musicPlaylists: {
    // Save the queue (with the song playing first) as a new playlist.
    queueSave: post('/music/queue/save'),
    // Playlists: the list, one playlist, a new one (form: name, shared, and a song or list to start with),
    // "Add to playlist" (?song= or ?list=: pick one), adding, renaming or sharing, taking a song out, moving
    // one (to: its new place, from 0), and deleting (asks first).
    index: get('/music/playlists'),
    show: get('/music/playlists/:playlistId'),
    create: post('/music/playlists'),
    pick: get('/music/add'),
    add: post('/music/playlists/:playlistId/add'),
    update: post('/music/playlists/:playlistId/update'),
    remove: post('/music/playlists/:playlistId/songs/:entryId/remove'),
    move: post('/music/playlists/:playlistId/songs/:entryId/move'),
    delete: form('/music/playlists/:playlistId/delete'),
  },
  gamePages: {
    index: get('/games'),
    show: get('/game/:gameId'),
    // Playing in TMS (?file= the version), the ROM for the emulator, and the user's saves
    // (kind: "save", the game's own, or "state-1", the quick save).
    play: get('/game/:gameId/play'),
    // *name: the file's own name, dots and all (a plain :name stops at a dot).
    rom: get('/game-file/:fileId/*name'),
    saveRead: get('/game-save/:fileId/:kind'),
    saveWrite: post('/game-save/:fileId/:kind'),
    // Save states (kind "resume" or "state-1" … "state-8"): their list, and each one's picture.
    states: get('/game-states/:fileId'),
    pictureRead: get('/game-save/:fileId/:kind/picture'),
    pictureWrite: post('/game-save/:fileId/:kind/picture'),
    // The owner's Switch keys (prod.keys, title.keys), for the TMS box.
    switchKey: get('/switch-keys/*name'),
    // The owner's PS2 BIOS files, for the TMS apps.
    ps2Bios: get('/ps2-bios/*name'),
    // Find online: search IGDB (?q=, ?any=yes for every console), then fill the game in (POST).
    online: form('/game/:gameId/online'),
    // Edit by hand: title, year, genres, description, other names, cover and wide picture.
    edit: form('/game/:gameId/edit'),
  },
  // A film series (TMDB's collections, like James Bond): its movies, oldest first.
  series: get('/series/:seriesId'),
  // A show with its seasons and episodes.
  showPages: {
    show: get('/show/:showId'),
    edit: form('/show/:showId/edit'),
    convert: post('/show/:showId/convert'),
    // Marks episodes watched without playing them (watched=yes|no): one (item=<id>) or a whole season (season=<n>).
    watched: post('/show/:showId/watched'),
    // Look the show up on TMDB (?q= searches, ?tmdb= shows what it would fill in), then fill it in (POST).
    online: form('/show/:showId/online'),
  },

  // Podcasts come from RSS feeds; episodes stream from their source or a downloaded copy.
  podcastPages: {
    add: form('/podcasts/add'),
    importOpml: post('/podcasts/import'),
    // Episodes of all podcasts, newest first, 20 per page (?page=2).
    latest: get('/podcasts/latest'),
    show: get('/podcast/:podcastId'),
    settings: post('/podcast/:podcastId/settings'),
    refresh: post('/podcast/:podcastId/refresh'),
    // Asks first (GET), then removes the podcast with its episodes, progress and downloads (POST).
    remove: form('/podcast/:podcastId/remove'),
    // Manage podcasts: every podcast, shown and hidden; hiding (hidden=yes) or showing (hidden=no) one, back to return_to.
    manage: get('/podcasts/manage'),
    hide: post('/podcast/:podcastId/hide'),
  },
  episodes: {
    download: post('/episode/:itemId/download'),
    deleteDownload: post('/episode/:itemId/delete-download'),
    // Listened (listened=yes, e.g. heard in another app) or not (listened=no); back to return_to.
    listened: post('/episode/:itemId/listened'),
    audio: get('/episode/:itemId/audio'),
  },
  // YouTube: channels with their videos and playlists.
  youtubePages: {
    channel: get('/channel/:channelId'),
    // Name, description, links and picture.
    edit: form('/channel/:channelId/edit'),
    // Asks first (GET), then removes the channel with its videos and playlists (POST).
    removeChannel: form('/channel/:channelId/remove'),
    createPlaylist: post('/channel/:channelId/playlists'),
    playlist: get('/playlist/:playlistId'),
    addToPlaylist: post('/playlist/:playlistId/add'),
    moveInPlaylist: post('/playlist/:playlistId/move/:itemId'),
    // Drag to reorder: the whole playlist in its new order.
    reorderPlaylist: post('/playlist/:playlistId/order'),
    removeFromPlaylist: post('/playlist/:playlistId/remove/:itemId'),
    renamePlaylist: post('/playlist/:playlistId/rename'),
    // Asks first (GET), then removes the playlist (POST). Its videos stay in the channel.
    removePlaylist: form('/playlist/:playlistId/remove'),
  },
  // Each user's queue.
  upNext: {
    index: get('/up-next'),
    add: post('/up-next/:itemId'),
    remove: post('/up-next/:itemId/remove'),
    move: post('/up-next/:itemId/move'),
    // For the player's queue panel: the queue as JSON.
    list: get('/up-next/list'),
    // Drag to reorder: the whole queue in its new order.
    reorder: post('/up-next/order'),
    // An episode was started: it goes to the top, the one before it stays next (see startInUpNext).
    play: post('/up-next/:itemId/play'),
    // Asks first (GET), then empties the queue (POST). The episodes themselves stay.
    clear: form('/up-next/all/clear'),
  },

  watch: {
    show: get('/watch/:itemId'),
    stream: get('/stream/:fileId/*path'),
    original: get('/original/:fileId'),
    progress: post('/watch/:itemId/progress'),
    // The active user's position now (JSON), for a tab catching up with another device (player-store.ts).
    position: get('/watch/:itemId/progress'),
    session: get('/watch/:itemId/session'),
  },

  images: {
    // Images are added and removed with an edit page's Save (saveImageChanges).
    show: get('/images/:imageId/:size'),
  },

  // Devices (save states are kept per device): Manage › Devices, and the pages' JSON.
  devicesPages: {
    index: get('/manage/devices'),
    rename: post('/manage/devices/:deviceId/rename'),
    // Asks first (GET), then deletes the device and its save states (POST).
    remove: form('/manage/devices/:deviceId/delete'),
  },
  devicesApi: {
    list: get('/api/devices'),
    save: post('/api/devices/:deviceId'),
    // What the TMS app reports about the device: { facts, profile }.
    facts: post('/api/devices/:deviceId/facts'),
  },
  // The bell: mark everything read, clear it, or add a notification's new episodes to Up next.
  notifications: {
    read: post('/notifications/read'),
    clear: post('/notifications/clear'),
    queue: post('/notifications/:notificationId/queue'),
  },

  users: {
    index: get('/users'),
    create: post('/users'),
    switch: post('/users/:userId/switch'),
    // The person's preferred audio language (language=en…).
    language: post('/users/:userId/language'),
  },

  manage: {
    index: get('/manage'),
    // New files waiting for review, with bulk editing.
    review: form('/manage/new'),
    // A new file's match on TMDB: search and pick another (GET, POST tmdb=…), or don't use one (POST skip=yes).
    reviewOnline: form('/manage/new/online/:itemId'),
    // New show (from New files, as JSON): search TMDB (Shows) or AniList (Anime), and make the show.
    showsApi: {
      search: get('/manage/new/shows/search'),
      create: post('/manage/new/shows'),
    },
    libraries: {
      index: get('/manage/libraries'),
      create: post('/manage/libraries'),
      update: post('/manage/libraries/:libraryId'),
      scan: post('/manage/libraries/:libraryId/scan'),
      // Whether TMS may delete files in the folder (to its trash).
      deletable: post('/manage/libraries/:libraryId/deletable'),
      // Which versions its videos are prepared in: 1080p, 720p or both.
      versions: post('/manage/libraries/:libraryId/versions'),
      // Deletes its 720p copies made for downloads.
      deleteSmall: post('/manage/libraries/:libraryId/delete-720p'),
      // How its HDR and 10-bit videos are kept: HDR, SDR or both.
      colours: post('/manage/libraries/:libraryId/colours'),
      // Deletes its SDR copies (left from Both).
      deleteSdr: post('/manage/libraries/:libraryId/delete-sdr'),
    },
    // Games folders (added with the libraries above, type Games): change the folder, scan, remove.
    gameLibraries: {
      update: post('/manage/game-libraries/:libraryId'),
      scan: post('/manage/game-libraries/:libraryId/scan'),
      remove: post('/manage/game-libraries/:libraryId/remove'),
      // The console of each folder inside it.
      folders: post('/manage/game-libraries/:libraryId/folders'),
    },
    // Music folders (added with the libraries above, type Music): change the folder, scan, remove.
    musicLibraries: {
      update: post('/manage/music-libraries/:libraryId'),
      scan: post('/manage/music-libraries/:libraryId/scan'),
      remove: post('/manage/music-libraries/:libraryId/remove'),
    },
    // The owner's Switch keys: add (multipart, prod.keys and title.keys) or remove.
    switchKeys: {
      save: post('/manage/switch-keys'),
      remove: post('/manage/switch-keys/remove'),
    },
    // The owner's PS2 BIOS: add (multipart, the dump's files) or remove.
    ps2Bios: {
      save: post('/manage/ps2-bios'),
      remove: post('/manage/ps2-bios/remove'),
    },
    // Deleting new files (New files): asks first (GET ?item=…), then moves them to the trash (POST).
    deleteFiles: form('/manage/delete'),
    // The trash: what's in it, Undo, and Empty trash (asks first).
    trash: get('/manage/trash'),
    restoreTrash: post('/manage/trash/:trashId/restore'),
    emptyTrash: form('/manage/trash/empty'),
    queue: get('/manage/queue'),
    pauseQueue: post('/manage/queue/pause'),
    resumeQueue: post('/manage/queue/resume'),
    clearQueue: post('/manage/queue/clear'),
    removeFromQueue: post('/manage/queue/remove/:fileId'),
    // A file's 720p version for downloading: out of the queue (or forget a failed one), or try again.
    removeSmall: post('/manage/queue/remove-720p/:fileId'),
    retrySmall: post('/manage/queue/retry-720p/:fileId'),
    removeSdr: post('/manage/queue/remove-sdr/:fileId'),
    removeExtra: post('/manage/queue/remove-extra/:fileId/:version/:purpose'),
    retrySdr: post('/manage/queue/retry-sdr/:fileId'),
    // The old 720p page: goes to Libraries, where the 720p copies are now.
    smallVersions: get('/manage/720p'),
    // Backups: the page, choosing the folder, and "Back up now".
    backups: get('/manage/backups'),
    backupFolder: post('/manage/backups/folder'),
    backupNow: post('/manage/backups/now'),
    // Asks first (GET ?name=…), then puts that backup back (POST).
    restoreBackup: form('/manage/backups/restore'),
    // Updates: the version, the nightly update time, and "Update now".
    updates: get('/manage/updates'),
    updateTime: post('/manage/updates/time'),
    updateNow: post('/manage/updates/now'),
    // Online info: the TMDB key and language for Find online.
    online: get('/manage/online'),
    onlineSettings: post('/manage/online'),
    // How files are prepared (scale 4K down to 1080p).
    settings: post('/manage/settings'),
    // Prepared videos in the other format than "Prepare videos as": all back in the queue.
    prepareAgain: post('/manage/queue/prepare-again'),
  },
})
