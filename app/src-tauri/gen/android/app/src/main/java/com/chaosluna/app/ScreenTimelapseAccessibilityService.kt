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
import androidx.core.content.ContextCompat
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

class ScreenTimelapseAccessibilityService : AccessibilityService() {

  companion object {
    private val DATE_REGEX = Regex("^\\d{4}-\\d{2}-\\d{2}$")

    @Volatile
    var isServiceConnected = false
      private set

    fun isValidDateStr(dateStr: String): Boolean = DATE_REGEX.matches(dateStr)

    fun getFramesRootDir(context: Context): File =
      File(context.filesDir, "timelapse_frames").apply { mkdirs() }

    fun getVideosRootDir(context: Context): File =
      File(context.filesDir, "timelapse_videos").apply { mkdirs() }

    fun todayDateStr(): String =
      SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

    fun listFrameDates(context: Context): List<String> {
      val root = getFramesRootDir(context)
      return root.listFiles { f -> f.isDirectory && isValidDateStr(f.name) }
        ?.filter { dir ->
          dir.listFiles { f -> f.isFile && f.name.endsWith(".jpg") && f.length() > 0 }
            ?.isNotEmpty() == true
        }
        ?.map { it.name }
        ?.sortedDescending()
        ?: emptyList()
    }

    fun listFrameFilesForDate(context: Context, dateStr: String): List<File> {
      if (!isValidDateStr(dateStr)) return emptyList()
      val dir = File(getFramesRootDir(context), dateStr)
      return dir.listFiles { f -> f.isFile && f.name.endsWith(".jpg") && f.length() > 0 }
        ?.sortedBy { it.name }
        ?: emptyList()
    }

    fun getFrameCountForDate(context: Context, dateStr: String): Int =
      listFrameFilesForDate(context, dateStr).size

    fun getTotalFrameCount(context: Context): Int =
      listFrameDates(context).sumOf { getFrameCountForDate(context, it) }

    fun generateVideoForDateAsync(context: Context, dateStr: String): Boolean {
      if (!isValidDateStr(dateStr)) {
        TimelapseVideoEncoder.setStatusMessage(null, "无效日期格式：$dateStr")
        return false
      }
      val frames = listFrameFilesForDate(context, dateStr)
      if (frames.isEmpty()) {
        TimelapseVideoEncoder.setStatusMessage(null, "$dateStr 暂无可合成的截图")
        return false
      }
      val outFile = File(getVideosRootDir(context), "timelapse_$dateStr.mp4")
      return TimelapseVideoEncoder.encodeDateAsync(
        context,
        dateStr,
        frames,
        outFile,
        exportToGallery = true
      )
    }
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private val ioExecutor = Executors.newSingleThreadExecutor()
  private var screenReceiver: BroadcastReceiver? = null
  private var isScreenOn = true
  private var lastCaptureMs = 0L
  private var lastEncodedTodayDate: String? = null
  private val autoEncodedPastDates = HashSet<String>()

  private val captureRunnable = object : Runnable {
    override fun run() {
      if (!isServiceConnected) return
      val prefs = getSharedPreferences("telescopefish_prefs", MODE_PRIVATE)
      val enabled = prefs.getBoolean("timelapseEnabled", false)
      val intervalMinutes = prefs.getInt("timelapseIntervalMinutes", 1).coerceIn(1, 60)
      val intervalMs = intervalMinutes * 60_000L

      if (enabled) {
        checkAutoEncoding()
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        isScreenOn = pm.isInteractive
        val now = System.currentTimeMillis()
        if (isScreenOn && (now - lastCaptureMs >= (intervalMs - 1000L).coerceAtLeast(10_000L))) {
          captureOnce()
        }
      }

      mainHandler.removeCallbacks(this)
      mainHandler.postDelayed(this, intervalMs)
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
    // Periodic capture is driven by mainHandler and screen state receiver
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
          Intent.ACTION_SCREEN_ON, Intent.ACTION_USER_PRESENT -> {
            isScreenOn = true
            mainHandler.removeCallbacks(captureRunnable)
            mainHandler.postDelayed(captureRunnable, 1500L)
          }
          Intent.ACTION_SCREEN_OFF -> {
            isScreenOn = false
          }
        }
      }
    }
    ContextCompat.registerReceiver(
      this,
      screenReceiver,
      filter,
      ContextCompat.RECEIVER_NOT_EXPORTED
    )
  }

  private fun captureOnce() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
    lastCaptureMs = System.currentTimeMillis()
    try {
      takeScreenshot(
        Display.DEFAULT_DISPLAY,
        mainExecutor,
        object : TakeScreenshotCallback {
          override fun onSuccess(screenshot: ScreenshotResult) {
            val hardwareBuffer = screenshot.hardwareBuffer
            val softBitmap: Bitmap? = try {
              val hwBitmap = Bitmap.wrapHardwareBuffer(hardwareBuffer, screenshot.colorSpace)
              if (hwBitmap != null) {
                try {
                  hwBitmap.copy(Bitmap.Config.ARGB_8888, false)
                } finally {
                  hwBitmap.recycle()
                }
              } else {
                null
              }
            } catch (e: Exception) {
              e.printStackTrace()
              null
            } finally {
              hardwareBuffer.close()
            }

            if (softBitmap == null) return
            val captureDate = Date()
            ioExecutor.execute {
              saveCapturedBitmap(softBitmap, captureDate)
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

  private fun saveCapturedBitmap(softBitmap: Bitmap, captureDate: Date) {
    var scaled: Bitmap = softBitmap
    try {
      val targetWidth = if (softBitmap.width > 720) 720 else softBitmap.width
      val scale = targetWidth.toFloat() / softBitmap.width
      val targetHeight = ((softBitmap.height * scale).toInt() / 2) * 2
      val evenWidth = (targetWidth / 2) * 2

      if (evenWidth > 0 && targetHeight > 0 &&
        (evenWidth != softBitmap.width || targetHeight != softBitmap.height)
      ) {
        scaled = Bitmap.createScaledBitmap(softBitmap, evenWidth, targetHeight, true)
        softBitmap.recycle()
      }

      val dateStr = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(captureDate)
      val timeStr = SimpleDateFormat("HHmmss", Locale.US).format(captureDate)
      val dayDir = File(getFramesRootDir(this), dateStr).apply { mkdirs() }
      val outFile = File(dayDir, "frame_$timeStr.jpg")
      val tmpFile = File(dayDir, "frame_$timeStr.jpg.tmp")
      FileOutputStream(tmpFile).use { fos ->
        scaled.compress(Bitmap.CompressFormat.JPEG, 80, fos)
        fos.flush()
      }
      if (!tmpFile.renameTo(outFile)) {
        tmpFile.copyTo(outFile, overwrite = true)
        tmpFile.delete()
      }
    } catch (e: Exception) {
      e.printStackTrace()
    } finally {
      if (!scaled.isRecycled) {
        scaled.recycle()
      }
    }
  }

  private fun checkAutoEncoding() {
    if (TimelapseVideoEncoder.isEncoding) return
    val today = todayDateStr()
    val videosDir = getVideosRootDir(this)

    // 1. Auto-encode any previous day that has frames without a generated video yet
    for (dateStr in listFrameDates(this)) {
      if (dateStr < today && !autoEncodedPastDates.contains(dateStr)) {
        val videoFile = File(videosDir, "timelapse_$dateStr.mp4")
        if (!videoFile.exists() || videoFile.length() == 0L) {
          autoEncodedPastDates.add(dateStr)
          generateVideoForDateAsync(this, dateStr)
          return
        }
      }
    }

    // 2. Auto-encode today once the configured end-of-day time is reached
    val prefs = getSharedPreferences("telescopefish_prefs", MODE_PRIVATE)
    val endHour = prefs.getInt("timelapseEndHour", 23)
    val endMinute = prefs.getInt("timelapseEndMinute", 55)

    val cal = Calendar.getInstance()
    val nowHour = cal.get(Calendar.HOUR_OF_DAY)
    val nowMinute = cal.get(Calendar.MINUTE)

    val reachedEndOfDay = (nowHour > endHour) || (nowHour == endHour && nowMinute >= endMinute)
    if (reachedEndOfDay && lastEncodedTodayDate != today) {
      if (getFrameCountForDate(this, today) > 0) {
        lastEncodedTodayDate = today
        generateVideoForDateAsync(this, today)
      }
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
    ioExecutor.shutdown()
    super.onDestroy()
  }
}
