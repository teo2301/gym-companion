package io.github.teo2301.gymcompanion.wear

import android.animation.ValueAnimator
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.VibrationEffect
import android.os.Vibrator
import android.view.Gravity
import android.view.animation.DecelerateInterpolator
import android.view.animation.OvershootInterpolator
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONObject

// Workout summary, level-up celebration and muscle names. Split out of MainActivity.kt; state lives there.

// =================================================================== SUMMARY
internal fun MainActivity.buildSummary() {
    content.removeAllViews()
    val s = session() ?: return
    val sum = s.optJSONObject("summary") ?: Store.summary(s)
    // One scrolling column (bezel scrolls it): every block gets its own row, so nothing can overlap
    // however many stat lines there are.
    val scroll = ScrollView(this).apply { isVerticalScrollBarEnabled = false; isFocusableInTouchMode = true }
    val col = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL
        setPadding(W / 8, (W * 0.10f).toInt(), W / 8, (W * 0.22f).toInt())
    }
    scroll.addView(col)
    content.addView(scroll, FrameLayout.LayoutParams(-1, -1))
    fun gap(f: Float) = LinearLayout.LayoutParams(-2, -2).apply { topMargin = (W * f).toInt() }

    val check = circleBtn("✓", C.VOLT, C.ON_ACCENT, 20f) {}
    col.addView(check, LinearLayout.LayoutParams((W * 0.15f).toInt(), (W * 0.15f).toInt()))
    check.scaleX = 0f; check.scaleY = 0f
    check.animate().scaleX(1f).scaleY(1f).setDuration(600).setInterpolator(OvershootInterpolator(3f)).start()
    col.addView(tv(getString(R.string.summary_routine_done, s.getString("routine")), 14f, Color.WHITE, true, 2), gap(0.03f))

    val prs = sum.optJSONArray("prs")?.length() ?: 0
    val nSets = sum.optInt("sets")
    val lines = mutableListOf("${sum.optInt("minutes")}" to getString(R.string.unit_min), nfmt(vol(sum.optInt("volume"))) to uL(), "$nSets" to getString(if (nSets == 1) R.string.unit_set else R.string.unit_sets))
    var prLine = -1
    if (prs > 0) { prLine = lines.size; lines.add("$prs" to getString(if (prs == 1) R.string.unit_pr else R.string.unit_prs)) }
    if (!sum.isNull("hr_avg")) lines.add("${sum.optInt("hr_avg")}" to getString(R.string.summary_avg_bpm))
    lines.forEachIndexed { i, (v, u) ->
        val t = tv("", 14f, if (i == prLine) C.PR else Color.WHITE, true)
        col.addView(t, gap(if (i == 0) 0.03f else 0.005f))
        countUp(t, v, u, 250L + i * 120)
    }

    // Level in its own card: label above, XP bar below, clear of the stats.
    (Store.progress?.optJSONObject("overall") ?: Store.lifter)?.let { l ->
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL
            val p = (W * 0.04f).toInt(); setPadding(p * 2, p, p * 2, p + 2)
            background = GradientDrawable().apply { cornerRadius = 40f; setColor(C.CARD) }
        }
        card.addView(tv(getString(R.string.level_badge, l.optInt("lv"), l.optString("tier")), 11f, C.VOLT, true))
        card.addView(XpBar(this).apply { progress = l.optDouble("xp", 0.0).toFloat() },
            LinearLayout.LayoutParams(-1, (W * 0.022f).toInt()).apply { topMargin = (W * 0.025f).toInt() })
        col.addView(card, LinearLayout.LayoutParams((W * 0.62f).toInt(), -2).apply { topMargin = (W * 0.05f).toInt() })
    }

    // Muscle heatmap: worked muscles in red, deeper red = more sets.
    val worked = Muscles.setsFor(s, Store.plan)
    if (worked.isNotEmpty()) {
        col.addView(tv(getString(R.string.muscles_worked), 9f, C.DIM, true).apply { letterSpacing = 0.15f }, gap(0.07f))
        val mw = (W * 0.74f).toInt()
        col.addView(BodyMapView(this).apply { sets = worked },
            LinearLayout.LayoutParams(mw, (mw * 420f / 400f).toInt()).apply { topMargin = (W * 0.02f).toInt() })
        val top = worked.entries.sortedByDescending { it.value }.take(4).joinToString(" · ") { (m, n) ->
            muscleName(m) + " " + fmt(Math.round(n * 2) / 2.0)
        }
        col.addView(tv(top, 9f, C.DIM, false, 3), gap(0.015f))
    }

    col.addView(pill(getString(R.string.done), C.CARD2, Color.WHITE) { Store.close() }.apply { setPadding(0, 22, 0, 22) },
        LinearLayout.LayoutParams((W * 0.4f).toInt(), -2).apply { topMargin = (W * 0.06f).toInt() })
    scroll.requestFocus()
    if (prs > 0) burst.postDelayed({ burst.fire() }, 500)
    maybeRefreshProgress(s)
}

/** Rescore once the finish op has been saved; the server writes the CSV before replying. */

