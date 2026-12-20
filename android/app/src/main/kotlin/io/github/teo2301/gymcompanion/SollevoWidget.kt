package io.github.teo2301.gymcompanion

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.res.Configuration
import android.view.View
import android.widget.RemoteViews
import androidx.core.content.edit
import org.json.JSONObject
import java.time.LocalDate
import java.util.Locale

/**
 * Home-screen widget: level, the routine up next, when you last trained and this week's totals, or the live
 * workout while one is running. Fed by the snapshots the page already publishes for the watch (GymWatchNative),
 * so it works without a watch and needs no extra JavaScript. Tapping it opens the app.
 */
class SollevoWidget : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, mgr: AppWidgetManager, ids: IntArray) = render(ctx, mgr, ids)

    companion object {
        private const val PREFS = "widget"

        /** Keep the latest /gym/plan or /gym/live snapshot and redraw. Called on a WebView binder thread. */
        fun save(ctx: Context, key: String, json: String) {
            ctx.getSharedPreferences(PREFS, 0).edit { putString(key, json) }
            refresh(ctx)
        }

        fun refresh(ctx: Context) {
            val mgr = AppWidgetManager.getInstance(ctx) ?: return
            val ids = mgr.getAppWidgetIds(ComponentName(ctx, SollevoWidget::class.java))
            if (ids.isNotEmpty()) render(ctx, mgr, ids)
        }

        private fun read(ctx: Context, key: String): JSONObject? =
            try { ctx.getSharedPreferences(PREFS, 0).getString(key, null)?.let { JSONObject(it) } } catch (e: Exception) { null }

        private fun render(ctx: Context, mgr: AppWidgetManager, ids: IntArray) {
            val m = HomeWidget.model(read(ctx, "plan"), read(ctx, "live"), System.currentTimeMillis(), LocalDate.now())
            val views = views(localized(ctx, m.lang), m)
            for (id in ids) mgr.updateAppWidget(id, views)
        }

        private fun localized(ctx: Context, lang: String): Context {
            val cfg = Configuration(ctx.resources.configuration)
            cfg.setLocale(if (lang == "it") Locale.ITALY else Locale.UK)
            return ctx.createConfigurationContext(cfg)
        }

        private fun views(lc: Context, m: HomeWidget.Model): RemoteViews {
            val v = RemoteViews(lc.packageName, R.layout.widget_sollevo)
            val c = m.colors
            v.setInt(R.id.w_bg, "setColorFilter", c.bg)
            v.setInt(R.id.w_btn_bg, "setColorFilter", c.accent)
            v.setTextColor(R.id.w_btn, c.onAccent)
            v.setTextColor(R.id.w_title, c.accentText)
            v.setTextColor(R.id.w_label, HomeWidget.Colors.DIM)
            v.setTextColor(R.id.w_main, HomeWidget.Colors.TEXT)
            v.setTextColor(R.id.w_line1, HomeWidget.Colors.DIM)
            v.setTextColor(R.id.w_line2, HomeWidget.Colors.DIM)

            v.setTextViewText(R.id.w_title,
                if (m.level != null) lc.getString(R.string.widget_title_level, m.level) else lc.getString(R.string.widget_title))
            when (m.kind) {
                HomeWidget.Kind.LIVE -> {
                    v.setTextViewText(R.id.w_label, lc.getString(R.string.widget_live))
                    v.setTextViewText(R.id.w_main, m.routine)
                    v.setTextViewText(R.id.w_line1, m.exercise)
                    v.setTextViewText(R.id.w_line2, lc.getString(R.string.widget_set_of, m.setNo, m.setTotal))
                    v.setTextViewText(R.id.w_btn, lc.getString(R.string.widget_open))
                }
                HomeWidget.Kind.NEXT -> {
                    v.setTextViewText(R.id.w_label, lc.getString(R.string.widget_up_next))
                    v.setTextViewText(R.id.w_main, m.routine)
                    val ago = when (val d = m.lastDaysAgo) {
                        null -> "—"; 0 -> lc.getString(R.string.widget_ago_today); 1 -> lc.getString(R.string.widget_ago_yesterday)
                        else -> lc.resources.getQuantityString(R.plurals.widget_ago_days, d, d)
                    }
                    v.setTextViewText(R.id.w_line1, lc.getString(R.string.widget_last, ago) + (if (m.lastTitle.isNotEmpty()) " · " + m.lastTitle else ""))
                    v.setTextViewText(R.id.w_line2, lc.getString(R.string.widget_this_week,
                        lc.resources.getQuantityString(R.plurals.widget_workouts, m.weekWorkouts, m.weekWorkouts),
                        lc.resources.getQuantityString(R.plurals.widget_sets, m.weekSets, m.weekSets)))
                    v.setTextViewText(R.id.w_btn, lc.getString(R.string.widget_start))
                }
                HomeWidget.Kind.EMPTY -> {
                    v.setTextViewText(R.id.w_label, "")
                    v.setTextViewText(R.id.w_main, lc.getString(R.string.widget_open_once))
                    v.setTextViewText(R.id.w_line1, lc.getString(R.string.widget_to_load))
                    v.setTextViewText(R.id.w_line2, "")
                    v.setTextViewText(R.id.w_btn, lc.getString(R.string.widget_open))
                }
            }
            for (id in intArrayOf(R.id.w_label, R.id.w_line1, R.id.w_line2))
                if (m.kind == HomeWidget.Kind.EMPTY && id != R.id.w_line1) v.setViewVisibility(id, View.GONE)
                else v.setViewVisibility(id, View.VISIBLE)

            v.setOnClickPendingIntent(R.id.w_root, PendingIntent.getActivity(lc, 0, MainActivity.openIntent(lc),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            return v
        }
    }
}
