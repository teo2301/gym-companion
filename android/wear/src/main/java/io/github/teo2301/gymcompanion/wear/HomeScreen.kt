package io.github.teo2301.gymcompanion.wear

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import io.github.teo2301.gymcompanion.wear.MainActivity.Screen

// Home (suggested routine, routines, lifter card, week glance) and the growth replay. Split out of MainActivity.kt; state lives there.

// =================================================================== HOME
internal fun MainActivity.buildHome() {
    content.removeAllViews()
    val plan = Store.plan
    if (ambient) { place(tv("Sollevo", 20f, Color.WHITE, true), .5f, .42f, .8f); return }
    val scroll = ScrollView(this).apply { isVerticalScrollBarEnabled = false; isFocusableInTouchMode = true }
    val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL; setPadding(W / 9, (W * 0.14f).toInt(), W / 9, (W * 0.25f).toInt()) }
    scroll.addView(col)
    content.addView(scroll, FrameLayout.LayoutParams(-1, -1))
    col.addView(tv("SOLLEVO", 11f, C.VOLT, true).apply { letterSpacing = 0.2f })
    Store.lifter?.let { l ->
        val lv = l.optInt("lv")
        if (Store.lastLv == 0) Store.lastLv = lv
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(10, 8, 14, 8)
            background = GradientDrawable().apply { cornerRadius = 55f; setColor(C.CARD) }
            setOnClickListener { haptic(this); buzz(20); go(Screen.EVOLUTION) }
        }
        val fig = LifterView(this).apply {
            score = l.optDouble("score", 0.0).toFloat()
            ambient = this@buildHome.ambient
        }
        card.addView(fig, LinearLayout.LayoutParams((W * (if (Store.avatar.isNotEmpty()) 0.23f else 0.18f)).toInt(), (W * 0.225f).toInt()))
        val info = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        info.addView(tv(getString(R.string.level_badge, lv, l.optString("tier")), 9.5f, C.VOLT, true))
        val xp = XpBar(this).apply { progress = l.optDouble("xp", 0.0).toFloat() }
        info.addView(xp, LinearLayout.LayoutParams((W * 0.26f).toInt(), (W * 0.018f).toInt()).apply { topMargin = 8 })
        info.addView(tv(getString(R.string.home_tap_growth), 8.5f, C.DIM), LinearLayout.LayoutParams(-2, -2).apply { topMargin = 6 })
        card.addView(info, LinearLayout.LayoutParams(0, -2, 1f))
        col.addView(card, LinearLayout.LayoutParams(-1, -2).apply { topMargin = 12 })
    }
    weekGlance()?.let { col.addView(it, LinearLayout.LayoutParams(-1, -2).apply { topMargin = 10 }) }
    if (plan == null) {
        col.addView(tv(getString(R.string.open_phone), 12f, C.DIM).apply { setPadding(14, 30, 14, 0); gravity = Gravity.CENTER })
        col.addView(pill(getString(R.string.retry), C.CARD2, Color.WHITE) { Store.refreshPlan() }.apply { setPadding(40, 18, 40, 18) },
            LinearLayout.LayoutParams(-2, -2).apply { topMargin = 20 })
        return
    }
    val routines = plan.getJSONArray("routines")
    val sug = plan.optString("suggested")
    val order = (0 until routines.length()).map { routines.getJSONObject(it) }.sortedBy { if (it.getString("name") == sug) 0 else 1 }
    order.forEachIndexed { i, r ->
        val first = i == 0
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER
            setPadding(20, if (first) 26 else 18, 20, if (first) 26 else 18)
            background = GradientDrawable().apply { cornerRadius = 60f; setColor(if (first) C.VOLT else C.CARD) }
            setOnClickListener { haptic(this); pressAnim(this); startRoutine(r) }
        }
        if (first) box.addView(tv(getString(R.string.up_next), 9f, C.ON_ACCENT, true).apply { letterSpacing = 0.18f })
        box.addView(tv(r.getString("name"), if (first) 19f else 15f, if (first) C.ON_ACCENT else Color.WHITE, true))
        val nEx = r.getJSONArray("exercises").length()
        box.addView(tv(getString(R.string.routine_meta, resources.getQuantityString(R.plurals.exercises, nEx, nEx), ago(r.optString("last_date"))), 10f, if (first) C.VOLT_INK else C.DIM))
        col.addView(box, LinearLayout.LayoutParams(-1, -2).apply { topMargin = if (first) 14 else 8 })
        box.alpha = 0f; box.translationY = 30f
        box.animate().alpha(1f).translationY(0f).setStartDelay(60L * i).setDuration(380).setInterpolator(DecelerateInterpolator(2f)).start()
    }
    syncDot()
    scroll.requestFocus()
}

