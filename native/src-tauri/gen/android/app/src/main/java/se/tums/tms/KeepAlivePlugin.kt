package se.tums.tms

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.result.ActivityResult
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

// Called from Rust (lib.rs): keep_alive when downloads start and stop, ask_notifications on the
// first download, installUpdate for a new version of the app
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

  private val update = AppUpdate(activity)

  // A new version of TMS, downloaded to `path`. Resolves once Android asks whether to install it;
  // when it doesn't need to ask, the app closes for the update instead.
  // Not allowed to install apps yet: that setting first, and on from there when the user is back.
  @Command
  fun installUpdate(invoke: Invoke) {
    if (update.allowed()) {
      install(invoke)
    } else {
      startActivityForResult(invoke, update.allowSetting(), "installAllowed")
    }
  }

  @ActivityCallback
  fun installAllowed(invoke: Invoke, result: ActivityResult) {
    if (update.allowed()) install(invoke) else invoke.reject("Allow TMS to install apps, then press Update again")
  }

  private fun install(invoke: Invoke) {
    val answered = AtomicBoolean()
    update.install(File(invoke.getArgs().getString("path"))) { problem ->
      if (!answered.getAndSet(true)) {
        if (problem == null) invoke.resolve() else invoke.reject(problem)
      }
    }
  }

  override fun onResume(activity: AppCompatActivity) = update.onResume()

  override fun onPause(activity: AppCompatActivity) = update.onPause()
}
