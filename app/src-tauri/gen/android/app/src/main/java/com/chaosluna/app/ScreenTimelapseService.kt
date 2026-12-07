package com.chaosluna.app

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.DisplayMetrics
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

class ScreenTimelapseService : Service() {

  companion object {
    const val CHANNEL_ID = "timelapse_channel"
    const val NOTIFICATION_ID = 2001
    const val ACTION_START = "com.chaosluna.app.TIMELAPSE_START"
    const val ACTION_STOP = "com.chaosluna.app.TIMELAPSE_STOP"
    const val ACTION_GENERATE_NOW = "com.chaosluna.app.TIMELAPSE_GENERATE_NOW"
    const val EXTRA_RESULT_CODE = "resultCode"
    const val EXTRA_RESULT_DATA = "resultData"
    const val EXTRA_DATE = "date"

    @Volatile
    var isRunning = false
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
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private var mediaProjection: MediaProjection? = null
  private var screenReceiver: BroadcastReceiver? = null
  private var isScreenOn = true
  private var isCapturing = false
  private var lastEncodedDate: String? = null

  private val captureRunnable = object : Runnable {
    override fun run() {
      if (!isRunning) return
      val prefs = getSharedPreferences("telescopefish_prefs", MODE_PRIVATE)
      val enabled = prefs.getBoolean("timelapseEnabled", false)
      if (!enabled) {
        stopSelf()
        return
      }

      checkEndOfDayEncoding()

      if (isScreenOn) {
        captureOnce()
      }

      val intervalMinutes = prefs.getInt("timelapseIntervalMinutes", 1).coerceIn(1, 60)
      mainHandler.postDelayed(this, intervalMinutes * 60_000L)
    }
  }

  override fun onCreate() {
    super.onCreate()
    createNotificationChannel()
    val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
    isScreenOn = pm.isInteractive
    registerScreenReceiver()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_STOP -> {
        stopTimelapse()
        return START_NOT_STICKY
      }
      ACTION_GENERATE_NOW -> {
        val dateStr = intent.getStringExtra(EXTRA_DATE) ?: todayDateStr()
        Thread { generateVideoForDate(dateStr) }.start()
        return START_STICKY
      }
      ACTION_START -> {
        val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
        val resultData: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
        } else {
          @Suppress("DEPRECATION")
          intent.getParcelableExtra(EXTRA_RESULT_DATA)
        }

        if (resultCode == Activity.RESULT_OK && resultData != null) {
          startForegroundWithNotification()
          val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
          mediaProjection?.stop()
          mediaProjection = mpm.getMediaProjection(resultCode, resultData)
          mediaProjection?.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
              stopTimelapse()
            }
          }, mainHandler)

          isRunning = true
          mainHandler.removeCallbacks(captureRunnable)
          mainHandler.postDelayed(captureRunnable, 1500L)
        } else {
          stopSelf()
        }
      }
    }
    return START_STICKY
  }

  private fun startForegroundWithNotification() {
    val notification = buildNotification("屏幕延时摄影运行中 • 今日已截取 ${getFrameCountForDate(this, todayDateStr())} 张")
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(
        NOTIFICATION_ID,
        notification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
      )
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
  }

  private fun updateNotification(text: String) {
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    nm.notify(NOTIFICATION_ID, buildNotification(text))
  }

  private fun buildNotification(text: String): Notification {
    val openIntent = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
    }
    val pendingIntent = PendingIntent.getActivity(
      this,
      0,
      openIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle("Rabster 屏幕延时")
      .setContentText(text)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentIntent(pendingIntent)
      .setOngoing(true)
      .build()
  }

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        CHANNEL_ID,
        "屏幕延时摄影",
        NotificationManager.IMPORTANCE_LOW
      ).apply {
        description = "在亮屏时定时记录屏幕并生成每日延时视频"
      }
      val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      nm.createNotificationChannel(channel)
    }
  }

  private fun registerScreenReceiver() {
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
          }
          Intent.ACTION_SCREEN_OFF -> {
            isScreenOn = false
          }
        }
      }
    }
    registerReceiver(screenReceiver, filter)
  }

  private fun captureOnce() {
    val projection = mediaProjection ?: return
    if (isCapturing) return
    isCapturing = true

    try {
      val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
      val metrics = DisplayMetrics()
      @Suppress("DEPRECATION")
      wm.defaultDisplay.getRealMetrics(metrics)

      val scale = if (metrics.widthPixels > 720) 720f / metrics.widthPixels else 1f
      val width = ((metrics.widthPixels * scale).toInt() / 2) * 2
      val height = ((metrics.heightPixels * scale).toInt() / 2) * 2
      val density = metrics.densityDpi

      val imageReader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
      var virtualDisplay: VirtualDisplay? = null

      imageReader.setOnImageAvailableListener({ reader ->
        val image = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
        try {
          val planes = image.planes
          val buffer = planes[0].buffer
          val pixelStride = planes[0].pixelStride
          val rowStride = planes[0].rowStride
          val rowPadding = rowStride - pixelStride * width

          val rawBitmap = Bitmap.createBitmap(
            width + rowPadding / pixelStride,
            height,
            Bitmap.Config.ARGB_8888
          )
          rawBitmap.copyPixelsFromBuffer(buffer)
          val cropped = Bitmap.createBitmap(rawBitmap, 0, 0, width, height)
          rawBitmap.recycle()

          val today = todayDateStr()
          val dayDir = File(getFramesRootDir(this), today).apply { mkdirs() }
          val timeStr = SimpleDateFormat("HHmmss", Locale.US).format(Date())
          val outFile = File(dayDir, "frame_$timeStr.jpg")
          FileOutputStream(outFile).use { fos ->
            cropped.compress(Bitmap.CompressFormat.JPEG, 80, fos)
          }
          cropped.recycle()

          val count = getFrameCountForDate(this, today)
          updateNotification("屏幕延时摄影运行中 • 今日已截取 $count 张")
        } catch (e: Exception) {
          e.printStackTrace()
        } finally {
          image.close()
          virtualDisplay?.release()
          reader.close()
          isCapturing = false
        }
      }, mainHandler)

      virtualDisplay = projection.createVirtualDisplay(
        "RabsterTimelapse",
        width,
        height,
        density,
        DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
        imageReader.surface,
        null,
        mainHandler
      )
    } catch (e: Exception) {
      e.printStackTrace()
      isCapturing = false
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
      Thread { generateVideoForDate(today) }.start()
    }
  }

  private fun generateVideoForDate(dateStr: String) {
    val dayDir = File(getFramesRootDir(this), dateStr)
    val frames = dayDir.listFiles { f -> f.isFile && f.name.endsWith(".jpg") }
      ?.sortedBy { it.name }
      ?: emptyList()
    if (frames.isEmpty()) return

    val outFile = File(getVideosRootDir(this), "timelapse_$dateStr.mp4")
    TimelapseVideoEncoder.encodeFramesToMp4(this, frames, outFile, exportToGallery = true)
  }

  private fun stopTimelapse() {
    isRunning = false
    mainHandler.removeCallbacks(captureRunnable)
    mediaProjection?.stop()
    mediaProjection = null
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  override fun onDestroy() {
    isRunning = false
    mainHandler.removeCallbacks(captureRunnable)
    screenReceiver?.let {
      try {
        unregisterReceiver(it)
      } catch (_: Exception) {}
    }
    mediaProjection?.stop()
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null
}
