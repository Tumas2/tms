package se.tums.tms

import android.content.Context
import android.content.res.Configuration
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject

// Android 17 blocks the local network unless the user allows it
private const val LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK"
private const val ANDROID_17 = 37

class MainActivity : TauriActivity() {
  // The page (GameHost talks to it too)
  var webView: WebView? = null
    private set
  private var multicastLock: WifiManager.MulticastLock? = null

  // Picture-in-picture for the play page's videos
  private val pip = VideoPip(this)

  // "granted", "asking" or "denied". Read by the start page through TmsAndroid.
  @Volatile private var localNetwork = "granted"

  override fun onCreate(savedInstanceState: Bundle?) {
    // Light icons on the dark TMS background
    enableEdgeToEdge(
      SystemBarStyle.dark(Color.TRANSPARENT),
      SystemBarStyle.dark(Color.TRANSPARENT),
    )
    super.onCreate(savedInstanceState)

    // Keep the page clear of the status bar, navigation bar and camera cutout.
    // Older WebViews report 0 for env(safe-area-inset-*), so the app pads instead.
    window.decorView.setBackgroundColor(Color.parseColor("#16171a"))
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      )
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }

    // Downloads kept in step with TMS while the app is closed
    BackgroundSync.schedule(this)
    pip.start()

    if (Build.VERSION.SDK_INT >= ANDROID_17 &&
      ContextCompat.checkSelfPermission(this, LOCAL_NETWORK) != PackageManager.PERMISSION_GRANTED
    ) {
      askLocalNetwork()
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView
    webView.addJavascriptInterface(Bridge(), "TmsAndroid")
    allowFullscreen(webView)
  }

  // The WebView's own client is set just after this (by wry), so wrap it a moment later.
  // Reading it back needs Android 8; older phones keep the page inside the window.
  private fun allowFullscreen(webView: WebView, tries: Int = 20) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    webView.post {
      val current = webView.webChromeClient
      when {
        current is FullscreenChromeClient -> {}
        current != null -> webView.webChromeClient = FullscreenChromeClient(this, current)
        tries > 0 -> webView.postDelayed({ allowFullscreen(webView, tries - 1) }, 50)
      }
    }
  }

  // mDNS answers are multicast, which Wi-Fi drops without this lock
  override fun onResume() {
    super.onResume()
    if (multicastLock == null) {
      val wifi = applicationContext.getSystemService(WIFI_SERVICE) as WifiManager
      multicastLock = wifi.createMulticastLock("tms-mdns").apply {
        setReferenceCounted(false)
        acquire()
      }
    }
    // Lists kept before the question existed (or by the background sync): ask now, once
    BackgroundSync.askPowerSaving(this)
  }

  override fun onPause() {
    gameHost?.onActivityPause()
    multicastLock?.release()
    multicastLock = null
    super.onPause()
    pip.onPause()
  }

  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    pip.onUserLeaveHint()
  }

  override fun onPictureInPictureModeChanged(active: Boolean, newConfig: Configuration) {
    super.onPictureInPictureModeChanged(active, newConfig)
    pip.changed(active)
  }

  override fun onDestroy() {
    gameHost?.onActivityDestroy()
    pip.stop()
    super.onDestroy()
  }

  // --- Games (GameHost: emulators over the play page) ---

  private var gameHost: GameHost? = null

  @Synchronized
  fun games(): GameHost = gameHost ?: GameHost(this).also { gameHost = it }

  // Controllers go to the game first: its menu buttons, and the page's keys while the menu is open
  override fun dispatchKeyEvent(event: KeyEvent): Boolean =
    gameHost?.handleKey(event) == true || super.dispatchKeyEvent(event)

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    gameHost?.handleTouch(event)
    return super.dispatchTouchEvent(event)
  }

  override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean =
    gameHost?.handleMotion(event) == true || super.dispatchGenericMotionEvent(event)

  private fun askLocalNetwork() {
    localNetwork = "asking"
    requestPermissions(arrayOf(LOCAL_NETWORK)) { granted ->
      localNetwork = if (granted == true) "granted" else "denied"
      webView?.post {
        webView?.evaluateJavascript("window.dispatchEvent(new Event('tms-local-network'))", null)
      }
    }
  }

  private inner class Bridge {
    @JavascriptInterface
    fun localNetwork(): String = localNetwork

    @JavascriptInterface
    fun askLocalNetwork() {
      runOnUiThread { this@MainActivity.askLocalNetwork() }
    }

    // This device for TMS's save states (window.tmsApp.device, lib.rs): { id, name, kind }
    @JavascriptInterface
    fun device(): String = deviceInfo

    // The play page's video (window.tmsApp.video.state): playing or not, and its size
    @JavascriptInterface
    fun videoState(playing: Boolean, width: Int, height: Int) = pip.state(playing, width, height)
  }

  private val deviceInfo by lazy { deviceInfo(this).toString() }
}

// This device for TMS: { id, name, kind } (also AudioService's now-playing reports). The ID is
// Android's per-app ID: it stays when the app is reinstalled or its data cleared. The name is the
// one in Settings › About phone. A foldable counts as a phone, unfolded or not.
fun deviceInfo(context: Context): JSONObject {
  val resolver = context.contentResolver
  val id = Settings.Secure.getString(resolver, Settings.Secure.ANDROID_ID).orEmpty()
  val name = Settings.Global.getString(resolver, "device_name")?.takeIf { it.isNotBlank() } ?: Build.MODEL
  val foldable = context.packageManager.hasSystemFeature("android.hardware.sensor.hinge_angle")
  val kind = if (!foldable && context.resources.configuration.smallestScreenWidthDp >= 600) "tablet" else "phone"
  return JSONObject().put("id", "android-$id").put("name", name).put("kind", kind)
}
