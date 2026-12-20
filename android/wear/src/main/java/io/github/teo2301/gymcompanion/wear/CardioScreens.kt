package io.github.teo2301.gymcompanion.wear

import android.graphics.Color
import org.json.JSONObject
import io.github.teo2301.gymcompanion.wear.MainActivity.Screen

// Sprint interval and cardio stopwatch screens (rules in Intervals). Split out of MainActivity.kt; state lives there.

internal fun MainActivity.spSave() {
    spPrefs.edit().putString("key", spKey).putString("phase", spPhase).putInt("round", spRound)
        .putInt("on", spOn).putInt("off", spOff)
        .putLong("end", spEnd).putBoolean("paused", spPaused).putLong("remain", spRemain).apply()
}

internal fun MainActivity.spReset() { spPhase = ""; spRound = 1; spEnd = 0L; spPaused = false; spRemain = 0L; spSave() }

internal fun MainActivity.spLoad(key: String) {
    if (spKey == key) return
    spKey = key
    spOn = spPrefs.getInt("on", 30); spOff = spPrefs.getInt("off", 15)
    if (spPrefs.getString("key", "") == key) {
        spPhase = spPrefs.getString("phase", "") ?: ""
        spRound = spPrefs.getInt("round", 1); spEnd = spPrefs.getLong("end", 0L)
        spPaused = spPrefs.getBoolean("paused", false); spRemain = spPrefs.getLong("remain", 0L)
        if (spPhase.isNotEmpty() && !spPaused && spEnd == 0L) spReset()
    } else spReset()
}

internal fun MainActivity.spRemaining(): Long = if (spPhase.isEmpty()) spOn * 1000L else if (spPaused) spRemain else maxOf(0L, spEnd - Store.now())

internal fun MainActivity.spClockText(): String {
    return Intervals.clock(((spRemaining() + 999) / 1000).toInt())
}

internal fun MainActivity.spLabel(sec: Int) = Intervals.presetLabel(sec)
/** One finished (or partly done) work round -> one entry on the phone. */

internal fun MainActivity.spLogRound(idx: Int, sec: Int) {
    Intervals.sprintEntry(sec, spOn, spOff)?.let { Store.clog(idx, it) }
}

internal fun MainActivity.spWorkSpent(): Int {
    if (spPhase != "work") return 0
    val rem = if (spPaused) spRemain else maxOf(0L, spEnd - Store.now())
    return (maxOf(0L, spOn * 1000L - rem) / 1000).toInt()
}

internal fun MainActivity.roundsDone(ex: JSONObject) = Intervals.roundsDone(ex.getJSONArray("done"))

internal fun MainActivity.buildSprint(s: JSONObject, idx: Int, ex: JSONObject) {
    content.removeAllViews()
    spLoad(s.optString("id") + ":" + idx)
    addClock(.05f)
    place(tv(ex.getString("name"), 13f, Color.WHITE, true, 2), .5f, .14f, .72f)
    val lbl = tv("", 10f, C.VOLT, true)
    place(lbl, .5f, .27f, .86f)
    val working = spPhase == "work"
    lbl.text = when {
        spPhase.isEmpty() -> getString(R.string.sprint_title)
        else -> getString(R.string.sprint_round_n, spRound) + " · " + getString(if (working) R.string.sprint_work else R.string.sprint_rest)
    }
    lbl.setTextColor(if (working || spPhase.isEmpty()) C.VOLT else C.DIM)
    if (spPhase.isEmpty()) {
        // pick a preset: one tap starts it, it repeats until stopped
        val n = roundsDone(ex)
        place(tv(if (n > 0) getString(R.string.sprint_done, n) else getString(R.string.sprint_hint), 9f, C.DIM), .5f, .34f, .8f)
        SP_PRESETS.forEachIndexed { k, (on, off) ->
            val b = pill("${spLabel(on)}/${spLabel(off)}", if (on == spOn && off == spOff) C.VOLT else C.CARD2,
                if (on == spOn && off == spOff) C.ON_ACCENT else Color.WHITE, 14f) {
                buzz(60); spOn = on; spOff = off; spPhase = "work"; spRound = 1; spPaused = false
                spEnd = Store.now() + on * 1000L; spSave(); shownKey = ""; render()
            }
            place(b, if (k % 2 == 0) .32f else .68f, if (k < 2) .50f else .66f, .32f)
        }
        val list = circleBtn("≡", C.CARD, Color.WHITE, 17f) { go(Screen.LIST) }
        place(list, .5f, .84f, .15f, .15f)
        return
    }
    val clk = tv(spClockText(), 40f, if (working) C.VOLT else Color.WHITE, true)
    place(clk, .5f, .44f, .8f)
    spClockView = clk
    place(tv("${spLabel(spOn)}/${spLabel(spOff)} · " + getString(if (spPaused) R.string.sprint_paused else R.string.sprint_end_hint), 9f, C.DIM), .5f, .58f, .8f)
    if (ambient) return
    syncDot()
    val center = circleBtn(if (spPaused) "▶" else "II", C.VOLT, C.ON_ACCENT, 20f) {
        buzz(30)
        if (spPaused) { spEnd = Store.now() + spRemain; spPaused = false }
        else { spRemain = maxOf(0L, spEnd - Store.now()); spPaused = true }
        spSave(); shownKey = ""; render()
    }
    center.contentDescription = getString(R.string.sprint_start_pause)
    center.setOnLongClickListener { buzz(200); sprintStop(idx); true }
    place(center, .5f, .77f, .25f, .25f)
    val stop = circleBtn("■", C.CARD, Color.WHITE, 14f) { buzz(200); sprintStop(idx) }
    stop.contentDescription = getString(R.string.sprint_stop)
    place(stop, .22f, .70f, .15f, .15f)
    val skip = circleBtn("⏭", C.CARD, Color.WHITE, 14f) { buzz(30); sprintNext(idx, skipped = true); shownKey = ""; render() }
    skip.contentDescription = getString(R.string.skip)
    place(skip, .78f, .70f, .15f, .15f)
    ui.removeCallbacks(spTick); ui.postDelayed(spTick, 250)
}
/** End of a phase (or ⏭): a work round is logged, then rest; after rest the next round starts. */

