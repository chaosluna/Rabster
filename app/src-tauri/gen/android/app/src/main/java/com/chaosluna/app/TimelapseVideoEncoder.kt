package com.chaosluna.app

import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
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

object TimelapseVideoEncoder {
  private const val MIME_TYPE = "video/avc"
  private const val FPS = 4
  private const val BIT_RATE = 2_000_000
  private const val I_FRAME_INTERVAL = 1

  fun encodeFramesToMp4(
    context: Context,
    frameFiles: List<File>,
    outputFile: File,
    exportToGallery: Boolean = true
  ): Boolean {
    if (frameFiles.isEmpty()) return false

    val firstBmp = BitmapFactory.decodeFile(frameFiles.first().absolutePath) ?: return false
    // Ensure even dimensions for H.264
    val width = (firstBmp.width / 2) * 2
    val height = (firstBmp.height / 2) * 2
    firstBmp.recycle()
    if (width <= 0 || height <= 0) return false

    outputFile.parentFile?.mkdirs()
    if (outputFile.exists()) outputFile.delete()

    var codec: MediaCodec? = null
    var muxer: MediaMuxer? = null
    var inputSurface: Surface? = null
    var muxerStarted = false
    var trackIndex = -1

    try {
      val format = MediaFormat.createVideoFormat(MIME_TYPE, width, height).apply {
        setInteger(
          MediaFormat.KEY_COLOR_FORMAT,
          MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface
        )
        setInteger(MediaFormat.KEY_BIT_RATE, BIT_RATE)
        setInteger(MediaFormat.KEY_FRAME_RATE, FPS)
        setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, I_FRAME_INTERVAL)
      }

      codec = MediaCodec.createEncoderByType(MIME_TYPE)
      codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
      inputSurface = codec.createInputSurface()
      codec.start()

      muxer = MediaMuxer(outputFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
      val bufferInfo = MediaCodec.BufferInfo()
      val paint = Paint(Paint.FILTER_BITMAP_FLAG)

      fun drainEncoder(endOfStream: Boolean) {
        if (endOfStream) {
          codec.signalEndOfInputStream()
        }
        while (true) {
          val encoderStatus = codec.dequeueOutputBuffer(bufferInfo, 10_000)
          if (encoderStatus == MediaCodec.INFO_TRY_AGAIN_LATER) {
            if (!endOfStream) break
          } else if (encoderStatus == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
            if (muxerStarted) throw RuntimeException("Format changed twice")
            trackIndex = muxer.addTrack(codec.outputFormat)
            muxer.start()
            muxerStarted = true
          } else if (encoderStatus >= 0) {
            val encodedData: ByteBuffer = codec.getOutputBuffer(encoderStatus)
              ?: throw RuntimeException("encoderOutputBuffer $encoderStatus was null")

            if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
              bufferInfo.size = 0
            }
            if (bufferInfo.size != 0) {
              if (!muxerStarted) throw RuntimeException("Muxer hasn't started")
              encodedData.position(bufferInfo.offset)
              encodedData.limit(bufferInfo.offset + bufferInfo.size)
              muxer.writeSampleData(trackIndex, encodedData, bufferInfo)
            }
            codec.releaseOutputBuffer(encoderStatus, false)
            if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
              break
            }
          }
        }
      }

      for (frameFile in frameFiles) {
        val bmp = BitmapFactory.decodeFile(frameFile.absolutePath) ?: continue
        val canvas: Canvas = inputSurface.lockCanvas(null)
        try {
          canvas.drawColor(Color.BLACK)
          val srcRect = Rect(0, 0, bmp.width, bmp.height)
          val dstRect = Rect(0, 0, width, height)
          canvas.drawBitmap(bmp, srcRect, dstRect, paint)
        } finally {
          inputSurface.unlockCanvasAndPost(canvas)
          bmp.recycle()
        }
        drainEncoder(false)
      }

      drainEncoder(true)

      if (exportToGallery && outputFile.exists()) {
        copyToMediaStore(context, outputFile)
      }
      return outputFile.exists() && outputFile.length() > 0
    } catch (e: Exception) {
      e.printStackTrace()
      return false
    } finally {
      try {
        codec?.stop()
        codec?.release()
      } catch (_: Exception) {}
      try {
        inputSurface?.release()
      } catch (_: Exception) {}
      try {
        if (muxerStarted) muxer?.stop()
        muxer?.release()
      } catch (_: Exception) {}
    }
  }

  private fun copyToMediaStore(context: Context, videoFile: File) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
    try {
      val values = ContentValues().apply {
        put(MediaStore.Video.Media.DISPLAY_NAME, videoFile.name)
        put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
        put(
          MediaStore.Video.Media.RELATIVE_PATH,
          "${Environment.DIRECTORY_MOVIES}/RabsterTimelapse"
        )
        put(MediaStore.Video.Media.IS_PENDING, 1)
      }
      val resolver = context.contentResolver
      val uri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values) ?: return
      resolver.openOutputStream(uri)?.use { out ->
        FileInputStream(videoFile).use { input ->
          input.copyTo(out)
        }
      }
      values.clear()
      values.put(MediaStore.Video.Media.IS_PENDING, 0)
      resolver.update(uri, values, null, null)
    } catch (e: Exception) {
      e.printStackTrace()
    }
  }
}
