import { column as c, table } from 'remix/data-table'
import type { TableRow } from 'remix/data-table'

// Keep in sync with db/migrations.

export const libraryTypes = ['movies', 'shows', 'anime', 'podcasts', 'audiobooks', 'youtube'] as const
// Which versions a library's videos are prepared in.
export const libraryVersions = ['full', '720p', 'both'] as const
export type LibraryVersions = (typeof libraryVersions)[number]
// How a library keeps HDR and 10-bit videos: as they are, SDR only (8-bit, normal colours: plays on
// weak boxes, takes the least space), or both (an SDR copy next to the full version).
export const libraryColours = ['hdr', 'sdr', 'both'] as const
export type LibraryColours = (typeof libraryColours)[number]
export type LibraryType = (typeof libraryTypes)[number]

export const libraries = table({
  name: 'library',
  columns: {
    id: c.text(),
    name: c.text(),
    type: c.enum(libraryTypes),
    root_path: c.text(),
    created_at: c.integer(),
    // TMS may delete files in this folder (to its trash). See app/media/trash.ts.
    deletable: c.boolean(),
    // Which versions its videos are prepared in: the full version (as before),
    // 720p only, or both (a 720p copy made after the full one, to pick when playing).
    versions: c.enum(libraryVersions),
    // HDR and 10-bit videos: kept as they are ('hdr'), made SDR ('sdr'), or both (an SDR copy, table sdr_version).
    colours: c.enum(libraryColours),
  },
})

// Files deleted from a library's folder, waiting in its trash. See app/media/trash.ts.
export const trash = table({
  name: 'trash',
  columns: {
    id: c.text(),
    library_id: c.text(),
    relative_path: c.text(),
    title: c.text().nullable(),
    size: c.integer().nullable(),
    deleted_at: c.integer(),
  },
})

export type TrashEntry = TableRow<typeof trash>

export const users = table({
  name: 'user',
  columns: {
    id: c.text(),
    name: c.text(),
    created_at: c.integer(),
    // A code from app/ui/public/languages.ts; null means English.
    audio_language: c.text().nullable(),
  },
})

export const itemTypes = ['movie', 'episode', 'youtube', 'podcast', 'audiobook'] as const

export const mediaItems = table({
  name: 'media_item',
  columns: {
    id: c.text(),
    type: c.enum(itemTypes),
    title: c.text(),
    description: c.text().nullable(),
    cover: c.text().nullable(),
    reviewed: c.boolean(),
    created_at: c.integer(),
    updated_at: c.integer(),
  },
})

export const collectionTypes = ['show', 'season', 'channel', 'playlist', 'podcast', 'watch_later'] as const
// Where a show is listed.
export const showSections = ['shows', 'anime'] as const
export type ShowSection = (typeof showSections)[number]

export const collections = table({
  name: 'collection',
  columns: {
    id: c.text(),
    type: c.enum(collectionTypes),
    parent_id: c.text().nullable(),
    owner_id: c.text().nullable(),
    title: c.text(),
    year: c.integer().nullable(),
    number: c.integer().nullable(),
    section: c.enum(showSections).nullable(),
    description: c.text().nullable(),
    created_at: c.integer(),
  },
})

// Links on a collection (a channel's YouTube page, Patreon, website…), in order. See links.ts.
export const collectionLinks = table({
  name: 'collection_link',
  columns: {
    id: c.text(),
    collection_id: c.text(),
    position: c.integer(),
    label: c.text().nullable(),
    url: c.text(),
    created_at: c.integer(),
  },
})

export type CollectionLink = TableRow<typeof collectionLinks>

export const itemInCollection = table({
  name: 'item_in_collection',
  primaryKey: ['item_id', 'collection_id'],
  columns: {
    item_id: c.text(),
    collection_id: c.text(),
    position: c.integer().nullable(),
  },
})

export const episodeInfo = table({
  name: 'episode_info',
  primaryKey: 'item_id',
  columns: {
    item_id: c.text(),
    season: c.integer().nullable(),
    episode: c.integer().nullable(),
  },
})

