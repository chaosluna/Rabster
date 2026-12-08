package com.chaosluna.app

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.view.Surface
import java.io.File
import java.io.FileInputStream
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicBoolean

data class EncodeResult(
  val success: Boolean,
  val frameCount: Int,
  val durationMs: Long,
  val errorMessage: String? = null
)

object TimelapseVideoEncoder {
  private const val MIME_TYPE = "video/avc"
  const val DEFAULT_FPS = 4
  private const val BIT_RATE = 2_000_000
  private const val I_FRAME_INTERVAL = 1
  private const val VIDEO_FOLDER = "RabsterTimelapse"
  private const val MAX_EOS_EMPTY_POLLS = 500

  private val encodingLock = AtomicBoolean(false)

  @Volatile
  var isEncoding: Boolean = false
    private set

  @Volatile
  var encodingDate: String? = null
    private set

  @Volatile
  var lastMessage: String? = null
    private set

  @Volatile
  var lastError: String? = null
    private set

  fun setStatusMessage(message: String?, error: String? = null) {
    lastMessage = message
    lastError = error
  }

  fun encodeDateAsync(
    context: Context,
    dateStr: String,
    frameFiles: List<File>,
    outputFile: File,
    exportToGallery: Boolean = true,
    fps: Int = DEFAULT_FPS
  ): Boolean {
    if (!encodingLock.compareAndSet(false, true)) {
      return false
    }
    val safeFps = fps.coerceIn(1, 30)
    isEncoding = true
    encodingDate = dateStr
    lastError = null
    lastMessage = "正在合成 $dateStr 的视频（${frameFiles.size} 张 · ${safeFps}fps）..."

    val appContext = context.applicationContext
    Thread {
      try {
        val result = encodeFramesToMp4(appContext, frameFiles, outputFile, exportToGallery, safeFps)
        if (result.success) {
          val sec = String.format(java.util.Locale.US, "%.1f", result.durationMs / 1000.0)
          lastError = null
          lastMessage = "已生成 $dateStr 视频（${result.frameCount} 张 · ${safeFps}fps · 约 ${sec}s），已同步至 Movies/$VIDEO_FOLDER"
        } else {
          lastMessage = null
          lastError = "合成 $dateStr 视频失败：${result.errorMessage ?: "未知错误"}"
        }
      } catch (e: Exception) {
        e.printStackTrace()
        lastMessage = null
        lastError = "合成 $dateStr 视频异常：${e.message ?: e.javaClass.simpleName}"
      } finally {
        isEncoding = false
        encodingDate = null
        encodingLock.set(false)
      }
    }.start()
    return true
  }

