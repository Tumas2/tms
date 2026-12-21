package se.tums.tms

import android.app.Activity
import android.content.pm.ActivityInfo
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Message
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.GeolocationPermissions
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

// Full screen for the web page (element.requestFullscreen(), the video player). The generated
// RustWebChromeClient turns every full-screen request down, and it's rewritten on each build, so
// this wraps it: full screen is handled here, everything else goes to it as before.
//
// Full screen: the page's full-screen view covers the window, the status and navigation bars
// hide (a swipe shows them for a moment), and the screen turns to landscape. The page's own
// screen.orientation.lock() isn't supported in Android's WebView.
class FullscreenChromeClient(
  private val activity: Activity,
  private val inner: WebChromeClient,
) : WebChromeClient() {
  private var fullscreenView: View? = null
  private var fullscreenCallback: CustomViewCallback? = null
  private var orientationBefore = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED

  override fun onShowCustomView(view: View, callback: CustomViewCallback) {
    if (fullscreenView != null) {
      callback.onCustomViewHidden()
      return
    }
    fullscreenView = view
    fullscreenCallback = callback
    view.setBackgroundColor(Color.BLACK)
    decor().addView(
      view,
      FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    )
    bars().apply {
      systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      hide(WindowInsetsCompat.Type.systemBars())
    }
    orientationBefore = activity.requestedOrientation
    activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
  }

  override fun onHideCustomView() {
    val view = fullscreenView ?: return
    decor().removeView(view)
    bars().show(WindowInsetsCompat.Type.systemBars())
    activity.requestedOrientation = orientationBefore
    fullscreenView = null
    fullscreenCallback?.onCustomViewHidden()
    fullscreenCallback = null
  }

  private fun decor() = activity.window.decorView as FrameLayout

  private fun bars() = WindowCompat.getInsetsController(activity.window, activity.window.decorView)

  // --- Everything else as before ---

  override fun onPermissionRequest(request: PermissionRequest) = inner.onPermissionRequest(request)

  override fun getDefaultVideoPoster(): Bitmap? = inner.defaultVideoPoster

  override fun onJsAlert(view: WebView, url: String, message: String, result: JsResult) =
    inner.onJsAlert(view, url, message, result)

  override fun onJsConfirm(view: WebView, url: String, message: String, result: JsResult) =
    inner.onJsConfirm(view, url, message, result)

  override fun onJsPrompt(view: WebView, url: String, message: String, defaultValue: String?, result: JsPromptResult) =
    inner.onJsPrompt(view, url, message, defaultValue, result)

  override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) =
    inner.onGeolocationPermissionsShowPrompt(origin, callback)

  override fun onShowFileChooser(
    webView: WebView,
    filePathCallback: ValueCallback<Array<Uri>>,
    fileChooserParams: FileChooserParams
  ) = inner.onShowFileChooser(webView, filePathCallback, fileChooserParams)

  override fun onConsoleMessage(consoleMessage: ConsoleMessage) = inner.onConsoleMessage(consoleMessage)

  override fun onReceivedTitle(view: WebView, title: String) = inner.onReceivedTitle(view, title)

  override fun onProgressChanged(view: WebView, newProgress: Int) = inner.onProgressChanged(view, newProgress)

  override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message) =
    inner.onCreateWindow(view, isDialog, isUserGesture, resultMsg)
}