// Where a movie is listed. Anime movies are listed in Anime only, mixed in with the shows.
export const movieSections = ['movies', 'anime'] as const
export type MovieSection = (typeof movieSections)[number]

export const movieInfo = table({
  name: 'movie_info',
  primaryKey: 'item_id',
  columns: {
    item_id: c.text(),
    year: c.integer().nullable(),
    section: c.enum(movieSections),
    // The show it belongs to, if any: shown on the show's page under Movies (not an episode).
    show_id: c.text().nullable(),
    // The film series it's part of (TMDB's collections, like James Bond), if any.
    series_id: c.text().nullable(),
  },
})

export const audiobookInfo = table({
  name: 'audiobook_info',
  primaryKey: 'item_id',
  columns: {
    item_id: c.text(),
    author: c.text().nullable(),
    narrator: c.text().nullable(),
  },
})

export const podcasts = table({
  name: 'podcast',
  primaryKey: 'collection_id',
  columns: {
    collection_id: c.text(),
    // May contain a private key: never show it in full.
    feed_url: c.text(),
    image_url: c.text().nullable(),
    link: c.text().nullable(),
    author: c.text().nullable(),
    auto_download: c.boolean(),
    checked_at: c.integer().nullable(),
    check_error: c.text().nullable(),
    // When it was hidden (Manage podcasts), or null.
    hidden_at: c.integer().nullable(),
  },
})

export const downloadStatuses = ['none', 'queued', 'downloading', 'done', 'failed'] as const

export const podcastInfo = table({
  name: 'podcast_info',
  primaryKey: 'item_id',
  columns: {
    item_id: c.text(),
    release_date: c.text().nullable(),
    // The episode's guid from the feed.
    feed_id: c.text().nullable(),
    audio_url: c.text().nullable(),
    duration: c.decimal(12, 3).nullable(),
    season: c.integer().nullable(),
    episode: c.integer().nullable(),
    download_status: c.enum(downloadStatuses),
    download_path: c.text().nullable(),
    download_error: c.text().nullable(),
  },
})

export type Podcast = TableRow<typeof podcasts>
export type PodcastInfo = TableRow<typeof podcastInfo>

export const processStatuses = ['none', 'queued', 'processing', 'done', 'failed'] as const
export type ProcessStatus = (typeof processStatuses)[number]

export const mediaFiles = table({
  name: 'media_file',
  columns: {
    id: c.text(),
    item_id: c.text(),
    library_id: c.text(),
    relative_path: c.text(),
    format: c.text().nullable(),
    size: c.integer().nullable(),
    duration: c.decimal(12, 3).nullable(),
    status: c.enum(['ok', 'missing']),
    created_at: c.integer(),
    process_status: c.enum(processStatuses),
    process_priority: c.integer(),
    queued_at: c.integer().nullable(),
    processed_at: c.integer().nullable(),
    process_error: c.text().nullable(),
    output_dir: c.text().nullable(),
    // The prepared video's height (after any scaling), for labels like "1080p".
    output_height: c.integer().nullable(),
    // JSON: [{ start, title }] in seconds within this file, and { title, artist, ... } from the file's tags.
    chapters: c.text().nullable(),
    tags: c.text().nullable(),
  },
})

export const smallStatuses = ['queued', 'processing', 'done', 'failed'] as const
export const smallSources = ['download', 'library'] as const

// A smaller 720p copy of a prepared video, made on request for downloading to the phone. Its files
// are in the file's output_dir, under 720p/.
export const smallVersions = table({
  name: 'small_version',
  primaryKey: 'file_id',
  columns: {
    file_id: c.text(),
    status: c.enum(smallStatuses),
    queued_at: c.integer().nullable(),
    done_at: c.integer().nullable(),
    size: c.integer().nullable(),
    error: c.text().nullable(),
    // Asked for by a download, or made because its library keeps both versions (runs after the
    // full versions waiting in the queue).
    source: c.enum(smallSources),
  },
})

