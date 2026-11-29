package com.chaosluna.app

import android.content.Context
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge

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
  fun saveConfig(serverUrl: String, serverAccessToken: String) {
    val prefs = context.getSharedPreferences("telescopefish_prefs", Context.MODE_PRIVATE)
    prefs.edit()
      .putString("serverUrl", serverUrl)
      .putString("serverAccessToken", serverAccessToken)
      .apply()
    QuotaWidgetProvider.updateAllWidgets(context)
  }
}
