package com.chaosluna.app

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : TauriActivity() {
  private var attachedWebView: WebView? = null
  private var overlayBackCallback: OnBackPressedCallback? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    attachedWebView = webView
    webView.addJavascriptInterface(AndroidWidgetBridge(this), "AndroidWidgetBridge")
    webView.addJavascriptInterface(AndroidTimelapseBridge(this), "AndroidTimelapseBridge")

    // Registered after WryActivity's default back callback so LIFO order gives overlays priority.
    overlayBackCallback?.remove()
    val callback = object : OnBackPressedCallback(false) {
      override fun handleOnBackPressed() {
        attachedWebView?.evaluateJavascript(
          "window.dispatchEvent(new CustomEvent('rabster:back'));",
          null
        )
      }
    }
    overlayBackCallback = callback
    onBackPressedDispatcher.addCallback(this, callback)
  }

  fun setBackInterceptEnabled(enabled: Boolean) {
    runOnUiThread {
      overlayBackCallback?.isEnabled = enabled
    }
  }

  fun openAccessibilitySettings() {
    val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    startActivity(intent)
  }

  fun isIgnoringBatteryOptimizations(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
    val pm = getSystemService(Context.POWER_SERVICE) as? android.os.PowerManager ?: return true
    return pm.isIgnoringBatteryOptimizations(packageName)
  }

  fun requestIgnoreBatteryOptimizations() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
    try {
      val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
        data = android.net.Uri.parse("package:$packageName")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      startActivity(intent)
    } catch (_: Exception) {
      try {
        val fallback = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        startActivity(fallback)
      } catch (_: Exception) {}
    }
  }
}

