package se.tums.tms

import android.content.pm.ActivityInfo
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.ViewGroup
import android.webkit.CookieManager
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.lifecycleScope
import com.swordfish.libretrodroid.GLRetroView
import com.swordfish.libretrodroid.GLRetroViewData
import com.swordfish.libretrodroid.Variable
import com.swordfish.libretrodroid.ViewportAlignment
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.apache.commons.compress.archivers.sevenz.SevenZFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLDecoder
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.locks.ReentrantLock
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream
import java.util.zip.InflaterInputStream
import java.util.zip.ZipInputStream

// Games played natively in the app: libretro emulators through
// LibretroDroid, full screen over the TMS play page. The page drives it through
// window.tmsApp.games (lib.rs → GamesPlugin → here), the same contract as the TMS box's
// tmsApp.box.games, and hears back through 'tms-box-game' events.
//
// The game's view sits over the page. The pause menu is the page's own: the game pauses, its
// picture goes to the page, and the page comes on top.
class GameHost(private val activity: MainActivity) {
  companion object {
    // TMS's list (GET /api/emulators) says which consoles play, with which emulator and file.
    // These are only for a TMS without a list (libretro's nightly, its own build names).
    private val NIGHTLY = mapOf(
      "gb" to "gambatte",
      "gba" to "mgba",
      "nds" to "melonds",
      "nes" to "fceumm",
      "snes" to "snes9x",
      "n64" to "mupen64plus_next_gles3",
      "segaMS" to "genesis_plus_gx",
      "segaMD" to "genesis_plus_gx",
      "segaGG" to "genesis_plus_gx",
      "psx" to "pcsx_rearmed",
    )

    // Consoles with an analog stick; on the others the left stick works the D-pad.
    private val ANALOG = setOf("n64", "ps2")

    // Emulators from a TMS without its own list (before pinned emulators): libretro's nightly
    private const val CORE_SERVER = "https://buildbot.libretro.com/nightly/android/latest"
    private const val SAVE_CHECK_MS = 5_000L
    private const val START_HOLD_MS = 1_000L
    // Room left on the phone after a download or an unpack
    private const val SPARE_BYTES = 100L * 1024 * 1024
    private val ID = Regex("[A-Za-z0-9_-]{1,64}")
    private val DISC_FILES = listOf("m3u", "cue", "chd", "pbp", "iso")
    // A PS2 BIOS dump's files (app/media/ps2-bios.ts); the BIOS itself is 4 MB
    private val BIOS_NAME = Regex("[\\w .()+-]{1,80}\\.(bin|rom0|rom1|rom2|erom|nvm|mec)", RegexOption.IGNORE_CASE)
    private const val BIOS_SIZE = 4L * 1024 * 1024
    private val NOT_GAMES = setOf("txt", "nfo", "sfv", "jpg", "jpeg", "png", "url", "pdf", "md", "htm", "html", "db")
  }

  private val main = Handler(Looper.getMainLooper())
  private val io = Executors.newSingleThreadExecutor()
  // Fetches for playing start at once; Downloads go one at a time
  private val fetchPool = Executors.newCachedThreadPool()
  private val queue = Executors.newSingleThreadExecutor()
  // The page's list, keep and remove, and tidying up at home
  private val chores = Executors.newSingleThreadExecutor()
  private val sessions = AtomicInteger(0)
  private val root = File(activity.filesDir, "games")
  private val abi = Build.SUPPORTED_ABIS.firstOrNull { it == "arm64-v8a" || it == "x86_64" }
  private val coreLock = Any()

  @Volatile private var current: Session? = null
  // Games being got onto the phone, by file id
  private val fetches = HashMap<String, Fetch>()

  init {
    // From before save states per device: the quick saves and the Resume copies kept on the phone
    chores.execute {
      File(root, "states").deleteRecursively()
      File(root, "resume").deleteRecursively()
    }
  }

  // A download or an unpack checks this, and stops
  private interface Stoppable {
    val stopped: Boolean
  }

  private inner class Session(
    val id: Int,
    val romUrl: String,
    val fileId: String,
    // The game's own save is kept under this id: the first disc's file id for every disc of a
    // game (they share one memory card), else the file id
    val saveId: String,
    val core: String,
    val save: ByteArray?,
    // The page uploads this session's 'save' events to TMS (false away from home)
    val uploads: Boolean,
    // For the games index: gameId, title, console, coverUrl
    val info: JSONObject,
    // The phone's save that TMS doesn't have yet: sent to the page as soon as the game starts
    val sendAtStart: ByteArray?,
  ) : LifecycleOwner, Stoppable {
    val registry = LifecycleRegistry(this)
    override val lifecycle: Lifecycle get() = registry
    @Volatile override var stopped = false
    @Volatile var menuOpen = false
    var view: GLRetroView? = null
    var lastSave: String? = if (sendAtStart != null) null else save?.let { checksum(it) }
    val saveLock = ReentrantLock()
    var back: OnBackPressedCallback? = null
    var orientationBefore = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    // Controller buttons held, per port, for Select + Start and holding Start
    val held = mutableSetOf<String>()
    var startHold: Runnable? = null
    // Triggers that only come as axes, sent to the game as L2/R2
    val triggers = mutableMapOf<String, Boolean>()
    // In the menu: the stick moves up and down like the D-pad
    var stickY = 0
    // On-screen controls (TouchPads), shown without a controller
    var pads: TouchPads? = null
    var padsShown = false
    // The picture taken when the menu opened (a small JPEG), for save states
    @Volatile var picture: ByteArray? = null
    // PS2: the game had no memory card, so the core formats a new one (not progress: not sent)
    @Volatile var newCard = false
  }

  // Getting a game and its emulator onto the phone: by playing it, or by Download. One per game:
  // playing a game that's downloading waits for that download.
  private inner class Fetch(val options: JSONObject, @Volatile var forPlay: Boolean) : Stoppable {
    val fileId: String = options.getString("fileId")
    val romUrl: String = options.getString("romUrl")
    val core: String = options.getString("core")
    val title: String = options.optString("title", "").ifEmpty { "the game" }
    // Plays waiting for it: they get its progress
    val sessions = CopyOnWriteArrayList<Session>()
    val started = AtomicBoolean(false)
    val done = CountDownLatch(1)
    // Downloading or unpacking (not just finding the game's already here)
    @Volatile var working = false
    @Volatile var status = "downloading"
    @Volatile var percent = 0
    @Volatile var removed = false
    // Stopped before the end (not failed)
    @Volatile var cancelled = false
    @Volatile var error: String? = null
    // The emulator and the game, when done
    @Volatile var paths: Pair<String, String>? = null
    // Got for a play only: it stops when that play is left. A Download only when removed.
    override val stopped: Boolean get() = removed || (forPlay && sessions.all { it.stopped })
  }

  // --- The page's calls (window.tmsApp.games) ---

  // PS2 not on x86_64 (Android's emulator): there LRPS2 can't place its recompiled code near
  // itself, and stops the app; phones are arm64
  fun canPlay(console: String): Boolean =
    abi != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && coreFile(console) != null &&
      !(console == "ps2" && abi == "x86_64")

  // Starts a game: answers with the session number at once; downloading, unpacking and starting
  // happen after, with 'progress' events, then the game comes on top.
  fun play(options: JSONObject): Int {
    val core = options.getString("core")
    if (!canPlay(core)) throw IllegalArgumentException("This phone can't play $core games")
    val fileId = options.getString("fileId")
    if (!fileId.matches(ID)) throw IllegalArgumentException("Bad game file")
    val saveId = saveIdOf(options)
    val given = options.optString("save", "").takeIf { it.isNotEmpty() && !options.isNull("save") }
      ?.let { Base64.decode(it, Base64.DEFAULT) }
    val uploads = !options.has("uploads") || options.optBoolean("uploads", true)
    // The phone keeps its own copy of the game's save. Played away from home, it's newer than
    // TMS's: it wins, and goes to TMS at the start of the next session that uploads.
    // A blank copy (an older app kept one) is no save: it goes, with its mark
    val local = localSave(saveId)?.takeUnless { blank(it) } ?: run {
      localSaveFile(saveId).delete()
      pendingMark(saveId).delete()
      null
    }
    var pending = local != null && pendingMark(saveId).exists()
    // Newest wins: a save TMS got after the phone's waiting one was made
    // (played on another device since) replaces it; saveSavedAt is when TMS got its save.
    val theirsAt = options.optLong("saveSavedAt", 0L)
    if (pending && given != null && theirsAt > localSaveFile(saveId).lastModified()) {
      pendingMark(saveId).delete()
      pending = false
    }
    val save = when {
      local != null && pending && uploads -> local
      given == null && local != null -> local
      else -> given
    }
    val sendAtStart = if (local != null && pending && uploads) local else null
    val session = Session(sessions.incrementAndGet(), options.getString("romUrl"), fileId, saveId, core, save, uploads, options, sendAtStart)
    onMain {
      current?.let { end(it, sendSave = true) }
      current = session
    }
    io.execute { prepare(session) }
    return session.id
  }

