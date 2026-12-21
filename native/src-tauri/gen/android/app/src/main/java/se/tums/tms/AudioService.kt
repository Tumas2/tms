package se.tums.tms

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.net.wifi.WifiManager
import android.os.SystemClock
import android.webkit.CookieManager
import android.view.KeyEvent
import android.webkit.WebView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.session.CommandButton
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.lang.ref.WeakReference
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

// Audiobooks and podcasts played by the app (window.tmsApp.audio, lib.rs → audio.rs → AudioPlugin →
// here): Media3's player in a media service, so they go on with the screen off and from chapter
// file to chapter file, with the notification, the lock screen and Bluetooth buttons, and Android
// keeps the app alive while it plays. The page drives it and follows 'tms-audio' events; where the
// listener got to is saved here (the page may be frozen): to TMS, or into the server's folder on
// the phone when TMS can't be reached (audio-progress.json, which sync.rs sends later).
// Songs played from a list: when one ends, or on previous/next, this player
// asks TMS for the next song itself (musicUrls), so music goes on with the screen off.
class AudioService : MediaSessionService() {
  companion object {
    private const val SAVE_EVERY_S = 10
    private const val BACK_MS = 15_000L
    private const val FORWARD_MS = 30_000L
    private val BACK = SessionCommand("tms.back15", Bundle.EMPTY)
    private val FORWARD = SessionCommand("tms.forward30", Bundle.EMPTY)
    private val PREVIOUS = SessionCommand("tms.previous", Bundle.EMPTY)
    private val NEXT = SessionCommand("tms.next", Bundle.EMPTY)
    // Previous goes back to the song's start first when it's further in than this
    private const val RESTART_S = 3.0
    // A song counts as played after this long (or when it plays to its end), as on TMS
    private const val PLAYED_MS = 30_000L
    // Now playing: told again this often while playing (TMS drops a playing entry after 45 s)
    private const val REPORT_EVERY_MS = 15_000L

    private val main = Handler(Looper.getMainLooper())
    @Volatile private var instance: AudioService? = null
    private val waiting = mutableListOf<(AudioService) -> Unit>()

    // The page's WebView (AudioPlugin sets it), for the events
    @Volatile var page: WeakReference<MainActivity>? = null

    // `block` on the main thread with the service, started first if needed
    fun with(context: Context, block: (AudioService) -> Unit) = main.post {
      val service = instance
      if (service != null) {
        block(service)
      } else {
        waiting.add(block)
        if (waiting.size == 1) context.startService(Intent(context, AudioService::class.java))
      }
    }

    // `block` with the service when it's running, else `otherwise` (main thread)
    fun ifRunning(block: (AudioService) -> Unit, otherwise: () -> Unit = {}) = main.post {
      instance?.let(block) ?: otherwise()
    }
  }

  // What's playing: the page's session (lib.rs adds dir, serverId and serverUrl). A song played
  // from a list has musicUrls: where this player asks TMS for the next and previous song itself.
  private class Book(val json: JSONObject) {
    val itemId: String = json.getString("itemId")
    val kind: String? = text(json, "kind")
    val musicNext: String? = json.optJSONObject("musicUrls")?.let { text(it, "next") }?.takeIf { it.startsWith("http") }
    val musicPrevious: String? = json.optJSONObject("musicUrls")?.let { text(it, "previous") }?.takeIf { it.startsWith("http") }
    val music: Boolean get() = musicNext != null && musicPrevious != null
    val title: String = text(json, "title") ?: ""
    val watchHref: String? = text(json, "watchHref")
    // Followed live by TMS's other screens (now playing): podcasts and books, not songs or mixes
    val followed: Boolean get() = !music && !mix && (kind == "podcast" || kind == "book")
    val subtitle: String? = text(json, "subtitle")
    val cover: String? = text(json, "cover")?.takeIf { it.startsWith("http") }
    val userId: String? = text(json, "userId")
    val serverUrl: String? = text(json, "serverUrl")?.takeIf { it.startsWith("http") }
    val dir: File? = text(json, "dir")?.let(::File)
    // Away from home a music list comes as one "mix": each song a part and a chapter
    val mix: Boolean = json.optBoolean("mix", false)
    val parts: List<Pair<String, Double>>
    // (start, title), by start
    val chapters: List<Pair<Double, String?>>
    // In a mix: the song each chapter is (by the same index)
    val songIds: List<String?>
    val offsets: DoubleArray
    val total: Double

