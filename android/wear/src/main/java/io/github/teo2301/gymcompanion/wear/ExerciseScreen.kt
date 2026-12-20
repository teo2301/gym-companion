package io.github.teo2301.gymcompanion.wear

import kotlin.math.ceil
import kotlin.math.floor
import android.os.SystemClock
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.VibrationEffect
import android.os.Vibrator
import android.view.Gravity
import android.view.animation.DecelerateInterpolator
import android.view.animation.OvershootInterpolator
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt
import io.github.teo2301.gymcompanion.wear.MainActivity.Screen

// The set screen: target, warm-ups, logging, PRs, coach notes, and bezel weight steps. Split out of MainActivity.kt; state lives there.

// =================================================================== EXERCISE
internal fun MainActivity.target(ex: JSONObject): JSONObject {
    val t = ex.optJSONArray("target") ?: JSONArray(); val n = ex.getJSONArray("done").length()
    return t.optJSONObject(minOf(n, t.length() - 1)) ?: ex.getJSONArray("done").optJSONObject(n - 1) ?: JSONObject().put("w", 20).put("r", 10)
}

internal fun MainActivity.nextWarm(s: JSONObject, idx: Int, ex: JSONObject): Int {
    val wu = ex.optJSONArray("warmup") ?: return -1
    if (wu.length() == 0 || ex.getJSONArray("done").length() > 0 || "${s.optString("id")}:$idx" in skipWarm) return -1
    val wd = ex.optJSONArray("warm_done") ?: JSONArray()
    val ticked = (0 until wd.length()).map { wd.getInt(it) }.toSet()
    return (0 until wu.length()).firstOrNull { it !in ticked } ?: -1
}

