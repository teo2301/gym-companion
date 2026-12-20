package io.github.teo2301.gymcompanion.wear

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class IntervalsTest {
    @Test fun treadmillOnlyForMachinesYouWalkOrRunOn() {
        assertTrue(Intervals.isTreadmill("Treadmill"))
        assertTrue(Intervals.isTreadmill("Incline Walk (Treadmill)"))
        assertFalse(Intervals.isTreadmill("Stationary Bike"))
        assertFalse(Intervals.isTreadmill("Rowing Machine"))
        assertFalse(Intervals.isTreadmill("Cyclette"))          // Italian names too
        assertFalse(Intervals.isTreadmill("Vogatore"))
        assertFalse(Intervals.isTreadmill("ELLIPTICAL"))       // case-insensitive
    }
    @Test fun paceNamesFollowSpeed() {
        assertEquals("walk", Intervals.paceMode(5.0))
        assertEquals("jog", Intervals.paceMode(6.5))
        assertEquals("jog", Intervals.paceMode(9.4))
        assertEquals("run", Intervals.paceMode(9.5))
    }
    @Test fun speedStepsHalfKmhWithinBounds() {
        assertEquals(8.5, Intervals.stepSpeed(8.0, 1), 0.0)
        assertEquals(7.5, Intervals.stepSpeed(8.0, -1), 0.0)
        assertEquals(0.0, Intervals.stepSpeed(0.2, -1), 0.0)
        assertEquals(40.0, Intervals.stepSpeed(39.8, 1), 0.0)
        assertEquals(8.6, Intervals.stepSpeed(8.1000000001, 1), 0.0)   // rounded to one decimal
    }
    @Test fun clockAndPresetLabels() {
        assertEquals("0:05", Intervals.clock(5))
        assertEquals("12:00", Intervals.clock(720))
        assertEquals("30", Intervals.presetLabel(30))
        assertEquals("3:00", Intervals.presetLabel(180))
    }
    @Test fun cardioEntryOnTreadmillHasDistance() {
        val e = Intervals.cardioEntry(1800, 10.0, treadmill = true)!!
        assertEquals("run", e.getString("mode"))
        assertEquals(1800, e.getInt("sec"))
        assertEquals(5.0, e.getDouble("km"), 1e-9)
        assertEquals(10.0, e.getDouble("kmh"), 0.0)
    }
    @Test fun cardioEntryOffTreadmillHasNoSpeed() {
        val e = Intervals.cardioEntry(600, 12.0, treadmill = false)!!
        assertEquals("run", e.getString("mode"))
        assertEquals(0.0, e.getDouble("kmh"), 0.0)
        assertEquals(0.0, e.getDouble("km"), 0.0)
    }
    @Test fun shortCardioIsNotLogged() {
        assertNull(Intervals.cardioEntry(4, 8.0, true))
        assertNotNull(Intervals.cardioEntry(5, 8.0, true))
    }
    @Test fun sprintEntryAndRoundCount() {
        assertNull(Intervals.sprintEntry(0, 30, 15))
        val e = Intervals.sprintEntry(30, 30, 15)!!
        assertEquals("iv", e.getString("sk")); assertEquals(6L, e.getLong("kcal")); assertEquals(1, e.getInt("rd"))
        val done = JSONArray().put(e).put(Intervals.sprintEntry(20, 30, 15)).put(JSONObject().put("w", 60).put("r", 5))
        assertEquals(2, Intervals.roundsDone(done))
    }
}