export type SmallVersion = TableRow<typeof smallVersions>

// SDR copies: an HDR or 10-bit video also as 1080p, 8-bit, normal colours, for devices that
// can't play it smoothly (the Raspberry Pi 4). In the file's output_dir, under sdr/.
export const sdrVersions = table({
  name: 'sdr_version',
  primaryKey: 'file_id',
  columns: {
    file_id: c.text(),
    status: c.enum(smallStatuses),
    queued_at: c.integer().nullable(),
    done_at: c.integer().nullable(),
    size: c.integer().nullable(),
    error: c.text().nullable(),
  },
})

export type SdrVersion = TableRow<typeof sdrVersions>

export const copyVersions = ['1080p', '720p', 'sdr', '720p-sdr'] as const
export const extraPurposes = ['kept', 'export', 'download'] as const
export type CopyVersion = (typeof copyVersions)[number]
export type ExtraPurpose = (typeof extraPurposes)[number]

// More copies of a prepared video, next to the 720p and SDR ones: kept ('1080p' of a bigger video, '720p-sdr'), or
// made for one export or download and deleted after. Their folders: extraDir in app/media/prepared-place.ts.
export const extraVersions = table({
  name: 'extra_version',
  primaryKey: ['file_id', 'version', 'purpose'],
  columns: {
    file_id: c.text(),
    version: c.enum(copyVersions),
    purpose: c.enum(extraPurposes),
    status: c.enum(smallStatuses),
    queued_at: c.integer().nullable(),
    done_at: c.integer().nullable(),
    size: c.integer().nullable(),
    error: c.text().nullable(),
  },
})

export type ExtraVersion = TableRow<typeof extraVersions>

export const trackKinds = ['video', 'audio', 'subtitle'] as const

export const tracks = table({
  name: 'track',
  columns: {
    id: c.text(),
    file_id: c.text(),
    stream_index: c.integer(),
    kind: c.enum(trackKinds),
    codec: c.text().nullable(),
    details: c.text().nullable(),
    raw_language: c.text().nullable(),
    raw_title: c.text().nullable(),
    language: c.text().nullable(),
    name: c.text().nullable(),
    selected: c.boolean(),
    output_path: c.text().nullable(),
  },
})

export const notificationKinds = ['new_episodes', 'ready', 'scan', 'failed', 'downloaded', 'warning'] as const
export type NotificationKind = (typeof notificationKinds)[number]

export const notifications = table({
  name: 'notification',
  columns: {
    id: c.text(),
    kind: c.enum(notificationKinds),
    created_at: c.integer(),
    title: c.text(),
    count: c.integer(),
    item_ids: c.text(),
    collection_id: c.text().nullable(),
    library_type: c.text().nullable(),
    // Warnings: the page where it's fixed.
    link: c.text().nullable(),
  },
})
export type Notification = TableRow<typeof notifications>

export const notificationRead = table({
  name: 'notification_read',
  primaryKey: 'user_id',
  columns: {
    user_id: c.text(),
    read_at: c.integer(),
    cleared_at: c.integer(),
  },
})

// When a user last opened a podcast's page; episodes added after that count as new.
export const podcastSeen = table({
  name: 'podcast_seen',
  primaryKey: ['user_id', 'collection_id'],
  columns: {
    user_id: c.text(),
    collection_id: c.text(),
    seen_at: c.integer(),
    previous_seen_at: c.integer().nullable(),
  },
})

// App-wide settings chosen in Manage (see settings.ts).
// Every phone, tablet, TV box and browser that uses TMS: its own hidden id and a name.
export const deviceKinds = ['phone', 'tablet', 'computer', 'box', 'browser'] as const
export type DeviceKind = (typeof deviceKinds)[number]

export const devices = table({
  name: 'device',
  columns: {
    id: c.text(),
    name: c.text(),
    kind: c.enum(deviceKinds),
    created_at: c.integer(),
    last_seen: c.integer(),
    // What the TMS app reports about the device, as JSON; null for browsers.
    facts: c.text().nullable(),
  },
})
export type Device = TableRow<typeof devices>

