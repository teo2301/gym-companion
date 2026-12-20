package io.github.teo2301.gymcompanion

import org.json.JSONObject
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/**
 * What the home-screen widget shows, worked out from the two snapshots the page already publishes for the watch
 * (/gym/plan and /gym/live, see WatchLink). Pure: no Android types, so it is unit-tested on the JVM.
 * SollevoWidget turns a [Model] into RemoteViews.
 */
object HomeWidget {
    enum class Kind { EMPTY, NEXT, LIVE }

    data class Model(
        val kind: Kind,
        val level: Int? = null,
        val routine: String = "",              // NEXT: suggested routine; LIVE: the routine being trained
        val exercise: String = "",             // LIVE only
        val setNo: Int = 0,                    // LIVE only: the set you're on (1-based)
        val setTotal: Int = 0,
        val lastDaysAgo: Int? = null,          // NEXT only: days since the last workout
        val lastTitle: String = "",
        val weekWorkouts: Int = 0,
        val weekSets: Int = 0,
        val lang: String = "en",
        val colors: Colors = Colors.DEFAULT,
    )

    /** ARGB colours from the app's current theme (same rules as the watch's C.apply); defaults are the Volt theme. */
    data class Colors(val accent: Int, val onAccent: Int, val accentText: Int, val bg: Int) {
        companion object {
            const val DARK = 0xFF0C0E12.toInt()
            const val WHITE = 0xFFFFFFFF.toInt()
            const val TEXT = 0xFFFFFFFF.toInt()
            const val DIM = 0xFF8D94A0.toInt()
            val DEFAULT = Colors(accent = 0xFFD7FF3E.toInt(), onAccent = DARK, accentText = 0xFF63D7FF.toInt(), bg = 0xFF181C23.toInt())
        }
    }

    /** A live session older than this was left open, not trained: show the plan instead. */
    const val LIVE_MAX_AGE_MS = 12 * 60 * 60 * 1000L

    fun model(plan: JSONObject?, live: JSONObject?, nowMs: Long, today: LocalDate): Model {
        val lang = if ((live?.optString("lang") ?: plan?.optString("lang")) == "it") "it" else "en"
        val colors = colors(plan?.optJSONObject("theme"))
        val level = plan?.optJSONObject("lifter")?.optInt("lv", 0)?.takeIf { it > 0 }
        val s = live?.optJSONObject("session")
        if (s != null && !s.optBoolean("finished") && s.has("started") && nowMs - s.optLong("started") in 0..LIVE_MAX_AGE_MS) {
            val exs = s.optJSONArray("exercises")
            val ex = exs?.optJSONObject(s.optInt("current"))
            val done = ex?.optJSONArray("done")?.length() ?: 0
            val total = ex?.optJSONArray("target")?.length() ?: 0
            return Model(Kind.LIVE, level, routine = str(s, "routine"),
                exercise = str(ex, "name").replace(Regex(" \\(.*\\)"), ""),
                setNo = minOf(done + 1, maxOf(total, 1)), setTotal = total, lang = lang, colors = colors)
        }
        if (str(plan, "suggested").isEmpty()) return Model(Kind.EMPTY, level, lang = lang, colors = colors)
        val wk = plan?.optJSONObject("week")
        return Model(Kind.NEXT, level, routine = str(plan, "suggested"),
            lastDaysAgo = daysAgo(str(wk, "last_date"), today), lastTitle = str(wk, "last_title"),
            weekWorkouts = wk?.optInt("workouts") ?: 0, weekSets = wk?.optInt("sets") ?: 0, lang = lang, colors = colors)
    }

    /** optString turns a JSON null into the text "null"; the page sends nulls (e.g. no workout yet). */
    fun str(o: JSONObject?, key: String): String = if (o == null || o.isNull(key)) "" else o.optString(key)

    fun daysAgo(date: String?, today: LocalDate): Int? = try {
        if (date.isNullOrEmpty()) null else maxOf(0L, ChronoUnit.DAYS.between(LocalDate.parse(date.take(10)), today)).toInt()
    } catch (e: Exception) { null }

    /** theme {accent, text, bg, card} as "#rrggbb" ("text" is accent-coloured text, not text on the accent);
     *  anything missing or malformed keeps the default. */
    fun colors(theme: JSONObject?): Colors {
        val d = Colors.DEFAULT
        if (theme == null) return d
        val accent = hex(theme.optString("accent")) ?: d.accent
        return Colors(accent = accent, onAccent = onAccent(accent), accentText = hex(theme.optString("text")) ?: d.accentText,
            bg = hex(theme.optString("card")) ?: d.bg)
    }

    /** Dark text on a light accent, white on a dark one (perceived luminance, as on the watch). */
    fun onAccent(accent: Int): Int {
        val r = (accent shr 16) and 0xFF; val g = (accent shr 8) and 0xFF; val b = accent and 0xFF
        return if ((0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.55) Colors.DARK else Colors.WHITE
    }

    fun hex(s: String?): Int? =
        if (s != null && Regex("#[0-9a-fA-F]{6}").matches(s)) (0xFF000000 or s.substring(1).toLong(16)).toInt() else null
}
