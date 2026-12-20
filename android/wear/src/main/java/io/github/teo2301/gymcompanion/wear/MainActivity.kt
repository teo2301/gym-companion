package io.github.teo2301.gymcompanion.wear

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.text.TextUtils
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.animation.DecelerateInterpolator
import android.view.animation.OvershootInterpolator
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.wear.ambient.AmbientLifecycleObserver
import org.json.JSONArray
import org.json.JSONObject

/**
 * Sollevo for the Galaxy Watch.
 *   Home      -> suggested routine + all routines (bezel scrolls)
 *   Exercise  -> big weight × reps (bezel changes the highlighted one, tap to switch), ✓ logs the
 *                set; ≡ opens the exercise list (also on the rest screen)
 *   Rate      -> after each working set: bezel picks effort 1-5 (saved as RPE 6-10, as on the phone), OK saves it (the phone's coach adds a tip)
 *   Rest      -> countdown ring; bezel adds/removes 15 s; ends with a buzz, then back to Exercise
 *   Summary   -> time, volume, sets, PRs, heart rate
 * Everything mirrors the phone page (/gym/) live through the server; works offline too.
 */
internal const val LB = 0.45359237   // kg per pound

class MainActivity : ComponentActivity() {
    internal enum class Screen { HOME, EVOLUTION, EXERCISE, RATE, REST, LIST, CONFIRM, SUMMARY, EDIT }

    internal val ui = Handler(Looper.getMainLooper())
    internal lateinit var root: FrameLayout
    internal lateinit var content: FrameLayout
    internal lateinit var burst: Burst
    internal var screen = Screen.HOME
    internal var W = 0
    internal var shownKey = ""                // what's on screen, to avoid rebuilding (and re-animating) needlessly
    internal var evoIndex = 0                 // week being replayed on the growth screen
    internal var progressForSession = ""      // session id we already asked the server to rescore
    internal var levelUpShownFor = ""         // session id whose level-up we celebrated

    // draft for the next set
    internal var dW = 0.0; internal var dR = 0; internal var dFor = ""   // "ex:setcount"
    internal var focusWeight = true
    internal var lastPrSeen = ""

    // ---- Always On Display: stay on screen, dimmed
    internal var ambient = false
    private val ambientObserver by lazy {
        AmbientLifecycleObserver(this, object : AmbientLifecycleObserver.AmbientLifecycleCallback {
            override fun onEnterAmbient(ambientDetails: AmbientLifecycleObserver.AmbientDetails) { ambient = true; shownKey = ""; render() }
            override fun onExitAmbient() { ambient = false; shownKey = ""; render() }
            override fun onUpdateAmbient() { shownKey = ""; render() }
        })
    }

    private var shownLang = ""
    private val onStore: () -> Unit = {
        if (Store.lang != shownLang) { shownLang = Store.lang; recreate() } else render()
    }

    override fun attachBaseContext(newBase: Context) {
        super.attachBaseContext(Lang.wrap(newBase))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Store.init(this)
        shownLang = Store.lang
        lifecycle.addObserver(ambientObserver)
        W = resources.displayMetrics.widthPixels
        root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        content = FrameLayout(this)
        burst = Burst(this).apply { visibility = View.GONE }
        root.addView(content, FrameLayout.LayoutParams(-1, -1))
        root.addView(burst, FrameLayout.LayoutParams(-1, -1))
        setContentView(root)
        root.isFocusableInTouchMode = true
        root.requestFocus()
        if (Store.plan == null) Store.refreshPlan() else Store.refreshPlan()
        render()
    }

    override fun onResume() {
        super.onResume()
        if (Store.lang != shownLang) { shownLang = Store.lang; recreate(); return }
        Store.listen(onStore); Store.startLoop()
        if (Store.session?.optBoolean("finished") == false) GymService.start(this) else Aod.release(this)
        shownKey = ""; render()
    }

    override fun onPause() { super.onPause(); Store.unlisten(onStore); Store.stopLoop(); ui.removeCallbacks(clockTick); ui.removeCallbacks(spTick) }

