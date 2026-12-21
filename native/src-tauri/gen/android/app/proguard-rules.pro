# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile
# Loaded by name from Rust (lib.rs, keep-alive plugin)
-keep class se.tums.tms.KeepAlivePlugin { *; }

# Called from the pages (MainActivity.Bridge, window.TmsAndroid)
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
# Tauri finds plugin commands by annotation
-keep @app.tauri.annotation.TauriPlugin class * { *; }
-keepclassmembers class * {
    @app.tauri.annotation.Command <methods>;
}
# LibretroDroid: its native code calls back into these classes by name
-keep class com.swordfish.libretrodroid.** { *; }

# The background sync's calls into Rust (BackgroundSync.kt, src/background.rs)
-keep class se.tums.tms.BackgroundSync { native <methods>; }