export const settings = table({
  name: 'setting',
  primaryKey: 'key',
  columns: {
    key: c.text(),
    value: c.text(),
  },
})

export const progress = table({
  name: 'progress',
  primaryKey: ['user_id', 'item_id'],
  columns: {
    user_id: c.text(),
    item_id: c.text(),
    position: c.decimal(12, 3),
    finished: c.boolean(),
    updated_at: c.integer(),
  },
})

export const imageKinds = ['cover', 'banner', 'gallery'] as const
export type ImageKind = (typeof imageKinds)[number]

export const images = table({
  name: 'image',
  columns: {
    id: c.text(),
    item_id: c.text().nullable(),
    collection_id: c.text().nullable(),
    game_id: c.text().nullable(),
    kind: c.enum(imageKinds),
    position: c.integer(),
    width: c.integer().nullable(),
    height: c.integer().nullable(),
    created_at: c.integer(),
  },
})

// What a show (collection) or a movie (item) was matched with online, so finding it again is one click.
export const onlineSources = ['tmdb', 'anilist'] as const
export type OnlineSource = (typeof onlineSources)[number]

export const onlineMatches = table({
  name: 'online_match',
  columns: {
    id: c.text(),
    item_id: c.text().nullable(),
    collection_id: c.text().nullable(),
    source: c.enum(onlineSources),
    external_id: c.text(),
    matched_at: c.integer(),
    // When genres, people, studio and series were last fetched (null: still to do).
    details_at: c.integer().nullable(),
  },
})

export type OnlineMatch = TableRow<typeof onlineMatches>

// Genres and studios (from TMDB and AniList) of movies and shows. See app/media/extras.ts.
export const tagKinds = ['genre', 'studio'] as const
export type TagKind = (typeof tagKinds)[number]

export const tags = table({
  name: 'tag',
  columns: {
    id: c.text(),
    kind: c.enum(tagKinds),
    name: c.text(),
  },
})

export const mediaTags = table({
  name: 'media_tag',
  primaryKey: ['tag_id', 'item_id', 'collection_id'],
  columns: {
    tag_id: c.text(),
    item_id: c.text().nullable(),
    collection_id: c.text().nullable(),
    position: c.integer(),
  },
})

// Movies (items) and shows (collections) whose genres were changed by hand.
export const genresByHand = table({
  name: 'genre_by_hand',
  primaryKey: ['item_id', 'collection_id'],
  columns: {
    item_id: c.text().nullable(),
    collection_id: c.text().nullable(),
  },
})

export const people = table({
  name: 'person',
  columns: {
    id: c.text(),
    name: c.text(),
    tmdb_id: c.integer().nullable(),
  },
})

export const creditRoles = ['cast', 'director', 'creator'] as const
export type CreditRole = (typeof creditRoles)[number]

export const credits = table({
  name: 'credit',
  primaryKey: ['person_id', 'item_id', 'collection_id', 'role'],
  columns: {
    person_id: c.text(),
    item_id: c.text().nullable(),
    collection_id: c.text().nullable(),
    role: c.enum(creditRoles),
    character: c.text().nullable(),
    position: c.integer(),
  },
})

export const movieSeries = table({
  name: 'movie_series',
  columns: {
    id: c.text(),
    tmdb_id: c.integer(),
    title: c.text(),
  },
})

// Other names a show's files go by, lower case without punctuation (see showKey in media/guess.ts).
export const showAliases = table({
  name: 'show_alias',
  primaryKey: ['collection_id', 'name'],
  columns: {
    collection_id: c.text(),
    name: c.text(),
  },
})

export const suggestionStatuses = ['found', 'none', 'skip'] as const

