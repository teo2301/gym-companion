package io.github.teo2301.gymcompanion.wear

import android.graphics.Color
import android.view.HapticFeedbackConstants
import android.widget.FrameLayout
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import io.github.teo2301.gymcompanion.wear.MainActivity.Screen

// Effort rating after a set, and the rest countdown. Split out of MainActivity.kt; state lives there.

internal fun MainActivity.rateTarget(): JSONObject? {
    val (e, i) = rateFor ?: return null
    return session()?.getJSONArray("exercises")?.optJSONObject(e)?.optJSONArray("done")?.optJSONObject(i)
}

internal fun MainActivity.rateColor(v: Int) = when { v >= 4 -> C.HR; v >= 2 -> C.VOLT; else -> C.DIM }
/** Same words as the phone's effort buttons, plus the reps-left hint. */

internal fun MainActivity.rateLabel(v: Int) = when (v) {
    5 -> getString(R.string.rate_max)
    4 -> getString(R.string.rate_very_hard)
    3 -> getString(R.string.rate_hard)
    2 -> getString(R.string.rate_moderate)
    else -> getString(R.string.rate_easy)
}

internal fun MainActivity.paintRate() {
    rateNum.text = rateVal.toString(); rateNum.setTextColor(rateColor(rateVal))
    rateWord.text = rateLabel(rateVal)
    rateRing.color = rateColor(rateVal); rateRing.setProgress(rateVal / 5f, 120)
}

internal fun MainActivity.buildRate() {
    content.removeAllViews()
    val d = rateTarget() ?: return
    val (e, i) = rateFor!!
    val ex = session()!!.getJSONArray("exercises").getJSONObject(e)
    rateRing = EdgeRing(this).apply { stroke = W * 0.04f; glow = false; track = C.CARD2 }
    content.addView(rateRing, FrameLayout.LayoutParams(-1, -1))
    rateRing.setProgress(rateVal / 5f, 0)
    place(tv(getString(R.string.rate_title), 10f, C.DIM, true).apply { letterSpacing = 0.2f }, .5f, .13f, .6f)
    val w = d.optDouble("w")
    place(tv((if (w > 0) fw(w) + " " + uL() + " × " else "") + d.optInt("r") + " · " +
        ex.getString("name").replace(Regex(" \\(.*\\)"), ""), 10f, C.DIM2, false, 1), .5f, .2f, .66f)
    rateNum = tv(rateVal.toString(), 54f, Color.WHITE, true)
    place(rateNum, .5f, .27f, .5f)
    rateWord = tv("", 11f, Color.WHITE)
    place(rateWord, .5f, .55f, .8f)
    place(circleBtn("−", C.CARD, Color.WHITE, 18f) { stepRate(-1) }, .2f, .42f, .15f, .15f)
    place(circleBtn("+", C.CARD, Color.WHITE, 18f) { stepRate(1) }, .8f, .42f, .15f, .15f)
    place(pill(getString(R.string.ok), C.VOLT, C.ON_ACCENT, 15f) {
        buzz(30); Store.rate(e, i, (rateVal + 5).toDouble()); rateFor = null; shownKey = ""; render()
    }, .5f, .74f, .34f, .14f)
    place(tv(getString(R.string.skip_lower), 10f, C.DIM2).apply { setPadding(0, 16, 0, 16); setOnClickListener { haptic(it); rateFor = null; shownKey = ""; render() } },
        .5f, .82f, .3f)
    paintRate()
}

internal fun MainActivity.stepRate(dir: Int) {
    val v = (rateVal + dir).coerceIn(1, 5)
    if (v == rateVal) return
    rateVal = v
    if (screen == Screen.RATE && rateViewsReady()) { paintRate(); bumpView(rateNum, v.toString(), dir > 0) }
    window.decorView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
}

internal fun MainActivity.buildRest() {
    content.removeAllViews()
    val ex = curEx() ?: return
    addClock(.08f)
    if (ambient) {
        val until = session()!!.getLong("rest_until")
        place(tv(getString(R.string.rest_until), 10f, C.DIM2), .5f, .3f, .8f)
        place(tv(SimpleDateFormat("HH:mm:ss", loc).format(Date(until)), 24f, Color.WHITE), .5f, .4f, .8f)
        place(tv(ex.getString("name"), 11f, C.DIM2, false, 2), .5f, .6f, .7f)
        return
    }
    restRing = EdgeRing(this).apply { stroke = W * 0.05f; track = C.VOLT_DIM }
    content.addView(restRing, FrameLayout.LayoutParams(-1, -1))
    syncDot()
    place(tv(getString(R.string.rest_title), 11f, C.DIM, true).apply { letterSpacing = 0.25f }, .5f, .2f, .6f)
    restText = tv("0:00", 46f, Color.WHITE, true)
    place(restText, .5f, .27f, .8f)
    val t = target(ex)
    place(tv(getString(R.string.rest_next, ex.getString("name").replace(Regex(" \\(.*\\)"), "")), 11f, C.DIM, false, 1), .5f, .52f, .66f)
    place(tv("${if (t.optDouble("w") > 0) fw(t.optDouble("w")) + " " + uL() + " × " else ""}${t.optInt("r")}", 15f, Color.WHITE, true), .5f, .60f, .7f)
    val fin = finishedJustNow(session()!!)
    if (fin != null) {
        // that was the last planned set: one more of it (takes the note's spot; the note is on the set screen)
        val name = session()!!.getJSONArray("exercises").getJSONObject(fin).getString("name").replace(Regex(" \\(.*\\)"), "")
        place(pill(getString(R.string.rest_add_set, name), C.CARD, Color.WHITE, 11f) { buzz(30); Store.addSet(fin) }, .5f, .685f, .56f, .1f)
    } else ex.optString("note", "").takeIf { it.isNotEmpty() }?.let { place(tv("✎ $it", 9.5f, C.VOLT, false, 1), .5f, .685f, .62f) }
    place(pill("+30", C.CARD2, Color.WHITE) { Store.restAdd(30) }, .33f, .80f, .24f, .13f)
    place(pill(getString(R.string.skip), C.VOLT, C.ON_ACCENT) { Store.restSkip() }, .67f, .80f, .24f, .13f)
    place(circleBtn("≡", C.CARD, Color.WHITE, 15f) { go(Screen.LIST) }, .5f, .925f, .13f, .13f)
    ui.removeCallbacks(restTick); restRing.postOnAnimation(restTick)
}

/** Exercise whose newest set (the latest in the workout) was its last planned one, else null. */

internal fun MainActivity.finishedJustNow(s: JSONObject): Int? {
    val exs = s.getJSONArray("exercises")
    var best = -1; var bestT = -1L
    for (i in 0 until exs.length()) {
        val e = exs.getJSONObject(i); if (e.optBoolean("cardio")) continue
        val d = e.getJSONArray("done"); if (d.length() == 0) continue
        val t = d.getJSONObject(d.length() - 1).optLong("t")
        if (t >= bestT) { bestT = t; best = i }
    }
    if (best < 0) return null
    val e = exs.getJSONObject(best)
    return if (e.getJSONArray("done").length() >= maxOf(e.optJSONArray("target")?.length() ?: 0, 1)) best else null
}