    // ---- workout clock: time since the workout started, at the top of the set / rest / edit screens
    private var clockView: TextView? = null
    private fun elapsed(): String {
        val st = session()?.optLong("started") ?: return ""
        val sec = maxOf(0L, (Store.now() - st) / 1000)
        val h = sec / 3600; val m = (sec / 60) % 60; val ss = sec % 60
        if (ambient) return if (h > 0) getString(R.string.elapsed_hours, h, m) else getString(R.string.elapsed_minutes, m)     // the dimmed screen updates once a minute
        return if (h > 0) getString(R.string.elapsed_hms, h, m, ss) else getString(R.string.elapsed_ms, m, ss)
    }
    internal fun addClock(cy: Float) {
        val v = tv(elapsed(), 10f, C.DIM, true).apply { contentDescription = getString(R.string.workout_time) }
        clockView = v
        place(v, .5f, cy, .4f)
        ui.removeCallbacks(clockTick); if (!ambient) ui.postDelayed(clockTick, 1000 - Store.now() % 1000)
    }
    private val clockTick: Runnable = object : Runnable {
        override fun run() {
            val v = clockView ?: return
            if (ambient || !v.isAttachedToWindow) return
            v.text = elapsed()
            ui.postDelayed(this, 1000 - Store.now() % 1000)
        }
    }

    // =================================================================== rendering
    internal fun session() = Store.session
    internal fun curEx(): JSONObject? = session()?.let { s -> s.getJSONArray("exercises").optJSONObject(s.optInt("current")) }
    private fun restLeft(): Long {
        val s = session() ?: return 0
        if (s.isNull("rest_until")) return 0
        return s.getLong("rest_until") - Store.now()
    }

    internal fun render() {
        val s = session()
        val want = when {
            screen == Screen.EVOLUTION && s == null -> Screen.EVOLUTION
            s == null -> Screen.HOME
            s.optBoolean("finished") -> Screen.SUMMARY
            screen == Screen.LIST || screen == Screen.CONFIRM -> screen
            screen == Screen.EDIT && editSet() != null -> Screen.EDIT
            rateFor != null && !ambient && rateTarget() != null -> Screen.RATE
            restLeft() > 0 -> Screen.REST
            else -> Screen.EXERCISE
        }
        val key = want.name + "|" + (s?.toString()?.hashCode() ?: 0) + "|" + Store.sync + "|" +
            (Store.lifter?.optInt("lv") ?: 0) + "|" +
            (Store.progress?.optJSONObject("overall")?.optInt("lv") ?: 0) + "|" +
            (if (want == Screen.HOME) Store.plan?.optLong("generated") else "") + ambient + "|" + C.version + "|" + Store.avatarVersion
        if (key == shownKey && want == screen) return
        val changedScreen = want != screen
        shownKey = key
        screen = want
        when (want) {
            Screen.HOME -> buildHome()
            Screen.EVOLUTION -> buildEvolution()
            Screen.EXERCISE -> buildExercise()
            Screen.RATE -> buildRate()
            Screen.REST -> buildRest()
            Screen.LIST -> buildList()
            Screen.CONFIRM -> buildConfirm()
            Screen.SUMMARY -> buildSummary()
            Screen.EDIT -> buildEdit()
        }
        if (changedScreen && !ambient) enter(content)
        checkPr()
    }

    internal fun go(s: Screen) { screen = s; shownKey = ""; render() }

    private fun enter(v: View, dx: Float = 0f) {
        v.alpha = 0f; v.scaleX = 0.94f; v.scaleY = 0.94f; v.translationX = dx
        v.animate().alpha(1f).scaleX(1f).scaleY(1f).translationX(0f).setDuration(320)
            .setInterpolator(DecelerateInterpolator(2f)).start()
    }

    // ---------- small view helpers
    private fun sp(v: Float) = v
    internal fun tv(text: CharSequence, size: Float, color: Int = Color.WHITE, bold: Boolean = false, lines: Int = 1) =
        TextView(this).apply {
            this.text = text; textSize = size; setTextColor(color); gravity = Gravity.CENTER
            typeface = Typeface.create("sans-serif", if (bold) Typeface.BOLD else Typeface.NORMAL)
            if (bold) letterSpacing = -0.02f
            maxLines = lines; ellipsize = TextUtils.TruncateAt.END
            fontFeatureSettings = "tnum"
        }