  fun stop() = onMain { current?.let { end(it, sendSave = false) } }

  fun menu(open: Boolean) = onMain {
    val session = current ?: return@onMain
    if (open) openMenu(session) else resume(session)
  }

  // Quit (save states: stateSave, stateLoad).
  fun command(name: String, done: (String?) -> Unit) {
    val session = current ?: return done("No game is running")
    when (name) {
      "quit" -> onMain {
        end(session, sendSave = true)
        event(session, "closed")
        done(null)
      }
      else -> done("Unknown command $name")
    }
  }

  // --- Save states: slots on TMS; the page picks the slot and gives its URLs ---

  // What this phone's states are tagged with: they load only in the emulator that made them.
  // libretro:<core>:<snapshot> for an emulator TMS pins (the same on every app, so the state
  // loads on any of them); phone:<core> for libretro's nightly. The core is this phone's build:
  // N64 is mupen64plus_next_gles3, whose states show black on the box's mupen64plus_next, so
  // they stay apart. PS2's also name the processor (libretro:pcsx2:<snapshot>:aarch64): LRPS2's
  // x86_64 and arm64 builds can't load each other's, as on the desktop app (emulator_tag in
  // desktop/games.rs).
  fun emulatorId(console: String): String {
    val manifest = manifest()
    val name = coreFile(console, manifest) ?: return "phone:$console"
    val lib = name.removeSuffix("_libretro_android.so")
    val listed = manifest?.optJSONObject("consoles")?.let { text(it, console) } != null
    val installed = if (File(root, "cores/$abi/$name").exists()) text(installedCores(), name) ?: "nightly" else null
    val snapshot = installed ?: pinned(manifest, console)?.snapshot
    val arch = if (console == "ps2") ":" + (if (abi == "arm64-v8a") "aarch64" else abi) else ""
    return if (listed && snapshot != null && snapshot != "nightly") "libretro:$lib:$snapshot$arch" else "phone:$lib"
  }

  // A state of the running game (paused in the menu), gzipped and POSTed to `url` (one of this
  // device's slots on TMS), with the menu's picture to `pictureUrl`.
  fun stateSave(options: JSONObject, done: (JSONObject?, String?) -> Unit) {
    val session = current
    val view = session?.view
    if (session == null || view == null) return done(null, "No game is running")
    val url = text(options, "url") ?: return done(null, "Save states are kept on TMS: connect to it first")
    val pictureUrl = text(options, "pictureUrl")
    fetchPool.execute {
      try {
        // Paused (the menu): straight away; playing: between two frames
        val state = gzip(view.serializeState(!session.menuOpen))
        val picture = session.picture
        val emulator = emulatorId(session.core)
        post(url, state, "application/octet-stream", emulator)
        val pictureSent = pictureUrl != null && picture != null &&
          runCatching { post(pictureUrl, picture, "image/jpeg", emulator) }.isSuccess
        done(JSONObject()
          .put("emulator", emulator)
          .put("picture", picture?.let { "data:image/jpeg;base64," + Base64.encodeToString(it, Base64.NO_WRAP) } ?: JSONObject.NULL)
          .put("pictureSent", pictureSent), null)
      } catch (e: Exception) {
        done(null, e.message ?: "The game couldn't be saved")
      }
    }
  }

  // Loads a state from TMS into the running game
  fun stateLoad(options: JSONObject, done: (String?) -> Unit) {
    val session = current
    val view = session?.view
    if (session == null || view == null) return done("No game is running")
    val url = text(options, "url") ?: return done("No save state given")
    fetchPool.execute {
      try {
        val state = get(url) ?: throw IllegalStateException("This save state isn't on TMS")
        if (!view.unserializeState(unpackState(state), !session.menuOpen)) throw IllegalStateException("This save didn't load in this emulator")
        done(null)
      } catch (e: Exception) {
        done(e.message ?: "The save state didn't load")
      }
    }
  }

  // The state a play starts from (resumeUrl: a slot the user picked on the game's page), or null:
  // from the game's own save
  private fun startState(session: Session): ByteArray? {
    val url = text(session.info, "resumeUrl") ?: return null
    return try {
      get(url) ?: throw IllegalStateException("This save state isn't on TMS")
    } catch (e: Exception) {
      event(session, "resume-failed") { put("message", e.message ?: "The save state couldn't be fetched") }
      null
    }
  }

  private fun connect(url: String): HttpURLConnection = (URL(url).openConnection() as HttpURLConnection).apply {
    connectTimeout = 15_000
    readTimeout = 60_000
    CookieManager.getInstance().getCookie(url)?.let { setRequestProperty("Cookie", it) }
  }

  // A save state or its picture, to TMS
  private fun post(url: String, body: ByteArray, type: String, emulator: String) {
    val connection = connect(url)
    try {
      connection.requestMethod = "POST"
      connection.doOutput = true
      connection.setRequestProperty("Content-Type", type)
      connection.setRequestProperty("x-tms-device", "phone")
      connection.setRequestProperty("x-tms-emulator", emulator)
      connection.setFixedLengthStreamingMode(body.size)
      connection.outputStream.use { it.write(body) }
      val code = connection.responseCode
      if (code !in 200..299) throw IllegalStateException("Couldn't save to TMS (HTTP $code)")
    } finally {
      connection.disconnect()
    }
  }

  // A save state from TMS; null when there's none
  private fun get(url: String): ByteArray? {
    val connection = connect(url)
    try {
      val code = connection.responseCode
      if (code == 404) return null
      if (code !in 200..299) throw IllegalStateException("Couldn't get the save state from TMS (HTTP $code)")
      return connection.inputStream.use { it.readBytes() }
    } finally {
      connection.disconnect()
    }
  }

  // States are big (an N64 one 16.8 MB), and gzip well (1 MB)
  private fun gzip(data: ByteArray): ByteArray =
    ByteArrayOutputStream().also { out -> GZIPOutputStream(out).use { it.write(data) } }.toByteArray()

  // A state as the emulator takes it. Anyone may gzip a state; RetroArch (the TV box, the desktop
  // app) compresses its own (#RZIP) and wraps the emulator's data (RASTATE). The first bytes say
  // which.
  private fun unpackState(data: ByteArray): ByteArray {
    var bytes = data
    if (bytes.size > 2 && bytes[0] == 0x1f.toByte() && bytes[1] == 0x8b.toByte()) bytes = GZIPInputStream(bytes.inputStream()).use { it.readBytes() }
    if (startsWith(bytes, "#RZIPv")) bytes = unrzip(bytes)
    if (startsWith(bytes, "RASTATE")) bytes = rastateMemory(bytes)
    return bytes
  }

  private fun startsWith(data: ByteArray, text: String) =
    data.size >= text.length && text.indices.all { data[it] == text[it].code.toByte() }

