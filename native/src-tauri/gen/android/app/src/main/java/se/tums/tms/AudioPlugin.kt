package se.tums.tms

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject
import java.lang.ref.WeakReference

// window.tmsApp.audio for the pages, through lib.rs (audio.rs checks which page is calling). The
// work is in AudioService.
@TauriPlugin
class AudioPlugin(private val activity: Activity) : Plugin(activity) {
  init {
    (activity as? MainActivity)?.let { AudioService.page = WeakReference(it) }
  }

  private fun args(invoke: Invoke) = JSONObject(invoke.getArgs().toString())

  @Command
  fun play(invoke: Invoke) {
    val options = args(invoke)
    askNotifications()
    AudioService.with(activity) { service ->
      try {
        service.play(options)
        invoke.resolve()
      } catch (e: Exception) {
        invoke.reject(e.message ?: "The audio couldn't start")
      }
    }
  }

  @Command
  fun pause(invoke: Invoke) = running(invoke) { it.pause() }

  @Command
  fun resume(invoke: Invoke) = running(invoke) { it.resume() }

  @Command
  fun seek(invoke: Invoke) {
    val args = args(invoke)
    val play = if (args.isNull("play") || !args.has("play")) null else args.optBoolean("play")
    running(invoke) { it.seek(args.optDouble("position", 0.0), play) }
  }

  @Command
  fun skip(invoke: Invoke) {
    val seconds = args(invoke).optDouble("seconds", 0.0)
    running(invoke) { it.skip(seconds) }
  }

  @Command
  fun setSpeed(invoke: Invoke) {
    val rate = args(invoke).optDouble("rate", 1.0)
    running(invoke) { it.setSpeed(rate) }
  }

  @Command
  fun stop(invoke: Invoke) = running(invoke) { it.stop() }

  @Command
  fun sleep(invoke: Invoke) {
    val args = args(invoke)
    running(invoke) { it.sleep(args.optString("kind", "off"), args.optDouble("minutes", 0.0)) }
  }

  @Command
  fun state(invoke: Invoke) {
    AudioService.ifRunning(
      { service -> invoke.resolve(JSObject().put("state", service.state() ?: JSONObject.NULL)) },
      { invoke.resolve(JSObject().put("state", JSONObject.NULL)) },
    )
  }

  @Command
  fun positions(invoke: Invoke) {
    val dir = args(invoke).optString("dir", "").ifEmpty { null }
    invoke.resolve(JSObject().put("positions", audioPositions(dir)))
  }

  // A call for a player that's running; with none there's nothing to do
  private fun running(invoke: Invoke, block: (AudioService) -> Unit) {
    AudioService.ifRunning({ service ->
      block(service)
      invoke.resolve()
    }, { invoke.resolve() })
  }

  // Android 13+: the player's notification needs permission. Asked once (shared with downloads).
  private fun askNotifications() {
    val prefs = activity.getSharedPreferences("tms", Context.MODE_PRIVATE)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      !prefs.getBoolean("askedNotifications", false) &&
      ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) {
      prefs.edit().putBoolean("askedNotifications", true).apply()
      activity.runOnUiThread {
        (activity as? WryActivity)?.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS)) { }
      }
    }
  }
}