    internal fun place(v: View, cxFrac: Float, cyFrac: Float, wFrac: Float, hFrac: Float = -1f, parent: FrameLayout = content) {
        val w = (W * wFrac).toInt(); val h = if (hFrac < 0) ViewGroup.LayoutParams.WRAP_CONTENT else (W * hFrac).toInt()
        parent.addView(v, FrameLayout.LayoutParams(w, h).apply {
            leftMargin = (W * cxFrac - w / 2f).toInt()
            if (hFrac < 0) { topMargin = (W * cyFrac).toInt() } else topMargin = (W * cyFrac - h / 2f).toInt()
        })
    }

    internal fun pill(text: String, bg: Int, fg: Int, size: Float = 13f, bold: Boolean = true, click: () -> Unit) =
        tv(text, size, fg, bold).apply {
            background = GradientDrawable().apply { cornerRadius = 999f; setColor(bg) }
            setOnClickListener { haptic(this); pressAnim(this); click() }
        }

    internal fun circleBtn(text: String, bg: Int, fg: Int, size: Float, click: () -> Unit) =
        tv(text, size, fg, true).apply {
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(bg) }
            setOnClickListener { haptic(this); click() }
        }

    internal fun pressAnim(v: View) {
        v.animate().scaleX(0.9f).scaleY(0.9f).setDuration(70).withEndAction {
            v.animate().scaleX(1f).scaleY(1f).setDuration(260).setInterpolator(OvershootInterpolator(3f)).start()
        }.start()
    }

    internal fun haptic(v: View) = v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
    internal fun buzz(ms: Long) = getSystemService(Vibrator::class.java)?.vibrate(VibrationEffect.createOneShot(ms, 200))

    internal fun syncDot() {
        val n = Store.pending()
        if (n == 0) {
            val col = when (Store.sync) { Store.Sync.OK -> C.OK; Store.Sync.PENDING -> C.PR; Store.Sync.OFFLINE -> C.HR; else -> C.DIM2 }
            val d = View(this).apply { background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(col) } }
            val s = (W * 0.022f).toInt()
            val clock = clockView?.takeIf { it.parent === content }
            if (clock != null) {
                // the workout clock owns the top centre: the dot sits just left of it, on the same line
                val tw = clock.paint.measureText(clock.text.toString())
                val top = (clock.layoutParams as FrameLayout.LayoutParams).topMargin + (clock.lineHeight - s) / 2
                content.addView(d, FrameLayout.LayoutParams(s, s).apply { leftMargin = (W / 2 - tw / 2 - s * 1.8f).toInt(); topMargin = top })
                return
            }
            content.addView(d, FrameLayout.LayoutParams(s, s).apply { leftMargin = W / 2 - s / 2; topMargin = (W * 0.045f).toInt() })
            return
        }
        // Something is queued: say how much and why, and let a tap push it again.
        val why = getString(if (Store.phoneReachable()) R.string.waiting_phone_closed else R.string.waiting_no_phone)
        val chip = pill(getString(R.string.waiting_chip, n, why), C.CARD2, C.VOLT, 9f) { buzz(25); Store.resend() }
        clockView?.takeIf { it.parent === content }?.visibility = View.INVISIBLE   // the chip takes the clock's spot for now
        val px = (W * 0.045f).toInt()
        chip.setPadding(px, (W * 0.012f).toInt(), px, (W * 0.012f).toInt())
        content.addView(chip, FrameLayout.LayoutParams(-2, -2).apply {
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            topMargin = (W * 0.02f).toInt()
        })
    }

    internal val loc get() = Lang.locale(Store.lang)
    internal fun nfmt(v: Int) = String.format(loc, "%,d", v)
    internal fun fmt(w: Double): String {
        if (w == w.toLong().toDouble()) return w.toLong().toString()
        val sep = java.text.DecimalFormatSymbols.getInstance(loc).decimalSeparator
        return String.format(loc, "%.2f", w).trimEnd('0').trimEnd(sep)
    }
    // Weights stay in kg (ops, plan, live state); the phone's Settings → Units decides what is shown ("units" in the plan).
    internal val isLb get() = Store.plan?.optString("units") == "lb"
    internal fun uL() = if (isLb) "lb" else "kg"
    internal fun fw(kg: Double) = fmt(if (isLb) Math.round(kg / LB * 10) / 10.0 else kg)
    internal fun vol(kg: Int) = if (isLb) Math.round(kg / LB).toInt() else kg
    internal fun setStr(o: JSONObject) = (if (o.optDouble("w") > 0) fw(o.optDouble("w")) + "×" else "") + o.optInt("r") +
        (if (o.has("rpe") && !o.isNull("rpe")) "@" + fmt(o.optDouble("rpe")) else "")   // @8 = rated RPE 8 on the phone
    internal fun setsStr(a: JSONArray?, max: Int = 4): String {
        if (a == null) return ""
        return (0 until minOf(a.length(), max)).joinToString(" ") { setStr(a.getJSONObject(it)) }
    }

    internal var pendingStart: JSONObject? = null
    override fun onRequestPermissionsResult(code: Int, perms: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(code, perms, results)
        pendingStart?.let { pendingStart = null; startRoutine(it) }
    }

    internal lateinit var wView: TextView
    internal fun focusViewsReady() = ::wView.isInitialized
    internal lateinit var rView: TextView

    internal val skipWarm = mutableSetOf<String>()      // "sessionId:exercise" whose warm-ups were skipped

    /** Index of the next warm-up set to do, or -1 when warm-ups are done/skipped/not applicable. */

    // ---- sprint interval screen: a work/rest preset on repeat until stopped; every finished round is logged
    //      to the phone straight away (one clog entry per round), timestamp-driven like the phone.
    internal val SP_PRESETS = listOf(30 to 15, 40 to 20, 20 to 10, 180 to 60)
    internal var spKey = ""; internal var spPhase = ""; internal var spRound = 1
    internal var spOn = 30; internal var spOff = 15
    internal var spEnd = 0L; internal var spPaused = false; internal var spRemain = 0L
    internal var spClockView: TextView? = null
    internal val spPrefs by lazy { getSharedPreferences("sprint", MODE_PRIVATE) }
    internal val spTick: Runnable = object : Runnable {
        override fun run() {
            val ex = curEx() ?: return
            if (!ex.optBoolean("sprint") || spPhase.isEmpty()) return
            if (!spPaused && Store.now() >= spEnd) {
                sprintNext(session()?.optInt("current") ?: 0, skipped = false); shownKey = ""; render(); return
            }
            if (!ambient) spClockView?.text = spClockText()
            ui.removeCallbacks(spTick); ui.postDelayed(spTick, 250)
        }
    }

    // ---- cardio screen (treadmill, bike, rower…): a stopwatch and, on a treadmill, the speed in km/h;
    //      one clog entry per stop, like the phone's panel.
    internal val cdPrefs by lazy { getSharedPreferences("cardio", MODE_PRIVATE) }
    internal var cdKey = ""; internal var cdAcc = 0L; internal var cdSince = 0L; internal var cdKmh = 8.0
    internal var cdClockView: TextView? = null; internal var cdSpeedView: TextView? = null
    internal val cdTick: Runnable = object : Runnable {
        override fun run() {
            val ex = curEx() ?: return
            if (!ex.optBoolean("cardio") || ex.optBoolean("sprint") || screen != Screen.EXERCISE) return
            if (!ambient) cdClockView?.text = cdClockText()
            ui.removeCallbacks(this); ui.postDelayed(this, 250)
        }
    }
    internal var lastRing = 0f
    internal var lastTick = 0L
    internal var fastTicks = 0

    internal var celebrated = ""

    // =================================================================== EDIT (fix a logged set)
    internal var editEx = -1; internal var editI = -1          // which logged set is open
    internal var eW = 0.0; internal var eR = 0; internal var eTimed = false; internal var eFor = ""
    internal var delArmed = false                             // ⌫ asks once, removes on the second tap
    internal var editSave: TextView? = null

    // =================================================================== RATE (effort after a set)
    internal var rateFor: Pair<Int, Int>? = null      // (exercise index, set index) waiting for a rating
    internal var rateVal = 3                          // effort 1-5; saved as RPE rateVal + 5
    internal lateinit var rateNum: TextView
    /** isInitialized only works inside the class, so the screen files ask here. */
    internal fun rateViewsReady() = ::rateNum.isInitialized
    internal lateinit var rateWord: TextView
    internal lateinit var rateRing: EdgeRing

    /** The logged set being rated, or null if it is gone (undone, or the workout changed). */

    // =================================================================== REST
    internal lateinit var restRing: EdgeRing
    internal lateinit var restText: TextView
    internal val restTick = object : Runnable {
        override fun run() {
            if (screen != Screen.REST) return
            val s = session() ?: return
            val left = restLeft()
            if (left <= 0) { go(Screen.EXERCISE); return }
            val total = maxOf(s.optInt("rest_total", 90), 1) * 1000f
            restRing.setNow(left / total)
            val secs = ((left + 999) / 1000).toInt()
            restText.text = "%d:%02d".format(secs / 60, secs % 60)
            val ending = secs <= 10
            restRing.color = if (ending) C.HR else C.VOLT
            if (ending && !ambient) { val k = 1f + 0.04f * kotlin.math.sin(System.currentTimeMillis() / 90.0).toFloat(); restText.scaleX = k; restText.scaleY = k }
            if (ambient) ui.postDelayed(this, 1000) else restRing.postOnAnimation(this)
        }
    }

    override fun dispatchGenericMotionEvent(ev: MotionEvent): Boolean {
        if (ev.action == MotionEvent.ACTION_SCROLL && ev.isFromSource(InputDevice.SOURCE_ROTARY_ENCODER)) {
            val dir = if (-ev.getAxisValue(MotionEvent.AXIS_SCROLL) > 0) 1 else -1
            when (screen) {
                Screen.EXERCISE -> {
                    val ex = curEx() ?: return true
                    if (ex.optBoolean("cardio") && !ex.optBoolean("sprint")) {
                        if (cdIsTreadmill(ex)) { cdStep(dir); window.decorView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK) }
                        return true
                    }
                    if (focusWeight) {
                        dW = stepWeight(dW, dir, ex); bumpView(wView, fw(dW), dir > 0)
                    } else {
                        dR = (dR + dir).coerceIn(0, 100); bumpView(rView, dR.toString(), dir > 0)
                    }
                    window.decorView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                    return true
                }
                Screen.EDIT -> {
                    val ex = session()?.getJSONArray("exercises")?.optJSONObject(editEx) ?: return true
                    if (eTimed) { eR = (eR + dir * 5).coerceIn(5, 600); bumpView(rView, eR.toString(), dir > 0) }
                    else if (focusWeight) { eW = stepWeight(eW, dir, ex); bumpView(wView, fw(eW), dir > 0) }
                    else { eR = (eR + dir).coerceIn(1, 100); bumpView(rView, eR.toString(), dir > 0) }
                    paintEditSave()
                    window.decorView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                    return true
                }
                Screen.RATE -> { stepRate(dir); return true }
                Screen.REST -> {
                    if (restLeft() + dir * 15000 > 1000) Store.restAdd(dir * 15)
                    window.decorView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                    return true
                }
                Screen.EVOLUTION -> {
                    val weeks = Store.progress?.optJSONArray("weeks") ?: JSONArray()
                    if (weeks.length() > 0) {
                        evoIndex = (evoIndex + dir).coerceIn(0, weeks.length() - 1)
                        shownKey = ""; render()
                        window.decorView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                    }
                    return true
                }
                else -> {}
            }
        }
        return super.dispatchGenericMotionEvent(ev)
    }
}