class AndroidWidgetBridge(private val context: Context) {
  @JavascriptInterface
  fun saveConfig(
    serverUrl: String,
    serverAccessToken: String,
    reuseCacheOnError: Boolean = true
  ) {
    val prefs = context.getSharedPreferences(
      ScreenTimelapseAccessibilityService.PREFS_NAME,
      Context.MODE_PRIVATE
    )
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
  private fun safeFileName(name: String): String = File(name).name

  private fun openFileWithSystemViewer(file: File, mimeType: String, chooserTitle: String): Boolean {
    if (!file.exists() || file.length() == 0L) return false
    return try {
      val uri = FileProvider.getUriForFile(
        activity,
        "${activity.packageName}.fileprovider",
        file
      )
      activity.runOnUiThread {
        try {
          val viewIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, mimeType)
            clipData = ClipData.newRawUri(file.name, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          }
          try {
            activity.startActivity(viewIntent)
          } catch (_: ActivityNotFoundException) {
            val chooser = Intent.createChooser(viewIntent, chooserTitle).apply {
              addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivity(chooser)
          }
        } catch (e: Exception) {
          e.printStackTrace()
          TimelapseVideoEncoder.setStatusMessage(null, "无法打开文件：${e.message ?: "未找到可用播放器"}")
        }
      }
      true
    } catch (e: Exception) {
      e.printStackTrace()
      TimelapseVideoEncoder.setStatusMessage(null, "无法访问文件：${e.message ?: e.javaClass.simpleName}")
      false
    }
  }

  @JavascriptInterface
  fun setBackIntercept(enabled: Boolean) {
    activity.setBackInterceptEnabled(enabled)
  }

  @JavascriptInterface
  fun getStatus(): String {
    val prefs = activity.getSharedPreferences(
      ScreenTimelapseAccessibilityService.PREFS_NAME,
      Context.MODE_PRIVATE
    )
    val enabled = prefs.getBoolean("timelapseEnabled", false)
    val intervalSeconds = ScreenTimelapseAccessibilityService.getIntervalSeconds(activity)
    val endHour = prefs.getInt("timelapseEndHour", 23).coerceIn(0, 23)
    val endMinute = prefs.getInt("timelapseEndMinute", 55).coerceIn(0, 59)
    val dayCutoffHour = ScreenTimelapseAccessibilityService.getDayCutoffHour(activity)
    val dayCutoffMinute = ScreenTimelapseAccessibilityService.getDayCutoffMinute(activity)
    val videoFps = ScreenTimelapseAccessibilityService.getVideoFps(activity)

    val today = ScreenTimelapseAccessibilityService.todayDateStr(activity)
    val todayFrames = ScreenTimelapseAccessibilityService.getFrameCountForDate(activity, today)
    val totalFrames = ScreenTimelapseAccessibilityService.getTotalFrameCount(activity)
    val serviceConnected = ScreenTimelapseAccessibilityService.isServiceConnected

    val videosDir = ScreenTimelapseAccessibilityService.getVideosRootDir(activity)
    val videoFiles = videosDir.listFiles { f -> f.isFile && f.name.endsWith(".mp4") }
      ?.sortedByDescending { it.name }
      ?: emptyList()

    val videosJson = JSONArray()
    for (vf in videoFiles) {
      val datePart = vf.name.removePrefix("timelapse_").removeSuffix(".mp4")
      val obj = JSONObject()
      obj.put("name", vf.name)
      obj.put(
        "date",
        if (ScreenTimelapseAccessibilityService.isValidDateStr(datePart)) datePart else ""
      )
      obj.put("sizeBytes", vf.length())
      obj.put("path", vf.absolutePath)
      videosJson.put(obj)
    }

    return JSONObject().apply {
      put("enabled", enabled)
      put("serviceConnected", serviceConnected)
      put("ignoringBatteryOptimizations", activity.isIgnoringBatteryOptimizations())
      put("running", enabled && serviceConnected)
      put("intervalSeconds", intervalSeconds)
      put("endHour", endHour)
      put("endMinute", endMinute)
      put("dayCutoffHour", dayCutoffHour)
      put("dayCutoffMinute", dayCutoffMinute)
      put("videoFps", videoFps)
      put("todayDate", today)
      put("todayFrames", todayFrames)
      put("totalFrames", totalFrames)
      put("encoding", TimelapseVideoEncoder.isEncoding)
      put("encodingDate", TimelapseVideoEncoder.encodingDate ?: JSONObject.NULL)
      put("lastMessage", TimelapseVideoEncoder.lastMessage ?: JSONObject.NULL)
      put("lastError", TimelapseVideoEncoder.lastError ?: JSONObject.NULL)
      put("videos", videosJson)
    }.toString()
  }

  @JavascriptInterface
  fun saveConfig(
    enabled: Boolean,
    intervalSeconds: Int,
    endHour: Int,
    endMinute: Int,
    dayCutoffHour: Int,
    dayCutoffMinute: Int,
    videoFps: Int
  ) {
    val safeInterval = intervalSeconds.coerceIn(
      ScreenTimelapseAccessibilityService.MIN_INTERVAL_SECONDS,
      ScreenTimelapseAccessibilityService.MAX_INTERVAL_SECONDS
    )
    val prefs = activity.getSharedPreferences(
      ScreenTimelapseAccessibilityService.PREFS_NAME,
      Context.MODE_PRIVATE
    )
    prefs.edit()
      .putBoolean("timelapseEnabled", enabled)
      .putInt("timelapseIntervalSeconds", safeInterval)
      .putInt("timelapseEndHour", endHour.coerceIn(0, 23))
      .putInt("timelapseEndMinute", endMinute.coerceIn(0, 59))
      .putInt("timelapseDayCutoffHour", dayCutoffHour.coerceIn(0, 23))
      .putInt("timelapseDayCutoffMinute", dayCutoffMinute.coerceIn(0, 59))
      .putInt("timelapseVideoFps", videoFps.coerceIn(1, 30))
      .apply()

    ScreenTimelapseAccessibilityService.rescheduleActiveService()

    if (enabled && !ScreenTimelapseAccessibilityService.isServiceConnected) {
      activity.runOnUiThread {
        activity.openAccessibilitySettings()
      }
    }
  }

  @JavascriptInterface
  fun openAccessibilitySettings() {
    activity.runOnUiThread {
      activity.openAccessibilitySettings()
    }
  }

  @JavascriptInterface
  fun requestIgnoreBatteryOptimizations() {
    activity.runOnUiThread {
      activity.requestIgnoreBatteryOptimizations()
    }
  }

  @JavascriptInterface
  fun generateVideoNow(): Boolean {
    val today = ScreenTimelapseAccessibilityService.todayDateStr(activity)
    return ScreenTimelapseAccessibilityService.generateVideoForDateAsync(activity, today)
  }

  @JavascriptInterface
  fun generateVideoForDate(date: String): Boolean {
    return ScreenTimelapseAccessibilityService.generateVideoForDateAsync(activity, date)
  }

  @JavascriptInterface
  fun openVideo(fileName: String): Boolean {
    val safeName = safeFileName(fileName)
    val file = File(ScreenTimelapseAccessibilityService.getVideosRootDir(activity), safeName)
    return openFileWithSystemViewer(file, "video/mp4", "选择播放器")
  }

  @JavascriptInterface
  fun shareVideo(fileName: String): Boolean {
    val safeName = safeFileName(fileName)
    val file = File(ScreenTimelapseAccessibilityService.getVideosRootDir(activity), safeName)
    if (!file.exists() || file.length() == 0L) return false
    return try {
      val uri = FileProvider.getUriForFile(
        activity,
        "${activity.packageName}.fileprovider",
        file
      )
      activity.runOnUiThread {
        try {
          val sendIntent = Intent(Intent.ACTION_SEND).apply {
            type = "video/mp4"
            putExtra(Intent.EXTRA_STREAM, uri)
            clipData = ClipData.newRawUri(file.name, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          }
          val chooser = Intent.createChooser(sendIntent, "分享视频").apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          }
          activity.startActivity(chooser)
        } catch (e: Exception) {
          e.printStackTrace()
          TimelapseVideoEncoder.setStatusMessage(null, "分享失败：${e.message ?: e.javaClass.simpleName}")
        }
      }
      true
    } catch (e: Exception) {
      e.printStackTrace()
      false
    }
  }

  @JavascriptInterface
  fun deleteVideo(fileName: String): Boolean {
    val safeName = safeFileName(fileName)
    val file = File(ScreenTimelapseAccessibilityService.getVideosRootDir(activity), safeName)
    val deleted = if (file.exists()) file.delete() else false
    TimelapseVideoEncoder.deleteVideoFromMediaStore(activity.applicationContext, safeName)
    return deleted
  }

  @JavascriptInterface
  fun getFrameGroups(): String {
    val dates = ScreenTimelapseAccessibilityService.listFrameDates(activity)
    val videosDir = ScreenTimelapseAccessibilityService.getVideosRootDir(activity)
    val groups = JSONArray()

    for (dateStr in dates) {
      // Chronological ascending order from service, reversed so newest is first by default
      val files = ScreenTimelapseAccessibilityService.listFrameFilesForDate(activity, dateStr)
        .asReversed()
      val videoFile = File(videosDir, "timelapse_$dateStr.mp4")
      val filesJson = JSONArray()
      for (f in files) {
        val (timeLabel, isNextDay) =
          ScreenTimelapseAccessibilityService.formatFrameTimeLabel(dateStr, f.name)
        filesJson.put(
          JSONObject().apply {
            put("name", f.name)
            put("time", timeLabel)
            put("isNextDay", isNextDay)
            put("sizeBytes", f.length())
          }
        )
      }
      groups.put(
        JSONObject().apply {
          put("date", dateStr)
          put("count", files.size)
          put("hasVideo", videoFile.exists() && videoFile.length() > 0L)
          put("files", filesJson)
        }
      )
    }
    return groups.toString()
  }

  @JavascriptInterface
  fun getFrameImageData(date: String, fileName: String, maxWidth: Int): String {
    if (!ScreenTimelapseAccessibilityService.isValidDateStr(date)) return ""
    val safeName = safeFileName(fileName)
    if (!safeName.endsWith(".jpg")) return ""
    val file = File(
      File(ScreenTimelapseAccessibilityService.getFramesRootDir(activity), date),
      safeName
    )
    if (!file.isFile || file.length() == 0L) return ""

    return try {
      val bytes = if (maxWidth <= 0) {
        file.readBytes()
      } else {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return ""

        var sampleSize = 1
        while (bounds.outWidth / (sampleSize * 2) >= maxWidth) {
          sampleSize *= 2
        }
        val decodeOpts = BitmapFactory.Options().apply {
          inSampleSize = sampleSize
          inPreferredConfig = Bitmap.Config.RGB_565
        }
        val bmp = BitmapFactory.decodeFile(file.absolutePath, decodeOpts) ?: return ""
        try {
          val baos = ByteArrayOutputStream()
          bmp.compress(Bitmap.CompressFormat.JPEG, 70, baos)
          baos.toByteArray()
        } finally {
          bmp.recycle()
        }
      }
      "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
    } catch (e: Exception) {
      e.printStackTrace()
      ""
    }
  }

  @JavascriptInterface
  fun openFrame(date: String, fileName: String): Boolean {
    if (!ScreenTimelapseAccessibilityService.isValidDateStr(date)) return false
    val safeName = safeFileName(fileName)
    val file = File(
      File(ScreenTimelapseAccessibilityService.getFramesRootDir(activity), date),
      safeName
    )
    return openFileWithSystemViewer(file, "image/jpeg", "查看图片")
  }

  @JavascriptInterface
  fun deleteFrame(date: String, fileName: String): Boolean {
    if (!ScreenTimelapseAccessibilityService.isValidDateStr(date)) return false
    val safeName = safeFileName(fileName)
    val dayDir = File(ScreenTimelapseAccessibilityService.getFramesRootDir(activity), date)
    val file = File(dayDir, safeName)
    val deleted = if (file.exists()) file.delete() else false
    if (dayDir.listFiles()?.isEmpty() == true) {
      dayDir.delete()
    }
    return deleted
  }

  @JavascriptInterface
  fun deleteFramesForDate(date: String): Boolean {
    if (!ScreenTimelapseAccessibilityService.isValidDateStr(date)) return false
    val dayDir = File(ScreenTimelapseAccessibilityService.getFramesRootDir(activity), date)
    return if (dayDir.exists()) dayDir.deleteRecursively() else false
  }

  @JavascriptInterface
  fun exportFramesToGallery(date: String): Boolean {
    if (!ScreenTimelapseAccessibilityService.isValidDateStr(date)) return false
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      TimelapseVideoEncoder.setStatusMessage(null, "导出到相册需要 Android 10 及以上系统")
      return false
    }
    val frames = ScreenTimelapseAccessibilityService.listFrameFilesForDate(activity, date)
    if (frames.isEmpty()) {
      TimelapseVideoEncoder.setStatusMessage(null, "$date 暂无可导出的截图")
      return false
    }
    TimelapseVideoEncoder.setStatusMessage("正在导出 $date 的 ${frames.size} 张截图到相册...")
    val appContext = activity.applicationContext
    Thread {
      try {
        val count = TimelapseVideoEncoder.exportImagesToMediaStore(appContext, date, frames)
        val msg = if (count > 0) {
          "已导出 $count 张新截图到 Pictures/RabsterTimelapse/$date"
        } else {
          "$date 的截图已全部存在于 Pictures/RabsterTimelapse/$date"
        }
        TimelapseVideoEncoder.setStatusMessage(msg, null)
      } catch (e: Exception) {
        e.printStackTrace()
        TimelapseVideoEncoder.setStatusMessage(null, "导出截图失败：${e.message ?: e.javaClass.simpleName}")
      }
    }.start()
    return true
  }
}
