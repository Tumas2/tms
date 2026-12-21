package se.tums.tms

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

// Keeps the app running while downloads are in progress or a 720p version is being made on the
// server, with the screen off or the app in the background. The downloading itself happens in Rust (downloads.rs); this only keeps the process
// awake, shows a notification, and keeps Wi-Fi on.
class DownloadService : Service() {
  private var wakeLock: PowerManager.WakeLock? = null
  private var wifiLock: WifiManager.WifiLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val manager = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL, "Downloads", NotificationManager.IMPORTANCE_LOW)
      )
    }
    val open = PendingIntent.getActivity(
      this, 0,
      packageManager.getLaunchIntentForPackage(packageName),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
    val notification: Notification = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(android.R.drawable.stat_sys_download)
      .setContentTitle(intent?.getStringExtra(TEXT) ?: "Downloading to phone")
      .setContentIntent(open)
      .setOngoing(true)
      .setSilent(true)
      .build()
    ServiceCompat.startForeground(
      this, NOTIFICATION_ID, notification,
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0
    )

    if (wakeLock == null) {
      wakeLock = (getSystemService(POWER_SERVICE) as PowerManager)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "tms:downloads")
        .apply { setReferenceCounted(false); acquire(6 * 60 * 60 * 1000L) }
    }
    if (wifiLock == null) {
      @Suppress("DEPRECATION")
      wifiLock = (applicationContext.getSystemService(WIFI_SERVICE) as WifiManager)
        .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "tms:downloads")
        .apply { setReferenceCounted(false); acquire() }
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    wakeLock?.release()
    wifiLock?.release()
    wakeLock = null
    wifiLock = null
    super.onDestroy()
  }

  companion object {
    // The notification's text, e.g. "Preparing 720p on the server · 41%"
    const val TEXT = "text"
    private const val CHANNEL = "downloads"
    private const val NOTIFICATION_ID = 1

    // Who needs the app awake ("downloads", "game") and what each would say. The service runs
    // while anyone does; the newest says what the notification shows.
    private val owners = LinkedHashMap<String, String>()

    fun set(context: Context, owner: String, text: String?) {
      val shown = synchronized(owners) {
        owners.remove(owner)
        if (text != null) owners[owner] = text
        owners.values.lastOrNull()
      }
      val intent = Intent(context, DownloadService::class.java)
      if (shown != null) {
        ContextCompat.startForegroundService(context, intent.putExtra(TEXT, shown))
      } else {
        // Not at once: stopped before it's had time to start, Android crashes the app
        Handler(Looper.getMainLooper()).postDelayed({
          if (synchronized(owners) { owners.isEmpty() }) context.stopService(intent)
        }, 2_000)
      }
    }
  }
}
