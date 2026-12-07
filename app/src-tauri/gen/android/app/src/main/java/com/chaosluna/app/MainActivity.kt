package com.chaosluna.app

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : TauriActivity() {
  private lateinit var mediaProjectionLauncher: ActivityResultLauncher<Intent>

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    mediaProjectionLauncher = registerForActivityResult(
      ActivityResultContracts.StartActivityForResult()
    ) { result ->
      if (result.resultCode == Activity.RESULT_OK && result.data != null) {
        val prefs = getSharedPreferences("telescopefish_prefs", Context.MODE_PRIVATE)
        prefs.edit().putBoolean("timelapseEnabled", true).apply()
        val serviceIntent = Intent(this, ScreenTimelapseService::class.java).apply {
          action = ScreenTimelapseService.ACTION_START
          putExtra(ScreenTimelapseService.EXTRA_RESULT_CODE, result.resultCode)
          putExtra(ScreenTimelapseService.EXTRA_RESULT_DATA, result.data)
        }
        ContextCompat.startForegroundService(this, serviceIntent)
      }
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.addJavascriptInterface(AndroidWidgetBridge(this), "AndroidWidgetBridge")
    webView.addJavascriptInterface(AndroidTimelapseBridge(this), "AndroidTimelapseBridge")
  }

  fun requestScreenCapture() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
        != PackageManager.PERMISSION_GRANTED
      ) {
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1002)
      }
    }
    val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
    mediaProjectionLauncher.launch(mpm.createScreenCaptureIntent())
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

class AndroidTimelapseBridge(private val activity: MainActivity) {
  @JavascriptInterface
  fun getStatus(): String {
    val prefs = activity.getSharedPreferences("telescopefish_prefs", Context.MODE_PRIVATE)
    val enabled = prefs.getBoolean("timelapseEnabled", false)
    val intervalMinutes = prefs.getInt("timelapseIntervalMinutes", 1)
    val endHour = prefs.getInt("timelapseEndHour", 23)
    val endMinute = prefs.getInt("timelapseEndMinute", 55)
    val today = ScreenTimelapseService.todayDateStr()
    val todayFrames = ScreenTimelapseService.getFrameCountForDate(activity, today)

    val videosDir = ScreenTimelapseService.getVideosRootDir(activity)
    val videoFiles = videosDir.listFiles { f -> f.isFile && f.name.endsWith(".mp4") }
      ?.sortedByDescending { it.name }
      ?: emptyList()

    val videosJson = JSONArray()
    for (vf in videoFiles) {
      val obj = JSONObject()
      obj.put("name", vf.name)
      obj.put("sizeBytes", vf.length())
      obj.put("path", vf.absolutePath)
      videosJson.put(obj)
    }

    return JSONObject().apply {
      put("enabled", enabled)
      put("running", ScreenTimelapseService.isRunning)
      put("intervalMinutes", intervalMinutes)
      put("endHour", endHour)
      put("endMinute", endMinute)
      put("todayFrames", todayFrames)
      put("videos", videosJson)
    }.toString()
  }

  @JavascriptInterface
  fun saveConfig(
    enabled: Boolean,
    intervalMinutes: Int,
    endHour: Int,
    endMinute: Int
  ) {
    val prefs = activity.getSharedPreferences("telescopefish_prefs", Context.MODE_PRIVATE)
    prefs.edit()
      .putBoolean("timelapseEnabled", enabled)
      .putInt("timelapseIntervalMinutes", intervalMinutes.coerceIn(1, 60))
      .putInt("timelapseEndHour", endHour.coerceIn(0, 23))
      .putInt("timelapseEndMinute", endMinute.coerceIn(0, 59))
      .apply()

    if (enabled) {
      if (!ScreenTimelapseService.isRunning) {
        activity.runOnUiThread {
          activity.requestScreenCapture()
        }
      }
    } else {
      val stopIntent = Intent(activity, ScreenTimelapseService::class.java).apply {
        action = ScreenTimelapseService.ACTION_STOP
      }
      activity.startService(stopIntent)
    }
  }

  @JavascriptInterface
  fun generateVideoNow() {
    val intent = Intent(activity, ScreenTimelapseService::class.java).apply {
      action = ScreenTimelapseService.ACTION_GENERATE_NOW
      putExtra(ScreenTimelapseService.EXTRA_DATE, ScreenTimelapseService.todayDateStr())
    }
    activity.startService(intent)
  }

  @JavascriptInterface
  fun openVideo(fileName: String) {
    val file = File(ScreenTimelapseService.getVideosRootDir(activity), fileName)
    if (!file.exists()) return
    val uri = FileProvider.getUriForFile(
      activity,
      "${activity.packageName}.fileprovider",
      file
    )
    val intent = Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(uri, "video/mp4")
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    activity.startActivity(intent)
  }

  @JavascriptInterface
  fun deleteVideo(fileName: String) {
    val file = File(ScreenTimelapseService.getVideosRootDir(activity), fileName)
    if (file.exists()) {
      file.delete()
    }
  }
}
