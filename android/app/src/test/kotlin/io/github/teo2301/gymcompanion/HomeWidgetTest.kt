package io.github.teo2301.gymcompanion

import io.github.teo2301.gymcompanion.HomeWidget.Kind
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.time.LocalDate

class HomeWidgetTest {
    private val today = LocalDate.of(2026, 12, 20)
    private val now = 1_800_000_000_000L

    private fun plan(suggested: String = "Push", lastDate: String = "2026-12-18") = JSONObject()
        .put("suggested", suggested).put("lang", "en")
        .put("lifter", JSONObject().put("lv", 20).put("tier", "Novice"))
        .put("week", JSONObject().put("last_date", lastDate).put("last_title", "Legs").put("workouts", 2).put("sets", 21))

    private fun live(finished: Boolean = false, started: Long = now - 20 * 60_000L, done: Int = 1) = JSONObject().put("lang", "en")
        .put("session", JSONObject().put("routine", "Pull").put("finished", finished).put("started", started).put("current", 0)
            .put("exercises", JSONArray().put(JSONObject().put("name", "Deadlift (Barbell)")
                .put("done", JSONArray().apply { repeat(done) { put(JSONObject()) } })
                .put("target", JSONArray().put(JSONObject()).put(JSONObject()).put(JSONObject())))))

    @Test fun nothingLoadedYetAsksToOpenTheApp() {
        val m = HomeWidget.model(null, null, now, today)
        assertEquals(Kind.EMPTY, m.kind); assertNull(m.level)
    }
    @Test fun planShowsNextRoutineAndThisWeek() {
        val m = HomeWidget.model(plan(), null, now, today)
        assertEquals(Kind.NEXT, m.kind)
        assertEquals("Push", m.routine); assertEquals(20, m.level)
        assertEquals(2, m.lastDaysAgo); assertEquals("Legs", m.lastTitle)
        assertEquals(2, m.weekWorkouts); assertEquals(21, m.weekSets)
    }
    @Test fun jsonNullsAreBlankNotTheWordNull() {
        // the shape a brand-new install publishes (seen on a device): nulls, not missing keys
        val fresh = JSONObject("{\"routines\":[],\"suggested\":\"\",\"week\":{\"workouts\":0,\"sets\":0,\"last_date\":null,\"last_title\":null},\"lifter\":null}")
        assertEquals(Kind.EMPTY, HomeWidget.model(fresh, JSONObject("{\"session\":null}"), now, today).kind)
        val p = plan().put("week", JSONObject().put("last_date", JSONObject.NULL).put("last_title", JSONObject.NULL))
        val m = HomeWidget.model(p, null, now, today)
        assertEquals("", m.lastTitle); assertNull(m.lastDaysAgo)
        assertEquals(Kind.EMPTY, HomeWidget.model(JSONObject().put("suggested", JSONObject.NULL), null, now, today).kind)
    }
    @Test fun planWithoutSuggestionIsEmpty() {
        assertEquals(Kind.EMPTY, HomeWidget.model(plan(suggested = ""), null, now, today).kind)
    }
    @Test fun liveWorkoutWinsOverThePlan() {
        val m = HomeWidget.model(plan(), live(done = 1), now, today)
        assertEquals(Kind.LIVE, m.kind)
        assertEquals("Pull", m.routine); assertEquals("Deadlift", m.exercise)   // equipment in brackets dropped
        assertEquals(2, m.setNo); assertEquals(3, m.setTotal)
    }
    @Test fun setNumberNeverPassesTheTarget() {
        assertEquals(3, HomeWidget.model(plan(), live(done = 5), now, today).setNo)
    }
    @Test fun finishedOrForgottenSessionsShowThePlan() {
        assertEquals(Kind.NEXT, HomeWidget.model(plan(), live(finished = true), now, today).kind)
        assertEquals(Kind.NEXT, HomeWidget.model(plan(), live(started = now - HomeWidget.LIVE_MAX_AGE_MS - 1), now, today).kind)
    }
    @Test fun daysAgoHandlesTodayFutureAndJunk() {
        assertEquals(0, HomeWidget.daysAgo("2026-12-20", today))
        assertEquals(0, HomeWidget.daysAgo("2026-12-25", today))          // clock skew: never negative
        assertEquals(1, HomeWidget.daysAgo("2026-12-19T18:30", today))    // only the date part counts
        assertNull(HomeWidget.daysAgo("", today)); assertNull(HomeWidget.daysAgo("yesterday", today))
    }
    @Test fun italianWhenThePhoneIsInItalian() {
        assertEquals("it", HomeWidget.model(plan().put("lang", "it"), null, now, today).lang)
        assertEquals("en", HomeWidget.model(plan().put("lang", "fr"), null, now, today).lang)
    }
    @Test fun themeColoursWithSafeFallbacks() {
        val c = HomeWidget.colors(JSONObject().put("accent", "#3ee08f").put("text", "#38e8c6").put("card", "#101418"))
        assertEquals(0xFF3EE08F.toInt(), c.accent); assertEquals(0xFF38E8C6.toInt(), c.accentText); assertEquals(0xFF101418.toInt(), c.bg)
        assertEquals(HomeWidget.Colors.DEFAULT, HomeWidget.colors(null))
        assertEquals(HomeWidget.Colors.DEFAULT.accent, HomeWidget.colors(JSONObject().put("accent", "red")).accent)
    }
    @Test fun textOnTheAccentStaysReadable() {
        assertEquals(HomeWidget.Colors.DARK, HomeWidget.onAccent(0xFFD7FF3E.toInt()))    // light volt -> dark text
        assertEquals(HomeWidget.Colors.WHITE, HomeWidget.onAccent(0xFF5B3FD9.toInt()))   // dark violet -> white text
    }
}
