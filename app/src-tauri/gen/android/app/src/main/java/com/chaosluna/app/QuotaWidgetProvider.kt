package com.chaosluna.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class QuotaWidgetProvider : AppWidgetProvider() {

  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray
  ) {
    if (appWidgetIds.isEmpty()) return
    val pendingResult = goAsync()
    updateAppWidget(context, appWidgetManager, appWidgetIds[0], pendingResult)
    for (i in 1 until appWidgetIds.size) {
      updateAppWidget(context, appWidgetManager, appWidgetIds[i], null)
    }
  }

  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == ACTION_REFRESH) {
      val pendingResult = goAsync()
      updateAllWidgets(context, pendingResult)
      return
    }
    super.onReceive(context, intent)
  }

  companion object {
    const val ACTION_REFRESH = "com.chaosluna.app.ACTION_REFRESH_WIDGET"
    private const val PREFS_NAME = "telescopefish_prefs"

    fun updateAllWidgets(context: Context, pendingResult: PendingResult? = null) {
      val manager = AppWidgetManager.getInstance(context)
      val component = ComponentName(context, QuotaWidgetProvider::class.java)
      val ids = manager.getAppWidgetIds(component)
      if (ids.isEmpty()) {
        pendingResult?.finish()
        return
      }
      updateAppWidget(context, manager, ids[0], pendingResult)
      for (i in 1 until ids.size) {
        updateAppWidget(context, manager, ids[i], null)
      }
    }

    private fun buildRefreshPendingIntent(context: Context): PendingIntent {
      val intent = Intent(context, QuotaWidgetProvider::class.java).apply {
        action = ACTION_REFRESH
      }
      return PendingIntent.getBroadcast(
        context,
        0,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
    }

    private fun buildOpenAppPendingIntent(context: Context): PendingIntent {
      val intent = Intent(context, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
      }
      return PendingIntent.getActivity(
        context,
        1,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
    }

    private fun attachClickHandlers(context: Context, views: RemoteViews) {
      views.setOnClickPendingIntent(R.id.widget_root, buildOpenAppPendingIntent(context))
      views.setOnClickPendingIntent(R.id.btn_refresh, buildRefreshPendingIntent(context))
    }

    fun updateAppWidget(
      context: Context,
      appWidgetManager: AppWidgetManager,
      appWidgetId: Int,
      pendingResult: PendingResult? = null
    ) {
      val views = RemoteViews(context.packageName, R.layout.quota_widget)
      attachClickHandlers(context, views)

      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val serverUrl = prefs.getString("serverUrl", "")?.trim() ?: ""
      val token = prefs.getString("serverAccessToken", "")?.trim() ?: ""

      if (serverUrl.isEmpty()) {
        showStatus(views, "Not configured.\nTap to open app.")
        appWidgetManager.updateAppWidget(appWidgetId, views)
        pendingResult?.finish()
        return
      }

      showStatus(views, "Refreshing...")
      appWidgetManager.updateAppWidget(appWidgetId, views)

      Thread {
        try {
          val endpoint = "${serverUrl.trimEnd('/')}/api/quotas"
          val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15000
            readTimeout = 15000
            setRequestProperty("Accept", "application/json")
            if (token.isNotEmpty()) {
              setRequestProperty("Authorization", "Bearer $token")
            }
          }

          val code = conn.responseCode
          if (code !in 200..299) {
            throw RuntimeException("HTTP $code")
          }

          val body = conn.inputStream.bufferedReader().use { it.readText() }
          conn.disconnect()

          val timeStr = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())
          prefs.edit()
            .putString("lastWidgetJson", body)
            .putString("lastWidgetTime", timeStr)
            .apply()

          val updatedViews = RemoteViews(context.packageName, R.layout.quota_widget)
          attachClickHandlers(context, updatedViews)
          renderWidgetData(context, updatedViews, body, timeStr)

          appWidgetManager.updateAppWidget(appWidgetId, updatedViews)
        } catch (e: Exception) {
          val errViews = RemoteViews(context.packageName, R.layout.quota_widget)
          attachClickHandlers(context, errViews)
          val reuseCache = prefs.getBoolean("widgetReuseCacheOnError", true)
          val cachedJson = prefs.getString("lastWidgetJson", null)
          val cachedTime = prefs.getString("lastWidgetTime", "") ?: ""
          if (reuseCache && !cachedJson.isNullOrEmpty()) {
            renderWidgetData(context, errViews, cachedJson, cachedTime)
          } else {
            showStatus(errViews, "Error: ${e.message ?: "Fetch failed"}")
          }
          appWidgetManager.updateAppWidget(appWidgetId, errViews)
        } finally {
          pendingResult?.finish()
        }
      }.start()
    }

    private fun renderWidgetData(
      context: Context,
      views: RemoteViews,
      body: String,
      timeStr: String
    ) {
      val accounts = parseGeminiQuotas(body)
      if (accounts.isEmpty()) {
        showStatus(views, "No Gemini quotas")
        return
      }
      views.setViewVisibility(R.id.tv_status, View.GONE)
      views.setViewVisibility(R.id.ll_accounts, View.VISIBLE)
      views.setTextViewText(R.id.tv_updated, timeStr)
      bindAccount(
        context,
        views,
        accounts.getOrNull(0),
        R.id.ll_account_1,
        R.id.iv_ring_1,
        R.id.tv_account_1
      )
      bindAccount(
        context,
        views,
        accounts.getOrNull(1),
        R.id.ll_account_2,
        R.id.iv_ring_2,
        R.id.tv_account_2
      )
    }

    private data class GeminiAccountQuota(
      val account: String,
      val h5: Int?,
      val weekly: Int?
    )

    private fun showStatus(views: RemoteViews, message: String) {
      views.setViewVisibility(R.id.tv_status, View.VISIBLE)
      views.setViewVisibility(R.id.ll_accounts, View.GONE)
      views.setTextViewText(R.id.tv_status, message)
    }

    private fun bindAccount(
      context: Context,
      views: RemoteViews,
      data: GeminiAccountQuota?,
      containerId: Int,
      ringImageId: Int,
      nameId: Int
    ) {
      if (data == null) {
        views.setViewVisibility(containerId, View.GONE)
        return
      }
      views.setViewVisibility(containerId, View.VISIBLE)
      val shortName = data.account.trim().take(1).uppercase(Locale.ROOT)
      views.setViewVisibility(nameId, View.GONE)
      val bitmap = renderDualRingBitmap(context, data.weekly, data.h5, shortName)
      views.setImageViewBitmap(ringImageId, bitmap)
    }

    private fun renderDualRingBitmap(
      context: Context,
      weeklyPct: Int?,
      h5Pct: Int?,
      label: String = ""
    ): Bitmap {
      val density = context.resources.displayMetrics.density
      val sizePx = (40f * density).toInt().coerceAtLeast(80)
      val bitmap = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(bitmap)

      val outerStroke = sizePx * 0.12f
      val innerStroke = sizePx * 0.12f
      val gap = sizePx * 0.06f

      val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        color = Color.parseColor("#33FFFFFF")
      }

      val outerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeWidth = outerStroke
        color = Color.parseColor("#38BDF8")
      }

      val innerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeWidth = innerStroke
        color = Color.parseColor("#34D399")
      }

      val outerInset = outerStroke / 2f + 2f
      val outerRect = RectF(outerInset, outerInset, sizePx - outerInset, sizePx - outerInset)
      trackPaint.strokeWidth = outerStroke
      canvas.drawArc(outerRect, 0f, 360f, false, trackPaint)

      val wSweep = ((weeklyPct ?: 0).coerceIn(0, 100) / 100f) * 360f
      if (wSweep > 0f) {
        canvas.drawArc(outerRect, -90f, wSweep, false, outerPaint)
      }

      val innerInset = outerInset + outerStroke / 2f + gap + innerStroke / 2f
      val innerRect = RectF(innerInset, innerInset, sizePx - innerInset, sizePx - innerInset)
      trackPaint.strokeWidth = innerStroke
      canvas.drawArc(innerRect, 0f, 360f, false, trackPaint)

      val h5Sweep = ((h5Pct ?: 0).coerceIn(0, 100) / 100f) * 360f
      if (h5Sweep > 0f) {
        canvas.drawArc(innerRect, -90f, h5Sweep, false, innerPaint)
      }

      if (label.isNotEmpty()) {
        val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
          color = Color.parseColor("#E2E8F0")
          textSize = sizePx * 0.24f
          textAlign = Paint.Align.CENTER
          isFakeBoldText = true
        }
        val textY = sizePx / 2f - (textPaint.descent() + textPaint.ascent()) / 2f
        canvas.drawText(label, sizePx / 2f, textY, textPaint)
      }

      return bitmap
    }

    private fun parseGeminiQuotas(jsonText: String): List<GeminiAccountQuota> {
      val trimmed = jsonText.trim()
      val items: JSONArray = if (trimmed.startsWith("[")) {
        JSONArray(trimmed)
      } else {
        val obj = JSONObject(trimmed)
        obj.optJSONArray("items") ?: obj.optJSONArray("quotas") ?: JSONArray()
      }

      val map = linkedMapOf<String, Pair<Int?, Int?>>()
      for (i in 0 until items.length()) {
        val item = items.optJSONObject(i) ?: continue
        val id = item.optString("id", "")
        val name = item.optString("name", item.optString("platform", ""))
        val combined = "$id $name".lowercase(Locale.ROOT)

        if (!combined.contains("gemini")) continue
        if (combined.contains("claude") || combined.contains("gpt")) continue

        val account = if (name.contains("·")) {
          name.substringBefore("·").trim()
        } else {
          name.ifEmpty { id }.trim()
        }

        val valPct = extractPercent(item, listOf("remaining")) ?: continue
        val current = map[account] ?: (null to null)
        if (combined.contains("weekly")) {
          map[account] = current.first to valPct
        } else {
          map[account] = valPct to current.second
        }
      }

      return map.entries.take(2).map { (acc, pair) ->
        GeminiAccountQuota(acc, pair.first, pair.second)
      }
    }

    private fun extractPercent(item: JSONObject, keys: List<String>): Int? {
      for (key in keys) {
        if (item.has(key) && !item.isNull(key)) {
          val v = item.optDouble(key, Double.NaN)
          if (!v.isNaN()) return v.toInt()
        }
      }
      return null
    }
  }
}
