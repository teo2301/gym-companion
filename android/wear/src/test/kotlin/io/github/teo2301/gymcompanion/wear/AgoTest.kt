package io.github.teo2301.gymcompanion.wear

import org.junit.Assert.*
import org.junit.Test
import java.time.LocalDate

class AgoTest {
    private val today = LocalDate.of(2026, 12, 10)

    @Test fun countsCalendarDays() {
        assertEquals(0, Ago.days("2026-12-10", today))
        assertEquals(1, Ago.days("2026-12-09", today))
        assertEquals(40, Ago.days("2026-10-31", today))
    }
    @Test fun aDateAheadOfTheWatchClockIsTodayNotNegative() {
        assertEquals(0, Ago.days("2026-12-18", today))      // was "-8d ago" (seen on the emulator as "-3d ago")
    }
    @Test fun daylightSavingDoesNotLoseADay() {
        // 29 Mar 2026: clocks go forward in Europe; 27 Mar -> 29 Mar is still two calendar days
        assertEquals(2, Ago.days("2026-03-27", LocalDate.of(2026, 3, 29)))
    }
    @Test fun extraTimePartIsIgnoredAndJunkIsNull() {
        assertEquals(1, Ago.days("2026-12-09T23:59", today))
        assertNull(Ago.days("", today)); assertNull(Ago.days(null, today)); assertNull(Ago.days("last week", today))
    }
}
