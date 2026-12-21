package se.tums.tms

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.io.File
import java.util.concurrent.TimeUnit

// The background sync: the phone is always ready to leave home
// without opening the app first. About every 15 minutes (Android decides), on Wi-Fi only, silent:
// for each TMS on the device that answers, progress up and down, newer offline pages, and the kept
// lists' songs (src/background.rs, src/kept.rs). Works with the app closed: Rust runs it, no WebView.
object BackgroundSync {
  private const val WORK = "tms-background-sync"
  private const val PREFS = "tms"
  private const val ASKED_POWER_SAVING = "askedPowerSaving"
  private const val LAST_RUN = "backgroundLastRun"

  // In power saving mode, a run at most this often: still syncing, but not as often
  private const val POWER_SAVING_EVERY_MS = 3L * 60 * 60 * 1000

  init {
    System.loadLibrary("tms_lib")
  }

  // One run; a line for the log
  @JvmStatic external fun run(dataDir: String): String

  // Android stops the worker: the run ends soon, downloads carry on next time
  @JvmStatic external fun stop()

  // From the app's start (MainActivity). Kept as it is when already scheduled; WorkManager keeps
  // it across restarts and updates.
  fun schedule(context: Context) {
    val constraints = Constraints.Builder()
      .setRequiredNetworkType(NetworkType.UNMETERED)
      .setRequiresBatteryNotLow(true)
      .build()
    val request = PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES)
      .setConstraints(constraints)
      .build()
    WorkManager.getInstance(context).enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.KEEP, request)
  }

  // Whether this run goes ahead: always, except in power saving mode within a few hours of the last
  fun due(context: Context): Boolean {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val now = System.currentTimeMillis()
    val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    if (power.isPowerSaveMode && now - prefs.getLong(LAST_RUN, 0) < POWER_SAVING_EVERY_MS) return false
    prefs.edit().putLong(LAST_RUN, now).apply()
    return true
  }

  // Power saving mode stops the background sync: Android cuts the app's network in the background.
  // TMS asks to keep syncing then, less often.
  // Asked once, when a list is kept or the app opens with lists kept, with a short explanation
  // first; whatever the answer, never again. "Allow" opens Android's own question.
  fun askPowerSaving(activity: Activity) {
    val prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    if (prefs.getBoolean(ASKED_POWER_SAVING, false)) return
    val power = activity.getSystemService(Context.POWER_SERVICE) as PowerManager
    if (power.isIgnoringBatteryOptimizations(activity.packageName)) return
    if (!hasKeptLists(activity)) return
    prefs.edit().putBoolean(ASKED_POWER_SAVING, true).apply()
    activity.runOnUiThread {
      AlertDialog.Builder(activity)
        .setTitle("Keep syncing in power saving mode?")
        .setMessage(
          "TMS keeps the playlists and podcasts on this phone up to date over your home Wi-Fi, " +
            "also when the app is closed. Power saving mode stops that, unless TMS is allowed " +
            "to run in the background. In power saving mode, TMS then checks every few hours."
        )
        .setPositiveButton("Allow") { _, _ ->
          runCatching {
            activity.startActivity(
              Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${activity.packageName}"))
            )
          }.onFailure { Log.w("TMS", "power saving: $it") }
        }
        .setNegativeButton("No thanks", null)
        .show()
    }
  }

  // A list kept on the device for any server (servers/<id>/kept-lists.json, src/kept.rs)
  private fun hasKeptLists(context: Context): Boolean =
    File(context.dataDir, "servers").listFiles().orEmpty().any { server ->
      runCatching { File(server, "kept-lists.json").readText().contains("\"list\"") }.getOrDefault(false)
    }
}

class SyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    if (!BackgroundSync.due(applicationContext)) {
      Log.i("TMS", "background sync: power saving, next run later")
      return Result.success()
    }
    val line = runCatching { BackgroundSync.run(applicationContext.dataDir.absolutePath) }
      .getOrElse { "failed: $it" }
    Log.i("TMS", "background sync: $line")
    return Result.success()
  }

  override fun onStopped() {
    runCatching { BackgroundSync.stop() }
  }
}
