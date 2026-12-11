package io.github.teo2301.gymcompanion

/**
 * The rest-timer alert's arithmetic, deliberately free of Android classes so it can be unit tested on the
 * JVM (RestAlarmTest). RestAlert.kt does the notification / alarm plumbing around it, and the page decides
 * when to arm it (restalarm.js + syncRestAlarm in index.html).
 */
object RestAlarm {

    /** Never hand AlarmManager a time in the past (it ignores those), and keep a beat before the first tick. */
    const val MIN_LEAD_MS = 300L

    /** How much of the "next up" line is kept (one notification line, not a paragraph). */
    const val MAX_NEXT = 80

    /** The wake-up time the app last scheduled, 0 when none is armed (what the phone would buzz for). */
    @Volatile
    var armedUntil: Long = 0L
        private set

    /** When the wake-up should fire: the rest end, but at least MIN_LEAD_MS from [now]. Null = nothing to do. */
    fun triggerAt(until: Long, now: Long): Long? = if (until <= 0L) null else maxOf(until, now + MIN_LEAD_MS)

    /** Remember the time being scheduled and hand it back (null when there is nothing to schedule). */
    fun arm(until: Long, now: Long): Long? = triggerAt(until, now)?.also { armedUntil = it }

    /** Forget the armed alarm. True when one was armed (cancelling twice is harmless). */
    fun disarm(): Boolean {
        val had = armedUntil != 0L
        armedUntil = 0L
        return had
    }

    /** One tidy line for the notification: trimmed, single-spaced, capped. */
    fun clean(next: String): String = next.trim().replace(Regex("\\s+"), " ").take(MAX_NEXT)

    fun countdownTitle(): String = "Rest timer"

    fun countdownText(next: String): String {
        val n = clean(next)
        return if (n.isEmpty()) "Resting" else "Next up: $n"
    }

    fun alertTitle(): String = "Rest over"

    fun alertText(next: String): String {
        val n = clean(next)
        return if (n.isEmpty()) "Time for your next set" else "Next up: $n"
    }
}
