package com.cookist.app

import java.time.OffsetDateTime
import org.junit.Assert.assertEquals
import org.junit.Test

class LaunchCountdownTest {
    @Test
    fun usesTheSamePacificMidnightAsTheWebCountdown() {
        val launch = OffsetDateTime.parse("2027-01-04T00:00:00-08:00").toInstant().toEpochMilli()
        assertEquals(2L, launchSecondsRemaining(launch - 1_500))
        assertEquals(1L, launchSecondsRemaining(launch - 1))
        assertEquals(0L, launchSecondsRemaining(launch))
        assertEquals(0L, launchSecondsRemaining(launch + 60_000))
    }
}