// What TMS found online for a new file, shown in Manage › New files. See app/media/lookup.ts.
export const onlineSuggestions = table({
  name: 'online_suggestion',
  primaryKey: 'item_id',
  columns: {
    item_id: c.text(),
    status: c.enum(suggestionStatuses),
    tmdb_id: c.integer().nullable(),
    title: c.text().nullable(),
    year: c.integer().nullable(),
    show_title: c.text().nullable(),
    season: c.integer().nullable(),
    episode: c.integer().nullable(),
    overview: c.text().nullable(),
    poster: c.text().nullable(),
    backdrop: c.text().nullable(),
    looked_up_at: c.integer(),
    fill: c.enum(['all', 'show']).nullable(),
    filled_at: c.integer().nullable(),
  },
})

export type OnlineSuggestion = TableRow<typeof onlineSuggestions>

export type Image = TableRow<typeof images>
export type Library = TableRow<typeof libraries>
export type User = TableRow<typeof users>
export type Progress = TableRow<typeof progress>
export type MediaItem = TableRow<typeof mediaItems>
export type MediaFile = TableRow<typeof mediaFiles>
export type Track = TableRow<typeof tracks>
export type Collection = TableRow<typeof collections>

// --- Games ---

// A folder with games. Kept apart from library: see db/migrations/0021_games.
export const gameLibraries = table({
  name: 'game_library',
  columns: {
    id: c.text(),
    root_path: c.text(),
    created_at: c.integer(),
  },
})

// The console of a folder inside a games folder; only these folders are scanned.
export const gameFolders = table({
  name: 'game_folder',
  columns: {
    id: c.text(),
    library_id: c.text(),
    relative_path: c.text(),
    console: c.text(),
    created_at: c.integer(),
  },
})

export const games = table({
  name: 'game',
  columns: {
    id: c.text(),
    title: c.text(),
    // A console id from app/data/consoles.ts.
    console: c.text(),
    year: c.integer().nullable(),
    description: c.text().nullable(),
    // By name, separated by ", ".
    genres: c.text().nullable(),
    igdb_id: c.integer().nullable(),
    online_checked_at: c.integer().nullable(),
    // The tidied file name new files are matched on (see app/media/game-names.ts).
    scan_key: c.text(),
    // Other names it's known by (IGDB's), one per line; null until asked.
    other_names: c.text().nullable(),
    created_at: c.integer(),
    updated_at: c.integer(),
  },
})

export const gameFileKinds = ['rom', 'release', 'update', 'installer', 'disc'] as const
export type GameFileKind = (typeof gameFileKinds)[number]

export const gameFiles = table({
  name: 'game_file',
  columns: {
    id: c.text(),
    game_id: c.text(),
    library_id: c.text(),
    relative_path: c.text(),
    kind: c.enum(gameFileKinds),
    label: c.text().nullable(),
    size: c.integer().nullable(),
    status: c.enum(['ok', 'missing'] as const),
    created_at: c.integer(),
  },
})

export type GameFolder = TableRow<typeof gameFolders>
export type GameLibrary = TableRow<typeof gameLibraries>
export type Game = TableRow<typeof games>
export type GameFile = TableRow<typeof gameFiles>

// --- Music ---

// A folder with music. Kept apart from library: see db/migrations/0032_music.
export const musicLibraries = table({
  name: 'music_library',
  columns: {
    id: c.text(),
    root_path: c.text(),
    created_at: c.integer(),
  },
})

export const convertStatuses = ['none', 'queued', 'done', 'failed'] as const

// One song: one audio file, its info from the file's own tags (see app/media/music-scan.ts).
export const songs = table({
  name: 'song',
  columns: {
    id: c.text(),
    library_id: c.text(),
    relative_path: c.text(),
    title: c.text(),
    artist: c.text().nullable(),
    album: c.text().nullable(),
    album_artist: c.text().nullable(),
    track: c.integer().nullable(),
    disc: c.integer().nullable(),
    year: c.integer().nullable(),
    duration: c.decimal(12, 3).nullable(),
    codec: c.text().nullable(),
    bitrate: c.integer().nullable(),
    size: c.integer().nullable(),
    modified_at: c.integer().nullable(),
    // The audio data only (tags left out), so a rename or a tag edit is still the same song.
    audio_hash: c.text().nullable(),
    // A file name in <data>/music-covers.
    cover: c.text().nullable(),
    // Files browsers can't play get an AAC copy (see app/media/music-scan.ts).
    convert_status: c.enum(convertStatuses),
    convert_error: c.text().nullable(),
    status: c.enum(['ok', 'missing'] as const),
    created_at: c.integer(),
    updated_at: c.integer(),
  },
})

