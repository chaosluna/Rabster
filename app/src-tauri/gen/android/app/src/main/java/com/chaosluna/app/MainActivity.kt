package com.chaosluna.app

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.addJavascriptInterface(AndroidWidgetBridge(this), "AndroidWidgetBridge")
  }
}

class AndroidWidgetBridge(private val context: Context) {
  @JavascriptInterface
  fun saveConfig(
    serverUrl: String,
    serverAccessToken: String,
    reuseCacheOnError: Boolean = true
  ) {
    val prefs = context.getSharedPreferences("telescopefish_prefs", Context.MODE_PRIVATE)
    prefs.edit()
      .putString("serverUrl", serverUrl)
      .putString("serverAccessToken", serverAccessToken)
      .putBoolean("widgetReuseCacheOnError", reuseCacheOnError)
      .apply()
    QuotaWidgetProvider.updateAllWidgets(context)
  }

  @JavascriptInterface
  fun downloadAndInstallApk(apkUrl: String, token: String) {
    Thread {
      try {
        val url = URL(apkUrl)
        val conn = (url.openConnection() as HttpURLConnection).apply {
          requestMethod = "GET"
          if (token.isNotBlank()) {
            setRequestProperty("Authorization", "Bearer $token")
          }
          connectTimeout = 15000
          readTimeout = 60000
        }
        if (conn.responseCode != HttpURLConnection.HTTP_OK) {
          conn.disconnect()
          return@Thread
        }

        val apkFile = File(context.cacheDir, "update.apk")
        conn.inputStream.use { input ->
          FileOutputStream(apkFile).use { output ->
            input.copyTo(output)
          }
        }
        conn.disconnect()

        val uri = FileProvider.getUriForFile(
          context,
          "${context.packageName}.fileprovider",
          apkFile
        )
        val intent = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(uri, "application/vnd.android.package-archive")
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
      } catch (e: Exception) {
        e.printStackTrace()
      }
    }.start()
  }
}
