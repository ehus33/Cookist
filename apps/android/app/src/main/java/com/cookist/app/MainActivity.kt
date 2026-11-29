package com.cookist.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import java.time.Instant
import kotlinx.coroutines.delay

private val LaunchViolet = Color(0xFF534174)
private val LaunchPaper = Color(0xFFF9F8F4)
private val LaunchInk = Color(0xFF242135)
private val LaunchAtMillis = Instant.parse("2027-01-04T08:00:00Z").toEpochMilli()
private const val RoolinxUrl = "https://trymachi.com/"

internal fun launchSecondsRemaining(nowMillis: Long): Long {
    val millisLeft = (LaunchAtMillis - nowMillis).coerceAtLeast(0)
    return (millisLeft + 999) / 1000
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(
                colorScheme = lightColorScheme(
                    primary = LaunchViolet,
                    background = LaunchPaper,
                    surface = LaunchPaper
                )
            ) {
                CookistShell(onOpenSite = ::openSite)
            }
        }
    }

    private fun openSite() {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(RoolinxUrl)))
        } catch (_: android.content.ActivityNotFoundException) {
            Toast.makeText(this, "Open $RoolinxUrl in a browser.", Toast.LENGTH_LONG).show()
        }
    }
}

@Composable
private fun CookistShell(onOpenSite: () -> Unit) {
    var seconds by remember { mutableLongStateOf(launchSecondsRemaining(System.currentTimeMillis())) }
    LaunchedEffect(Unit) {
        while (true) {
            val now = System.currentTimeMillis()
            seconds = launchSecondsRemaining(now)
            if (seconds == 0L) break
            val remainder = (LaunchAtMillis - now) % 1000
            delay(if (remainder == 0L) 1000 else remainder)
        }
    }

    Surface(
        modifier = Modifier.fillMaxSize(),
        color = LaunchPaper,
        contentColor = LaunchInk
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .safeDrawingPadding()
                .verticalScroll(rememberScrollState())
                .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Column(
                modifier = Modifier.widthIn(max = 620.dp).fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(32.dp)
            ) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Roolinx", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    Text("By Machi", style = MaterialTheme.typography.labelMedium, color = LaunchViolet)
                }
                Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
                    if (seconds > 0) {
                        Text("COMING SOON", style = MaterialTheme.typography.labelMedium, color = LaunchViolet)
                        LaunchHeading("Roolinx is\nalmost here.")
                        Text("Launching January 4, 2027 at midnight Pacific Time.", color = LaunchViolet)
                        HorizontalDivider()
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            CountdownUnit("Days", seconds / 86400, Modifier.weight(1f))
                            CountdownUnit("Hours", seconds / 3600 % 24, Modifier.weight(1f))
                            CountdownUnit("Minutes", seconds / 60 % 60, Modifier.weight(1f))
                            CountdownUnit("Seconds", seconds % 60, Modifier.weight(1f))
                        }
                    } else {
                        LaunchHeading("Roolinx is live.")
                        Button(onClick = onOpenSite) { Text("Open Roolinx in your browser") }
                    }
                }
            }
        }
    }
}

@Composable
private fun LaunchHeading(text: String) {
    Text(
        text,
        modifier = Modifier.semantics { heading() },
        style = MaterialTheme.typography.displaySmall,
        fontWeight = FontWeight.Bold
    )
}

@Composable
private fun CountdownUnit(label: String, value: Long, modifier: Modifier) {
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            value.toString().padStart(2, '0'),
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold
        )
        Text(label, style = MaterialTheme.typography.labelMedium, color = LaunchViolet)
    }
}
