package com.chaosluna.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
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

    fun updateAppWidget(
      context: Context,
      appWidgetManager: AppWidgetManager,
      appWidgetId: Int,
      pendingResult: PendingResult? = null
    ) {
      val views = RemoteViews(context.packageName, R.layout.quota_widget)
      views.setOnClickPendingIntent(R.id.btn_refresh, buildRefreshPendingIntent(context))

      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val serverUrl = prefs.getString("serverUrl", "")?.trim() ?: ""
      val token = prefs.getString("serverAccessToken", "")?.trim() ?: ""

      if (serverUrl.isEmpty()) {
        views.setTextViewText(R.id.tv_content, "Not configured. Open app to set server URL.")
        views.setTextViewText(R.id.tv_updated, "")
        appWidgetManager.updateAppWidget(appWidgetId, views)
        pendingResult?.finish()
        return
      }

      views.setTextViewText(R.id.tv_content, "Refreshing...")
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

          val display = parseGeminiQuotas(body)
          val timeStr = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())

          val updatedViews = RemoteViews(context.packageName, R.layout.quota_widget)
          updatedViews.setOnClickPendingIntent(R.id.btn_refresh, buildRefreshPendingIntent(context))
          updatedViews.setTextViewText(R.id.tv_content, display)
          updatedViews.setTextViewText(R.id.tv_updated, "Updated $timeStr")
          appWidgetManager.updateAppWidget(appWidgetId, updatedViews)
        } catch (e: Exception) {
          val errViews = RemoteViews(context.packageName, R.layout.quota_widget)
          errViews.setOnClickPendingIntent(R.id.btn_refresh, buildRefreshPendingIntent(context))
          errViews.setTextViewText(R.id.tv_content, "Error: ${e.message ?: "Fetch failed"}")
          appWidgetManager.updateAppWidget(appWidgetId, errViews)
        } finally {
          pendingResult?.finish()
        }
      }.start()
    }

    private fun parseGeminiQuotas(jsonText: String): String {
      val trimmed = jsonText.trim()
      val items: JSONArray = if (trimmed.startsWith("[")) {
        JSONArray(trimmed)
      } else {
        val obj = JSONObject(trimmed)
        obj.optJSONArray("items") ?: obj.optJSONArray("quotas") ?: JSONArray()
      }

      val lines = mutableListOf<String>()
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

        val h5 = extractPercent(item, listOf("remaining5h", "fiveHourRemaining", "h5Remaining", "remaining"))
        val weekly = extractPercent(item, listOf("weeklyRemaining", "remainingWeekly", "wRemaining"))

        val line = if (h5 != null && weekly != null) {
          "$account: 5h ${h5}% · W ${weekly}%"
        } else if (h5 != null) {
          "$account: 5h ${h5}%"
        } else {
          "$account: --"
        }
        lines.add(line)
      }

      return if (lines.isEmpty()) "No Gemini quotas found." else lines.joinToString("\n")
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