  // RetroArch's compressed states: "#RZIPv1#", the block size and the full size (20 bytes), then
  // blocks of [size, zlib data]
  private fun unrzip(data: ByteArray): ByteArray {
    val buffer = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN)
    val out = ByteArrayOutputStream(buffer.getLong(12).coerceIn(0, 64L shl 20).toInt())
    var pos = 20
    while (pos + 4 <= data.size) {
      val size = buffer.getInt(pos)
      pos += 4
      InflaterInputStream(ByteArrayInputStream(data, pos, size)).use { it.copyTo(out) }
      pos += size
    }
    return out.toByteArray()
  }

  // RetroArch's state wrapper: "RASTATE", a version byte, then blocks of [type, size, data], each
  // padded to 8 bytes. The emulator's own state is the MEM block.
  private fun rastateMemory(data: ByteArray): ByteArray {
    val buffer = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN)
    var pos = 8
    while (pos + 8 <= data.size) {
      val type = String(data, pos, 4, Charsets.US_ASCII)
      val size = buffer.getInt(pos + 4)
      if (type == "MEM ") return data.copyOfRange(pos + 8, pos + 8 + size)
      if (type == "END ") break
      pos += 8 + ((size + 7) and 7.inv())
    }
    throw IllegalStateException("This save state has no game in it")
  }

  // --- Getting the emulator and the game ---

  private fun saveIdOf(options: JSONObject): String =
    text(options, "saveId")?.takeIf { it.matches(ID) } ?: options.getString("fileId")

  // Gets the game onto the phone (or waits for its download), then starts it.
  private fun prepare(session: Session) {
    try {
      var fetch = fetchFor(session.info, forPlay = true, session = session)
      while (true) {
        while (!fetch.done.await(250, TimeUnit.MILLISECONDS)) {
          if (session.stopped) return
        }
        if (session.stopped) return
        // It stopped just as this play joined it (the game was left a moment ago): again
        if (!fetch.cancelled || fetch.removed) break
        fetch = fetchFor(session.info, forPlay = true, session = session)
      }
      val (core, game) = fetch.paths ?: throw IllegalStateException(
        fetch.error ?: if (fetch.removed) "The game was removed from the phone" else "The game couldn't start"
      )
      recordGame(session.info, played = true)
      val state = startState(session)
      if (session.core == "ps2") placeCard(session)
      main.post { start(session, core, game, state) }
    } catch (e: Throwable) {
      if (session.stopped) return
      event(session, "error") { put("message", e.message ?: "The game couldn't start") }
      onMain { end(session, sendSave = false) }
    }
  }

  // The fetch for this game: the one already going (a Download, or the last play), or a new one.
  // Plays start theirs at once; Downloads wait their turn, unless the game is played.
  private fun fetchFor(options: JSONObject, forPlay: Boolean, session: Session?): Fetch {
    val fileId = options.getString("fileId")
    synchronized(fetches) {
      val fetch = fetches[fileId]?.also { if (!forPlay) it.forPlay = false }
        ?: Fetch(options, forPlay).also { fetches[fileId] = it }
      if (session != null) {
        fetch.sessions.add(session)
        fetchPool.execute { run(fetch) }
      } else {
        queue.execute { run(fetch) }
      }
      return fetch
    }
  }

  private fun run(fetch: Fetch) {
    if (!fetch.started.compareAndSet(false, true)) return
    var ok = false
    try {
      val core = ensureCore(fetch)
      if (fetch.core == "ps2") ensureBios(fetch)
      val game = ensureGame(fetch)
      if (fetch.stopped) throw IllegalStateException("Stopped")
      recordGame(fetch.options, played = false)
      fetch.paths = core to game
      ok = true
    } catch (e: Throwable) {
      // Throwable: running out of memory unpacking must say so too, not just stop
      if (fetch.stopped) {
        fetch.cancelled = true
      } else {
        fetch.error = if (e is OutOfMemoryError) "Not enough memory to unpack this game" else e.message ?: "The game couldn't be downloaded"
      }
    } finally {
      if (fetch.working) DownloadService.set(activity, "game:${fetch.fileId}", null)
      synchronized(fetches) { fetches.remove(fetch.fileId, fetch) }
      if (!ok) failed(fetch)
      fetch.done.countDown()
      gamesChanged()
    }
    if (!ok) return
    fetchCover(fetch.options)
    // Downloading it from TMS means being at home (a game already here may be played anywhere)
    if (fetch.working) chores.execute { tidy() }
  }

  // What a fetch that didn't finish leaves: a game kept on the phone (Downloaded, or played
  // before) its partial download and what went wrong, and it carries on at home; a first play
  // nothing.
  private fun failed(fetch: Fetch) {
    try {
      val dir = File(root, "roms/${fetch.fileId}")
      if (File(dir, "start").exists()) return
      val kept = !fetch.removed && updateIndex { index ->
        index.optJSONObject(fetch.fileId)?.takeIf { it.optString("kind") == "downloaded" }
          ?.put("error", fetch.error ?: "The download stopped")
      } != null
      if (!kept) dir.deleteRecursively()
    } catch (_: Exception) {
    }
  }

  // Awake with the screen off while something downloads: Android cuts a background app's
  // network, which stopped downloads. Not for a game that's already on the phone.
  private fun stayAwake(fetch: Fetch) {
    if (fetch.working) return
    fetch.working = true
    DownloadService.set(activity, "game:${fetch.fileId}", notice(fetch))
    gamesChanged()
  }

  private fun notice(fetch: Fetch) = when {
    fetch.forPlay -> "Getting ${fetch.title} ready"
    fetch.status == "unpacking" -> "Unpacking ${fetch.title} · ${fetch.percent}%"
    else -> "Downloading ${fetch.title} · ${fetch.percent}%"
  }

  // How far a fetch got: to the plays waiting for it, the notification and the pages
  private fun report(fetch: Fetch, status: String, percent: Int) {
    val newStatus = status != fetch.status
    if (!newStatus && percent == fetch.percent) return
    fetch.status = status
    fetch.percent = percent
    for (session in fetch.sessions) {
      if (!session.stopped) event(session, "progress") { put("percent", percent) }
    }
    if (fetch.working && !fetch.forPlay) DownloadService.set(activity, "game:${fetch.fileId}", notice(fetch))
    gamesChanged(now = newStatus)
  }

  // --- Emulators: the versions TMS pins for every app (GET /api/emulators) ---

  // TMS's list, kept for away from home: { snapshot, consoles: { gba: "mgba" … },
  // cores: { mgba: { files: { "android-arm64-v8a": { url, sha256 … } } } } }
  private fun manifestFile() = File(root, "emulators.json")

  // Where each emulator on the phone came from: { "mgba_libretro_android.so": "emulators-1" };
  // "nightly" (or missing) for libretro's nightly
  private fun installedFile() = File(root, "cores/$abi/installed.json")

  private fun manifest(): JSONObject? = runCatching { JSONObject(manifestFile().readText()) }.getOrNull()

  @Synchronized
  private fun installedCores(): JSONObject = runCatching { JSONObject(installedFile().readText()) }.getOrDefault(JSONObject())

  @Synchronized
  private fun recordCore(name: String, snapshot: String) {
    val installed = installedCores().put(name, snapshot)
    installedFile().parentFile?.mkdirs()
    File(installedFile().path + ".part").apply { writeText(installed.toString()); renameTo(installedFile()) }
  }

  // The list from the TMS at `origin`, kept; null when it can't be reached or has none (older TMS)
  private fun fetchManifest(origin: String): JSONObject? = try {
    val connection = connect("$origin/api/emulators").apply { connectTimeout = 5_000; readTimeout = 10_000 }
    try {
      if (connection.responseCode != 200) {
        null
      } else {
        val text = connection.inputStream.use { it.readBytes().toString(Charsets.UTF_8) }
        JSONObject(text).also {
          root.mkdirs()
          File(manifestFile().path + ".part").apply { writeText(text); renameTo(manifestFile()) }
        }
      }
    } finally {
      connection.disconnect()
    }
  } catch (_: Exception) {
    null
  }

  private class Pinned(val core: String, val snapshot: String, val url: String, val sha256: String?)

  // A console's emulator for this phone in TMS's list, when TMS has the file
  private fun pinned(manifest: JSONObject?, console: String): Pinned? {
    manifest ?: return null
    val core = manifest.optJSONObject("consoles")?.let { text(it, console) } ?: return null
    val file = manifest.optJSONObject("cores")?.optJSONObject(core)?.optJSONObject("files")?.optJSONObject("android-$abi") ?: return null
    return Pinned(core, text(manifest, "snapshot") ?: return null, text(file, "url") ?: return null, text(file, "sha256"))
  }

  private fun originOf(url: String) = URL(url).let { "${it.protocol}://${it.authority}" }

  // The emulator's file on the phone for a console (null: no emulator for it), named as libretro
  // builds it, e.g. mupen64plus_next_gles3_libretro_android.so for N64: TMS's list's `library` (the
  // file in the zip); libretro's names (NIGHTLY) only without a list
  private fun coreFile(console: String, manifest: JSONObject? = manifest()): String? {
    val consoles = manifest?.optJSONObject("consoles") ?: return NIGHTLY[console]?.let { "${it}_libretro_android.so" }
    val core = text(consoles, console) ?: return null
    val file = manifest.optJSONObject("cores")?.optJSONObject(core)?.optJSONObject("files")?.optJSONObject("android-$abi")
    return file?.let { text(it, "library") } ?: "${core}_libretro_android.so"
  }

  // The emulator for a fetch: the one TMS pins, kept until TMS's list changes; libretro's nightly
  // from a TMS without a list. One at a time (games of one console share it).
  private fun ensureCore(fetch: Fetch): String {
    synchronized(coreLock) {
      val origin = originOf(fetch.romUrl)
      val fresh = fetchManifest(origin)
      val name = coreFile(fetch.core, fresh ?: manifest()) ?: throw IllegalStateException("This phone has no emulator for these games")
      val file = File(root, "cores/$abi/$name")
      val pinned = pinned(fresh ?: manifest(), fetch.core)
      val have = if (file.exists()) text(installedCores(), name) ?: "nightly" else null
      if (pinned != null && have == pinned.snapshot) return file.path
      // A newer one from TMS; away from home the one on the phone does
      if (pinned != null && (fresh != null || have == null)) {
        installCore(file, origin + pinned.url, pinned.sha256, fetch) { stayAwake(fetch) }
        recordCore(name, pinned.snapshot)
        return file.path
      }
      if (have != null) return file.path
      installCore(file, "$CORE_SERVER/$abi/$name.zip", null, fetch) { stayAwake(fetch) }
      recordCore(name, "nightly")
      return file.path
    }
  }

  // Downloads an emulator's zip (checked against TMS's sha256, when given) and puts its .so in
  // place of `file`
  private fun installCore(file: File, url: String, sha256: String?, job: Stoppable, awake: () -> Unit) {
    awake()
    file.parentFile?.mkdirs()
    val zip = File(file.path + ".zip")
    try {
      download(url, zip, job) { _ -> }
      if (sha256 != null && sha256Of(zip) != sha256.lowercase()) throw IllegalStateException("the download was damaged")
      ZipInputStream(zip.inputStream().buffered()).use { input ->
        while (true) {
          val entry = input.nextEntry ?: throw IllegalStateException("The emulator download was empty")
          if (entry.name.endsWith(".so")) {
            val part = File(file.path + ".part")
            part.outputStream().use { input.copyTo(it) }
            part.renameTo(file)
            break
          }
        }
      }
    } catch (e: NoSpace) {
      throw e
    } catch (e: Exception) {
      throw IllegalStateException(
        if (sha256 != null) "Couldn't get the emulator from TMS (${e.message})"
        else "Couldn't get the emulator (${e.message}). Is the internet reachable?"
      )
    } finally {
      zip.delete()
    }
  }

  private fun sha256Of(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buffer = ByteArray(256 * 1024)
      while (true) {
        val n = input.read(buffer)
        if (n < 0) break
        digest.update(buffer, 0, n)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
  }

  // At home: TMS's list again, and the emulators on the phone brought up to it, so states made
  // here load on the other apps (and theirs here)
  private fun updateCores(origin: String) {
    val manifest = fetchManifest(origin) ?: return
    val never = object : Stoppable {
      override val stopped = false
    }
    val consoles = manifest.optJSONObject("consoles")?.keys()?.asSequence()?.toList().orEmpty()
    for (console in consoles) {
      val name = coreFile(console, manifest) ?: continue
      val file = File(root, "cores/$abi/$name")
      val pinned = pinned(manifest, console) ?: continue
      synchronized(coreLock) {
        if (!file.exists() || text(installedCores(), name) == pinned.snapshot) return@synchronized
        try {
          installCore(file, origin + pinned.url, pinned.sha256, never) {}
          recordCore(name, pinned.snapshot)
        } catch (e: Exception) {
          android.util.Log.i("GameHost", "updating $name: ${e.message}")
        }
      }
    }
  }

  // The game, downloaded from TMS and unpacked once per file (zip, 7z), then started from the
  // phone. Discs start from their .m3u, .cue, .chd, .pbp or .iso.
  private fun ensureGame(fetch: Fetch): String {
    val dir = File(root, "roms/${fetch.fileId}")
    val start = File(dir, "start")
    if (start.exists()) {
      val file = File(dir, start.readText())
      if (file.exists()) {
        dir.setLastModified(System.currentTimeMillis())
        return file.path
      }
    }
    stayAwake(fetch)
    // A download cut off before (download.part) carries on; an unpack cut off starts again
    start.delete()
    val files = File(dir, "files")
    files.deleteRecursively()
    files.mkdirs()
    val packed = File(dir, "download.part")
    // Progress: the download, then the unpacking (a big 7z takes a while): packed games' download
    // counts for the first 70%
    val packedName = Regex("\\.(zip|7z|cue)$", RegexOption.IGNORE_CASE).containsMatchIn(URL(fetch.romUrl).path)
    val downloadShare = if (packedName) 70 else 100
    // A dropped connection (the screen locked, Wi-Fi changed) carries on where it stopped. Only
    // packed games carry on: their checksums catch a bad join (seen once on the emulator); if
    // unpacking then fails, the game is downloaded again from the start, once.
    if (!packedName) packed.delete()
    val unpacked = { fraction: Double -> report(fetch, "unpacking", downloadShare + ((100 - downloadShare) * fraction).toInt()) }
    var fresh = !packed.exists()
    while (true) {
      var attempt = 0
      while (true) {
        try {
          download(fetch.romUrl, packed, fetch, resume = packedName) { report(fetch, "downloading", it * downloadShare / 100) }
          break
        } catch (e: java.io.IOException) {
          android.util.Log.i("GameHost", "download cut at ${packed.length()}: $e")
          if (fetch.stopped || ++attempt >= 5) throw e
          fresh = false
          Thread.sleep(2_000L * attempt)
        }
      }
      if (fetch.stopped) throw IllegalStateException("Stopped")
      try {
        when (kind(packed)) {
          "zip" -> unzip(packed, files, fetch, unpacked)
          "7z" -> un7z(packed, files, fetch, unpacked)
          else -> packed.renameTo(File(files, fileName(fetch.romUrl)))
        }
        break
      } catch (e: Exception) {
        if (fetch.stopped) throw e
        // Never kept: a bad download would fail the same way every time (and no room frees it)
        packed.delete()
        files.deleteRecursively()
        files.mkdirs()
        if (fresh || e is NoSpace) throw e
        android.util.Log.i("GameHost", "unpacking a resumed download failed ($e): downloading it again")
        fresh = true
      }
    }
    packed.delete()
    report(fetch, "unpacking", 100)
    val game = pickGame(files) ?: throw IllegalStateException("No game file found in the download")
    start.writeText(game.relativeTo(dir).path)
    return game.path
  }

  // resume: carries on from what's already in `to` (Range), when the server allows it
  private fun download(url: String, to: File, job: Stoppable, resume: Boolean = false, progress: (Int) -> Unit) {
    val have = if (resume && to.exists()) to.length() else 0L
    val connection = URL(url).openConnection() as HttpURLConnection
    connection.connectTimeout = 15_000
    connection.readTimeout = 60_000
    CookieManager.getInstance().getCookie(url)?.let { connection.setRequestProperty("Cookie", it) }
    if (have > 0) connection.setRequestProperty("Range", "bytes=$have-")
    try {
      val code = connection.responseCode
      if (code == 416 && have > 0) return progress(100)
      if (code != 200 && code != 206) throw IllegalStateException("HTTP $code")
      val append = code == 206
      val total = if (connection.contentLengthLong > 0) connection.contentLengthLong + (if (append) have else 0) else -1L
      if (connection.contentLengthLong > 0) needSpace(connection.contentLengthLong, to.parentFile ?: root)
      connection.inputStream.use { input ->
        FileOutputStream(to, append).use { output ->
          val buffer = ByteArray(256 * 1024)
          var done = if (append) have else 0L
          while (true) {
            if (job.stopped) throw IllegalStateException("Stopped")
            val n = input.read(buffer)
            if (n < 0) break
            output.write(buffer, 0, n)
            done += n
            if (total > 0) progress((done * 100 / total).toInt())
          }
        }
      }
    } finally {
      connection.disconnect()
    }
  }

  private fun kind(file: File): String {
    val head = ByteArray(6)
    val n = file.inputStream().use { it.read(head) }
    return when {
      n >= 4 && head[0] == 'P'.code.toByte() && head[1] == 'K'.code.toByte() && head[2] == 3.toByte() && head[3] == 4.toByte() -> "zip"
      n >= 6 && head[0] == '7'.code.toByte() && head[1] == 'z'.code.toByte() && head[2] == 0xBC.toByte() && head[3] == 0xAF.toByte() -> "7z"
      else -> "file"
    }
  }

  // Unpacking reports how far it got (0–1) and stops when the game is left
  private fun unzip(zip: File, to: File, job: Stoppable, progress: (Double) -> Unit) {
    java.util.zip.ZipFile(zip).use { archive ->
      val entries = archive.entries().toList().filter { !it.isDirectory }
      val total = entries.sumOf { maxOf(it.size, 0L) }.coerceAtLeast(1L)
      needSpace(total, to)
      var done = 0L
      for (entry in entries) {
        archive.getInputStream(entry).use { input ->
          done = copy(input, safeChild(to, entry.name), job, done) { progress(it.toDouble() / total) }
        }
      }
    }
  }

  private fun un7z(file: File, to: File, job: Stoppable, progress: (Double) -> Unit) {
    SevenZFile(file).use { archive ->
      val total = archive.entries.filter { !it.isDirectory && it.hasStream() }.sumOf { it.size }.coerceAtLeast(1L)
      needSpace(total, to)
      var done = 0L
      while (true) {
        val entry = archive.nextEntry ?: break
        if (entry.isDirectory || !entry.hasStream()) continue
        val stream = object : InputStream() {
          override fun read() = archive.read()
          override fun read(b: ByteArray, off: Int, len: Int) = archive.read(b, off, len)
        }
        done = copy(stream, safeChild(to, entry.name), job, done) { progress(it.toDouble() / total) }
      }
    }
  }

  // Copies into `to`; `done` is the bytes unpacked before, the answer the bytes after
  private fun copy(input: InputStream, to: File, job: Stoppable, done: Long, progress: (Long) -> Unit): Long {
    to.parentFile?.mkdirs()
    var count = done
    FileOutputStream(to).use { output ->
      val buffer = ByteArray(256 * 1024)
      while (true) {
        if (job.stopped) throw IllegalStateException("Stopped")
        val n = input.read(buffer)
        if (n < 0) break
        output.write(buffer, 0, n)
        count += n
        progress(count)
      }
    }
    return count
  }

  // An archive's entry, never outside the folder
  private fun safeChild(dir: File, name: String): File {
    val file = File(dir, name.replace('\\', '/'))
    if (!file.canonicalPath.startsWith(dir.canonicalPath + File.separator)) throw IllegalStateException("Bad path in the archive: $name")
    return file
  }

  private fun pickGame(dir: File): File? {
    val files = dir.walkTopDown().filter { it.isFile }.toList()
    for (ext in DISC_FILES) files.firstOrNull { it.extension.equals(ext, true) }?.let { return it }
    return files.filter { it.extension.lowercase() !in NOT_GAMES }.maxByOrNull { it.length() }
  }

  private fun fileName(url: String): String {
    val last = URL(url).path.substringAfterLast('/')
    val name = URLDecoder.decode(last, "UTF-8").replace(Regex("[\\\\/:*?\"<>|]"), "_").trim()
    return name.ifEmpty { "game.bin" }
  }

  // --- On the phone: the games index, covers, and the game's own saves (for away from home) ---

  private fun localSaveFile(saveId: String) = File(root, "sram/$saveId.srm")

  // There, the phone's save is newer than TMS's (played without uploading)
  private fun pendingMark(saveId: String) = File(root, "sram/$saveId.pending")

  private fun localSave(saveId: String): ByteArray? =
    localSaveFile(saveId).takeIf { it.exists() }?.readBytes()?.takeIf { it.isNotEmpty() }

  @Synchronized
  private fun keepLocalSave(saveId: String, sram: ByteArray, pending: Boolean) {
    try {
      val file = localSaveFile(saveId)
      file.parentFile?.mkdirs()
      File(file.path + ".part").apply { writeBytes(sram); renameTo(file) }
      if (pending) pendingMark(saveId).writeText("1") else pendingMark(saveId).delete()
    } catch (_: Exception) {
    }
  }

  // The games on the phone (or being downloaded), by file id: { fileId, saveId, gameId, title,
  // console, core, romUrl, romName, coverUrl, kind, addedAt, playedAt, error (a download that
  // failed) }. They stay until removed. kind is always 'downloaded'; entries from before (when
  // played games could go by themselves) lack it until tidied at home.
  private fun indexFile() = File(root, "index.json")

  @Synchronized
  private fun readIndex(): JSONObject = try {
    JSONObject(indexFile().readText())
  } catch (_: Exception) {
    JSONObject()
  }

  @Synchronized
  private fun <T> updateIndex(change: (JSONObject) -> T): T {
    val index = readIndex()
    val result = change(index)
    root.mkdirs()
    File(indexFile().path + ".part").apply { writeText(index.toString()); renameTo(indexFile()) }
    return result
  }

  // A string option, or null when missing, null or empty
  private fun text(options: JSONObject, key: String): String? =
    if (options.isNull(key)) null else options.optString(key, "").ifEmpty { null }

  // A game on the phone, or to be; `played`: it's starting now.
  private fun recordGame(options: JSONObject, played: Boolean) {
    try {
      val fileId = options.getString("fileId")
      val romUrl = options.getString("romUrl")
      val now = System.currentTimeMillis()
      updateIndex { index ->
        val game = index.optJSONObject(fileId) ?: JSONObject().put("addedAt", now)
        game.put("fileId", fileId)
        game.put("saveId", saveIdOf(options))
        game.put("gameId", text(options, "gameId") ?: JSONObject.NULL)
        game.put("title", text(options, "title") ?: "")
        game.put("console", text(options, "console") ?: JSONObject.NULL)
        game.put("core", options.getString("core"))
        game.put("romUrl", romUrl)
        game.put("romName", fileName(romUrl))
        text(options, "coverUrl")?.let { game.put("coverUrl", it) }
        game.put("kind", "downloaded")
        if (played) game.put("playedAt", now)
        game.remove("error")
        index.put(fileId, game)
      }
    } catch (_: Exception) {
    }
  }

  private fun coverFile(fileId: String) = File(root, "covers/$fileId")

  // The cover, once; never in the way of playing
  private fun fetchCover(options: JSONObject) {
    val url = text(options, "coverUrl") ?: return
    if (!(url.startsWith("http://") || url.startsWith("https://"))) return
    val file = coverFile(options.getString("fileId"))
    if (file.exists()) return
    try {
      val connection = URL(url).openConnection() as HttpURLConnection
      connection.connectTimeout = 5_000
      connection.readTimeout = 10_000
      CookieManager.getInstance().getCookie(url)?.let { connection.setRequestProperty("Cookie", it) }
      try {
        if (connection.responseCode != 200) return
        val bytes = connection.inputStream.use { it.readBytes() }
        if (bytes.isEmpty() || bytes.size > 2_000_000) return
        file.parentFile?.mkdirs()
        File(file.path + ".part").apply { writeBytes(bytes); renameTo(file) }
      } finally {
        connection.disconnect()
      }
    } catch (_: Exception) {
    }
  }

  // The game and its emulator are on the phone
  private fun playable(fileId: String, core: String): Boolean = try {
    val lib = coreFile(core)
    val start = File(root, "roms/$fileId/start")
    lib != null && start.exists() && File(root, "roms/$fileId/${start.readText()}").exists() &&
      File(root, "cores/$abi/$lib").exists()
  } catch (_: Exception) {
    false
  }

  // The games that play without the network: their file and emulator are on the phone. Newest
  // played first.
  fun offline(): JSONArray {
    val index = readIndex()
    val games = mutableListOf<JSONObject>()
    for (fileId in index.keys()) {
      val game = index.optJSONObject(fileId) ?: continue
      if (!playable(fileId, game.optString("core"))) continue
      games.add(JSONObject(game.toString()).apply {
        if (text(this, "saveId") == null) put("saveId", fileId)
        put("cover", coverDataUrl(fileId) ?: JSONObject.NULL)
      })
    }
    return JSONArray(games.sortedByDescending { it.optLong("playedAt") })
  }

  // --- Kept on the phone ---

  // Download: the game and its emulator onto the phone, kept until removed (as after playing it).
  // Queued; list() and the 'tms-games' event follow it.
  fun download(options: JSONObject) {
    val core = options.getString("core")
    if (!canPlay(core)) throw IllegalArgumentException("This phone can't play these games")
    val fileId = options.getString("fileId")
    if (!fileId.matches(ID)) throw IllegalArgumentException("Bad game file")
    options.getString("romUrl")
    // Kept from now on, also if the app closes before it's done (it carries on at home)
    recordGame(options, played = false)
    val fetching = synchronized(fetches) { fileId in fetches }
    if (fetching || !playable(fileId, core)) fetchFor(options, forPlay = false, session = null)
    gamesChanged()
  }

  // Every game on the phone, being downloaded, or whose download failed (Downloads, the game's
  // page). Those in progress first, then the latest played or added.
  fun list(): JSONArray {
    val index = readIndex()
    val active = synchronized(fetches) { fetches.toMap() }
    val items = mutableListOf<Pair<JSONObject, Long>>()
    for (fileId in index.keys().asSequence().toSet() + active.keys) {
      val fetch = active[fileId]
      val game = index.optJSONObject(fileId) ?: fetch?.let { gameFrom(it.options) } ?: continue
      val ready = playable(fileId, game.optString("core"))
      val status = when {
        fetch != null && !fetch.stopped && (fetch.working || !ready) -> fetch.status
        ready -> "ready"
        game.optString("kind") == "downloaded" -> "failed"
        // From before, its files gone: dropped at home
        else -> continue
      }
      val saveId = text(game, "saveId") ?: fileId
      val item = JSONObject().apply {
        put("fileId", fileId)
        put("saveId", saveId)
        for (key in listOf("gameId", "title", "console", "core", "romUrl")) put(key, game.opt(key) ?: JSONObject.NULL)
        put("cover", coverDataUrl(fileId) ?: JSONObject.NULL)
        put("playedAt", if (game.has("playedAt")) game.getLong("playedAt") else JSONObject.NULL)
        put("kind", "downloaded")
        put("status", status)
        put("percent", when (status) { "ready" -> 100; "failed" -> 0; else -> fetch?.percent ?: 0 })
        put("error", if (status == "failed") text(game, "error") ?: "The download didn't finish" else JSONObject.NULL)
        put("size", gameSize(fileId))
        put("pendingSave", pendingMark(saveId).exists())
      }
      val inProgress = status == "downloading" || status == "unpacking"
      items.add(item to if (inProgress) Long.MAX_VALUE else maxOf(game.optLong("playedAt"), game.optLong("addedAt")))
    }
    return JSONArray(items.sortedByDescending { it.second }.map { it.first })
  }

  // A game being played for the first time, before it's in the index
  private fun gameFrom(options: JSONObject) = JSONObject().apply {
    put("saveId", saveIdOf(options))
    for (key in listOf("gameId", "title", "console", "core", "romUrl")) put(key, text(options, key) ?: JSONObject.NULL)
  }

  // What Remove frees: the game and its cover
  private fun gameSize(fileId: String): Long =
    File(root, "roms/$fileId").walkTopDown().filter { it.isFile }.sumOf { it.length() } + coverFile(fileId).length()

  // Removes a game from the phone; a download in progress stops. The phone's copy of the game's own
  // save stays when TMS doesn't have it yet.
  fun remove(fileId: String) {
    if (current?.let { it.fileId == fileId && it.view != null } == true) throw IllegalStateException("Quit the game before removing it")
    synchronized(fetches) { fetches[fileId] }?.let { fetch ->
      fetch.removed = true
      fetch.done.await(10, TimeUnit.SECONDS)
    }
    val game = updateIndex { index -> index.remove(fileId) as? JSONObject }
    deleteGame(fileId, game)
    gamesChanged()
  }

  // A game's files and cover, and its save copy unless TMS doesn't have it yet or another disc of
  // the game (same saveId) is still here
  private fun deleteGame(fileId: String, game: JSONObject?) {
    File(root, "roms/$fileId").deleteRecursively()
    coverFile(fileId).delete()
    File(root, "saves/$fileId").deleteRecursively()
    val saveId = game?.let { text(it, "saveId") } ?: fileId
    val index = readIndex()
    val shared = index.keys().asSequence().any { id -> (index.optJSONObject(id)?.let { text(it, "saveId") } ?: id) == saveId }
    if (!shared && !pendingMark(saveId).exists()) localSaveFile(saveId).delete()
    removeUnusedCores()
  }

  // Emulators go with the last game that uses them (several consoles share one)
  private fun removeUnusedCores() {
    val index = readIndex()
    val cores = index.keys().asSequence().mapNotNull { index.optJSONObject(it)?.optString("core") }.toMutableSet()
    synchronized(fetches) { fetches.values.forEach { cores.add(it.core) } }
    current?.let { cores.add(it.core) }
    val manifest = manifest()
    val used = cores.mapNotNull { coreFile(it, manifest) }.toSet()
    File(root, "cores/$abi").listFiles()?.forEach { file ->
      if (file.name.endsWith("_libretro_android.so") && file.name !in used) file.delete()
    }
  }

  // After connecting to TMS at `origin` (lib.rs): tidy up, emulators up to TMS's list, and
  // downloads that didn't finish carry on.
  fun atHome(origin: String?) {
    tidy()
    origin?.let { updateCores(it) }
    val index = readIndex()
    for (fileId in index.keys()) {
      val game = index.optJSONObject(fileId) ?: continue
      val core = game.optString("core")
      if (game.optString("kind") != "downloaded" || playable(fileId, core) || !canPlay(core)) continue
      if (synchronized(fetches) { fileId in fetches }) continue
      fetchFor(JSONObject(game.toString()), forPlay = false, session = null)
    }
  }

  // Nothing goes by itself: games stay until removed. Tidying only drops
  // entries from before whose files are gone (an older app removed them), and folders no game
  // owns; entries from before with their files become ordinary games on the phone.
  private fun tidy() {
    try {
      synchronized(fetches) {
        val busy = fetches.keys + listOfNotNull(current?.fileId)
        updateIndex { index ->
          for (id in index.keys().asSequence().toList()) {
            val game = index.optJSONObject(id) ?: continue
            if (game.optString("kind") == "downloaded" || id in busy) continue
            if (playable(id, game.optString("core"))) game.put("kind", "downloaded") else index.remove(id)
          }
        }
        val owned = readIndex().keys().asSequence().toSet() + busy
        File(root, "roms").listFiles()?.forEach { dir -> if (dir.name !in owned) dir.deleteRecursively() }
      }
      removeUnusedCores()
    } catch (_: Exception) {
    }
    gamesChanged()
  }

  @Volatile private var lastChange = 0L

  // Tells the page that list() changed ('tms-games'); progress at most once a second
  private fun gamesChanged(now: Boolean = true) {
    val time = SystemClock.elapsedRealtime()
    if (!now && time - lastChange < 1_000) return
    lastChange = time
    pageScript("window.dispatchEvent(new Event('tms-games'))")
  }

  private class NoSpace(message: String) : IllegalStateException(message)

  // Fails in plain words when the phone hasn't room for `bytes` more (and some to spare)
  private fun needSpace(bytes: Long, dir: File) {
    dir.mkdirs()
    val free = dir.usableSpace
    val needed = bytes + SPARE_BYTES
    if (needed > free) throw NoSpace("Not enough space on the phone: needs ${sizeText(needed)}, ${sizeText(free)} free")
  }

  private fun sizeText(bytes: Long): String =
    if (bytes >= 1_000_000_000) String.format(Locale.US, "%.1f GB", bytes / 1e9) else "${maxOf(1L, bytes / 1_000_000)} MB"

  // Runs the page's list and remove, and tidying, off the caller's thread
  fun chore(block: () -> Unit) = chores.execute(block)

  private fun coverDataUrl(fileId: String): String? {
    val bytes = coverFile(fileId).takeIf { it.exists() }?.readBytes() ?: return null
    val type = when {
      bytes.size > 3 && bytes[0] == 0xFF.toByte() && bytes[1] == 0xD8.toByte() -> "image/jpeg"
      bytes.size > 3 && bytes[0] == 0x89.toByte() && bytes[1] == 'P'.code.toByte() -> "image/png"
      bytes.size > 11 && String(bytes, 8, 4) == "WEBP" -> "image/webp"
      bytes.size > 3 && String(bytes, 0, 3) == "GIF" -> "image/gif"
      else -> "image/jpeg"
    }
    return "data:$type;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
  }

  // --- Playing ---

  private fun start(session: Session, corePath: String, gamePath: String, state: ByteArray?) {
    if (session.stopped || current !== session) return
    val data = GLRetroViewData(activity).apply {
      coreFilePath = corePath
      gameFilePath = gamePath
      systemDirectory = File(root, "system").apply { mkdirs() }.path
      savesDirectory = File(root, "saves/${session.fileId}").apply { mkdirs() }.path
      // PS2's save is its memory card, put in place before (placeCard)
      saveRAMState = if (session.core == "ps2") null else session.save
      rumbleEventsEnabled = false
      // PS2: a buffer twice as long (8 frames), which rides out its slowdowns (its sound
      // stuttered with 4 on a phone)
      preferLowLatencyAudio = session.core != "ps2"
      // The DS's screens at the top, the touch controls under them
      if (session.core == "nds") viewportAlignment = ViewportAlignment.TOP
      // PS2: LRPS2's GL renderer needs OpenGL ES 3.2 (with 3.1 it stops the app); with less, its
      // software one
      if (session.core == "ps2") variables = arrayOf(Variable("pcsx2_renderer", if (glEs32()) "Auto" else "Software (SW)"))
    }
    val view = GLRetroView(activity, data)
    session.view = view
    view.isFocusable = true
    view.isFocusableInTouchMode = true
    view.z = 10f
    session.registry.currentState = Lifecycle.State.CREATED
    session.registry.addObserver(view)
    content().addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    session.registry.currentState = Lifecycle.State.RESUMED
    view.requestFocus()

    // Touch controls over the game; hidden while a controller is used
    val pads = TouchPads(activity, session.core) { openMenu(session) }
    pads.game = view
    pads.z = 11f
    content().addView(pads, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    session.pads = pads
    showPads(session, !TouchPads.controllerConnected())
    for (events in pads.events()) {
      session.lifecycleScope.launch { events.collect { pads.handle(it) } }
    }

    // The state picked to start from, once the game is running (a state loaded earlier is lost)
    if (state != null) {
      session.lifecycleScope.launch {
        view.getGLRetroEvents().first { it is GLRetroView.GLRetroEvents.FrameRendered }
        val loaded = withContext(Dispatchers.IO) { runCatching { view.unserializeState(unpackState(state), true) }.getOrDefault(false) }
        if (!loaded) event(session, "resume-failed") { put("message", "This save didn't load in this emulator") }
      }
    }

    session.lifecycleScope.launch {
      view.getGLRetroErrors().collect { code ->
        event(session, "error") { put("message", errorText(code)) }
        end(session, sendSave = false)
      }
    }

    // Full screen, sideways (the DS stays as the phone is held: its screens are stacked)
    session.orientationBefore = activity.requestedOrientation
    if (session.core != "nds") activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    bars().apply {
      systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      hide(WindowInsetsCompat.Type.systemBars())
    }
    // Back (the gesture too) pauses the game and shows the menu; in the menu it plays on
    session.back = object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        if (session.menuOpen) resume(session) else openMenu(session)
      }
    }.also { activity.onBackPressedDispatcher.addCallback(it) }

    watchSaves(session)
    session.sendAtStart?.let { sendSaveIfChanged(session, it) }
  }

  // Every few seconds: the game's own save, to the page when it changed (the page uploads it).
  private fun watchSaves(session: Session) {
    Thread {
      while (!session.stopped) {
        try {
          Thread.sleep(SAVE_CHECK_MS)
        } catch (_: InterruptedException) {
          return@Thread
        }
        if (session.stopped || session.menuOpen) continue
        if (!session.saveLock.tryLock()) continue
        try {
          val view = session.view ?: continue
          if (!session.stopped && !session.menuOpen) gameSave(session, view, playing = true)?.let { sendSaveIfChanged(session, it) }
        } catch (_: Exception) {
        } finally {
          session.saveLock.unlock()
        }
      }
    }.apply { name = "tms-game-saves"; isDaemon = true }.start()
  }

  private fun sendSaveIfChanged(session: Session, sram: ByteArray) {
    if (sram.isEmpty() || blank(sram)) return
    val sum = checksum(sram)
    if (sum == session.lastSave) return
    session.lastSave = sum
    keepLocalSave(session.saveId, sram, pending = !session.uploads)
    val data = Base64.encodeToString(sram, Base64.NO_WRAP)
    event(session, "save") { put("data", data) }
  }

  // The game's own save as it is now: the emulator's SRAM, or PS2's memory card. Null: nothing to
  // send yet.
  private fun gameSave(session: Session, view: GLRetroView, playing: Boolean): ByteArray? {
    if (session.core != "ps2") return view.serializeSRAM(playing)
    val card = cardFile().takeIf { it.exists() }?.readBytes() ?: return null
    if (session.newCard) {
      session.newCard = false
      session.lastSave = checksum(card)
      return null
    }
    return card
  }

  // --- PS2: the owner's BIOS, and each game's memory card ---

  // LRPS2 keeps one memory card for every game; each game's own card is its save on TMS, swapped
  // in before it starts (as the desktop app does)
  private fun cardFile() = File(root, "system/pcsx2/memcards/Mcd001.ps2")

  private fun glEs32(): Boolean =
    (activity.getSystemService(android.content.Context.ACTIVITY_SERVICE) as android.app.ActivityManager)
      .deviceConfigurationInfo.reqGlEsVersion >= 0x30002

  private fun placeCard(session: Session) {
    val card = cardFile()
    card.parentFile?.mkdirs()
    val save = session.save
    if (save != null) {
      val part = File(card.path + ".part")
      part.writeBytes(save)
      if (!part.renameTo(card)) throw IllegalStateException("The memory card couldn't be put in place")
    } else {
      card.delete()
      session.newCard = true
    }
  }

  // The BIOS files TMS hands over (keyUrls, from Manage › Libraries), into the core's
  // system/pcsx2/bios/; kept for every PS2 game, and for playing away from home
  private fun ensureBios(fetch: Fetch) {
    val dir = File(root, "system/pcsx2/bios").apply { mkdirs() }
    val urls = fetch.options.optJSONArray("keyUrls") ?: JSONArray()
    for (i in 0 until urls.length()) {
      val url = urls.optString(i).takeIf { it.startsWith("https://") || it.startsWith("http://") } ?: continue
      // TMS writes the dot as %2E (SCPH-70012%2Ebin)
      val name = Uri.decode(URL(url).path.substringAfterLast('/'))
      if (!name.matches(BIOS_NAME)) continue
      val file = File(dir, name)
      if (file.exists()) continue
      val part = File(dir, "$name.part")
      try {
        download(url, part, fetch) { _ -> }
        part.renameTo(file)
      } catch (e: IllegalStateException) {
        if (fetch.stopped) throw e
        android.util.Log.i("GameHost", "BIOS $url: ${e.message}")
        throw IllegalStateException("Couldn't get the PS2 BIOS from TMS (${e.message})")
      } finally {
        part.delete()
      }
    }
    if (dir.listFiles()?.any { it.length() == BIOS_SIZE } != true) {
      throw IllegalStateException("PS2 games need the BIOS from your own PS2: add it in TMS, Manage › Libraries")
    }
  }

  private fun openMenu(session: Session) {
    val view = session.view
    if (session.menuOpen || session.stopped || view == null) return
    session.menuOpen = true
    releaseHeld(session)
    picture(view) { image, small ->
      if (session.stopped) return@picture
      session.picture = small
      session.registry.currentState = Lifecycle.State.STARTED
      inFront(view, false)
      session.pads?.visibility = android.view.View.GONE
      activity.webView?.requestFocus()
      event(session, "menu") { put("image", image ?: JSONObject.NULL) }
    }
  }

  private fun resume(session: Session) {
    val view = session.view
    if (!session.menuOpen || session.stopped || view == null) return
    session.menuOpen = false
    inFront(view, true)
    showPads(session, session.padsShown)
    view.requestFocus()
    session.registry.currentState = Lifecycle.State.RESUMED
    event(session, "resumed")
  }

  // Ends a game: its last save to the page (when quitting), the emulator closed, the page back.
  private fun end(session: Session, sendSave: Boolean) {
    if (session.stopped) return
    session.stopped = true
    val locked = session.saveLock.tryLock(2, TimeUnit.SECONDS)
    try {
      session.startHold?.let { main.removeCallbacks(it) }
      val view = session.view
      if (view != null) {
        if (session.registry.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
          session.registry.currentState = Lifecycle.State.STARTED
        }
        // PS2's memory card is whole only once the core has closed it (destroyed)
        if (session.core != "ps2") lastSave(session, view, sendSave)
        session.registry.currentState = Lifecycle.State.DESTROYED
        if (session.core == "ps2") lastSave(session, view, sendSave)
        content().removeView(view)
        session.pads?.let { content().removeView(it) }
        session.pads = null
        session.view = null
        activity.requestedOrientation = session.orientationBefore
        bars().show(WindowInsetsCompat.Type.systemBars())
      }
      session.back?.remove()
      activity.webView?.requestFocus()
      if (current === session) current = null
    } finally {
      if (locked) session.saveLock.unlock()
    }
  }

  // The game's save as it ends: to the page when quitting, else kept for TMS
  private fun lastSave(session: Session, view: GLRetroView, sendSave: Boolean) {
    try {
      val sram = gameSave(session, view, playing = false) ?: return
      if (sendSave) {
        sendSaveIfChanged(session, sram)
      } else if (sram.isNotEmpty() && !blank(sram) && checksum(sram) != session.lastSave) {
        // The page is going: it can't upload this one, so TMS gets it next time
        keepLocalSave(session.saveId, sram, pending = true)
      }
    } catch (_: Exception) {
    }
  }

  // The app goes to the background: the game pauses, with the menu ready for when it's back.
  fun onActivityPause() {
    current?.let { openMenu(it) }
  }

  fun onActivityDestroy() {
    current?.let { end(it, sendSave = false) }
  }

  // --- Controllers ---

  private fun showPads(session: Session, show: Boolean) {
    session.padsShown = show
    session.pads?.visibility = if (show && !session.menuOpen) android.view.View.VISIBLE else android.view.View.GONE
  }

  private fun fromController(event: android.view.InputEvent): Boolean {
    val device = event.device ?: return false
    val sources = device.sources
    return !device.isVirtual &&
      (sources and InputDevice.SOURCE_GAMEPAD == InputDevice.SOURCE_GAMEPAD ||
        sources and InputDevice.SOURCE_JOYSTICK == InputDevice.SOURCE_JOYSTICK)
  }

  // A touch on the screen brings the touch controls back (after a controller was used)
  fun handleTouch(event: MotionEvent) {
    val session = current ?: return
    if (session.view != null && !session.menuOpen && !session.padsShown && event.actionMasked == MotionEvent.ACTION_DOWN) {
      showPads(session, true)
    }
  }

  // Before the game's view gets a key: the menu buttons, and the page's keys while the menu is
  // open. True when used here.
  fun handleKey(event: KeyEvent): Boolean {
    val session = current ?: return false
    if (session.view == null) return false
    if (!session.menuOpen && session.padsShown && fromController(event)) showPads(session, false)
    val down = event.action == KeyEvent.ACTION_DOWN
    val first = down && event.repeatCount == 0
    val code = event.keyCode
    val port = (event.device?.controllerNumber ?: 0) - 1

    if (session.menuOpen) {
      when (code) {
        KeyEvent.KEYCODE_BUTTON_A, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_DPAD_CENTER ->
          if (first) pageScript("document.activeElement && document.activeElement.click()")
        KeyEvent.KEYCODE_BUTTON_B, KeyEvent.KEYCODE_BUTTON_MODE, KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_ESCAPE ->
          if (first) resume(session)
        KeyEvent.KEYCODE_DPAD_UP -> if (down) pageKey("ArrowUp")
        KeyEvent.KEYCODE_DPAD_DOWN -> if (down) pageKey("ArrowDown")
        KeyEvent.KEYCODE_BUTTON_START, KeyEvent.KEYCODE_BUTTON_SELECT -> {
          track(session, port, code, down)
          if (first && bothMenuButtons(session, port)) resume(session)
        }
        else -> return false
      }
      return true
    }

    when (code) {
      KeyEvent.KEYCODE_BUTTON_MODE, KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_ESCAPE -> {
        if (first) openMenu(session)
        return true
      }
      KeyEvent.KEYCODE_BUTTON_START, KeyEvent.KEYCODE_BUTTON_SELECT -> {
        track(session, port, code, down)
        if (first && bothMenuButtons(session, port)) {
          openMenu(session)
          return true
        }
        // Start held for a second (controllers without Select or Home, like the N64's)
        if (code == KeyEvent.KEYCODE_BUTTON_START) {
          session.startHold?.let { main.removeCallbacks(it) }
          session.startHold = null
          if (first) {
            session.startHold = Runnable { if ("$port:${KeyEvent.KEYCODE_BUTTON_START}" in session.held) openMenu(session) }
              .also { main.postDelayed(it, START_HOLD_MS) }
          }
        }
      }
    }
    return false
  }

  // Sticks, the D-pad as a hat, and triggers that only come as axes
  fun handleMotion(event: MotionEvent): Boolean {
    val session = current ?: return false
    val view = session.view ?: return false
    if (event.source and InputDevice.SOURCE_JOYSTICK != InputDevice.SOURCE_JOYSTICK || event.action != MotionEvent.ACTION_MOVE) return false
    val port = (event.device?.controllerNumber ?: 0) - 1
    if (port < 0) return false
    if (!session.menuOpen && session.padsShown) showPads(session, false)
    val hatX = event.getAxisValue(MotionEvent.AXIS_HAT_X)
    val hatY = event.getAxisValue(MotionEvent.AXIS_HAT_Y)
    val x = event.getAxisValue(MotionEvent.AXIS_X)
    val y = event.getAxisValue(MotionEvent.AXIS_Y)

    if (session.menuOpen) {
      val dir = when {
        hatY < -0.5f || y < -0.6f -> -1
        hatY > 0.5f || y > 0.6f -> 1
        else -> 0
      }
      if (dir != session.stickY) {
        session.stickY = dir
        if (dir != 0) pageKey(if (dir < 0) "ArrowUp" else "ArrowDown")
      }
      return true
    }

    if (session.core in ANALOG) {
      view.sendMotionEvent(GLRetroView.MOTION_SOURCE_DPAD, hatX, hatY, port)
      view.sendMotionEvent(GLRetroView.MOTION_SOURCE_ANALOG_LEFT, x, y, port)
    } else {
      val dx = if (hatX != 0f) hatX else step(x)
      val dy = if (hatY != 0f) hatY else step(y)
      view.sendMotionEvent(GLRetroView.MOTION_SOURCE_DPAD, dx, dy, port)
    }
    view.sendMotionEvent(
      GLRetroView.MOTION_SOURCE_ANALOG_RIGHT,
      event.getAxisValue(MotionEvent.AXIS_Z),
      event.getAxisValue(MotionEvent.AXIS_RZ),
      port,
    )
    trigger(session, view, port, KeyEvent.KEYCODE_BUTTON_L2, maxOf(event.getAxisValue(MotionEvent.AXIS_LTRIGGER), event.getAxisValue(MotionEvent.AXIS_BRAKE)))
    trigger(session, view, port, KeyEvent.KEYCODE_BUTTON_R2, maxOf(event.getAxisValue(MotionEvent.AXIS_RTRIGGER), event.getAxisValue(MotionEvent.AXIS_GAS)))
    return true
  }

  private fun step(value: Float) = when {
    value < -0.5f -> -1f
    value > 0.5f -> 1f
    else -> 0f
  }

  private fun trigger(session: Session, view: GLRetroView, port: Int, key: Int, value: Float) {
    val name = "$port:$key"
    val pressed = value > 0.5f
    if (session.triggers[name] == pressed) return
    session.triggers[name] = pressed
    view.sendKeyEvent(if (pressed) KeyEvent.ACTION_DOWN else KeyEvent.ACTION_UP, key, port)
  }

  private fun track(session: Session, port: Int, code: Int, down: Boolean) {
    if (down) session.held.add("$port:$code") else session.held.remove("$port:$code")
  }

  private fun bothMenuButtons(session: Session, port: Int) =
    "$port:${KeyEvent.KEYCODE_BUTTON_START}" in session.held && "$port:${KeyEvent.KEYCODE_BUTTON_SELECT}" in session.held

  // Lets go of Start and Select in the game when the menu opens, so they don't stay pressed
  private fun releaseHeld(session: Session) {
    val view = session.view ?: return
    for (name in session.held) {
      val (port, code) = name.split(":").map { it.toInt() }
      // Only real controllers have a port (LibretroDroid's native side crashes on -1)
      if (port >= 0) view.sendKeyEvent(KeyEvent.ACTION_UP, code, port)
    }
    session.held.clear()
    session.startHold?.let { main.removeCallbacks(it) }
    session.startHold = null
  }

  // --- The page ---

  private fun event(session: Session, type: String, fill: JSONObject.() -> Unit = {}) {
    val detail = JSONObject().put("session", session.id).put("type", type).apply(fill)
    pageScript("window.dispatchEvent(new CustomEvent('tms-box-game', { detail: $detail }))")
  }

  private fun pageKey(key: String) {
    pageScript("window.dispatchEvent(new KeyboardEvent('keydown', { key: '$key', bubbles: true, cancelable: true }))")
  }

  private fun pageScript(script: String) {
    main.post { activity.webView?.evaluateJavascript(script, null) }
  }

  // The paused game's picture for the page's menu, small enough to send (a JPEG data: URL), and a
  // smaller one without the black bars for save states (JPEG bytes, 320 px wide).
  private fun picture(view: GLRetroView, done: (String?, ByteArray?) -> Unit) {
    if (view.width <= 0 || view.height <= 0) return done(null, null)
    val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
    try {
      PixelCopy.request(view, bitmap, { result ->
        if (result != PixelCopy.SUCCESS) return@request done(null, null)
        val image = "data:image/jpeg;base64," + Base64.encodeToString(jpeg(bitmap, 960), Base64.NO_WRAP)
        done(image, jpeg(withoutBars(bitmap), 320))
      }, main)
    } catch (_: Exception) {
      done(null, null)
    }
  }

  private fun jpeg(bitmap: Bitmap, width: Int): ByteArray {
    val scale = minOf(1f, width.toFloat() / bitmap.width)
    val small = Bitmap.createScaledBitmap(bitmap, maxOf(1, (bitmap.width * scale).toInt()), maxOf(1, (bitmap.height * scale).toInt()), true)
    return ByteArrayOutputStream().also { small.compress(Bitmap.CompressFormat.JPEG, 75, it) }.toByteArray()
  }

  // The game's picture without the black bars around it (the screen is wider than the game)
  private fun withoutBars(bitmap: Bitmap): Bitmap {
    fun dark(x: Int, y: Int) = (bitmap.getPixel(x, y) and 0xFFFFFF).let { (it shr 16 and 0xFF) + (it shr 8 and 0xFF) + (it and 0xFF) } < 24
    val w = bitmap.width
    val h = bitmap.height
    val step = maxOf(1, minOf(w, h) / 64)
    fun darkColumn(x: Int) = (0 until h step step).all { dark(x, it) }
    fun darkRow(y: Int) = (0 until w step step).all { dark(it, y) }
    var left = 0
    while (left < w / 3 && darkColumn(left)) left += step
    var right = w - 1
    while (right > w * 2 / 3 && darkColumn(right)) right -= step
    var top = 0
    while (top < h / 3 && darkRow(top)) top += step
    var bottom = h - 1
    while (bottom > h * 2 / 3 && darkRow(bottom)) bottom -= step
    if (left == 0 && top == 0 && right == w - 1 && bottom == h - 1) return bitmap
    return Bitmap.createBitmap(bitmap, left, top, right - left + 1, bottom - top + 1)
  }

  private fun errorText(code: Int) = when (code) {
    GLRetroView.ERROR_LOAD_LIBRARY -> "The emulator didn't load on this phone."
    GLRetroView.ERROR_LOAD_GAME -> "The emulator couldn't open this game."
    GLRetroView.ERROR_GL_NOT_COMPATIBLE -> "This phone's graphics can't run this emulator."
    else -> "The emulator stopped."
  }

  private fun content() = activity.findViewById<FrameLayout>(android.R.id.content)

  // The game over the page, or the page (its menu) with the game hidden behind it. Hidden, not
  // just put behind: a game's surface shows through the views drawn over it. It's paused first.
  private fun inFront(view: GLRetroView, game: Boolean) {
    view.visibility = if (game) android.view.View.VISIBLE else android.view.View.INVISIBLE
  }

  private fun bars() = WindowCompat.getInsetsController(activity.window, activity.window.decorView)

  // A game's memory with nothing saved in it (all 0xFF or all 0): never a save to keep or send. A
  // game kept but never played at home starts blank; sent from away, it would replace the real
  // save on TMS.
  private fun blank(data: ByteArray): Boolean = data.all { it == 0xFF.toByte() } || data.all { it == 0.toByte() }

  private fun checksum(data: ByteArray): String {
    var hash = 0
    for (byte in data) hash = hash * 31 + byte
    return "${data.size}:$hash"
  }

  // Runs on the UI thread, and waits for it when called from another thread.
  private fun onMain(block: () -> Unit) {
    if (Looper.myLooper() == Looper.getMainLooper()) return block()
    val latch = CountDownLatch(1)
    main.post {
      try {
        block()
      } finally {
        latch.countDown()
      }
    }
    latch.await(10, TimeUnit.SECONDS)
  }
}
