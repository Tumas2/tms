package se.tums.tms

import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.drawable.Icon
import android.os.Build
import android.util.Log
import android.util.Rational
import androidx.annotation.RequiresApi
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle

// Picture-in-picture for the play page's videos: Home while a video plays
// shrinks the app to a small window with only the picture. The page says when its video plays or
// pauses, and its size (tmsApp.video.state, through TmsAndroid.videoState). The app tells the page
// when the window opens or closes ('tms-pip' events, { active }), and the page hides its controls.
// The window's Play/Pause drives the page's <video>; closing the window pauses it.
class VideoPip(private val activity: MainActivity) {
  private companion object {
    const val TAG = "TmsPip"
    const val PLAY = "se.tums.tms.PIP_PLAY"
    const val PAUSE = "se.tums.tms.PIP_PAUSE"
    // Android refuses wider or narrower windows than 2.39:1
    const val WIDEST = 2.39
  }

  // Lazy: the activity makes this before it has a context
  private val supported by lazy {
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
      activity.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
  }

  // Only touched on the main thread
  private var playing = false
  private var width = 16
  private var height = 9

  private val receiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      when (intent.action) {
        PLAY -> control(play = true)
        PAUSE -> control(play = false)
      }
    }
  }

  fun start() {
    if (!supported) return
    ContextCompat.registerReceiver(
      activity, receiver, IntentFilter().apply { addAction(PLAY); addAction(PAUSE) },
      ContextCompat.RECEIVER_NOT_EXPORTED,
    )
  }

  fun stop() {
    if (supported) runCatching { activity.unregisterReceiver(receiver) }
  }

  // From the page (any thread). A size of 0 keeps the last one.
  fun state(playing: Boolean, width: Int, height: Int) {
    if (!supported) return
    activity.runOnUiThread {
      this.playing = playing
      if (width > 0 && height > 0) {
        this.width = width
        this.height = height
      }
      update()
    }
  }

  // Android 12+ enters by itself (setAutoEnterEnabled); older ones are asked when the user leaves.
  fun onUserLeaveHint() {
    if (!supported || !playing || Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) return
    runCatching { activity.enterPictureInPictureMode(params()) }
      .onFailure { Log.w(TAG, "couldn't enter picture-in-picture", it) }
  }

  // WryActivity pauses the WebView in onPause, which can freeze the picture; in the window it's
  // still on screen, so it runs on.
  fun onPause() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && activity.isInPictureInPictureMode) {
      activity.webView?.onResume()
    }
  }

  fun changed(active: Boolean) {
    Log.i(TAG, if (active) "picture-in-picture: on" else "picture-in-picture: off")
    if (active) activity.webView?.onResume()
    tellPage(active)
    // Closed with the window's X: the activity is stopped rather than brought back
    if (!active && activity.lifecycle.currentState == Lifecycle.State.CREATED) {
      control(play = false)
      activity.webView?.onPause()
    }
  }

  private fun update() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    runCatching { activity.setPictureInPictureParams(params()) }
      .onFailure { Log.w(TAG, "couldn't set picture-in-picture", it) }
  }

  @RequiresApi(Build.VERSION_CODES.O)
  private fun params(): PictureInPictureParams {
    val ratio = width.toDouble() / height
    val aspect = when {
      ratio > WIDEST -> Rational(239, 100)
      ratio < 1 / WIDEST -> Rational(100, 239)
      else -> Rational(width, height)
    }
    val builder = PictureInPictureParams.Builder()
      .setAspectRatio(aspect)
      .setActions(listOf(playPause()))
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      builder.setAutoEnterEnabled(playing).setSeamlessResizeEnabled(false)
    }
    return builder.build()
  }

  @RequiresApi(Build.VERSION_CODES.O)
  private fun playPause(): RemoteAction {
    val (icon, title, action) =
      if (playing) Triple(android.R.drawable.ic_media_pause, "Pause", PAUSE)
      else Triple(android.R.drawable.ic_media_play, "Play", PLAY)
    val intent = PendingIntent.getBroadcast(
      activity, if (playing) 1 else 0, Intent(action).setPackage(activity.packageName),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    return RemoteAction(Icon.createWithResource(activity, icon), title, title, intent)
  }

  // The page's play and pause events report back (state), which turns the button over
  private fun control(play: Boolean) {
    val call = if (play) "video.play().catch(() => {})" else "video.pause()"
    activity.webView?.evaluateJavascript(
      "(() => { const video = document.querySelector('.video-player video') || document.querySelector('video'); if (video) $call })()",
      null,
    )
  }

  private fun tellPage(active: Boolean) {
    activity.webView?.evaluateJavascript(
      "window.dispatchEvent(new CustomEvent('tms-pip', { detail: { active: $active } }))", null,
    )
  }
}