    init {
      val partList = json.optJSONArray("parts") ?: JSONArray()
      parts = (0 until partList.length()).map { partList.getJSONObject(it) }
        .map { it.getString("src") to it.optDouble("duration", 0.0) }
      if (parts.isEmpty()) throw IllegalArgumentException("Nothing to play")
      val chapterList = json.optJSONArray("chapters") ?: JSONArray()
      val sorted = (0 until chapterList.length()).map { chapterList.getJSONObject(it) }
        .sortedBy { it.optDouble("start", 0.0) }
      chapters = sorted.map { it.optDouble("start", 0.0) to text(it, "title") }
      songIds = sorted.map { text(it, "songId") }
      offsets = DoubleArray(parts.size)
      var sum = 0.0
      parts.forEachIndexed { i, part ->
        offsets[i] = sum
        sum += part.second
      }
      total = sum
    }

    // A position in the whole item → (part, milliseconds into it)
    fun locate(position: Double): Pair<Int, Long> {
      val p = position.coerceIn(0.0, total)
      val index = offsets.indexOfLast { it <= p }.coerceAtLeast(0)
      return index to ((p - offsets[index]) * 1000).toLong()
    }

    fun chapterAt(position: Double): Int = chapters.indexOfLast { it.first <= position + 0.5 }

    // What each part plays from: its downloaded copy when the phone has one (also at home: no
    // waiting on Wi-Fi, and it goes on after leaving home), else TMS
    fun sources(): List<String> {
      val downloaded = downloadedFrom()
      return parts.map { (src, _) -> localCopy(src, downloaded) ?: src }
    }

    // A part's file in the server's folder on the phone (store.rs: <dir>/files/<its path on TMS>,
    // only there once whole): found by the address it was downloaded from (a podcast episode TMS
    // hasn't fetched plays from its feed's address, but is kept at /episode/<id>/audio), or by
    // TMS's own address or the app's offline server's
    private fun localCopy(src: String, downloaded: Map<String, String>): String? {
      downloaded[src]?.let { path -> fileAt(path)?.let { return it } }
      val uri = runCatching { Uri.parse(src) }.getOrNull() ?: return null
      if (uri.scheme != "http" && uri.scheme != "https") return null
      val server = serverUrl?.let(Uri::parse)
      val ours = uri.host == "127.0.0.1" || (server != null && uri.host == server.host && uri.port == server.port)
      return if (ours) fileAt(uri.encodedPath ?: return null) else null
    }

    private fun fileAt(path: String): String? {
      val folder = dir ?: return null
      val segments = path.split('/').drop(1)
      if (!path.startsWith("/") || segments.isEmpty() || segments.any { it.isEmpty() || it == "." || it == ".." }) return null
      val file = segments.fold(File(folder, "files")) { parent, name -> File(parent, name) }
      return if (file.isFile) Uri.fromFile(file).toString() else null
    }

    // The item's download on the phone (its pack, sync.rs): the address each file came from → its path
    private fun downloadedFrom(): Map<String, String> {
      val folder = dir ?: return emptyMap()
      val pack = runCatching { JSONObject(File(folder, "packs/$itemId.json").readText()) }.getOrNull() ?: return emptyMap()
      val files = pack.optJSONArray("files") ?: return emptyMap()
      return (0 until files.length()).mapNotNull { files.optJSONObject(it) }
        .mapNotNull { f -> text(f, "from")?.let { from -> text(f, "path")?.let { from to it } } }
        .toMap()
    }

    // Under the title in the notification: the chapter, else the author
    fun metadata(chapter: Int): MediaMetadata = MediaMetadata.Builder()
      .setTitle(title)
      .setArtist(chapters.getOrNull(chapter)?.second ?: subtitle)
      .setAlbumTitle(title)
      .setAlbumArtist(subtitle)
      .setArtworkUri(cover?.let(Uri::parse))
      .build()
  }

  private lateinit var player: ExoPlayer
  private lateinit var session: MediaSession
  private val io = Executors.newSingleThreadExecutor()
  private var book: Book? = null
  // Where the parts loaded play from (Book.sources() at the time)
  private var playingFrom: List<String> = emptyList()
  // The notification's buttons: back 15 / forward 30, or previous / next for songs
  private lateinit var bookButtons: List<CommandButton>
  private lateinit var songButtons: List<CommandButton>
  // Counts the asks for another song; only the newest answer is played
  private var musicAsked = 0
  private var ticks = 0
  private var chapter = -1
  // A mix's songs played (each counted for TMS's play history once it has played 30 s, or to its
  // end): the chapter being heard, for how long (in song time, seeks not counted), whether counted
  private var heardChapter = -1
  private var heardMs = 0L
  private var heardCounted = false
  private var lastTickAt = 0L
  private var lastSaved: Double? = null
  // Sleep: at this time (elapsedRealtime), or at this position (the chapter's end)
  private var sleepAt: Long? = null
  private var sleepAtPosition: Double? = null
  // Now playing (TMS's other screens): its own thread, so a slow or unreachable TMS doesn't hold up
  // progress saving; where the last entry went (to say it stopped), and when
  private val reportIo = Executors.newSingleThreadExecutor()
  private var reportedTo: Pair<String, String>? = null
  private var reportedAt = 0L
  private val reportNow = Runnable { report() }

