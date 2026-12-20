package io.github.teo2301.gymcompanion.wear

import java.time.LocalDate
import java.time.temporal.ChronoUnit

/** Whole calendar days since a "yyyy-MM-dd" date, for "today / yesterday / 3d ago" labels. */
object Ago {
    /**
     * Never negative: a watch whose clock is behind the phone (or in an earlier time zone) would otherwise show
     * "-3d ago". Counts calendar days, so a daylight-saving change can't make two days look like one.
     * Null when the date is missing or unreadable.
     */
    fun days(date: String?, today: LocalDate = LocalDate.now()): Int? = try {
        if (date.isNullOrEmpty()) null else maxOf(0L, ChronoUnit.DAYS.between(LocalDate.parse(date.take(10)), today)).toInt()
    } catch (e: Exception) { null }
}
