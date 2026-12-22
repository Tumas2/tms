package se.tums.tms

import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.annotation.RequiresApi
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import java.io.File
import kotlin.concurrent.thread

// Installing a new version of TMS over this one (android_update.rs downloads it). Android closes the
// app for it, and only takes an APK signed with the same key. Android 12 and newer usually install it
// without a question, as TMS updates itself; older ones ask first. A notification opens TMS again.
class AppUpdate(private val activity: Activity) {
  private companion object {
    const val TAG = "TmsUpdate"
    const val STATUS = "se.tums.tms.UPDATE_STATUS"
  }

  init {
    // Opened again: no need to be told
    activity.getSystemService(NotificationManager::class.java)?.cancel(UpdatedReceiver.NOTIFICATION_ID)
  }

  // Only touched on the main thread
  private var resumed = true
  private var question: (() -> Unit)? = null

  // Android 8 and newer: the user allows each app that may install others
  fun allowed(): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.O || activity.packageManager.canRequestPackageInstalls()

  @RequiresApi(Build.VERSION_CODES.O)
  fun allowSetting() =
    Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}"))

  // done(null) once Android's question is on screen, done(text) when it can't be installed.
  // A "no" to the question changes nothing.
  fun install(apk: File, done: (String?) -> Unit) {
    thread(name = "app-update") {
      try {
        val problem = check(apk)
        if (problem == null) commit(apk, done) else done(problem)
      } catch (e: Exception) {
        Log.w(TAG, "couldn't install the update", e)
        done("The update couldn't be installed")
      }
    }
  }

  // Android refuses these itself, but only after the question, and without saying why
  private fun check(apk: File): String? {
    val packages = activity.packageManager
    val new = packages.getPackageArchiveInfo(apk.path, signatureFlag) ?: return "The downloaded update is damaged"
    val own = packages.getPackageInfo(activity.packageName, signatureFlag)
    if (new.packageName != own.packageName) return "The downloaded update is for another app"
    val signers = signers(new)
    if (signers.isNotEmpty() && signers.intersect(signers(own)).isEmpty()) {
      return "The downloaded update isn't signed by the makers of this app"
    }
    return null
  }

  @Suppress("DEPRECATION")
  private val signatureFlag =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) PackageManager.GET_SIGNING_CERTIFICATES
    else PackageManager.GET_SIGNATURES

  @Suppress("DEPRECATION")
  private fun signers(info: PackageInfo): Set<String> {
    val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      info.signingInfo?.let { if (it.hasMultipleSigners()) it.apkContentsSigners else it.signingCertificateHistory }
    } else {
      info.signatures
    }
    return signatures.orEmpty().map { it.toCharsString() }.toSet()
  }

  private fun commit(apk: File, done: (String?) -> Unit) {
    val installer = activity.packageManager.packageInstaller
    // One that was asked about before and never answered
    installer.mySessions.forEach { old -> runCatching { installer.abandonSession(old.sessionId) } }

    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
    params.setAppPackageName(activity.packageName)
    params.setSize(apk.length())
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
    }
    val id = installer.createSession(params)
    try {
      installer.openSession(id).use { session ->
        session.openWrite("tms.apk", 0, apk.length()).use { out ->
          apk.inputStream().use { it.copyTo(out, 1 shl 16) }
          session.fsync(out)
        }
        apk.delete()
        listen(id, done)
        val status = PendingIntent.getBroadcast(
          activity, id, Intent("$STATUS.$id").setPackage(activity.packageName),
          // Android adds the answer to it
          PendingIntent.FLAG_UPDATE_CURRENT or
            (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0),
        )
        UpdatedReceiver.expect(activity, true)
        session.commit(status.intentSender)
      }
    } catch (e: Exception) {
      runCatching { installer.abandonSession(id) }
      UpdatedReceiver.expect(activity, false)
      throw e
    }
  }

  private fun listen(id: Int, done: (String?) -> Unit) {
    // Outlives the activity, for an answer that comes after it's gone
    val context = activity.applicationContext
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(received: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        Log.i(TAG, "status $status: ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)}")
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
          val ask = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)
          if (ask == null) done("The update couldn't be installed") else whenResumed { ask(ask, done) }
          return
        }
        context.unregisterReceiver(this)
        if (status != PackageInstaller.STATUS_SUCCESS) UpdatedReceiver.expect(context, false)
        // After the question the page has had its answer already, and this one goes nowhere
        done(if (status == PackageInstaller.STATUS_SUCCESS) null else problem(status))
      }
    }
    ContextCompat.registerReceiver(context, receiver, IntentFilter("$STATUS.$id"), ContextCompat.RECEIVER_NOT_EXPORTED)
  }

  private fun ask(question: Intent, done: (String?) -> Unit) {
    val asked = runCatching { activity.startActivity(question) }
    done(if (asked.isSuccess) null else "The update couldn't be installed")
  }

  private fun problem(status: Int) = when (status) {
    PackageInstaller.STATUS_FAILURE_ABORTED -> "The update was cancelled"
    PackageInstaller.STATUS_FAILURE_BLOCKED -> "The phone blocked the update"
    PackageInstaller.STATUS_FAILURE_STORAGE -> "There isn't enough space for the update"
    PackageInstaller.STATUS_FAILURE_CONFLICT, PackageInstaller.STATUS_FAILURE_INCOMPATIBLE,
    PackageInstaller.STATUS_FAILURE_INVALID -> "The phone refused the update"
    else -> "The update couldn't be installed"
  }

  // Android won't show the question over another app, so it waits until TMS is back in front
  private fun whenResumed(action: () -> Unit) {
    if (resumed) action() else question = action
  }

  fun onResume() {
    resumed = true
    question?.also { question = null }?.invoke()
  }

  fun onPause() {
    resumed = false
  }
}

// Runs in the new version just after it's installed. An app can't open itself again from here, so a
// notification does it, for an update the user started in TMS.
class UpdatedReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    if (!prefs.getBoolean(EXPECTED, false)) return
    expect(context, false)

    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL, "App updates", NotificationManager.IMPORTANCE_HIGH)
      )
    }
    val open = PendingIntent.getActivity(
      context, 0,
      context.packageManager.getLaunchIntentForPackage(context.packageName),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
    manager.notify(
      NOTIFICATION_ID,
      NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(android.R.drawable.stat_sys_download_done)
        .setContentTitle("TMS is updated")
        .setContentText("Tap to open it again")
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setContentIntent(open)
        .setAutoCancel(true)
        .build()
    )
  }

  companion object {
    const val NOTIFICATION_ID = 20
    private const val CHANNEL = "updates"
    private const val PREFS = "tms"
    private const val EXPECTED = "updateExpected"

    // Written at once: Android may close the app for the update any moment
    fun expect(context: Context, on: Boolean) {
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(EXPECTED, on).commit()
    }
  }
}