  private val tick = object : Runnable {
    override fun run() {
      if (book == null) return
      onTick()
      main.postDelayed(this, 1_000)
    }
  }

  override fun onCreate() {
    super.onCreate()
    // Downloads (the app's own offline server) and TMS's files want the WebView's cookie
    val http = DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true)
    val files = ResolvingDataSource.Factory(DefaultDataSource.Factory(this, http)) { spec ->
      val cookie = runCatching { CookieManager.getInstance().getCookie(spec.uri.toString()) }.getOrNull()
      if (cookie.isNullOrEmpty()) spec else spec.withAdditionalHeaders(mapOf("Cookie" to cookie))
    }
    // MP3s with no Xing/Info/VBRI header (e.g. old 32 kb/s audiobooks) are otherwise unseekable
    // with no length: seek in them as constant bitrate
    val extractors = DefaultExtractorsFactory()
      .setConstantBitrateSeekingEnabled(true)
      .setConstantBitrateSeekingAlwaysEnabled(true)
    player = ExoPlayer.Builder(this)
      .setMediaSourceFactory(DefaultMediaSourceFactory(files, extractors))
      .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_SPEECH).build(), true)
      .setHandleAudioBecomingNoisy(true)
      .setWakeMode(C.WAKE_MODE_NETWORK)
      .setSeekBackIncrementMs(BACK_MS)
      .setSeekForwardIncrementMs(FORWARD_MS)
      .build()
    player.addListener(object : Player.Listener {
      override fun onIsPlayingChanged(isPlaying: Boolean) {
        if (!isPlaying) saveProgress()
        sendState()
        reportSoon()
      }

      // Held back (no audio focus: a call, or Android refusing it) or let go again
      override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) = reportSoon()
      override fun onPlaybackSuppressionReasonChanged(reason: Int) = reportSoon()

      override fun onPlaybackStateChanged(state: Int) {
        val current = book ?: return
        if (state != Player.STATE_ENDED) return
        // A mix's last song played to its end
        if (current.mix) countHeard()
        saveProgress(finished = true)
        // A song from a list: TMS says what plays next (the queue, the list, repeat); 'ended' only
        // when the list is over
        if (current.music) next(ended = true) else event("ended")
      }

      override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
        val current = book ?: return
        // A mix's song played to its end and the next one began (the tick hasn't seen it yet, as
        // both run on this thread, so the chapter heard is still the one that ended)
        if (current.mix && reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) {
          countHeard()
          hear(current.chapterAt(position()))
        }
        showChapter(current)
        reportSoon()
      }

      override fun onPlayerError(error: PlaybackException) {
        val current = book
        if (current != null && useDownloads(current)) return
        // Network and file errors while streaming: most likely away from home
        val unreachable = error.errorCode in 2000..2999 && playingFrom.getOrNull(player.currentMediaItemIndex)?.startsWith("http") == true
        val message = if (unreachable) "Can't reach TMS. Download it to listen away from home." else error.message ?: "The audio couldn't play"
        event("error") { put("message", message) }
      }
    })

    // Back 15 s and forward 30 s across the files, from the notification, lock screen and
    // Bluetooth (its next and previous buttons too); songs: the previous and next song
    val controls = object : ForwardingPlayer(player) {
      override fun seekBack() = skip(-BACK_MS / 1000.0)
      override fun seekForward() = skip(FORWARD_MS / 1000.0)
      override fun seekToNext() = next()
      override fun seekToNextMediaItem() = next()
      override fun seekToPrevious() = previous()
      override fun seekToPreviousMediaItem() = previous()
    }
    // The notification and lock screen: back 15 and forward 30 with their own icons, as custom
    // commands (with previous/next available, Android draws |◀ ▶| there, which looks like chapters).
    // Songs get previous and next instead, also as custom commands, so the buttons can swap.
    bookButtons = listOf(
      CommandButton.Builder(CommandButton.ICON_SKIP_BACK_15)
        .setDisplayName("Back 15 seconds")
        .setSessionCommand(BACK)
        .setSlots(CommandButton.SLOT_BACK)
        .build(),
      CommandButton.Builder(CommandButton.ICON_SKIP_FORWARD_30)
        .setDisplayName("Forward 30 seconds")
        .setSessionCommand(FORWARD)
        .setSlots(CommandButton.SLOT_FORWARD)
        .build(),
    )
    songButtons = listOf(
      CommandButton.Builder(CommandButton.ICON_PREVIOUS)
        .setDisplayName("Previous")
        .setSessionCommand(PREVIOUS)
        .setSlots(CommandButton.SLOT_BACK)
        .build(),
      CommandButton.Builder(CommandButton.ICON_NEXT)
        .setDisplayName("Next")
        .setSessionCommand(NEXT)
        .setSlots(CommandButton.SLOT_FORWARD)
        .build(),
    )
    val callback = object : MediaSession.Callback {
      override fun onConnect(session: MediaSession, controller: MediaSession.ControllerInfo): MediaSession.ConnectionResult {
        if (!session.isMediaNotificationController(controller)) return MediaSession.ConnectionResult.AcceptedResultBuilder(session).build()
        val playerCommands = MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS.buildUpon()
          .removeAll(
            Player.COMMAND_SEEK_TO_PREVIOUS,
            Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
            Player.COMMAND_SEEK_TO_NEXT,
            Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
          )
          .build()
        val sessionCommands = MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon()
          .add(BACK).add(FORWARD).add(PREVIOUS).add(NEXT)
          .build()
        return MediaSession.ConnectionResult.AcceptedResultBuilder(session)
          .setAvailablePlayerCommands(playerCommands)
          .setAvailableSessionCommands(sessionCommands)
          .setMediaButtonPreferences(buttons())
          .build()
      }

      override fun onCustomCommand(
        session: MediaSession,
        controller: MediaSession.ControllerInfo,
        customCommand: SessionCommand,
        args: Bundle,
      ): ListenableFuture<SessionResult> {
        when (customCommand.customAction) {
          BACK.customAction -> skip(-BACK_MS / 1000.0)
          FORWARD.customAction -> skip(FORWARD_MS / 1000.0)
          PREVIOUS.customAction -> previous()
          NEXT.customAction -> next()
        }
        return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
      }

      // Bluetooth and car buttons: next and previous (books: forward 30 s and back 15 s), fast-forward
      // forward 30 s and rewind back 15 s
      override fun onMediaButtonEvent(session: MediaSession, controllerInfo: MediaSession.ControllerInfo, intent: Intent): Boolean {
        @Suppress("DEPRECATION")
        val key = intent.getParcelableExtra<KeyEvent>(Intent.EXTRA_KEY_EVENT) ?: return false
        val press: () -> Unit = when (key.keyCode) {
          KeyEvent.KEYCODE_MEDIA_NEXT -> ({ next() })
          KeyEvent.KEYCODE_MEDIA_PREVIOUS -> ({ previous() })
          KeyEvent.KEYCODE_MEDIA_FAST_FORWARD, KeyEvent.KEYCODE_MEDIA_SKIP_FORWARD -> ({ skip(FORWARD_MS / 1000.0) })
          KeyEvent.KEYCODE_MEDIA_REWIND, KeyEvent.KEYCODE_MEDIA_SKIP_BACKWARD -> ({ skip(-BACK_MS / 1000.0) })
          else -> return false
        }
        if (key.action == KeyEvent.ACTION_DOWN) press()
        return true
      }
    }
    val open = PendingIntent.getActivity(
      this, 0,
      Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    session = MediaSession.Builder(this, controls)
      .setSessionActivity(open)
      .setCallback(callback)
      .build()
    addSession(session)

    instance = this
    val blocks = waiting.toList()
    waiting.clear()
    blocks.forEach { it(this) }
  }

  override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession = session

  // Swiped away from the recent apps: stops unless it's playing
  override fun onTaskRemoved(rootIntent: Intent?) {
    if (!player.playWhenReady || player.mediaItemCount == 0) stopSelf()
  }

  override fun onDestroy() {
    saveProgress()
    main.removeCallbacks(tick)
    instance = null
    book = null
    report()
    session.release()
    player.release()
    io.shutdown()
    reportIo.shutdown()
    super.onDestroy()
  }

  // --- The page's calls (main thread) ---

  fun play(options: JSONObject) {
    val json = options.getJSONObject("session")
    val next = Book(json)
    if (book != null) saveProgress()
    val wasMusic = book?.music
    book = next
    musicAsked++
    lastSaved = null
    clearSleep()
    if (wasMusic != next.music) session.setMediaButtonPreferences(buttons())
    val type = if (next.kind == "song") C.AUDIO_CONTENT_TYPE_MUSIC else C.AUDIO_CONTENT_TYPE_SPEECH
    if (player.audioAttributes.contentType != type) {
      player.setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(type).build(), true)
    }
    val start = json.optDouble("startPosition", 0.0).takeIf { it.isFinite() } ?: 0.0
    val sources = next.sources()
    android.util.Log.d("TMS", "audio: ${sources.count { it.startsWith("file:") }} of ${sources.size} part(s) from this device")
    load(next, sources, start)
    player.setPlaybackSpeed(options.optDouble("speed", 1.0).toFloat().coerceIn(0.5f, 3f))
    player.prepare()
    player.playWhenReady = options.optBoolean("autoplay", true)
    chapter = next.chapterAt(start)
    hear(chapter)
    lastTickAt = SystemClock.elapsedRealtime()
    main.removeCallbacks(tick)
    main.post(tick)
    reportSoon()
  }

  fun pause() {
    player.playWhenReady = false
  }

  fun resume() {
    if (player.playbackState == Player.STATE_ENDED) seek(0.0, true) else player.playWhenReady = true
  }

  fun seek(position: Double, play: Boolean?) {
    val current = book ?: return
    if (player.playbackState == Player.STATE_IDLE) player.prepare()
    val (index, ms) = current.locate(position)
    player.seekTo(index, ms)
    if (play != null) player.playWhenReady = play
    // A sleep at the chapter's end follows the new chapter
    if (sleepAtPosition != null) sleepAtPosition = chapterEnd(current, position)
    sendState()
    reportSoon()
  }

  fun skip(seconds: Double) {
    val current = book ?: return
    seek((position() + seconds).coerceIn(0.0, current.total), null)
  }

  // Songs: the next song (TMS picks it: the queue, the list, repeat); books: forward 30 s
  fun next(ended: Boolean = false) {
    val current = book ?: return
    val url = current.musicNext
    if (!current.music || url == null) return skip(FORWARD_MS / 1000.0)
    askForSong(current, url, if (ended) "ended=yes" else "", ended)
  }

  // Songs: back to the start, or the previous song when near it; books: back 15 s
  fun previous() {
    val current = book ?: return
    val url = current.musicPrevious
    if (!current.music || url == null) return skip(-BACK_MS / 1000.0)
    if (position() > RESTART_S) seek(0.0, null) else askForSong(current, url, "", false)
  }

  fun setSpeed(rate: Double) {
    player.setPlaybackSpeed(rate.toFloat().coerceIn(0.5f, 3f))
    sendState()
    reportSoon()
  }

  // Ends the session: where it got to is saved, the notification goes, TMS hears it stopped
  fun stop() {
    saveProgress()
    book = null
    report()
    clearSleep()
    main.removeCallbacks(tick)
    player.stop()
    player.clearMediaItems()
    stopSelf()
  }

  // kind: off, minutes (with minutes), chapter (at the end of this chapter), end (the item's end,
  // where it stops anyway)
  fun sleep(kind: String, minutes: Double) {
    clearSleep()
    val current = book ?: return
    when (kind) {
      "minutes" -> if (minutes > 0) sleepAt = SystemClock.elapsedRealtime() + (minutes * 60_000).toLong()
      "chapter" -> sleepAtPosition = chapterEnd(current, position())
    }
  }

  fun state(): JSONObject? {
    val current = book ?: return null
    return JSONObject()
      .put("itemId", current.itemId)
      .put("position", position())
      .put("total", current.total)
      .put("playing", playing())
      .put("speed", player.playbackParameters.speed.toDouble())
  }

  // --- Inside ---

  // The parts from these sources, at this position in the whole item
  private fun load(current: Book, sources: List<String>, position: Double) {
    val metadata = current.metadata(current.chapterAt(position))
    val items = sources.mapIndexed { i, src ->
      MediaItem.Builder().setUri(src).setMediaId("${current.itemId}:$i").setMediaMetadata(metadata).build()
    }
    val (index, ms) = current.locate(position)
    player.setMediaItems(items, index, ms)
    playingFrom = sources
  }

  // Streaming failed (TMS can't be reached, e.g. after leaving home) and parts have been downloaded
  // since it began: on from the phone's copies at the same place, as if nothing happened
  private fun useDownloads(current: Book): Boolean {
    val sources = current.sources()
    if (sources == playingFrom) return false
    android.util.Log.d("TMS", "audio: streaming failed, on from this device's copy")
    val position = position()
    val play = player.playWhenReady
    load(current, sources, position)
    player.prepare()
    player.playWhenReady = play
    return true
  }

  private fun buttons(): List<CommandButton> = if (book?.music == true) songButtons else bookButtons

  // Asks TMS for another song (the page may be frozen, so this player asks itself) and plays it.
  // With none (the list is over, or TMS can't be reached): a song that ended stays paused at its
  // start and the page hears 'ended'; a press does nothing.
  private fun askForSong(from: Book, url: String, body: String, ended: Boolean) {
    if (!ended) saveProgress()
    val asked = ++musicAsked
    // Between songs the player holds no locks: with the screen off the phone could sleep or drop
    // Wi-Fi before the answer comes, so they're held here until the next song is playing
    val wake = (getSystemService(Context.POWER_SERVICE) as PowerManager)
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "tms:music").apply { setReferenceCounted(false); acquire(20_000) }
    @Suppress("DEPRECATION")
    val wifi = runCatching {
      (applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
        .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "tms:music").apply { setReferenceCounted(false); acquire() }
    }.getOrNull()
    io.execute {
      val answer = postForm(url, body)
      main.post {
        runCatching { wifi?.release() }
        runCatching { wake.release() }
        if (asked != musicAsked || book !== from) return@post
        if (answer != null) {
          runCatching { playSong(from, answer, url) }.onFailure { if (ended) endOfList() }
        } else if (ended) {
          endOfList()
        }
      }
    }
  }

  private fun endOfList() {
    event("ended")
    seek(0.0, false)
  }

  // TMS's answer: its addresses are the server's own (/music/songs/…), so made whole here; what
  // the app added to the first song (dir, server, user, musicUrls) carries on
  private fun playSong(from: Book, answer: JSONObject, url: String) {
    val base = URL(url)
    val parts = answer.optJSONArray("parts") ?: JSONArray()
    for (i in 0 until parts.length()) {
      val part = parts.optJSONObject(i) ?: continue
      text(part, "src")?.let { part.put("src", URL(base, it).toString()) }
    }
    text(answer, "cover")?.let { answer.put("cover", URL(base, it).toString()) }
    for (key in listOf("dir", "serverId", "serverUrl", "userId", "musicUrls")) {
      if (answer.isNull(key) && !from.json.isNull(key)) answer.put(key, from.json.get(key))
    }
    answer.put("startPosition", 0)
    play(JSONObject().put("session", answer).put("autoplay", true).put("speed", player.playbackParameters.speed.toDouble()))
  }

  // A form POST with the WebView's cookie (TMS knows the user by it): the JSON answer, or none for
  // 204, an error or no connection
  private fun postForm(url: String, body: String): JSONObject? = try {
    val connection = URL(url).openConnection() as HttpURLConnection
    try {
      connection.connectTimeout = 4_000
      connection.readTimeout = 8_000
      connection.requestMethod = "POST"
      connection.doOutput = true
      connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
      runCatching { CookieManager.getInstance().getCookie(url) }.getOrNull()
        ?.takeIf { it.isNotEmpty() }
        ?.let { connection.setRequestProperty("Cookie", it) }
      connection.outputStream.use { it.write(body.toByteArray()) }
      if (connection.responseCode == 200) JSONObject(connection.inputStream.bufferedReader().use { it.readText() }) else null
    } finally {
      connection.disconnect()
    }
  } catch (_: Exception) {
    null
  }

  private fun position(): Double {
    val current = book ?: return 0.0
    val index = player.currentMediaItemIndex.coerceIn(0, current.parts.size - 1)
    return (current.offsets[index] + player.currentPosition / 1000.0).coerceIn(0.0, current.total)
  }

  private fun playing() = player.playWhenReady && player.playbackState != Player.STATE_ENDED && player.playbackState != Player.STATE_IDLE

  private fun chapterEnd(current: Book, position: Double): Double =
    current.chapters.firstOrNull { it.first > position + 0.5 }?.first ?: current.total

  private fun clearSleep() {
    sleepAt = null
    sleepAtPosition = null
  }

  private fun onTick() {
    val current = book ?: return
    val position = position()
    if (player.isPlaying && ++ticks % SAVE_EVERY_S == 0) saveProgress()
    val at = sleepAt
    val atPosition = sleepAtPosition
    if ((at != null && SystemClock.elapsedRealtime() >= at) || (atPosition != null && position >= atPosition - 0.25)) {
      clearSleep()
      pause()
    }
    val now = current.chapterAt(position)
    if (current.mix) heardTick(now)
    if (now != chapter) {
      chapter = now
      showChapter(current)
      event("chapter") { put("index", now) }
      reportSoon()
    }
    if (current.followed && audible() && SystemClock.elapsedRealtime() - reportedAt >= REPORT_EVERY_MS) report()
    sendState()
  }

  // --- A mix's plays (away from home): one row per song played, for TMS's play history ---

  // Starts listening to a chapter afresh (a new song, or one gone back to by seeking)
  private fun hear(index: Int) {
    heardChapter = index
    heardMs = 0
    heardCounted = false
  }

  // The time since the last tick goes to the chapter being heard, when playing (in song time, so
  // 30 s at double speed is 15 s of the clock); a seek to another chapter starts that one afresh
  private fun heardTick(now: Int) {
    val clock = SystemClock.elapsedRealtime()
    val elapsed = (clock - lastTickAt).coerceIn(0, 2_000)
    lastTickAt = clock
    if (now != heardChapter) {
      hear(now)
      return
    }
    if (!player.isPlaying) return
    heardMs += (elapsed * player.playbackParameters.speed).toLong()
    if (heardMs >= PLAYED_MS) countHeard()
  }

  // The chapter being heard counts as played (once per time through)
  private fun countHeard() {
    val current = book ?: return
    if (!current.mix || heardCounted) return
    val songId = current.songIds.getOrNull(heardChapter) ?: return
    heardCounted = true
    val user = current.userId ?: return
    val now = System.currentTimeMillis()
    val id = playId(now)
    val row = JSONObject()
      .put("user_id", user)
      .put("item_id", "pl:$id")
      .put("position", 0)
      .put("finished", false)
      .put("updated_at", now)
      .put("change", JSONObject().put("kind", "play").put("playId", id).put("songId", songId).put("at", now))
    io.execute {
      if (!send(current, user, row)) queue(current, row)
    }
  }

  // The chapter under the title: the playing file's item gets new words (playback goes on)
  private fun showChapter(current: Book) {
    val index = player.currentMediaItemIndex
    val item = player.currentMediaItem ?: return
    val metadata = current.metadata(chapter)
    if (item.mediaMetadata.artist == metadata.artist) return
    player.replaceMediaItem(index, item.buildUpon().setMediaMetadata(metadata).build())
  }

  // The page hears about it about once a second, only while the app is on screen
  private fun sendState() {
    val current = book ?: return
    if (!ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) return
    event("state") {
      put("position", position())
      put("playing", playing())
      put("speed", player.playbackParameters.speed.toDouble())
    }
  }

  // --- Now playing: TMS's other screens show what plays here, live. The page may be frozen with
  // the screen off, so this player tells TMS itself. ---

  private val device by lazy { deviceInfo(this) }

  // Play, pause, seek, speed, chapter and part changes: told at once (a moment later, so a burst of
  // them is one report)
  private fun reportSoon() {
    main.removeCallbacks(reportNow)
    main.postDelayed(reportNow, 250)
  }

  // What plays here, or that nothing does (entry null) when the last report said something did.
  // TMS answers { pause: true } when another screen pressed "Play here". Failures are skipped
  // quietly (away from home TMS can't be reached; progress is saved apart from this).
  private fun report() {
    main.removeCallbacks(reportNow)
    val current = book?.takeIf { it.followed }
    val user = current?.userId
    val url = current?.serverUrl
    val to = if (current != null && user != null && url != null) url to user else null
    val before = reportedTo
    if (before != null && before != to) postNowPlaying(before, JSONObject.NULL, null)
    reportedTo = to
    reportedAt = SystemClock.elapsedRealtime()
    if (current == null || to == null) return
    val entry = JSONObject()
      .put("itemId", current.itemId)
      .put("kind", current.kind)
      .put("title", current.title)
      .put("href", current.watchHref ?: JSONObject.NULL)
      .put("position", position())
      .put("playing", audible())
      .put("speed", player.playbackParameters.speed.toDouble())
    postNowPlaying(to, entry, current)
  }

  // Playing for the other screens: not while held back, or their position would run on without it
  private fun audible() = playing() && player.playbackSuppressionReason == Player.PLAYBACK_SUPPRESSION_REASON_NONE

  private fun postNowPlaying(to: Pair<String, String>, entry: Any, from: Book?) {
    val body = JSONObject()
      .put("user", to.second)
      .put("device", device.optString("id"))
      .put("deviceName", device.optString("name"))
      .put("entry", entry)
    val url = "${to.first}/api/now-playing"
    runCatching {
      reportIo.execute {
        val answer = postJson(url, body)
        if (from != null && answer?.optBoolean("pause") == true) {
          android.util.Log.d("TMS", "now playing: another screen pressed Play here, pausing")
          main.post { if (book === from) pause() }
        }
      }
    }
  }

  // A JSON POST with the WebView's cookie: the JSON answer, or none
  private fun postJson(url: String, body: JSONObject): JSONObject? = try {
    val connection = URL(url).openConnection() as HttpURLConnection
    try {
      connection.connectTimeout = 3_000
      connection.readTimeout = 5_000
      connection.requestMethod = "POST"
      connection.doOutput = true
      connection.setRequestProperty("Content-Type", "application/json")
      runCatching { CookieManager.getInstance().getCookie(url) }.getOrNull()
        ?.takeIf { it.isNotEmpty() }
        ?.let { connection.setRequestProperty("Cookie", it) }
      connection.outputStream.use { it.write(body.toString().toByteArray()) }
      if (connection.responseCode in 200..299) {
        runCatching { JSONObject(connection.inputStream.bufferedReader().use { it.readText() }) }.getOrNull()
      } else {
        null
      }
    } finally {
      connection.disconnect()
    }
  } catch (_: Exception) {
    null
  }

  private fun event(type: String, fill: JSONObject.() -> Unit = {}) {
    val current = book ?: return
    val detail = JSONObject().put("type", type).put("itemId", current.itemId).apply(fill)
    val webView: WebView = page?.get()?.webView ?: return
    main.post { webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('tms-audio', { detail: $detail }))", null) }
  }

  // --- Progress (the page may be frozen): to TMS, else waiting on the phone for sync.rs ---

  private fun saveProgress(finished: Boolean = false) {
    val current = book ?: return
    val position = if (finished) current.total else position()
    if (!finished && lastSaved != null && kotlin.math.abs(position - lastSaved!!) < 1) return
    lastSaved = position
    val now = System.currentTimeMillis()
    remember(current, position, now)
    // A mix's place is for the offline pages only: TMS would take its whole-list position as the
    // first song's (and count that song twice); its songs reach TMS as play rows (countHeard)
    if (current.mix) return
    val user = current.userId ?: return
    val row = JSONObject()
      .put("user_id", user)
      .put("item_id", current.itemId)
      .put("position", position)
      .put("finished", finished)
      .put("updated_at", now)
    io.execute {
      if (!send(current, user, row)) queue(current, row)
    }
  }

  private fun send(current: Book, user: String, row: JSONObject): Boolean = try {
    val url = current.serverUrl ?: throw IllegalStateException("No server")
    val connection = URL("$url/api/offline/progress").openConnection() as HttpURLConnection
    try {
      connection.connectTimeout = 4_000
      connection.readTimeout = 8_000
      connection.requestMethod = "POST"
      connection.doOutput = true
      connection.setRequestProperty("Content-Type", "application/json")
      val body = JSONObject().put("userId", user).put("rows", JSONArray().put(row)).put("items", JSONArray().put(current.itemId))
      connection.outputStream.use { it.write(body.toString().toByteArray()) }
      connection.responseCode in 200..299
    } finally {
      connection.disconnect()
    }
  } catch (_: Exception) {
    false
  }

  // Waiting for TMS: the newest row per user and item. sync.rs takes the file by renaming it.
  private fun queue(current: Book, row: JSONObject) {
    val dir = current.dir ?: return
    synchronized(AudioService::class.java) {
      val file = File(dir, "audio-progress.json")
      val rows = runCatching { JSONArray(file.readText()) }.getOrDefault(JSONArray())
      val kept = JSONArray()
      for (i in 0 until rows.length()) {
        val r = rows.optJSONObject(i) ?: continue
        if (r.optString("user_id") == row.optString("user_id") && r.optString("item_id") == row.optString("item_id")) continue
        kept.put(r)
      }
      kept.put(row)
      writeAtomically(file, kept.toString())
    }
  }

  // Where each item got to on this phone, sent or not, for the offline pages (positions())
  private fun remember(current: Book, position: Double, at: Long) {
    val dir = current.dir ?: return
    synchronized(AudioService::class.java) {
      val file = File(dir, "audio-positions.json")
      val all = runCatching { JSONObject(file.readText()) }.getOrDefault(JSONObject())
      all.put(current.itemId, JSONObject().put("position", position).put("updatedAt", at))
      writeAtomically(file, all.toString())
    }
  }

  private fun writeAtomically(file: File, text: String) {
    file.parentFile?.mkdirs()
    val part = File(file.path + ".part")
    part.writeText(text)
    part.renameTo(file)
  }
}

// A play's id: its time (zero-padded milliseconds, so ids sort by when) and random letters. Unique
// per play, as TMS counts each id once and the app keeps one row per id.
private fun playId(at: Long): String =
  at.toString().padStart(13, '0') + (1..8).map { ('a'..'z').random() }.joinToString("")

// A string from the page's JSON: none for null, missing or empty (optString gives "null")
private fun text(json: JSONObject, key: String): String? =
  if (json.isNull(key)) null else json.optString(key, "").ifEmpty { null }

// Positions kept in a server's folder (positions()): [{ itemId, position, updatedAt }]
fun audioPositions(dir: String?): JSONArray {
  val out = JSONArray()
  val file = File(dir ?: return out, "audio-positions.json")
  val all = synchronized(AudioService::class.java) { runCatching { JSONObject(file.readText()) }.getOrNull() } ?: return out
  for (itemId in all.keys()) {
    val row = all.optJSONObject(itemId) ?: continue
    out.put(JSONObject().put("itemId", itemId).put("position", row.optDouble("position")).put("updatedAt", row.optLong("updatedAt")))
  }
  return out
}