internal fun MainActivity.sprintNext(idx: Int, skipped: Boolean) {
    val now = Store.now()
    if (spPhase == "work") {
        spLogRound(idx, if (skipped) spWorkSpent() else spOn)
        if (spOff > 0) { spPhase = "rest"; spEnd = now + spOff * 1000L; buzz(220) }
        else { spRound++; spEnd = now + spOn * 1000L; buzz(120) }
    } else if (spPhase == "rest") { spRound++; spPhase = "work"; spEnd = now + spOn * 1000L; buzz(120) }
    spPaused = false; spRemain = 0L; spSave()
}

internal fun MainActivity.sprintStop(idx: Int) {
    if (spPhase == "work") spLogRound(idx, spWorkSpent())
    spReset(); ui.removeCallbacks(spTick); shownKey = ""; render()
}

internal fun MainActivity.spShow(kmh: Double) = fmt(Math.round(kmh * 10) / 10.0)

internal fun MainActivity.cdSave() { cdPrefs.edit().putString("key", cdKey).putLong("acc", cdAcc).putLong("since", cdSince).putFloat("kmh", cdKmh.toFloat()).apply() }

internal fun MainActivity.cdLoad(key: String) {
    if (cdKey == key) return
    cdKey = key
    if (cdPrefs.getString("key", "") == key) {
        cdAcc = cdPrefs.getLong("acc", 0L); cdSince = cdPrefs.getLong("since", 0L); cdKmh = cdPrefs.getFloat("kmh", 8f).toDouble()
    } else { cdAcc = 0L; cdSince = 0L; cdKmh = cdPrefs.getFloat("kmh", 8f).toDouble() }
}

internal fun MainActivity.cdElapsed(): Long = cdAcc + (if (cdSince > 0) maxOf(0L, Store.now() - cdSince) else 0L)

internal fun MainActivity.cdClockText() = Intervals.clock((cdElapsed() / 1000).toInt())

internal fun MainActivity.cdIsTreadmill(ex: JSONObject) = Intervals.isTreadmill(ex.optString("name"))

internal fun MainActivity.cdStep(dir: Int) {
    cdKmh = Intervals.stepSpeed(cdKmh, dir)
    cdSpeedView?.text = spShow(cdKmh) + " km/h"; cdSave()
}

internal fun MainActivity.cdLog(idx: Int, ex: JSONObject) {
    Intervals.cardioEntry((cdElapsed() / 1000).toInt(), cdKmh, cdIsTreadmill(ex))?.let { Store.clog(idx, it) }
    cdAcc = 0L; cdSince = 0L; cdSave(); ui.removeCallbacks(cdTick); shownKey = ""; render()
}

internal fun MainActivity.buildCardio(s: JSONObject, idx: Int, ex: JSONObject) {
    content.removeAllViews()
    cdLoad(s.optString("id") + ":" + idx)
    val tread = cdIsTreadmill(ex)
    addClock(.05f)
    place(tv(ex.getString("name"), 13f, Color.WHITE, true, 2), .5f, .14f, .72f)
    val running = cdSince > 0
    val clk = tv(cdClockText(), 40f, if (running) C.VOLT else Color.WHITE, true)
    place(clk, .5f, .36f, .8f); cdClockView = clk
    if (ambient) return
    syncDot()
    if (tread) {
        val sp = tv(spShow(cdKmh) + " km/h", 16f, Color.WHITE, true)
        place(sp, .5f, .53f, .5f); cdSpeedView = sp
        place(circleBtn("−", C.CARD, Color.WHITE, 16f) { buzz(15); cdStep(-1) }, .2f, .53f, .15f, .15f)
        place(circleBtn("+", C.CARD, Color.WHITE, 16f) { buzz(15); cdStep(1) }, .8f, .53f, .15f, .15f)
    } else cdSpeedView = null
    val done = ex.getJSONArray("done").length()
    place(tv(if (done > 0) getString(R.string.cardio_done, done) else getString(R.string.cardio_hint), 9f, C.DIM), .5f, .64f, .8f)
    val center = circleBtn(if (running) "II" else "▶", C.VOLT, C.ON_ACCENT, 20f) {
        buzz(30)
        if (cdSince > 0) { cdAcc = cdElapsed(); cdSince = 0L } else cdSince = Store.now()
        cdSave(); shownKey = ""; render()
    }
    center.contentDescription = getString(R.string.cardio_start_pause)
    place(center, .5f, .82f, .25f, .25f)
    val stop = circleBtn("■", C.CARD, Color.WHITE, 14f) { buzz(200); cdLog(idx, ex) }
    stop.contentDescription = getString(R.string.cardio_stop)
    place(stop, .22f, .78f, .15f, .15f)
    place(circleBtn("≡", C.CARD, Color.WHITE, 17f) { go(Screen.LIST) }, .78f, .78f, .15f, .15f)
    ui.removeCallbacks(cdTick); ui.postDelayed(cdTick, 250)
}
