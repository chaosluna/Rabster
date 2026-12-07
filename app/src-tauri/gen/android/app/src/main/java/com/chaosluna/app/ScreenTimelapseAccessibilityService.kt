package com.chaosluna.app

import android.accessibilityservice.AccessibilityService
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

class ScreenTimelapseAccessibilityService : AccessibilityService() {

  companion object {
    @Volatile
    var isServiceConnected = false
      private set

    fun getFramesRootDir(context: Context): File =
      File(context.filesDir, "timelapse_frames").apply { mkdirs() }

    fun getVideosRootDir(context: Context): File =
      File(context.filesDir, "timelapse_videos").apply { mkdirs() }

    fun todayDateStr(): String =
      SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

    fun getFrameCountForDate(context: Context, dateStr: String): Int {
      val dir = File(getFramesRootDir(context), dateStr)
      return dir.listFiles { f -> f.isFile && f.name.endsWith(".jpg") }?.size ?: 0
    }

    fun generateVideoForDate(context: Context, dateStr: String) {
      val dayDir = File(getFramesRootDir(context), dateStr)
      val frames = dayDir.listFiles { f -> f.isFile && f.name.endsWith(".jpg") }
        ?.sortedBy { it.name }
        ?: emptyList()
      if (frames.isEmpty()) return

      val outFile = File(getVideosRootDir(context), "timelapse_$dateStr.mp4")
      TimelapseVideoEncoder.encodeFramesToMp4(context, frames, outFile, exportToGallery = true)
    }
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private var screenReceiver: BroadcastReceiver? = null
  private var isScreenOn = true
  private var lastEncodedDate: String? = null

  private val captureRunnable = object : Runnable {
    override fun run() {
      if (!isServiceConnected) return
      val prefs = getSharedPreferences("telescopefish_prefs", MODE_PRIVATE)
      val enabled = prefs.getBoolean("timelapseEnabled", false)
      val intervalMinutes = prefs.getInt("timelapseIntervalMinutes", 1).coerceIn(1, 60)

      if (enabled) {
        checkEndOfDayEncoding()
        if (isScreenOn) {
          captureOnce()
        }
      }

      mainHandler.postDelayed(this, intervalMinutes * 60_000L)
    }
  }

  override fun onServiceConnected() {
    super.onServiceConnected()
    isServiceConnected = true
    val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
    isScreenOn = pm.isInteractive
    registerScreenReceiver()
    mainHandler.removeCallbacks(captureRunnable)
    mainHandler.postDelayed(captureRunnable, 2000L)
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    // Not needed; periodic capture is driven by mainHandler
  }

  override fun onInterrupt() {
    // No-op
  }

  private fun registerScreenReceiver() {
    if (screenReceiver != null) return
    val filter = IntentFilter().apply {
      addAction(Intent.ACTION_SCREEN_ON)
      addAction(Intent.ACTION_USER_PRESENT)
      addAction(Intent.ACTION_SCREEN_OFF)
    }
    screenReceiver = object : BroadcastReceiver() {
      override fun onReceive(context: Context?, intent: Intent?) {
        when (intent?.action) {
          Intent.ACTION_SCREEN_ON, Intent.ACTION_USER_PRESENT -> isScreenOn = true
          Intent.ACTION_SCREEN_OFF -> isScreenOn = false
        }
      }
    }
    registerReceiver(screenReceiver, filter)
  }

  private fun captureOnce() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
    try {
      takeScreenshot(
        Display.DEFAULT_DISPLAY,
        mainExecutor,
        object : TakeScreenshotCallback {
          override fun onSuccess(screenshot: ScreenshotResult) {
            val hardwareBuffer = screenshot.hardwareBuffer
            try {
              val hwBitmap = Bitmap.wrapHardwareBuffer(hardwareBuffer, screenshot.colorSpace)
                ?: return
              val softBitmap = hwBitmap.copy(Bitmap.Config.ARGB_8888, false)
              hwBitmap.recycle()

              val targetWidth = if (softBitmap.width > 720) 720 else softBitmap.width
              val scale = targetWidth.toFloat() / softBitmap.width
              val targetHeight = ((softBitmap.height * scale).toInt() / 2) * 2
              val evenWidth = (targetWidth / 2) * 2

              val scaled = if (evenWidth != softBitmap.width || targetHeight != softBitmap.height) {
                Bitmap.createScaledBitmap(softBitmap, evenWidth, targetHeight, true).also {
                  softBitmap.recycle()
                }
              } else {
                softBitmap
              }

              val today = todayDateStr()
              val dayDir = File(getFramesRootDir(this@ScreenTimelapseAccessibilityService), today)
                .apply { mkdirs() }
              val timeStr = SimpleDateFormat("HHmmss", Locale.US).format(Date())
              val outFile = File(dayDir, "frame_$timeStr.jpg")
              FileOutputStream(outFile).use { fos ->
                scaled.compress(Bitmap.CompressFormat.JPEG, 80, fos)
              }
              scaled.recycle()
            } catch (e: Exception) {
              e.printStackTrace()
            } finally {
              hardwareBuffer.close()
            }
          }

          override fun onFailure(errorCode: Int) {
            // Ignore transient screenshot failures (e.g. secure window)
          }
        }
      )
    } catch (e: Exception) {
      e.printStackTrace()
    }
  }

  private fun checkEndOfDayEncoding() {
    val prefs = getSharedPreferences("telescopefish_prefs", MODE_PRIVATE)
    val endHour = prefs.getInt("timelapseEndHour", 23)
    val endMinute = prefs.getInt("timelapseEndMinute", 55)
    val today = todayDateStr()

    val cal = Calendar.getInstance()
    val nowHour = cal.get(Calendar.HOUR_OF_DAY)
    val nowMinute = cal.get(Calendar.MINUTE)

    val reachedEndOfDay = (nowHour > endHour) || (nowHour == endHour && nowMinute >= endMinute)
    if (reachedEndOfDay && lastEncodedDate != today) {
      lastEncodedDate = today
      Thread { generateVideoForDate(this, today) }.start()
    }
  }

  override fun onDestroy() {
    isServiceConnected = false
    mainHandler.removeCallbacks(captureRunnable)
    screenReceiver?.let {
      try {
        unregisterReceiver(it)
      } catch (_: Exception) {}
    }
    screenReceiver = null
    super.onDestroy()
  }
}