internal fun MainActivity.buildExercise() {
    content.removeAllViews()
    val s = session()!!; val exs = s.getJSONArray("exercises"); val idx = s.optInt("current")
    val ex = exs.getJSONObject(idx); val done = ex.getJSONArray("done")
    if (ex.optBoolean("sprint")) { buildSprint(s, idx, ex); return }
    if (ex.optBoolean("cardio")) { buildCardio(s, idx, ex); return }   // timer + speed, not kg × reps
    val nTarget = maxOf(ex.optJSONArray("target")?.length() ?: 0, 1)
    val warmK = nextWarm(s, idx, ex)
    val key = if (warmK >= 0) "w$idx:$warmK" else "$idx:${done.length()}"
    if (key != dFor) {
        val t = if (warmK >= 0) ex.getJSONArray("warmup").getJSONObject(warmK) else target(ex)
        dW = t.optDouble("w"); dR = t.optInt("r"); dFor = key
    }

    addClock(.05f)
    if (ambient) {
        place(tv(ex.getString("name"), 13f, Color.WHITE, false, 2), .5f, .26f, .7f)
        place(tv("${fw(dW)} ${uL()} × $dR", 22f, Color.WHITE), .5f, .45f, .8f)
        place(tv(if (warmK >= 0) getString(R.string.warmup_short, warmK + 1) else getString(R.string.set_of, minOf(done.length() + 1, nTarget), nTarget), 11f, C.DIM2), .5f, .62f, .8f)
        return
    }
    // workout progress around the edge
    var all = 0; var did = 0
    for (i in 0 until exs.length()) { val e = exs.getJSONObject(i); val t = maxOf(e.optJSONArray("target")?.length() ?: 0, 1); all += t; did += minOf(e.getJSONArray("done").length(), t) }
    val ring = EdgeRing(this).apply { stroke = W * 0.022f; glow = false }
    content.addView(ring, FrameLayout.LayoutParams(-1, -1))
    ring.setProgress(lastRing, 0); ring.setProgress(did.toFloat() / all); lastRing = did.toFloat() / all
    syncDot()

    val note = ex.optString("note", "")
    val title = tv(ex.getString("name").replace(Regex(" \\((Barbell|Dumbbell|Machine|Cable|bilanciere|manubri|macchina|cavo)\\)"), ""), 15f, Color.WHITE, true, 2)
    if (note.isNotEmpty()) title.setOnClickListener { haptic(it); showNote(note) }
    place(title, .5f, .12f, .66f)
    val hrNow = if (System.currentTimeMillis() - HeartRate.at < 30000) "  ♥${HeartRate.bpm}" else ""
    val noteMark = if (note.isNotEmpty()) "  ✎" else ""
    val label = if (warmK >= 0) getString(R.string.warmup_label, warmK + 1, ex.getJSONArray("warmup").length()) + noteMark
                else getString(R.string.set_label, minOf(done.length() + 1, nTarget), nTarget) + hrNow + noteMark
    place(tv(label, 10f, if (warmK >= 0) C.DIM else C.VOLT, true).apply {
        letterSpacing = 0.12f
        if (note.isNotEmpty()) setOnClickListener { haptic(it); showNote(note) }
    }, .5f, .285f, .8f)

    // weight × reps: the highlighted one follows the bezel
    val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER or Gravity.BOTTOM }
    wView = tv(fw(dW), 34f, Color.WHITE, true)
    rView = tv(dR.toString(), 34f, Color.WHITE, true)
    val kg = tv(" " + uL(), 11f, C.DIM).apply { setPadding(0, 0, 0, 14) }
    val x = tv("  ×  ", 16f, C.DIM2).apply { setPadding(0, 0, 0, 10) }
    row.addView(wView); row.addView(kg); row.addView(x); row.addView(rView)
    place(row, .5f, .355f, .9f)
    wView.setOnClickListener { focusWeight = true; haptic(it); paintFocus() }
    rView.setOnClickListener { focusWeight = false; haptic(it); paintFocus() }
    paintFocus()
    if (warmK >= 0) { wView.alpha = 0.75f; rView.alpha = 0.75f }

    val last = ex.optJSONArray("last")
    val showDone = warmK < 0 && done.length() > 0
    val hint = when {
        warmK >= 0 -> getString(R.string.hint_then, setStr(target(ex)), resources.getQuantityString(R.plurals.sets, nTarget, nTarget))
        showDone -> getString(R.string.hint_done, setsStr(done))
        last != null && last.length() > 0 -> getString(R.string.hint_last, setsStr(last))
        else -> ex.optString("why")
    }
    // coach tip from the phone's RPE rating ("Felt easy · try 102.5 kg next set") beats last session's numbers
    val tip = if (warmK < 0 && done.length() < nTarget) ex.optString("tip", "") else ""
    val alsoLast = tip.isEmpty() && showDone && last != null && last.length() > 0
    place(tv(if (showDone) "$hint  ✎" else hint, 10f, C.DIM).apply {
        if (showDone) setOnClickListener { haptic(it); openEdit(idx, done.length() - 1) }   // fix a logged set
    }, .5f, if (alsoLast || tip.isNotEmpty()) .53f else .555f, .74f)
    // while logging, last session's numbers stay on screen so each set has something to beat
    if (alsoLast) place(tv(getString(R.string.hint_last, setsStr(last, 3)), 8.5f, C.DIM2), .5f, .598f, .74f)
    if (tip.isNotEmpty()) place(tv("↗ $tip", 8.5f, C.ACCENT_TEXT, false, 2), .5f, .598f, .5f)

    // ✓ log (outlined while warming up)
    val check = if (warmK >= 0) circleBtn("✓", C.CARD2, C.VOLT, 26f) { buzz(25); Store.warm(idx, warmK) }
                else circleBtn("✓", C.VOLT, C.ON_ACCENT, 26f) { logSet(idx) }
    place(check, .5f, .78f, .25f, .25f)
    check.elevation = 8f
    // left: undo (or skip warm-ups) · right: list
    val left = if (warmK >= 0) circleBtn("⏭", C.CARD, Color.WHITE, 14f) { skipWarm.add("${s.optString("id")}:$idx"); dFor = ""; buzz(30); shownKey = ""; render() }
               else circleBtn("↺", C.CARD, if (done.length() > 0) Color.WHITE else C.DIM2, 15f) { if (done.length() > 0) { Store.undo(idx); buzz(30) } }
    place(left, .22f, .70f, .15f, .15f)
    val list = circleBtn("≡", C.CARD, Color.WHITE, 17f) { go(Screen.LIST) }
    place(list, .78f, .70f, .15f, .15f)

    // no swipe-to-change-exercise: it fired by accident and there was no way back; ≡ is the picker
}

internal fun MainActivity.paintFocus() {
    if (!focusViewsReady()) return
    wView.setTextColor(if (focusWeight) C.VOLT else Color.WHITE)
    rView.setTextColor(if (!focusWeight) C.VOLT else Color.WHITE)
}

internal fun MainActivity.bumpView(v: TextView, text: String, up: Boolean) {
    v.text = text
    v.translationY = if (up) W * 0.03f else -W * 0.03f
    v.alpha = 0.4f
    v.animate().translationY(0f).alpha(1f).setDuration(160).setInterpolator(DecelerateInterpolator()).start()
}

