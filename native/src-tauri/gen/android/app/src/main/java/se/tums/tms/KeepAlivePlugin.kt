package se.tums.tms

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

// Called from Rust (lib.rs): keep_alive when downloads start and stop, ask_notifications on the
// first download
@TauriPlugin
class KeepAlivePlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun setDownloading(invoke: Invoke) {
    val args = invoke.getArgs()
    val on = args.getBoolean("on", false)
    DownloadService.set(activity, "downloads", if (on) args.getString("text", "Downloading to phone") else null)
    invoke.resolve()
  }

  // Android 13+: the "Downloading to phone" notification needs permission. Asked once, on the
  // first download; downloads go on whatever the answer.
  @Command
  fun askNotifications(invoke: Invoke) {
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
    invoke.resolve()
  }

  // When a list is kept: may TMS keep syncing in power saving mode? Asked once (BackgroundSync.kt)
  @Command
  fun askPowerSaving(invoke: Invoke) {
    BackgroundSync.askPowerSaving(activity)
    invoke.resolve()
  }
}
