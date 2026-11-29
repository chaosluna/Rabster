package com.chaosluna.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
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
        showStatus(views, "Not configured.\nOpen app to set URL.")
        views.setTextViewText(R.id.tv_updated, "")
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

          val accounts = parseGeminiQuotas(body)
          val timeStr = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())

          val updatedViews = RemoteViews(context.packageName, R.layout.quota_widget)
          updatedViews.setOnClickPendingIntent(R.id.btn_refresh, buildRefreshPendingIntent(context))
          updatedViews.setTextViewText(R.id.tv_updated, timeStr)

          if (accounts.isEmpty()) {
            showStatus(updatedViews, "No Gemini quotas")
          } else {
            updatedViews.setViewVisibility(R.id.tv_status, View.GONE)
            updatedViews.setViewVisibility(R.id.ll_accounts, View.VISIBLE)
            bindAccount(updatedViews, accounts.getOrNull(0), R.id.ll_account_1, R.id.tv_account_1, R.id.pb_1_5h, R.id.tv_1_5h, R.id.pb_1_w, R.id.tv_1_w)
            bindAccount(updatedViews, accounts.getOrNull(1), R.id.ll_account_2, R.id.tv_account_2, R.id.pb_2_5h, R.id.tv_2_5h, R.id.pb_2_w, R.id.tv_2_w)
          }

          appWidgetManager.updateAppWidget(appWidgetId, updatedViews)
        } catch (e: Exception) {
          val errViews = RemoteViews(context.packageName, R.layout.quota_widget)
          errViews.setOnClickPendingIntent(R.id.btn_refresh, buildRefreshPendingIntent(context))
          showStatus(errViews, "Error: ${e.message ?: "Fetch failed"}")
          appWidgetManager.updateAppWidget(appWidgetId, errViews)
        } finally {
          pendingResult?.finish()
        }
      }.start()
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
      views: RemoteViews,
      data: GeminiAccountQuota?,
      containerId: Int,
      nameId: Int,
      pb5hId: Int,
      tv5hId: Int,
      pbWId: Int,
      tvWId: Int
    ) {
      if (data == null) {
        views.setViewVisibility(containerId, View.GONE)
        return
      }
      views.setViewVisibility(containerId, View.VISIBLE)
      views.setTextViewText(nameId, data.account)

      val h5Val = data.h5
      views.setProgressBar(pb5hId, 100, (h5Val ?: 0).coerceIn(0, 100), false)
      views.setTextViewText(tv5hId, if (h5Val != null) "5h ${h5Val}%" else "5h --")

      val wVal = data.weekly
      views.setProgressBar(pbWId, 100, (wVal ?: 0).coerceIn(0, 100), false)
      views.setTextViewText(tvWId, if (wVal != null) "W ${wVal}%" else "W --")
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