internal fun MainActivity.logSet(idx: Int) {
    buzz(40)
    val ex = curEx() ?: return
    Store.log(idx, dW, dR)
    val n = Store.session?.getJSONArray("exercises")?.optJSONObject(idx)?.optJSONArray("done")?.length() ?: 0
    if (n > 0) {
        rateFor = idx to n - 1
        // start from how the previous set of this exercise felt, else 3 = Hard (RPE 8, ~2 reps left)
        val prev = ex.getJSONArray("done").optJSONObject(n - 2)
        rateVal = prev?.optDouble("rpe")?.takeIf { !it.isNaN() }?.let { (it.roundToInt() - 5).coerceIn(1, 5) } ?: 3
        shownKey = ""; render()        // Store.log already redrew (to Rest) before rateFor was set
    }
    // celebrate immediately if it was a PR (Store marks it locally)
    val d = ex.getJSONArray("done"); val lastSet = d.optJSONObject(d.length() - 1)
    if (lastSet != null && !lastSet.isNull("pr")) celebrate(ex.getString("name"), lastSet)
}

internal fun MainActivity.checkPr() {
    // PRs logged on the phone: celebrate on the watch too
    val s = session() ?: return
    val exs = s.getJSONArray("exercises")
    for (i in 0 until exs.length()) {
        val d = exs.getJSONObject(i).getJSONArray("done")
        for (k in 0 until d.length()) {
            val x = d.getJSONObject(k)
            val key = "${s.optString("id")}:$i:$k"
            if (!x.isNull("pr") && key > lastPrSeen && Store.now() - x.optLong("t") < 8000) {
                lastPrSeen = key; if (!ambient) celebrate(exs.getJSONObject(i).getString("name"), x)
            }
        }
    }
}

internal fun MainActivity.showNote(note: String) {
    val box = tv(note, 13f, Color.WHITE, false, 6).apply {
        setPadding(W / 10, W / 14, W / 10, W / 14)
        background = GradientDrawable().apply { cornerRadius = W * 0.08f; setColor(C.withAlpha(C.CARD2, 0xEE)); setStroke(3, C.VOLT) }
    }
    root.addView(box, FrameLayout.LayoutParams((W * 0.78f).toInt(), -2).apply { gravity = Gravity.CENTER })
    box.alpha = 0f; box.scaleX = 0.9f; box.scaleY = 0.9f
    box.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(220).start()
    val dismiss = Runnable { box.animate().alpha(0f).setDuration(200).withEndAction { root.removeView(box) }.start() }
    box.setOnClickListener { ui.removeCallbacks(dismiss); dismiss.run() }
    ui.postDelayed(dismiss, 5000)
}

internal fun MainActivity.celebrate(name: String, set: JSONObject) {
    val k = name + set.optLong("t")
    if (k == celebrated) return
    celebrated = k
    getSystemService(Vibrator::class.java)?.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 60, 60, 60, 60, 160), -1))
    burst.post { burst.fire() }
    val t = tv(getString(R.string.pr_badge), 22f, C.PR, true)
    val p = FrameLayout.LayoutParams(-2, -2).apply { gravity = Gravity.CENTER }
    root.addView(t, p)
    t.scaleX = 0f; t.scaleY = 0f
    t.animate().scaleX(1f).scaleY(1f).setDuration(420).setInterpolator(OvershootInterpolator(2.5f)).withEndAction {
        t.animate().alpha(0f).translationY(-W * 0.15f).setStartDelay(900).setDuration(400).withEndAction { root.removeView(t) }.start()
    }.start()
}

internal fun MainActivity.stepWeight(w: Double, dir: Int, ex: JSONObject): Double {
    val now = SystemClock.uptimeMillis()
    fastTicks = if (now - lastTick < 70) fastTicks + 1 else 0
    lastTick = now
    val step = ex.optDouble("step", 0.5).let { if (it <= 0) 0.5 else it }
    return if (isLb) {
        // lb: 2.5 lb a click (10 lb on a fast spin) on the lb grid; an off-grid weight snaps first
        val g = if (fastTicks >= 3) 10.0 else 2.5
        val n = w / LB / g
        val k = if (Math.abs(n - Math.round(n)) < 1e-6) Math.round(n) + dir.toDouble() else if (dir > 0) ceil(n) else floor(n)
        maxOf(0.0, Math.round(k * g * LB * 100) / 100.0)
    } else if (fastTicks >= 3 && step < 2.5) {
        val snapped = if (dir > 0) floor(w / 2.5 + 1e-9) * 2.5 + 2.5 else ceil(w / 2.5 - 1e-9) * 2.5 - 2.5
        maxOf(0.0, snapped)
    } else maxOf(0.0, ((w + dir * step) * 100).roundToInt() / 100.0)
}