/**
 * "This week · N sets" plus the streak of consecutive active weeks, from progress.weeks (one entry per
 * Monday, current week last). The set counts are the phone's own muscle sets, so they match Growth.
 */

internal fun MainActivity.weekGlance(): View? {
    val weeks = Store.progress?.optJSONArray("weeks") ?: return null
    if (weeks.length() == 0) return null
    fun setsAt(i: Int): Int {
        val sets = weeks.optJSONObject(i)?.optJSONObject("sets") ?: return 0
        var total = 0.0
        sets.keys().forEach { k -> total += sets.optDouble(k, 0.0) }
        return Math.round(total).toInt()
    }
    val thisWeek = setsAt(weeks.length() - 1)
    var streak = 0
    var i = if (thisWeek > 0) weeks.length() - 1 else weeks.length() - 2
    while (i >= 0 && setsAt(i) > 0) { streak++; i-- }
    if (thisWeek == 0 && streak == 0) return null
    val row = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER
        setPadding(12, 10, 12, 10)
        background = GradientDrawable().apply { cornerRadius = 50f; setColor(C.CARD) }
    }
    row.addView(tv(if (thisWeek > 0) resources.getQuantityString(R.plurals.week_sets, thisWeek, thisWeek) else getString(R.string.this_week_not_started),
        9f, Color.WHITE, true).apply { letterSpacing = 0.1f })
    if (streak > 0) row.addView(tv(resources.getQuantityString(R.plurals.streak_weeks, streak, streak), 8.5f, C.VOLT),
        LinearLayout.LayoutParams(-2, -2).apply { topMargin = 4 })
    return row
}

// =================================================================== GROWTH / EVOLUTION
internal fun MainActivity.buildEvolution() {
    content.removeAllViews()
    val weeks = Store.progress?.optJSONArray("weeks") ?: JSONArray()
    if (ambient) { place(tv(getString(R.string.growth_title), 18f, Color.WHITE, true), .5f, .42f, .8f); return }
    if (weeks.length() == 0) {
        place(tv(getString(R.string.no_history_yet), 13f, C.DIM), .5f, .34f, .8f)
        place(tv(getString(R.string.finish_workout_to_start), 10f, C.DIM2), .5f, .43f, .8f)
        place(pill(getString(R.string.back), C.CARD2, Color.WHITE) { go(Screen.HOME) }, .5f, .72f, .34f, .13f)
        return
    }
    evoIndex = evoIndex.coerceIn(0, weeks.length() - 1)
    val w = weeks.getJSONObject(evoIndex)
    val fig = LifterView(this).apply { score = w.optDouble("score", 0.0).toFloat() }
    place(fig, .5f, .32f, .44f, .55f)
    val date = try {
        SimpleDateFormat("d MMM", loc).format(SimpleDateFormat("yyyy-MM-dd", loc).parse(w.getString("week"))!!)
    } catch (e: Exception) { w.optString("week") }
    place(tv(getString(R.string.week_commencing, date, w.optInt("lv")), 11f, C.VOLT, true), .5f, .65f, .8f)
    place(tv(getString(R.string.bezel_to_travel, evoIndex + 1, weeks.length()), 9f, C.DIM), .5f, .73f, .8f)
    place(pill(getString(R.string.back), C.CARD2, Color.WHITE) { go(Screen.HOME) }, .5f, .86f, .3f, .12f)
}

internal fun MainActivity.ago(d: String): String {
    if (d.isEmpty()) return ""
    return try {
        val days = ((System.currentTimeMillis() - SimpleDateFormat("yyyy-MM-dd", loc).parse(d)!!.time) / 86400000L).toInt()
        when (days) { 0 -> getString(R.string.ago_today); 1 -> getString(R.string.ago_yesterday); else -> getString(R.string.ago_days_short, days) }
    } catch (e: Exception) { "" }
}

internal fun MainActivity.startRoutine(r: JSONObject) {
    val need = listOf(GymService.hrPermission(), Manifest.permission.POST_NOTIFICATIONS)
        .filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
    if (need.isNotEmpty() && !getSharedPreferences("gym", 0).getBoolean("asked", false)) {
        getSharedPreferences("gym", 0).edit().putBoolean("asked", true).apply()
        pendingStart = r
        requestPermissions(need.toTypedArray(), 1); return
    }
    buzz(60)
    Store.start(r)
    GymService.start(this)
}