  fun encodeFramesToMp4(
    context: Context,
    frameFiles: List<File>,
    outputFile: File,
    exportToGallery: Boolean = true,
    fps: Int = DEFAULT_FPS
  ): EncodeResult {
    val safeFps = fps.coerceIn(1, 30)
    val validFrames = frameFiles.filter { it.isFile && it.length() > 0 }
    if (validFrames.isEmpty()) {
      return EncodeResult(false, 0, 0L, "没有可用的截图文件")
    }

    val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    var firstW = 0
    var firstH = 0
    for (file in validFrames) {
      BitmapFactory.decodeFile(file.absolutePath, boundsOpts)
      if (boundsOpts.outWidth > 0 && boundsOpts.outHeight > 0) {
        firstW = boundsOpts.outWidth
        firstH = boundsOpts.outHeight
        break
      }
    }
    if (firstW <= 0 || firstH <= 0) {
      return EncodeResult(false, 0, 0L, "无法读取截图尺寸")
    }

    // Align to 16-pixel boundaries for broad hardware H.264 encoder compatibility
    val width = alignDimension(firstW)
    val height = alignDimension(firstH)

    // Ensure a 1-frame capture still produces a 1s playable MP4,
    // and duplicate the final frame once so it stays visible for a full frame tick.
    val framesToEncode = when (validFrames.size) {
      1 -> List(safeFps.coerceAtLeast(2)) { validFrames[0] }
      else -> validFrames + validFrames.last()
    }

    outputFile.parentFile?.mkdirs()
    val tmpFile = File(outputFile.parentFile, "${outputFile.name}.tmp")
    if (tmpFile.exists()) tmpFile.delete()

    var codec: MediaCodec? = null
    var muxer: MediaMuxer? = null
    var inputSurface: Surface? = null
    var muxerStarted = false
    var trackIndex = -1
    var writtenSamples = 0
    var encodeSucceeded = false
    var errorMsg: String? = null
    val frameDurationUs = 1_000_000L / safeFps

    try {
      val format = MediaFormat.createVideoFormat(MIME_TYPE, width, height).apply {
        setInteger(
          MediaFormat.KEY_COLOR_FORMAT,
          MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface
        )
        setInteger(MediaFormat.KEY_BIT_RATE, BIT_RATE)
        setInteger(MediaFormat.KEY_FRAME_RATE, safeFps)
        setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, I_FRAME_INTERVAL)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0)
        }
      }

      codec = createConfiguredEncoder(format)
      inputSurface = codec.createInputSurface()
      codec.start()

      muxer = MediaMuxer(tmpFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
      val bufferInfo = MediaCodec.BufferInfo()
      val muxBufferInfo = MediaCodec.BufferInfo()
      val paint = Paint(Paint.FILTER_BITMAP_FLAG)

      fun drainEncoder(endOfStream: Boolean) {
        val activeCodec = codec ?: return
        val activeMuxer = muxer ?: return
        if (endOfStream) {
          activeCodec.signalEndOfInputStream()
        }
        var emptyPolls = 0
        while (true) {
          val encoderStatus = activeCodec.dequeueOutputBuffer(bufferInfo, 10_000)
          if (encoderStatus == MediaCodec.INFO_TRY_AGAIN_LATER) {
            if (!endOfStream) break
            emptyPolls++
            if (emptyPolls >= MAX_EOS_EMPTY_POLLS) break
          } else if (encoderStatus == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
            emptyPolls = 0
            if (muxerStarted) throw RuntimeException("Encoder output format changed twice")
            trackIndex = activeMuxer.addTrack(activeCodec.outputFormat)
            activeMuxer.start()
            muxerStarted = true
          } else if (encoderStatus >= 0) {
            emptyPolls = 0
            val encodedData: ByteBuffer = activeCodec.getOutputBuffer(encoderStatus)
              ?: throw RuntimeException("encoderOutputBuffer $encoderStatus was null")

            if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
              bufferInfo.size = 0
            }
            if (bufferInfo.size != 0) {
              if (!muxerStarted) throw RuntimeException("Muxer hasn't started")
              encodedData.position(bufferInfo.offset)
              encodedData.limit(bufferInfo.offset + bufferInfo.size)
              // Override PTS with deterministic monotonic timestamps starting at 0,
              // instead of Surface.lockCanvas()'s System.nanoTime() wall-clock stamps.
              val ptsUs = writtenSamples * frameDurationUs
              val sampleFlags = bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM.inv()
              muxBufferInfo.set(bufferInfo.offset, bufferInfo.size, ptsUs, sampleFlags)
              activeMuxer.writeSampleData(trackIndex, encodedData, muxBufferInfo)
              writtenSamples++
            }
            activeCodec.releaseOutputBuffer(encoderStatus, false)
            if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
              break
            }
          }
        }
      }

      for (frameFile in framesToEncode) {
        val bmp = BitmapFactory.decodeFile(frameFile.absolutePath) ?: continue
        val canvas: Canvas = inputSurface.lockCanvas(null)
        try {
          canvas.drawColor(Color.BLACK)
          val srcRect = Rect(0, 0, bmp.width, bmp.height)
          val dstRect = computeAspectFitRect(bmp.width, bmp.height, width, height)
          canvas.drawBitmap(bmp, srcRect, dstRect, paint)
        } finally {
          inputSurface.unlockCanvasAndPost(canvas)
          bmp.recycle()
        }
        drainEncoder(false)
      }

      drainEncoder(true)
      encodeSucceeded = muxerStarted && writtenSamples > 0
      if (!encodeSucceeded) {
        errorMsg = "编码器未输出有效视频帧"
      }
    } catch (e: Exception) {
      e.printStackTrace()
      errorMsg = e.message ?: e.javaClass.simpleName
      encodeSucceeded = false
    } finally {
      try {
        codec?.stop()
      } catch (_: Exception) {}
      try {
        codec?.release()
      } catch (_: Exception) {}
      try {
        inputSurface?.release()
      } catch (_: Exception) {}
      try {
        if (muxerStarted) {
          muxer?.stop()
        }
      } catch (e: Exception) {
        e.printStackTrace()
        if (errorMsg == null) {
          errorMsg = "封装 MP4 失败：${e.message ?: e.javaClass.simpleName}"
        }
        encodeSucceeded = false
      }
      try {
        muxer?.release()
      } catch (_: Exception) {}
    }

    // Export ONLY AFTER muxer.stop() and muxer.release() have finalized the MP4 moov atom!
    if (!encodeSucceeded || !tmpFile.exists() || tmpFile.length() == 0L) {
      tmpFile.delete()
      return EncodeResult(false, validFrames.size, 0L, errorMsg ?: "生成的视频文件为空")
    }

    if (outputFile.exists()) outputFile.delete()
    if (!tmpFile.renameTo(outputFile)) {
      try {
        tmpFile.copyTo(outputFile, overwrite = true)
      } finally {
        tmpFile.delete()
      }
    }

    val durationMs = (writtenSamples * 1000L) / safeFps
    if (exportToGallery && outputFile.exists()) {
      copyVideoToMediaStore(context, outputFile, durationMs)
    }
    return EncodeResult(true, validFrames.size, durationMs, null)
  }

  private fun alignDimension(value: Int): Int {
    val aligned16 = (value / 16) * 16
    if (aligned16 >= 16) return aligned16
    return ((value / 2) * 2).coerceAtLeast(2)
  }

  private fun computeAspectFitRect(srcW: Int, srcH: Int, dstW: Int, dstH: Int): Rect {
    if (srcW <= 0 || srcH <= 0) return Rect(0, 0, dstW, dstH)
    val scale = minOf(dstW.toFloat() / srcW, dstH.toFloat() / srcH)
    val drawW = (srcW * scale).toInt().coerceAtLeast(1)
    val drawH = (srcH * scale).toInt().coerceAtLeast(1)
    val left = (dstW - drawW) / 2
    val top = (dstH - drawH) / 2
    return Rect(left, top, left + drawW, top + drawH)
  }

  private fun createConfiguredEncoder(format: MediaFormat): MediaCodec {
    val candidates = listOf(null, "c2.android.avc.encoder", "OMX.google.h264.encoder")
    var lastError: Exception? = null
    for (codecName in candidates) {
      var candidate: MediaCodec? = null
      try {
        candidate = if (codecName == null) {
          MediaCodec.createEncoderByType(MIME_TYPE)
        } else {
          MediaCodec.createByCodecName(codecName)
        }
        candidate.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        return candidate
      } catch (e: Exception) {
        lastError = e
        try {
          candidate?.release()
        } catch (_: Exception) {}
      }
    }
    throw lastError ?: RuntimeException("无法初始化 H.264 编码器")
  }

  fun deleteVideoFromMediaStore(context: Context, displayName: String) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
    val relPath = "${Environment.DIRECTORY_MOVIES}/$VIDEO_FOLDER"
    val resolver = context.contentResolver
    try {
      val selection =
        "${MediaStore.Video.Media.DISPLAY_NAME} = ? AND (${MediaStore.Video.Media.RELATIVE_PATH} = ? OR ${MediaStore.Video.Media.RELATIVE_PATH} = ?)"
      val args = arrayOf(displayName, "$relPath/", relPath)
      resolver.query(
        MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
        arrayOf(MediaStore.Video.Media._ID),
        selection,
        args,
        null
      )?.use { cursor ->
        val idCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media._ID)
        while (cursor.moveToNext()) {
          val id = cursor.getLong(idCol)
          val rowUri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id)
          try {
            resolver.delete(rowUri, null, null)
          } catch (_: SecurityException) {
            // Owned by a different app install UID; skip
          }
        }
      }
    } catch (e: Exception) {
      e.printStackTrace()
    }
  }

  private fun copyVideoToMediaStore(context: Context, videoFile: File, durationMs: Long) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
    val resolver = context.contentResolver
    val relPath = "${Environment.DIRECTORY_MOVIES}/$VIDEO_FOLDER"
    deleteVideoFromMediaStore(context, videoFile.name)

    var insertedUri: android.net.Uri? = null
    try {
      val values = ContentValues().apply {
        put(MediaStore.Video.Media.DISPLAY_NAME, videoFile.name)
        put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
        put(MediaStore.Video.Media.RELATIVE_PATH, relPath)
        put(MediaStore.Video.Media.SIZE, videoFile.length())
        if (durationMs > 0L) {
          put(MediaStore.Video.Media.DURATION, durationMs)
        }
        put(MediaStore.Video.Media.IS_PENDING, 1)
      }
      insertedUri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values) ?: return
      resolver.openOutputStream(insertedUri)?.use { out ->
        FileInputStream(videoFile).use { input ->
          input.copyTo(out)
        }
        out.flush()
      } ?: throw RuntimeException("无法打开相册输出流")

      val doneValues = ContentValues().apply {
        put(MediaStore.Video.Media.IS_PENDING, 0)
      }
      resolver.update(insertedUri, doneValues, null, null)
    } catch (e: Exception) {
      e.printStackTrace()
      if (insertedUri != null) {
        try {
          resolver.delete(insertedUri, null, null)
        } catch (_: Exception) {}
      }
    }
  }

  fun exportImagesToMediaStore(context: Context, dateStr: String, frameFiles: List<File>): Int {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return 0
    val resolver = context.contentResolver
    val relPath = "${Environment.DIRECTORY_PICTURES}/$VIDEO_FOLDER/$dateStr"

    val existingNames = HashSet<String>()
    try {
      val selection =
        "${MediaStore.Images.Media.RELATIVE_PATH} = ? OR ${MediaStore.Images.Media.RELATIVE_PATH} = ?"
      resolver.query(
        MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
        arrayOf(MediaStore.Images.Media.DISPLAY_NAME),
        selection,
        arrayOf("$relPath/", relPath),
        null
      )?.use { cursor ->
        val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME)
        while (cursor.moveToNext()) {
          existingNames.add(cursor.getString(nameCol))
        }
      }
    } catch (e: Exception) {
      e.printStackTrace()
    }

    var exported = 0
    for (file in frameFiles) {
      if (!file.isFile || file.length() == 0L) continue
      if (existingNames.contains(file.name)) continue

      var insertedUri: android.net.Uri? = null
      try {
        val values = ContentValues().apply {
          put(MediaStore.Images.Media.DISPLAY_NAME, file.name)
          put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
          put(MediaStore.Images.Media.RELATIVE_PATH, relPath)
          put(MediaStore.Images.Media.SIZE, file.length())
          put(MediaStore.Images.Media.IS_PENDING, 1)
        }
        insertedUri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: continue
        resolver.openOutputStream(insertedUri)?.use { out ->
          FileInputStream(file).use { input ->
            input.copyTo(out)
          }
          out.flush()
        } ?: throw RuntimeException("无法打开图片输出流")

        val doneValues = ContentValues().apply {
          put(MediaStore.Images.Media.IS_PENDING, 0)
        }
        resolver.update(insertedUri, doneValues, null, null)
        exported++
      } catch (e: Exception) {
        e.printStackTrace()
        if (insertedUri != null) {
          try {
            resolver.delete(insertedUri, null, null)
          } catch (_: Exception) {}
        }
      }
    }
    return exported
  }
}