internal fun MainActivity.maybeRefreshProgress(s: JSONObject) {
    val id = s.optString("id")
    if (Store.sync != Store.Sync.OK || progressForSession == id) return
    progressForSession = id
    Store.refreshProgress { ok ->
        if (!ok) progressForSession = ""
        else { shownKey = ""; render(); checkLevelUp() }
    }
}

/** Same rule as the phone's localStorage gymLv: celebrate only the first sight of a new level. */

internal fun MainActivity.checkLevelUp() {
    val s = Store.session ?: return
    val l = Store.progress?.optJSONObject("overall") ?: return
    val lv = l.optInt("lv")
    val prev = Store.lastLv
    Store.lastLv = lv
    if (prev > 0 && lv > prev && levelUpShownFor != s.optString("id") && !ambient) {
        levelUpShownFor = s.optString("id")
        showLevelUp(prev, lv, l)
    }
}

internal fun MainActivity.showLevelUp(a: Int, b: Int, l: JSONObject) {
    val unlocks = intArrayOf(R.string.unlock_wristbands, R.string.unlock_headband, R.string.unlock_lifting_belt, R.string.unlock_gold_belt_aura)
    val oldTier = ((a - 1) / 10).coerceIn(0, 4)
    val newTier = ((b - 1) / 10).coerceIn(0, 4)
    val overlay = FrameLayout(this).apply {
        setBackgroundColor(C.withAlpha(C.BG, 0xEE))
        isClickable = true
        alpha = 0f
        animate().alpha(1f).setDuration(260).start()
    }
    val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER }
    val fig = LifterView(this).apply { score = l.optDouble("score", 0.0).toFloat() }
    col.addView(fig, LinearLayout.LayoutParams((W * 0.42f).toInt(), (W * 0.525f).toInt()))
    col.addView(tv(getString(R.string.level_up), 10f, C.VOLT, true).apply { letterSpacing = 0.25f })
    col.addView(tv(getString(R.string.level_from_to, a, b), 17f, Color.WHITE, true))
    col.addView(tv(l.optString("tier"), 11f, C.DIM, true))
    if (newTier > oldTier && newTier >= 1) {
        val what = if (Store.avatar.isNotEmpty()) getString(R.string.new_look) else getString(R.string.unlocked, getString(unlocks[newTier - 1]))
        col.addView(tv(what, 9f, C.PR, true))
    }
    overlay.addView(col, FrameLayout.LayoutParams(-2, -2).apply { gravity = Gravity.CENTER })
    // between content and Burst, so a Store redraw can't dismiss it and confetti stays on top
    root.addView(overlay, 1, FrameLayout.LayoutParams(-1, -1))
    fig.post { fig.animateTo(l.optDouble("score", 0.0).toFloat(), 700); fig.flex() }
    getSystemService(Vibrator::class.java)?.vibrate(
        VibrationEffect.createWaveform(longArrayOf(0, 60, 60, 60, 60, 160), -1))
    burst.post { burst.fire() }
    val dismiss = Runnable {
        if (overlay.parent != null) overlay.animate().alpha(0f).setDuration(220).withEndAction { content.removeView(overlay) }.start()
    }
    overlay.setOnClickListener { ui.removeCallbacks(dismiss); dismiss.run() }
    ui.postDelayed(dismiss, 4200)
}

internal fun MainActivity.muscleName(id: String): String = when (id) {
    "abs" -> getString(R.string.muscle_abs)
    "adductors" -> getString(R.string.muscle_adductors)
    "biceps" -> getString(R.string.muscle_biceps)
    "calves" -> getString(R.string.muscle_calves)
    "chest" -> getString(R.string.muscle_chest)
    "forearms" -> getString(R.string.muscle_forearms)
    "front_delts" -> getString(R.string.muscle_front_delts)
    "glutes" -> getString(R.string.muscle_glutes)
    "hamstrings" -> getString(R.string.muscle_hamstrings)
    "lats" -> getString(R.string.muscle_lats)
    "lower_back" -> getString(R.string.muscle_lower_back)
    "obliques" -> getString(R.string.muscle_obliques)
    "quads" -> getString(R.string.muscle_quads)
    "rear_delts" -> getString(R.string.muscle_rear_delts)
    "side_delts" -> getString(R.string.muscle_side_delts)
    "traps" -> getString(R.string.muscle_traps)
    "triceps" -> getString(R.string.muscle_triceps)
    "upper_back" -> getString(R.string.muscle_upper_back)
    else -> id.replace('_', ' ').replaceFirstChar { c -> c.uppercaseChar() }
}

internal fun MainActivity.countUp(t: TextView, v: String, unit: String, delay: Long) {
    val target = v.replace(",", "").toIntOrNull() ?: 0
    ValueAnimator.ofInt(0, target).apply {
        duration = 900; startDelay = delay; interpolator = DecelerateInterpolator(2f)
        addUpdateListener { t.text = String.format(loc, "%,d %s", it.animatedValue as Int, unit) }
        start()
    }
    t.text = "0 $unit"
}

// =================================================================== bezel
/** One bezel click on a weight. Slow turns move one step (0.5 kg); a fast spin (ticks < 70 ms apart, 3+ in a
 *  row) jumps 2.5 kg and lands on a 2.5 multiple, so big changes don't take 80 clicks. */
