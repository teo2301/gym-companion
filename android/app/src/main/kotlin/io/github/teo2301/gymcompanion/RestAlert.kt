package io.github.teo2301.gymcompanion

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build

/**
 * Phone side of the rest timer while the app is in the background (phase F): one ongoing notification that
 * counts down on the lock screen, plus an exact wake-up that turns into a heads-up "Rest over" alert with
 * vibration. The page decides when (restalarm.js + syncRestAlarm in index.html); this object only talks to
 * Android. Nothing here touches the workout: skipping, +30 s, undo and finishing all come from the page.
 */
object RestAlert {

    const val CHANNEL = "rest-timer"
    private const val CHANNEL_COUNTDOWN = "rest-timer-countdown"
    const val ACTION_DONE = "io.github.teo2301.gymcompanion.REST_DONE"

    private const val ID_COUNTDOWN = 41
    private const val ID_DONE = 42
    private const val PREFS = "restalert"
    private const val KEY_NEXT = "next"
    private const val KEY_ASKED = "asked"

    fun hasPermission(ctx: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ctx.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    /** True the first time the notification permission is asked for (Android 13+); never asks twice. */
    fun askOnce(ctx: Context): Boolean {
        val p = ctx.getSharedPreferences(PREFS, 0)
        if (p.getBoolean(KEY_ASKED, false)) return false
        p.edit().putBoolean(KEY_ASKED, true).apply()
        return true
    }

    private fun manager(ctx: Context): NotificationManager? = ctx.getSystemService(NotificationManager::class.java)

    private fun ensureChannel(ctx: Context) {
        val nm = manager(ctx) ?: return
        if (nm.getNotificationChannel(CHANNEL) == null) {
            val ch = NotificationChannel(CHANNEL, "Rest timer", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Buzzes when the rest between sets is over"
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 220, 120, 220)
                setShowBadge(false)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            nm.createNotificationChannel(ch)
        }
        // The countdown itself is silent: a buzz belongs to the end of the rest, not to the start. On
        // Android 8+ only the channel can keep a notification quiet, hence the second, low channel.
        if (nm.getNotificationChannel(CHANNEL_COUNTDOWN) == null) {
            val ch = NotificationChannel(CHANNEL_COUNTDOWN, "Rest countdown", NotificationManager.IMPORTANCE_LOW).apply {
                description = "The running rest timer (no sound)"
                enableVibration(false)
                setSound(null, null)
                setShowBadge(false)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            nm.createNotificationChannel(ch)
        }
    }

    /** Tapping any of the two notifications opens the workout. */
    private fun open(ctx: Context): PendingIntent = PendingIntent.getActivity(ctx, 0,
        Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    private fun doneIntent(ctx: Context): PendingIntent = PendingIntent.getBroadcast(ctx, ID_DONE,
        Intent(ctx, RestAlarmReceiver::class.java).setAction(ACTION_DONE),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    /** Show the countdown and set the wake-up. Returns the alarm time, or null when there is no rest to alert for. */
    fun start(ctx: Context, untilMs: Long, next: String, now: Long): Long? {
        val at = RestAlarm.arm(untilMs, now) ?: return null
        ctx.getSharedPreferences(PREFS, 0).edit().putString(KEY_NEXT, RestAlarm.clean(next)).apply()
        ensureChannel(ctx)
        if (hasPermission(ctx)) {
            val n = Notification.Builder(ctx, CHANNEL_COUNTDOWN)
                .setSmallIcon(R.drawable.ic_rest)
                .setContentTitle(RestAlarm.countdownTitle())
                .setContentText(RestAlarm.countdownText(next))
                .setWhen(at).setUsesChronometer(true).setChronometerCountDown(true)
                .setOngoing(true).setOnlyAlertOnce(true)
                .setCategory(Notification.CATEGORY_STOPWATCH)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setContentIntent(open(ctx))
                .build()
            manager(ctx)?.notify(ID_COUNTDOWN, n)
        }
        schedule(ctx, at)
        return at
    }

    /** Rest skipped, finished, undone or the workout ended: take the countdown and the wake-up away. */
    fun stop(ctx: Context) {
        RestAlarm.disarm()
        val am = ctx.getSystemService(AlarmManager::class.java)
        try { am?.cancel(doneIntent(ctx)) } catch (e: Exception) { }
        val nm = manager(ctx) ?: return
        nm.cancel(ID_COUNTDOWN)
        nm.cancel(ID_DONE)
        ctx.getSharedPreferences(PREFS, 0).edit().remove(KEY_NEXT).apply()
    }

    /** Exact when Android lets us (USE_EXACT_ALARM is granted at install); a slightly late buzz is still a buzz. */
    private fun schedule(ctx: Context, at: Long) {
        val am = ctx.getSystemService(AlarmManager::class.java) ?: return
        val pi = doneIntent(ctx)
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms())
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        } catch (e: SecurityException) {
            try { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi) } catch (e2: Exception) { }
        } catch (e: Exception) { }
    }

    /** The alarm fired (RestAlarmReceiver): heads-up + vibration, countdown gone. Safe with no permission. */
    fun fireDone(ctx: Context) {
        RestAlarm.disarm()
        val nm = manager(ctx) ?: return
        nm.cancel(ID_COUNTDOWN)
        if (!hasPermission(ctx)) return
        ensureChannel(ctx)
        val next = ctx.getSharedPreferences(PREFS, 0).getString(KEY_NEXT, "") ?: ""
        val n = Notification.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_rest)
            .setContentTitle(RestAlarm.alertTitle())
            .setContentText(RestAlarm.alertText(next))
            .setAutoCancel(true)
            .setTimeoutAfter(2 * 60 * 1000L)
            .setCategory(Notification.CATEGORY_ALARM)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(open(ctx))
            .build()
        nm.notify(ID_DONE, n)
    }
}

/**
 * AlarmManager target for "rest is over". A manifest receiver, so it also fires with the app closed (the page
 * cancels it whenever it is in the foreground, so the in-page buzz and this never both go off).
 */
class RestAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != RestAlert.ACTION_DONE) return
        try { RestAlert.fireDone(context.applicationContext) } catch (e: Exception) { }
    }
}