export const songPlays = table({
  name: 'song_play',
  columns: {
    id: c.text(),
    user_id: c.text(),
    song_id: c.text(),
    played_at: c.integer(),
  },
})

export type MusicLibrary = TableRow<typeof musicLibraries>
export type Song = TableRow<typeof songs>

export const musicRepeats = ['off', 'all', 'one'] as const
export type MusicRepeat = (typeof musicRepeats)[number]

// Where each user is in their music (see app/data/music-player.ts).
export const musicStates = table({
  name: 'music_state',
  primaryKey: 'user_id',
  columns: {
    user_id: c.text(),
    list: c.text(),
    label: c.text(),
    href: c.text().nullable(),
    song_ids: c.text(),
    at: c.integer(),
    song_id: c.text().nullable(),
    position: c.decimal(12, 3),
    shuffle: c.boolean(),
    repeat: c.enum(musicRepeats),
    counted: c.boolean(),
    updated_at: c.integer(),
  },
})

export const musicQueue = table({
  name: 'music_queue',
  columns: {
    id: c.text(),
    user_id: c.text(),
    song_id: c.text(),
    position: c.integer(),
    added_at: c.integer(),
  },
})

export type MusicState = TableRow<typeof musicStates>

export const playlists = table({
  name: 'playlist',
  columns: {
    id: c.text(),
    name: c.text(),
    owner_id: c.text(),
    shared: c.boolean(),
    created_at: c.integer(),
    updated_at: c.integer(),
  },
})

export const playlistSongs = table({
  name: 'playlist_song',
  columns: {
    id: c.text(),
    playlist_id: c.text(),
    song_id: c.text(),
    position: c.integer(),
    added_by: c.text().nullable(),
    added_at: c.integer(),
  },
})

export type Playlist = TableRow<typeof playlists>
export type PlaylistSong = TableRow<typeof playlistSongs>

// Deleting songs and Same song? (app/media/music-trash.ts, app/media/same-song.ts).
export const songTrash = table({
  name: 'song_trash',
  columns: {
    id: c.text(),
    song_id: c.text().nullable(),
    library_id: c.text(),
    relative_path: c.text(),
    title: c.text().nullable(),
    artist: c.text().nullable(),
    size: c.integer().nullable(),
    deleted_by: c.text().nullable(),
    deleted_at: c.integer(),
    // Deleted for good (the row stays for the deleted-songs list).
    gone_at: c.integer().nullable(),
  },
})

export const songFingerprints = table({
  name: 'song_fingerprint',
  primaryKey: 'song_id',
  columns: {
    song_id: c.text(),
    fingerprint: c.text().nullable(),
    error: c.text().nullable(),
    made_at: c.integer(),
  },
})

export const songPairKinds = ['ask', 'linked'] as const
export const songPairDecisions = ['same', 'different'] as const
export const songPairs = table({
  name: 'song_pair',
  columns: {
    id: c.text(),
    song_a: c.text(),
    song_b: c.text().nullable(),
    kind: c.enum(songPairKinds),
    score: c.decimal(6, 4),
    old_path: c.text().nullable(),
    new_path: c.text().nullable(),
    decision: c.enum(songPairDecisions).nullable(),
    decided_at: c.integer().nullable(),
    created_at: c.integer(),
  },
})

export type SongTrashEntry = TableRow<typeof songTrash>
export type SongPair = TableRow<typeof songPairs>
