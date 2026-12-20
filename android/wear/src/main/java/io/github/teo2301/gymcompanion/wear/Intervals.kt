package io.github.teo2301.gymcompanion.wear

import org.json.JSONArray
import org.json.JSONObject

/**
 * Pure rules behind the watch's cardio and sprint screens: what counts as a treadmill, the pace name for a speed,
 * and the exact log entry ("clog") sent to the phone. No views or clocks, so it is unit-tested on the JVM.
 */
object Intervals {
    const val MIN_CARDIO_SEC = 5                       // shorter than this is a mis-tap, not a cardio block
    const val MAX_KMH = 40.0
    const val SPEED_STEP = 0.5

    private val NOT_ON_FOOT = Regex("cycl|bike|bici|row|vogat|ellip|stair|scal|ski", RegexOption.IGNORE_CASE)

    /** Anything you walk or run on gets a speed (English and Italian machine names). */
    fun isTreadmill(name: String) = !NOT_ON_FOOT.containsMatchIn(name)

    fun paceMode(kmh: Double) = if (kmh < 6.5) "walk" else if (kmh < 9.5) "jog" else "run"

    /** One tap of − / + : half a km/h, kept within 0..40 and to one decimal. */
    fun stepSpeed(kmh: Double, dir: Int) = maxOf(0.0, minOf(MAX_KMH, Math.round((kmh + dir * SPEED_STEP) * 10) / 10.0))

    /** m:ss for a number of seconds. */
    fun clock(sec: Int) = "%d:%02d".format(sec / 60, sec % 60)

    /** Preset button label: 30, 40 … or 3:00 for whole minutes. */
    fun presetLabel(sec: Int) = if (sec >= 60) "${sec / 60}:00" else "$sec"

    /** The phone's cardio entry for one stopwatch block, or null when it is too short to keep. */
    fun cardioEntry(sec: Int, kmh: Double, treadmill: Boolean): JSONObject? {
        if (sec < MIN_CARDIO_SEC) return null
        val speed = if (treadmill) kmh else 0.0
        return JSONObject().put("mode", if (treadmill) paceMode(speed) else "run").put("sec", sec)
            .put("km", Math.round(speed * sec / 3600.0 * 100) / 100.0).put("kmh", speed).put("inc", 0).put("kcal", 0)
    }

    /** The phone's entry for one finished (or partly done) sprint work round, or null if nothing was done. */
    fun sprintEntry(sec: Int, on: Int, off: Int): JSONObject? {
        if (sec < 1) return null
        return JSONObject().put("mode", "sprint").put("sk", "iv").put("sec", sec)
            .put("km", 0).put("kmh", 0).put("inc", 0).put("kcal", Math.round(sec / 60.0 * 12))
            .put("on", on).put("off", off).put("rounds", 0).put("rd", 1)
    }

    /** Sprint rounds already logged for an exercise (its "done" list). */
    fun roundsDone(done: JSONArray): Int {
        var n = 0
        for (k in 0 until done.length()) { val o = done.optJSONObject(k) ?: continue; if (o.optString("sk") == "iv") n += o.optInt("rd") }
        return n
    }
}
