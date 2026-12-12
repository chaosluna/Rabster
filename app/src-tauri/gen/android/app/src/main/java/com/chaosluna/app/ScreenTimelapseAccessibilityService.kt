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
    const val PREFS_NAME = "telescopefish_prefs"
    const val MIN_INTERVAL_SECONDS = 2
    const val MAX_INTERVAL_SECONDS = 3600
    const val DEFAULT_INTERVAL_SECONDS = 60

    private val DATE_REGEX = Regex("^\\d{4}-\\d{2}-\\d{2}$")
    private val NEW_FRAME_REGEX = Regex("^frame_(\\d{8})_(\\d{6})\\.jpg$")
    private val LEGACY_FRAME_REGEX = Regex("^frame_(\\d{6})\\.jpg$")

    @Volatile
    var isServiceConnected = false
      private set

    @Volatile
    private var activeInstance: ScreenTimelapseAccessibilityService? = null

    fun isValidDateStr(dateStr: String): Boolean = DATE_REGEX.matches(dateStr)

    fun getIntervalSeconds(context: Context): Int {
      val prefs = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
      return if (prefs.contains("timelapseIntervalSeconds")) {
        prefs.getInt("timelapseIntervalSeconds", DEFAULT_INTERVAL_SECONDS)
          .coerceIn(MIN_INTERVAL_SECONDS, MAX_INTERVAL_SECONDS)
      } else {
        (prefs.getInt("timelapseIntervalMinutes", 1) * 60)
          .coerceIn(MIN_INTERVAL_SECONDS, MAX_INTERVAL_SECONDS)
      }
    }

    fun getDayCutoffHour(context: Context): Int {
      val prefs = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
      return prefs.getInt("timelapseDayCutoffHour", 0).coerceIn(0, 23)
    }

    fun getDayCutoffMinute(context: Context): Int {
      val prefs = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
      return prefs.getInt("timelapseDayCutoffMinute", 0).coerceIn(0, 59)
    }

    fun getVideoFps(context: Context): Int {
      val prefs = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
      return prefs.getInt("timelapseVideoFps", TimelapseVideoEncoder.DEFAULT_FPS).coerceIn(1, 30)
    }

    fun getFramesRootDir(context: Context): File =
      File(context.filesDir, "timelapse_frames").apply { mkdirs() }

    fun getVideosRootDir(context: Context): File =
      File(context.filesDir, "timelapse_videos").apply { mkdirs() }

    fun logicalDateStr(context: Context, date: Date = Date()): String {
      val cutoffMinutes = getDayCutoffHour(context) * 60 + getDayCutoffMinute(context)
      val cal = Calendar.getInstance().apply {
        time = date
        if (cutoffMinutes > 0) {
          add(Calendar.MINUTE, -cutoffMinutes)
        }
      }
      return SimpleDateFormat("yyyy-MM-dd", Locale.US).format(cal.time)
    }

    fun todayDateStr(context: Context): String = logicalDateStr(context, Date())

    private fun nextCalendarCompactDate(dateStr: String): String {
      return try {
        val sdf = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        val parsed = sdf.parse(dateStr) ?: return dateStr.replace("-", "")
        val cal = Calendar.getInstance().apply {
          time = parsed
          add(Calendar.DAY_OF_MONTH, 1)
        }
        SimpleDateFormat("yyyyMMdd", Locale.US).format(cal.time)
      } catch (_: Exception) {
        dateStr.replace("-", "")
      }
    }

    private fun frameSortKey(dateStr: String, fileName: String, cutoffMinutes: Int): String {
      NEW_FRAME_REGEX.matchEntire(fileName)?.let { m ->
        return "${m.groupValues[1]}_${m.groupValues[2]}"
      }
      LEGACY_FRAME_REGEX.matchEntire(fileName)?.let { m ->
        val digits = m.groupValues[1]
        val hh = digits.substring(0, 2).toIntOrNull() ?: 0
        val mm = digits.substring(2, 4).toIntOrNull() ?: 0
        val compactDate = if (cutoffMinutes > 0 && hh * 60 + mm < cutoffMinutes) {
          nextCalendarCompactDate(dateStr)
        } else {
          dateStr.replace("-", "")
        }
        return "${compactDate}_$digits"
      }
      return "99999999_$fileName"
    }

    fun formatFrameTimeLabel(dateStr: String, fileName: String): Pair<String, Boolean> {
      NEW_FRAME_REGEX.matchEntire(fileName)?.let { m ->
        val ymd = m.groupValues[1]
        val hms = m.groupValues[2]
        val calDate = "${ymd.substring(0, 4)}-${ymd.substring(4, 6)}-${ymd.substring(6, 8)}"
        val timeText = "${hms.substring(0, 2)}:${hms.substring(2, 4)}:${hms.substring(4, 6)}"
        return Pair(timeText, calDate > dateStr)
      }
      LEGACY_FRAME_REGEX.matchEntire(fileName)?.let { m ->
        val hms = m.groupValues[1]
        val timeText = "${hms.substring(0, 2)}:${hms.substring(2, 4)}:${hms.substring(4, 6)}"
        return Pair(timeText, false)
      }
      return Pair(fileName, false)
    }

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
      val cutoffMinutes = getDayCutoffHour(context) * 60 + getDayCutoffMinute(context)
      return dir.listFiles { f -> f.isFile && f.name.endsWith(".jpg") && f.length() > 0 }
        ?.sortedBy { frameSortKey(dateStr, it.name, cutoffMinutes) }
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
      val fps = getVideoFps(context)
      return TimelapseVideoEncoder.encodeDateAsync(
        context,
        dateStr,
        frames,
        outFile,
        exportToGallery = true,
        fps = fps
      )
    }

    fun rescheduleActiveService() {
      activeInstance?.rescheduleCaptureSoon(500L)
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
      try {
        val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        val enabled = prefs.getBoolean("timelapseEnabled", false)
        val intervalSec = getIntervalSeconds(this@ScreenTimelapseAccessibilityService)
        val intervalMs = intervalSec * 1000L

        if (enabled) {
          checkAutoEncoding()
          val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
          isScreenOn = pm.isInteractive
          val now = System.currentTimeMillis()
          val minGapMs = (intervalMs - 300L).coerceAtLeast(1_500L)
          if (isScreenOn && (lastCaptureMs == 0L || now - lastCaptureMs >= minGapMs)) {
            captureOnce()
          }
        }

        val nextDelay = if (enabled) intervalMs else 10_000L
        mainHandler.removeCallbacks(this)
        mainHandler.postDelayed(this, nextDelay)
      } catch (t: Throwable) {
        t.printStackTrace()
        mainHandler.removeCallbacks(this)
        mainHandler.postDelayed(this, 10_000L)
      }
    }
  }

  fun rescheduleCaptureSoon(delayMs: Long = 500L) {
    mainHandler.post {
      if (!isServiceConnected) return@post
      mainHandler.removeCallbacks(captureRunnable)
      mainHandler.postDelayed(captureRunnable, delayMs)
    }
  }

  override fun onServiceConnected() {
    super.onServiceConnected()
    isServiceConnected = true
    activeInstance = this
    val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
    isScreenOn = pm.isInteractive
    registerScreenReceiver()
    rescheduleCaptureSoon(1500L)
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
            rescheduleCaptureSoon(1200L)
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
            } catch (t: Throwable) {
              t.printStackTrace()
              null
            } finally {
              try {
                hardwareBuffer.close()
              } catch (_: Throwable) {}
            }

            if (softBitmap == null) return
            val captureDate = Date()
            ioExecutor.execute {
              saveCapturedBitmap(softBitmap, captureDate)
            }
          }

          override fun onFailure(errorCode: Int) {
            // Ignore transient screenshot failures (e.g. secure window or brief rate limit)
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

      val logicalDate = logicalDateStr(this, captureDate)
      val stamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(captureDate)
      val dayDir = File(getFramesRootDir(this), logicalDate).apply { mkdirs() }
      val outFile = File(dayDir, "frame_$stamp.jpg")
      val tmpFile = File(dayDir, "frame_$stamp.jpg.tmp")
      FileOutputStream(tmpFile).use { fos ->
        scaled.compress(Bitmap.CompressFormat.JPEG, 80, fos)
        fos.flush()
      }
      if (!tmpFile.renameTo(outFile)) {
        tmpFile.copyTo(outFile, overwrite = true)
        tmpFile.delete()
      }
    } catch (t: Throwable) {
      t.printStackTrace()
    } finally {
      if (!scaled.isRecycled) {
        scaled.recycle()
      }
    }
  }

  private fun checkAutoEncoding() {
    if (TimelapseVideoEncoder.isEncoding) return
    val logicalToday = todayDateStr(this)
    val videosDir = getVideosRootDir(this)

    // 1. Auto-encode any previous logical day that has frames without a generated video yet
    for (dateStr in listFrameDates(this)) {
      if (dateStr < logicalToday && !autoEncodedPastDates.contains(dateStr)) {
        val videoFile = File(videosDir, "timelapse_$dateStr.mp4")
        if (!videoFile.exists() || videoFile.length() == 0L) {
          autoEncodedPastDates.add(dateStr)
          generateVideoForDateAsync(this, dateStr)
          return
        }
      }
    }

    // 2. Auto-encode current logical day once the shifted end-of-day time is reached
    val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
    val endHour = prefs.getInt("timelapseEndHour", 23).coerceIn(0, 23)
    val endMinute = prefs.getInt("timelapseEndMinute", 55).coerceIn(0, 59)
    val cutoffTotal = getDayCutoffHour(this) * 60 + getDayCutoffMinute(this)

    val cal = Calendar.getInstance()
    val nowTotal = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
    val endTotal = endHour * 60 + endMinute

    val nowOffset = (nowTotal - cutoffTotal + 1440) % 1440
    val endOffset = (endTotal - cutoffTotal + 1440) % 1440

    // When endTime == dayCutoff (endOffset == 0), rollover step #1 encodes the finished day right at cutoff.
    val reachedEndOfDay = endOffset > 0 && nowOffset >= endOffset
    if (reachedEndOfDay && lastEncodedTodayDate != logicalToday) {
      if (getFrameCountForDate(this, logicalToday) > 0) {
        lastEncodedTodayDate = logicalToday
        generateVideoForDateAsync(this, logicalToday)
      }
    }
  }

  override fun onDestroy() {
    isServiceConnected = false
    if (activeInstance === this) {
      activeInstance = null
    }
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
