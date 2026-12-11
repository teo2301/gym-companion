package io.github.teo2301.gymcompanion

import org.junit.Assert.*
import org.junit.Test

/** Phase F: the rest alert's alarm time, arming / cancelling and the notification wording (no Android here). */
class RestAlarmTest {
    private val now = 1_800_000_000_000L

    @Test fun alarmIsTheRestEndWhenItIsAhead() {
        assertEquals(now + 60_000L, RestAlarm.triggerAt(now + 60_000L, now))
        assertEquals(now + RestAlarm.MIN_LEAD_MS, RestAlarm.triggerAt(now + RestAlarm.MIN_LEAD_MS, now))
    }

    @Test fun alarmIsNeverInThePast() {
        assertEquals(now + RestAlarm.MIN_LEAD_MS, RestAlarm.triggerAt(now - 5_000L, now))
        assertEquals(now + RestAlarm.MIN_LEAD_MS, RestAlarm.triggerAt(now, now))
    }

    @Test fun noRestNoAlarm() {
        assertNull(RestAlarm.triggerAt(0L, now))          // skipped / finished / discarded
        assertNull(RestAlarm.triggerAt(-1L, now))
    }

    @Test fun armRemembersAndCancelForgets() {
        RestAlarm.disarm()
        assertEquals(now + 45_000L, RestAlarm.arm(now + 45_000L, now))
        assertEquals(now + 45_000L, RestAlarm.armedUntil)
        assertTrue(RestAlarm.disarm())
        assertEquals(0L, RestAlarm.armedUntil)
        assertFalse(RestAlarm.disarm())                   // cancelling twice is harmless
        assertNull(RestAlarm.arm(0L, now))
        assertEquals(0L, RestAlarm.armedUntil)
    }

    @Test fun plus30AndUndoMoveTheSameRest() {
        RestAlarm.disarm()
        RestAlarm.arm(now + 90_000L, now)
        assertEquals(now + 120_000L, RestAlarm.arm(now + 120_000L, now))   // rest_add 30
        assertEquals(now + 120_000L, RestAlarm.armedUntil)
        assertEquals(now + 90_000L, RestAlarm.arm(now + 90_000L, now))     // undo
        assertEquals(now + 90_000L, RestAlarm.armedUntil)
    }

    @Test fun wordingForTheTwoNotifications() {
        assertEquals("Rest timer", RestAlarm.countdownTitle())
        assertEquals("Next up: Squat (Barbell) · 100 kg × 5", RestAlarm.countdownText(" Squat (Barbell) · 100 kg × 5 "))
        assertEquals("Resting", RestAlarm.countdownText(""))
        assertEquals("Rest over", RestAlarm.alertTitle())
        assertEquals("Next up: Bench Press · 80 kg × 8", RestAlarm.alertText("Bench Press · 80 kg × 8"))
        assertEquals("Time for your next set", RestAlarm.alertText("   "))
    }

    @Test fun longOrMessyNextTextIsTidied() {
        assertEquals("Bench Press · 80 kg × 8", RestAlarm.clean("  Bench   Press ·\n80 kg × 8  "))
        assertEquals(RestAlarm.MAX_NEXT, RestAlarm.clean("x".repeat(200)).length)
    }
}
