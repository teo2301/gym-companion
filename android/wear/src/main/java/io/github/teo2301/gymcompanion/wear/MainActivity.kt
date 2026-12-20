package io.github.teo2301.gymcompanion.wear

import kotlin.math.ceil
import kotlin.math.floor
import android.os.SystemClock
import android.Manifest
import android.animation.ValueAnimator
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.animation.DecelerateInterpolator
import android.view.animation.OvershootInterpolator
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.wear.ambient.AmbientLifecycleObserver
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import kotlin.math.roundToInt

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
private const val LB = 0.45359237   // kg per pound

class MainActivity : ComponentActivity() {
    private enum class Screen { HOME, EVOLUTION, EXERCISE, RATE, REST, LIST, CONFIRM, SUMMARY, EDIT }

    private val ui = Handler(Looper.getMainLooper())
    private lateinit var root: FrameLayout
    private lateinit var content: FrameLayout
    private lateinit var burst: Burst
    private var screen = Screen.HOME
    private var W = 0
    private var shownKey = ""                // what's on screen, to avoid rebuilding (and re-animating) needlessly
    private var evoIndex = 0                 // week being replayed on the growth screen
    private var progressForSession = ""      // session id we already asked the server to rescore
    private var levelUpShownFor = ""         // session id whose level-up we celebrated

    // draft for the next set
    private var dW = 0.0; private var dR = 0; private var dFor = ""   // "ex:setcount"
    private var focusWeight = true
    private var lastPrSeen = ""

    // ---- Always On Display: stay on screen, dimmed
    private var ambient = false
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
    private fun addClock(cy: Float) {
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
    private fun session() = Store.session
    private fun curEx(): JSONObject? = session()?.let { s -> s.getJSONArray("exercises").optJSONObject(s.optInt("current")) }
    private fun restLeft(): Long {
        val s = session() ?: return 0
        if (s.isNull("rest_until")) return 0
        return s.getLong("rest_until") - Store.now()
    }

    private fun render() {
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

    private fun go(s: Screen) { screen = s; shownKey = ""; render() }

    private fun enter(v: View, dx: Float = 0f) {
        v.alpha = 0f; v.scaleX = 0.94f; v.scaleY = 0.94f; v.translationX = dx
        v.animate().alpha(1f).scaleX(1f).scaleY(1f).translationX(0f).setDuration(320)
            .setInterpolator(DecelerateInterpolator(2f)).start()
    }

    // ---------- small view helpers
    private fun sp(v: Float) = v
    private fun tv(text: CharSequence, size: Float, color: Int = Color.WHITE, bold: Boolean = false, lines: Int = 1) =
        TextView(this).apply {
            this.text = text; textSize = size; setTextColor(color); gravity = Gravity.CENTER
            typeface = Typeface.create("sans-serif", if (bold) Typeface.BOLD else Typeface.NORMAL)
            if (bold) letterSpacing = -0.02f
            maxLines = lines; ellipsize = TextUtils.TruncateAt.END
            fontFeatureSettings = "tnum"
        }

    private fun place(v: View, cxFrac: Float, cyFrac: Float, wFrac: Float, hFrac: Float = -1f, parent: FrameLayout = content) {
        val w = (W * wFrac).toInt(); val h = if (hFrac < 0) ViewGroup.LayoutParams.WRAP_CONTENT else (W * hFrac).toInt()
        parent.addView(v, FrameLayout.LayoutParams(w, h).apply {
            leftMargin = (W * cxFrac - w / 2f).toInt()
            if (hFrac < 0) { topMargin = (W * cyFrac).toInt() } else topMargin = (W * cyFrac - h / 2f).toInt()
        })
    }

    private fun pill(text: String, bg: Int, fg: Int, size: Float = 13f, bold: Boolean = true, click: () -> Unit) =
        tv(text, size, fg, bold).apply {
            background = GradientDrawable().apply { cornerRadius = 999f; setColor(bg) }
            setOnClickListener { haptic(this); pressAnim(this); click() }
        }

    private fun circleBtn(text: String, bg: Int, fg: Int, size: Float, click: () -> Unit) =
        tv(text, size, fg, true).apply {
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(bg) }
            setOnClickListener { haptic(this); click() }
        }

    private fun pressAnim(v: View) {
        v.animate().scaleX(0.9f).scaleY(0.9f).setDuration(70).withEndAction {
            v.animate().scaleX(1f).scaleY(1f).setDuration(260).setInterpolator(OvershootInterpolator(3f)).start()
        }.start()
    }

    private fun haptic(v: View) = v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
    private fun buzz(ms: Long) = getSystemService(Vibrator::class.java)?.vibrate(VibrationEffect.createOneShot(ms, 200))

    private fun syncDot() {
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

    private val loc get() = Lang.locale(Store.lang)
    private fun nfmt(v: Int) = String.format(loc, "%,d", v)
    private fun fmt(w: Double): String {
        if (w == w.toLong().toDouble()) return w.toLong().toString()
        val sep = java.text.DecimalFormatSymbols.getInstance(loc).decimalSeparator
        return String.format(loc, "%.2f", w).trimEnd('0').trimEnd(sep)
    }
    // Weights stay in kg (ops, plan, live state); the phone's Settings → Units decides what is shown ("units" in the plan).
    private val isLb get() = Store.plan?.optString("units") == "lb"
    private fun uL() = if (isLb) "lb" else "kg"
    private fun fw(kg: Double) = fmt(if (isLb) Math.round(kg / LB * 10) / 10.0 else kg)
    private fun vol(kg: Int) = if (isLb) Math.round(kg / LB).toInt() else kg
    private fun setStr(o: JSONObject) = (if (o.optDouble("w") > 0) fw(o.optDouble("w")) + "×" else "") + o.optInt("r") +
        (if (o.has("rpe") && !o.isNull("rpe")) "@" + fmt(o.optDouble("rpe")) else "")   // @8 = rated RPE 8 on the phone
    private fun setsStr(a: JSONArray?, max: Int = 4): String {
        if (a == null) return ""
        return (0 until minOf(a.length(), max)).joinToString(" ") { setStr(a.getJSONObject(it)) }
    }

    // =================================================================== HOME
    private fun buildHome() {
        content.removeAllViews()
        val plan = Store.plan
        if (ambient) { place(tv("Sollevo", 20f, Color.WHITE, true), .5f, .42f, .8f); return }
        val scroll = ScrollView(this).apply { isVerticalScrollBarEnabled = false; isFocusableInTouchMode = true }
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL; setPadding(W / 9, (W * 0.14f).toInt(), W / 9, (W * 0.25f).toInt()) }
        scroll.addView(col)
        content.addView(scroll, FrameLayout.LayoutParams(-1, -1))
        col.addView(tv("SOLLEVO", 11f, C.VOLT, true).apply { letterSpacing = 0.2f })
        Store.lifter?.let { l ->
            val lv = l.optInt("lv")
            if (Store.lastLv == 0) Store.lastLv = lv
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(10, 8, 14, 8)
                background = GradientDrawable().apply { cornerRadius = 55f; setColor(C.CARD) }
                setOnClickListener { haptic(this); buzz(20); go(Screen.EVOLUTION) }
            }
            val fig = LifterView(this).apply {
                score = l.optDouble("score", 0.0).toFloat()
                ambient = this@MainActivity.ambient
            }
            card.addView(fig, LinearLayout.LayoutParams((W * (if (Store.avatar.isNotEmpty()) 0.23f else 0.18f)).toInt(), (W * 0.225f).toInt()))
            val info = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            info.addView(tv(getString(R.string.level_badge, lv, l.optString("tier")), 9.5f, C.VOLT, true))
            val xp = XpBar(this).apply { progress = l.optDouble("xp", 0.0).toFloat() }
            info.addView(xp, LinearLayout.LayoutParams((W * 0.26f).toInt(), (W * 0.018f).toInt()).apply { topMargin = 8 })
            info.addView(tv(getString(R.string.home_tap_growth), 8.5f, C.DIM), LinearLayout.LayoutParams(-2, -2).apply { topMargin = 6 })
            card.addView(info, LinearLayout.LayoutParams(0, -2, 1f))
            col.addView(card, LinearLayout.LayoutParams(-1, -2).apply { topMargin = 12 })
        }
        weekGlance()?.let { col.addView(it, LinearLayout.LayoutParams(-1, -2).apply { topMargin = 10 }) }
        if (plan == null) {
            col.addView(tv(getString(R.string.open_phone), 12f, C.DIM).apply { setPadding(14, 30, 14, 0); gravity = Gravity.CENTER })
            col.addView(pill(getString(R.string.retry), C.CARD2, Color.WHITE) { Store.refreshPlan() }.apply { setPadding(40, 18, 40, 18) },
                LinearLayout.LayoutParams(-2, -2).apply { topMargin = 20 })
            return
        }
        val routines = plan.getJSONArray("routines")
        val sug = plan.optString("suggested")
        val order = (0 until routines.length()).map { routines.getJSONObject(it) }.sortedBy { if (it.getString("name") == sug) 0 else 1 }
        order.forEachIndexed { i, r ->
            val first = i == 0
            val box = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER
                setPadding(20, if (first) 26 else 18, 20, if (first) 26 else 18)
                background = GradientDrawable().apply { cornerRadius = 60f; setColor(if (first) C.VOLT else C.CARD) }
                setOnClickListener { haptic(this); pressAnim(this); startRoutine(r) }
            }
            if (first) box.addView(tv(getString(R.string.up_next), 9f, C.ON_ACCENT, true).apply { letterSpacing = 0.18f })
            box.addView(tv(r.getString("name"), if (first) 19f else 15f, if (first) C.ON_ACCENT else Color.WHITE, true))
            val nEx = r.getJSONArray("exercises").length()
            box.addView(tv(getString(R.string.routine_meta, resources.getQuantityString(R.plurals.exercises, nEx, nEx), ago(r.optString("last_date"))), 10f, if (first) C.VOLT_INK else C.DIM))
            col.addView(box, LinearLayout.LayoutParams(-1, -2).apply { topMargin = if (first) 14 else 8 })
            box.alpha = 0f; box.translationY = 30f
            box.animate().alpha(1f).translationY(0f).setStartDelay(60L * i).setDuration(380).setInterpolator(DecelerateInterpolator(2f)).start()
        }
        syncDot()
        scroll.requestFocus()
    }

    /**
     * "This week · N sets" plus the streak of consecutive active weeks, from progress.weeks (one entry per
     * Monday, current week last). The set counts are the phone's own muscle sets, so they match Growth.
     */
    private fun weekGlance(): View? {
        val weeks = Store.progress?.optJSONArray("weeks") ?: return null
        if (weeks.length() == 0) return null
        fun setsAt(i: Int): Int {
            val sets = weeks.optJSONObject(i)?.optJSONObject("sets") ?: return 0
            var total = 0.0
            sets.keys().forEach { k -> total += sets.optDouble(k, 0.0) }
            return Math.round(total).toInt()
        }
        val thisWeek = setsAt(weeks.length() - 1)
        var streak = 0
        var i = if (thisWeek > 0) weeks.length() - 1 else weeks.length() - 2
        while (i >= 0 && setsAt(i) > 0) { streak++; i-- }
        if (thisWeek == 0 && streak == 0) return null
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER
            setPadding(12, 10, 12, 10)
            background = GradientDrawable().apply { cornerRadius = 50f; setColor(C.CARD) }
        }
        row.addView(tv(if (thisWeek > 0) resources.getQuantityString(R.plurals.week_sets, thisWeek, thisWeek) else getString(R.string.this_week_not_started),
            9f, Color.WHITE, true).apply { letterSpacing = 0.1f })
        if (streak > 0) row.addView(tv(resources.getQuantityString(R.plurals.streak_weeks, streak, streak), 8.5f, C.VOLT),
            LinearLayout.LayoutParams(-2, -2).apply { topMargin = 4 })
        return row
    }

    // =================================================================== GROWTH / EVOLUTION
    private fun buildEvolution() {
        content.removeAllViews()
        val weeks = Store.progress?.optJSONArray("weeks") ?: JSONArray()
        if (ambient) { place(tv(getString(R.string.growth_title), 18f, Color.WHITE, true), .5f, .42f, .8f); return }
        if (weeks.length() == 0) {
            place(tv(getString(R.string.no_history_yet), 13f, C.DIM), .5f, .34f, .8f)
            place(tv(getString(R.string.finish_workout_to_start), 10f, C.DIM2), .5f, .43f, .8f)
            place(pill(getString(R.string.back), C.CARD2, Color.WHITE) { go(Screen.HOME) }, .5f, .72f, .34f, .13f)
            return
        }
        evoIndex = evoIndex.coerceIn(0, weeks.length() - 1)
        val w = weeks.getJSONObject(evoIndex)
        val fig = LifterView(this).apply { score = w.optDouble("score", 0.0).toFloat() }
        place(fig, .5f, .32f, .44f, .55f)
        val date = try {
            SimpleDateFormat("d MMM", loc).format(SimpleDateFormat("yyyy-MM-dd", loc).parse(w.getString("week"))!!)
        } catch (e: Exception) { w.optString("week") }
        place(tv(getString(R.string.week_commencing, date, w.optInt("lv")), 11f, C.VOLT, true), .5f, .65f, .8f)
        place(tv(getString(R.string.bezel_to_travel, evoIndex + 1, weeks.length()), 9f, C.DIM), .5f, .73f, .8f)
        place(pill(getString(R.string.back), C.CARD2, Color.WHITE) { go(Screen.HOME) }, .5f, .86f, .3f, .12f)
    }

    private fun ago(d: String): String {
        if (d.isEmpty()) return ""
        return try {
            val days = ((System.currentTimeMillis() - SimpleDateFormat("yyyy-MM-dd", loc).parse(d)!!.time) / 86400000L).toInt()
            when (days) { 0 -> getString(R.string.ago_today); 1 -> getString(R.string.ago_yesterday); else -> getString(R.string.ago_days_short, days) }
        } catch (e: Exception) { "" }
    }

    private fun startRoutine(r: JSONObject) {
        val need = listOf(GymService.hrPermission(), Manifest.permission.POST_NOTIFICATIONS)
            .filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (need.isNotEmpty() && !getSharedPreferences("gym", 0).getBoolean("asked", false)) {
            getSharedPreferences("gym", 0).edit().putBoolean("asked", true).apply()
            pendingStart = r
            requestPermissions(need.toTypedArray(), 1); return
        }
        buzz(60)
        Store.start(r)
        GymService.start(this)
    }

    private var pendingStart: JSONObject? = null
    override fun onRequestPermissionsResult(code: Int, perms: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(code, perms, results)
        pendingStart?.let { pendingStart = null; startRoutine(it) }
    }

    // =================================================================== EXERCISE
    private fun target(ex: JSONObject): JSONObject {
        val t = ex.optJSONArray("target") ?: JSONArray(); val n = ex.getJSONArray("done").length()
        return t.optJSONObject(minOf(n, t.length() - 1)) ?: ex.getJSONArray("done").optJSONObject(n - 1) ?: JSONObject().put("w", 20).put("r", 10)
    }

    private lateinit var wView: TextView
    private lateinit var rView: TextView

    private val skipWarm = mutableSetOf<String>()      // "sessionId:exercise" whose warm-ups were skipped

    /** Index of the next warm-up set to do, or -1 when warm-ups are done/skipped/not applicable. */
    private fun nextWarm(s: JSONObject, idx: Int, ex: JSONObject): Int {
        val wu = ex.optJSONArray("warmup") ?: return -1
        if (wu.length() == 0 || ex.getJSONArray("done").length() > 0 || "${s.optString("id")}:$idx" in skipWarm) return -1
        val wd = ex.optJSONArray("warm_done") ?: JSONArray()
        val ticked = (0 until wd.length()).map { wd.getInt(it) }.toSet()
        return (0 until wu.length()).firstOrNull { it !in ticked } ?: -1
    }

    // ---- sprint interval screen: a work/rest preset on repeat until stopped; every finished round is logged
    //      to the phone straight away (one clog entry per round), timestamp-driven like the phone.
    private val SP_PRESETS = listOf(30 to 15, 40 to 20, 20 to 10, 180 to 60)
    private var spKey = ""; private var spPhase = ""; private var spRound = 1
    private var spOn = 30; private var spOff = 15
    private var spEnd = 0L; private var spPaused = false; private var spRemain = 0L
    private var spClockView: TextView? = null
    private val spPrefs by lazy { getSharedPreferences("sprint", MODE_PRIVATE) }
    private fun spSave() {
        spPrefs.edit().putString("key", spKey).putString("phase", spPhase).putInt("round", spRound)
            .putInt("on", spOn).putInt("off", spOff)
            .putLong("end", spEnd).putBoolean("paused", spPaused).putLong("remain", spRemain).apply()
    }
    private fun spReset() { spPhase = ""; spRound = 1; spEnd = 0L; spPaused = false; spRemain = 0L; spSave() }
    private fun spLoad(key: String) {
        if (spKey == key) return
        spKey = key
        spOn = spPrefs.getInt("on", 30); spOff = spPrefs.getInt("off", 15)
        if (spPrefs.getString("key", "") == key) {
            spPhase = spPrefs.getString("phase", "") ?: ""
            spRound = spPrefs.getInt("round", 1); spEnd = spPrefs.getLong("end", 0L)
            spPaused = spPrefs.getBoolean("paused", false); spRemain = spPrefs.getLong("remain", 0L)
            if (spPhase.isNotEmpty() && !spPaused && spEnd == 0L) spReset()
        } else spReset()
    }
    private fun spRemaining(): Long = if (spPhase.isEmpty()) spOn * 1000L else if (spPaused) spRemain else maxOf(0L, spEnd - Store.now())
    private fun spClockText(): String {
        val secs = ((spRemaining() + 999) / 1000).toInt()
        return "%d:%02d".format(secs / 60, secs % 60)
    }
    private fun spLabel(sec: Int) = if (sec >= 60) "${sec / 60}:00" else "$sec"
    /** One finished (or partly done) work round -> one entry on the phone. */
    private fun spLogRound(idx: Int, sec: Int) {
        if (sec < 1) return
        Store.clog(idx, JSONObject().put("mode", "sprint").put("sk", "iv").put("sec", sec)
            .put("km", 0).put("kmh", 0).put("inc", 0).put("kcal", Math.round(sec / 60.0 * 12))
            .put("on", spOn).put("off", spOff).put("rounds", 0).put("rd", 1))
    }
    private fun spWorkSpent(): Int {
        if (spPhase != "work") return 0
        val rem = if (spPaused) spRemain else maxOf(0L, spEnd - Store.now())
        return (maxOf(0L, spOn * 1000L - rem) / 1000).toInt()
    }
    private fun roundsDone(ex: JSONObject): Int {
        val d = ex.getJSONArray("done"); var n = 0
        for (k in 0 until d.length()) { val o = d.optJSONObject(k) ?: continue; if (o.optString("sk") == "iv") n += o.optInt("rd") }
        return n
    }
    private fun buildSprint(s: JSONObject, idx: Int, ex: JSONObject) {
        content.removeAllViews()
        spLoad(s.optString("id") + ":" + idx)
        addClock(.05f)
        place(tv(ex.getString("name"), 13f, Color.WHITE, true, 2), .5f, .14f, .72f)
        val lbl = tv("", 10f, C.VOLT, true)
        place(lbl, .5f, .27f, .86f)
        val working = spPhase == "work"
        lbl.text = when {
            spPhase.isEmpty() -> getString(R.string.sprint_title)
            else -> getString(R.string.sprint_round_n, spRound) + " · " + getString(if (working) R.string.sprint_work else R.string.sprint_rest)
        }
        lbl.setTextColor(if (working || spPhase.isEmpty()) C.VOLT else C.DIM)
        if (spPhase.isEmpty()) {
            // pick a preset: one tap starts it, it repeats until stopped
            val n = roundsDone(ex)
            place(tv(if (n > 0) getString(R.string.sprint_done, n) else getString(R.string.sprint_hint), 9f, C.DIM), .5f, .34f, .8f)
            SP_PRESETS.forEachIndexed { k, (on, off) ->
                val b = pill("${spLabel(on)}/${spLabel(off)}", if (on == spOn && off == spOff) C.VOLT else C.CARD2,
                    if (on == spOn && off == spOff) C.ON_ACCENT else Color.WHITE, 14f) {
                    buzz(60); spOn = on; spOff = off; spPhase = "work"; spRound = 1; spPaused = false
                    spEnd = Store.now() + on * 1000L; spSave(); shownKey = ""; render()
                }
                place(b, if (k % 2 == 0) .32f else .68f, if (k < 2) .50f else .66f, .32f)
            }
            val list = circleBtn("≡", C.CARD, Color.WHITE, 17f) { go(Screen.LIST) }
            place(list, .5f, .84f, .15f, .15f)
            return
        }
        val clk = tv(spClockText(), 40f, if (working) C.VOLT else Color.WHITE, true)
        place(clk, .5f, .44f, .8f)
        spClockView = clk
        place(tv("${spLabel(spOn)}/${spLabel(spOff)} · " + getString(if (spPaused) R.string.sprint_paused else R.string.sprint_end_hint), 9f, C.DIM), .5f, .58f, .8f)
        if (ambient) return
        syncDot()
        val center = circleBtn(if (spPaused) "▶" else "II", C.VOLT, C.ON_ACCENT, 20f) {
            buzz(30)
            if (spPaused) { spEnd = Store.now() + spRemain; spPaused = false }
            else { spRemain = maxOf(0L, spEnd - Store.now()); spPaused = true }
            spSave(); shownKey = ""; render()
        }
        center.contentDescription = getString(R.string.sprint_start_pause)
        center.setOnLongClickListener { buzz(200); sprintStop(idx); true }
        place(center, .5f, .77f, .25f, .25f)
        val stop = circleBtn("■", C.CARD, Color.WHITE, 14f) { buzz(200); sprintStop(idx) }
        stop.contentDescription = getString(R.string.sprint_stop)
        place(stop, .22f, .70f, .15f, .15f)
        val skip = circleBtn("⏭", C.CARD, Color.WHITE, 14f) { buzz(30); sprintNext(idx, skipped = true); shownKey = ""; render() }
        skip.contentDescription = getString(R.string.skip)
        place(skip, .78f, .70f, .15f, .15f)
        ui.removeCallbacks(spTick); ui.postDelayed(spTick, 250)
    }
    /** End of a phase (or ⏭): a work round is logged, then rest; after rest the next round starts. */
    private fun sprintNext(idx: Int, skipped: Boolean) {
        val now = Store.now()
        if (spPhase == "work") {
            spLogRound(idx, if (skipped) spWorkSpent() else spOn)
            if (spOff > 0) { spPhase = "rest"; spEnd = now + spOff * 1000L; buzz(220) }
            else { spRound++; spEnd = now + spOn * 1000L; buzz(120) }
        } else if (spPhase == "rest") { spRound++; spPhase = "work"; spEnd = now + spOn * 1000L; buzz(120) }
        spPaused = false; spRemain = 0L; spSave()
    }
    private fun sprintStop(idx: Int) {
        if (spPhase == "work") spLogRound(idx, spWorkSpent())
        spReset(); ui.removeCallbacks(spTick); shownKey = ""; render()
    }
    private val spTick: Runnable = object : Runnable {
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
    private val cdPrefs by lazy { getSharedPreferences("cardio", MODE_PRIVATE) }
    private var cdKey = ""; private var cdAcc = 0L; private var cdSince = 0L; private var cdKmh = 8.0
    private var cdClockView: TextView? = null; private var cdSpeedView: TextView? = null
    private fun spShow(kmh: Double) = fmt(Math.round(kmh * 10) / 10.0)
    private fun cdSave() { cdPrefs.edit().putString("key", cdKey).putLong("acc", cdAcc).putLong("since", cdSince).putFloat("kmh", cdKmh.toFloat()).apply() }
    private fun cdLoad(key: String) {
        if (cdKey == key) return
        cdKey = key
        if (cdPrefs.getString("key", "") == key) {
            cdAcc = cdPrefs.getLong("acc", 0L); cdSince = cdPrefs.getLong("since", 0L); cdKmh = cdPrefs.getFloat("kmh", 8f).toDouble()
        } else { cdAcc = 0L; cdSince = 0L; cdKmh = cdPrefs.getFloat("kmh", 8f).toDouble() }
    }
    private fun cdElapsed(): Long = cdAcc + (if (cdSince > 0) maxOf(0L, Store.now() - cdSince) else 0L)
    private fun cdClockText(): String { val t = (cdElapsed() / 1000).toInt(); return "%d:%02d".format(t / 60, t % 60) }
    private fun cdIsTreadmill(ex: JSONObject) = !Regex("cycl|bike|bici|row|vogat|ellip|stair|scal|ski", RegexOption.IGNORE_CASE).containsMatchIn(ex.optString("name"))   // speed for anything you walk or run on
    private fun cdStep(dir: Int) {
        cdKmh = maxOf(0.0, minOf(40.0, Math.round((cdKmh + dir * 0.5) * 10) / 10.0))
        cdSpeedView?.text = spShow(cdKmh) + " km/h"; cdSave()
    }
    private fun cdLog(idx: Int, ex: JSONObject) {
        val sec = (cdElapsed() / 1000).toInt()
        if (sec >= 5) {
            val tread = cdIsTreadmill(ex)
            val kmh = if (tread) cdKmh else 0.0
            val mode = if (kmh < 6.5) "walk" else if (kmh < 9.5) "jog" else "run"
            Store.clog(idx, JSONObject().put("mode", if (tread) mode else "run").put("sec", sec)
                .put("km", Math.round(kmh * sec / 3600.0 * 100) / 100.0).put("kmh", kmh).put("inc", 0).put("kcal", 0))
        }
        cdAcc = 0L; cdSince = 0L; cdSave(); ui.removeCallbacks(cdTick); shownKey = ""; render()
    }
    private fun buildCardio(s: JSONObject, idx: Int, ex: JSONObject) {
        content.removeAllViews()
        cdLoad(s.optString("id") + ":" + idx)
        val tread = cdIsTreadmill(ex)
        addClock(.05f)
        place(tv(ex.getString("name"), 13f, Color.WHITE, true, 2), .5f, .14f, .72f)
        val running = cdSince > 0
        val clk = tv(cdClockText(), 40f, if (running) C.VOLT else Color.WHITE, true)
        place(clk, .5f, .36f, .8f); cdClockView = clk
        if (ambient) return
        syncDot()
        if (tread) {
            val sp = tv(spShow(cdKmh) + " km/h", 16f, Color.WHITE, true)
            place(sp, .5f, .53f, .5f); cdSpeedView = sp
            place(circleBtn("−", C.CARD, Color.WHITE, 16f) { buzz(15); cdStep(-1) }, .2f, .53f, .15f, .15f)
            place(circleBtn("+", C.CARD, Color.WHITE, 16f) { buzz(15); cdStep(1) }, .8f, .53f, .15f, .15f)
        } else cdSpeedView = null
        val done = ex.getJSONArray("done").length()
        place(tv(if (done > 0) getString(R.string.cardio_done, done) else getString(R.string.cardio_hint), 9f, C.DIM), .5f, .64f, .8f)
        val center = circleBtn(if (running) "II" else "▶", C.VOLT, C.ON_ACCENT, 20f) {
            buzz(30)
            if (cdSince > 0) { cdAcc = cdElapsed(); cdSince = 0L } else cdSince = Store.now()
            cdSave(); shownKey = ""; render()
        }
        center.contentDescription = getString(R.string.cardio_start_pause)
        place(center, .5f, .82f, .25f, .25f)
        val stop = circleBtn("■", C.CARD, Color.WHITE, 14f) { buzz(200); cdLog(idx, ex) }
        stop.contentDescription = getString(R.string.cardio_stop)
        place(stop, .22f, .78f, .15f, .15f)
        place(circleBtn("≡", C.CARD, Color.WHITE, 17f) { go(Screen.LIST) }, .78f, .78f, .15f, .15f)
        ui.removeCallbacks(cdTick); ui.postDelayed(cdTick, 250)
    }
    private val cdTick: Runnable = object : Runnable {
        override fun run() {
            val ex = curEx() ?: return
            if (!ex.optBoolean("cardio") || ex.optBoolean("sprint") || screen != Screen.EXERCISE) return
            if (!ambient) cdClockView?.text = cdClockText()
            ui.removeCallbacks(this); ui.postDelayed(this, 250)
        }
    }

    private fun buildExercise() {
        content.removeAllViews()
        val s = session()!!; val exs = s.getJSONArray("exercises"); val idx = s.optInt("current")
        val ex = exs.getJSONObject(idx); val done = ex.getJSONArray("done")
        if (ex.optBoolean("sprint")) { buildSprint(s, idx, ex); return }
        if (ex.optBoolean("cardio")) { buildCardio(s, idx, ex); return }   // timer + speed, not kg × reps
        val nTarget = maxOf(ex.optJSONArray("target")?.length() ?: 0, 1)
        val warmK = nextWarm(s, idx, ex)
        val key = if (warmK >= 0) "w$idx:$warmK" else "$idx:${done.length()}"
        if (key != dFor) {
            val t = if (warmK >= 0) ex.getJSONArray("warmup").getJSONObject(warmK) else target(ex)
            dW = t.optDouble("w"); dR = t.optInt("r"); dFor = key
        }

        addClock(.05f)
        if (ambient) {
            place(tv(ex.getString("name"), 13f, Color.WHITE, false, 2), .5f, .26f, .7f)
            place(tv("${fw(dW)} ${uL()} × $dR", 22f, Color.WHITE), .5f, .45f, .8f)
            place(tv(if (warmK >= 0) getString(R.string.warmup_short, warmK + 1) else getString(R.string.set_of, minOf(done.length() + 1, nTarget), nTarget), 11f, C.DIM2), .5f, .62f, .8f)
            return
        }
        // workout progress around the edge
        var all = 0; var did = 0
        for (i in 0 until exs.length()) { val e = exs.getJSONObject(i); val t = maxOf(e.optJSONArray("target")?.length() ?: 0, 1); all += t; did += minOf(e.getJSONArray("done").length(), t) }
        val ring = EdgeRing(this).apply { stroke = W * 0.022f; glow = false }
        content.addView(ring, FrameLayout.LayoutParams(-1, -1))
        ring.setProgress(lastRing, 0); ring.setProgress(did.toFloat() / all); lastRing = did.toFloat() / all
        syncDot()

        val note = ex.optString("note", "")
        val title = tv(ex.getString("name").replace(Regex(" \\((Barbell|Dumbbell|Machine|Cable|bilanciere|manubri|macchina|cavo)\\)"), ""), 15f, Color.WHITE, true, 2)
        if (note.isNotEmpty()) title.setOnClickListener { haptic(it); showNote(note) }
        place(title, .5f, .12f, .66f)
        val hrNow = if (System.currentTimeMillis() - HeartRate.at < 30000) "  ♥${HeartRate.bpm}" else ""
        val noteMark = if (note.isNotEmpty()) "  ✎" else ""
        val label = if (warmK >= 0) getString(R.string.warmup_label, warmK + 1, ex.getJSONArray("warmup").length()) + noteMark
                    else getString(R.string.set_label, minOf(done.length() + 1, nTarget), nTarget) + hrNow + noteMark
        place(tv(label, 10f, if (warmK >= 0) C.DIM else C.VOLT, true).apply {
            letterSpacing = 0.12f
            if (note.isNotEmpty()) setOnClickListener { haptic(it); showNote(note) }
        }, .5f, .285f, .8f)

        // weight × reps: the highlighted one follows the bezel
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER or Gravity.BOTTOM }
        wView = tv(fw(dW), 34f, Color.WHITE, true)
        rView = tv(dR.toString(), 34f, Color.WHITE, true)
        val kg = tv(" " + uL(), 11f, C.DIM).apply { setPadding(0, 0, 0, 14) }
        val x = tv("  ×  ", 16f, C.DIM2).apply { setPadding(0, 0, 0, 10) }
        row.addView(wView); row.addView(kg); row.addView(x); row.addView(rView)
        place(row, .5f, .355f, .9f)
        wView.setOnClickListener { focusWeight = true; haptic(it); paintFocus() }
        rView.setOnClickListener { focusWeight = false; haptic(it); paintFocus() }
        paintFocus()
        if (warmK >= 0) { wView.alpha = 0.75f; rView.alpha = 0.75f }

        val last = ex.optJSONArray("last")
        val showDone = warmK < 0 && done.length() > 0
        val hint = when {
            warmK >= 0 -> getString(R.string.hint_then, setStr(target(ex)), resources.getQuantityString(R.plurals.sets, nTarget, nTarget))
            showDone -> getString(R.string.hint_done, setsStr(done))
            last != null && last.length() > 0 -> getString(R.string.hint_last, setsStr(last))
            else -> ex.optString("why")
        }
        // coach tip from the phone's RPE rating ("Felt easy · try 102.5 kg next set") beats last session's numbers
        val tip = if (warmK < 0 && done.length() < nTarget) ex.optString("tip", "") else ""
        val alsoLast = tip.isEmpty() && showDone && last != null && last.length() > 0
        place(tv(if (showDone) "$hint  ✎" else hint, 10f, C.DIM).apply {
            if (showDone) setOnClickListener { haptic(it); openEdit(idx, done.length() - 1) }   // fix a logged set
        }, .5f, if (alsoLast || tip.isNotEmpty()) .53f else .555f, .74f)
        // while logging, last session's numbers stay on screen so each set has something to beat
        if (alsoLast) place(tv(getString(R.string.hint_last, setsStr(last, 3)), 8.5f, C.DIM2), .5f, .598f, .74f)
        if (tip.isNotEmpty()) place(tv("↗ $tip", 8.5f, C.ACCENT_TEXT, false, 2), .5f, .598f, .5f)

        // ✓ log (outlined while warming up)
        val check = if (warmK >= 0) circleBtn("✓", C.CARD2, C.VOLT, 26f) { buzz(25); Store.warm(idx, warmK) }
                    else circleBtn("✓", C.VOLT, C.ON_ACCENT, 26f) { logSet(idx) }
        place(check, .5f, .78f, .25f, .25f)
        check.elevation = 8f
        // left: undo (or skip warm-ups) · right: list
        val left = if (warmK >= 0) circleBtn("⏭", C.CARD, Color.WHITE, 14f) { skipWarm.add("${s.optString("id")}:$idx"); dFor = ""; buzz(30); shownKey = ""; render() }
                   else circleBtn("↺", C.CARD, if (done.length() > 0) Color.WHITE else C.DIM2, 15f) { if (done.length() > 0) { Store.undo(idx); buzz(30) } }
        place(left, .22f, .70f, .15f, .15f)
        val list = circleBtn("≡", C.CARD, Color.WHITE, 17f) { go(Screen.LIST) }
        place(list, .78f, .70f, .15f, .15f)

        // no swipe-to-change-exercise: it fired by accident and there was no way back; ≡ is the picker
    }
    private var lastRing = 0f
    private var lastTick = 0L
    private var fastTicks = 0

    private fun paintFocus() {
        if (!::wView.isInitialized) return
        wView.setTextColor(if (focusWeight) C.VOLT else Color.WHITE)
        rView.setTextColor(if (!focusWeight) C.VOLT else Color.WHITE)
    }

    private fun bumpView(v: TextView, text: String, up: Boolean) {
        v.text = text
        v.translationY = if (up) W * 0.03f else -W * 0.03f
        v.alpha = 0.4f
        v.animate().translationY(0f).alpha(1f).setDuration(160).setInterpolator(DecelerateInterpolator()).start()
    }

    private fun logSet(idx: Int) {
        buzz(40)
        val ex = curEx() ?: return
        Store.log(idx, dW, dR)
        val n = Store.session?.getJSONArray("exercises")?.optJSONObject(idx)?.optJSONArray("done")?.length() ?: 0
        if (n > 0) {
            rateFor = idx to n - 1
            // start from how the previous set of this exercise felt, else 3 = Hard (RPE 8, ~2 reps left)
            val prev = ex.getJSONArray("done").optJSONObject(n - 2)
            rateVal = prev?.optDouble("rpe")?.takeIf { !it.isNaN() }?.let { (it.roundToInt() - 5).coerceIn(1, 5) } ?: 3
            shownKey = ""; render()        // Store.log already redrew (to Rest) before rateFor was set
        }
        // celebrate immediately if it was a PR (Store marks it locally)
        val d = ex.getJSONArray("done"); val lastSet = d.optJSONObject(d.length() - 1)
        if (lastSet != null && !lastSet.isNull("pr")) celebrate(ex.getString("name"), lastSet)
    }

    private fun checkPr() {
        // PRs logged on the phone: celebrate on the watch too
        val s = session() ?: return
        val exs = s.getJSONArray("exercises")
        for (i in 0 until exs.length()) {
            val d = exs.getJSONObject(i).getJSONArray("done")
            for (k in 0 until d.length()) {
                val x = d.getJSONObject(k)
                val key = "${s.optString("id")}:$i:$k"
                if (!x.isNull("pr") && key > lastPrSeen && Store.now() - x.optLong("t") < 8000) {
                    lastPrSeen = key; if (!ambient) celebrate(exs.getJSONObject(i).getString("name"), x)
                }
            }
        }
    }

    private fun showNote(note: String) {
        val box = tv(note, 13f, Color.WHITE, false, 6).apply {
            setPadding(W / 10, W / 14, W / 10, W / 14)
            background = GradientDrawable().apply { cornerRadius = W * 0.08f; setColor(C.withAlpha(C.CARD2, 0xEE)); setStroke(3, C.VOLT) }
        }
        root.addView(box, FrameLayout.LayoutParams((W * 0.78f).toInt(), -2).apply { gravity = Gravity.CENTER })
        box.alpha = 0f; box.scaleX = 0.9f; box.scaleY = 0.9f
        box.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(220).start()
        val dismiss = Runnable { box.animate().alpha(0f).setDuration(200).withEndAction { root.removeView(box) }.start() }
        box.setOnClickListener { ui.removeCallbacks(dismiss); dismiss.run() }
        ui.postDelayed(dismiss, 5000)
    }

    private var celebrated = ""
    private fun celebrate(name: String, set: JSONObject) {
        val k = name + set.optLong("t")
        if (k == celebrated) return
        celebrated = k
        getSystemService(Vibrator::class.java)?.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 60, 60, 60, 60, 160), -1))
        burst.post { burst.fire() }
        val t = tv(getString(R.string.pr_badge), 22f, C.PR, true)
        val p = FrameLayout.LayoutParams(-2, -2).apply { gravity = Gravity.CENTER }
        root.addView(t, p)
        t.scaleX = 0f; t.scaleY = 0f
        t.animate().scaleX(1f).scaleY(1f).setDuration(420).setInterpolator(OvershootInterpolator(2.5f)).withEndAction {
            t.animate().alpha(0f).translationY(-W * 0.15f).setStartDelay(900).setDuration(400).withEndAction { root.removeView(t) }.start()
        }.start()
    }

    // =================================================================== EDIT (fix a logged set)
    private var editEx = -1; private var editI = -1          // which logged set is open
    private var eW = 0.0; private var eR = 0; private var eTimed = false; private var eFor = ""
    private var delArmed = false                             // ⌫ asks once, removes on the second tap
    private var editSave: TextView? = null

    private fun editSet(): JSONObject? =
        session()?.getJSONArray("exercises")?.optJSONObject(editEx)?.optJSONArray("done")?.optJSONObject(editI)

    private fun openEdit(ex: Int, i: Int) { editEx = ex; editI = i; eFor = ""; go(Screen.EDIT) }
    private fun closeEdit() { editEx = -1; editI = -1; eFor = ""; go(Screen.EXERCISE) }

    private fun editChanged(d: JSONObject) =
        if (eTimed) eR != d.optInt("sec") else (Math.abs(eW - d.optDouble("w")) > 1e-9 || eR != d.optInt("r"))

    private fun paintEditSave() {
        val d = editSet() ?: return; val b = editSave ?: return
        val on = editChanged(d)
        b.text = if (on) "✓" else "↩"
        (b.background as? GradientDrawable)?.setColor(if (on) C.VOLT else C.CARD2)
        b.setTextColor(if (on) C.ON_ACCENT else Color.WHITE)
    }

    private fun buildEdit() {
        content.removeAllViews()
        val d = editSet() ?: return
        val ex = session()!!.getJSONArray("exercises").getJSONObject(editEx)
        val n = ex.getJSONArray("done").length()
        val key = "$editEx:$editI:${d.optLong("t")}"
        if (key != eFor) {
            eTimed = d.optInt("r") <= 0 && d.optDouble("sec", 0.0) > 0
            eW = d.optDouble("w"); eR = if (eTimed) d.optInt("sec") else d.optInt("r")
            eFor = key; delArmed = false; focusWeight = !eTimed
        }
        addClock(.05f)
        if (ambient) { place(tv(getString(R.string.edit_set, editI + 1), 16f, Color.WHITE), .5f, .42f, .8f); return }
        place(tv(getString(R.string.edit_set_label, editI + 1, n), 10f, C.VOLT, true).apply { letterSpacing = 0.12f }, .5f, .13f, .7f)
        place(tv(ex.getString("name").replace(Regex(" \\(.*\\)"), ""), 11f, C.DIM, false, 1), .5f, .2f, .64f)

        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER or Gravity.BOTTOM }
        wView = tv(fw(eW), 34f, Color.WHITE, true)
        rView = tv(eR.toString(), 34f, Color.WHITE, true)
        if (eTimed) {
            row.addView(rView); row.addView(tv(" s", 11f, C.DIM).apply { setPadding(0, 0, 0, 14) })
        } else {
            row.addView(wView); row.addView(tv(" " + uL(), 11f, C.DIM).apply { setPadding(0, 0, 0, 14) })
            row.addView(tv("  ×  ", 16f, C.DIM2).apply { setPadding(0, 0, 0, 10) }); row.addView(rView)
            wView.setOnClickListener { focusWeight = true; haptic(it); paintFocus() }
            rView.setOnClickListener { focusWeight = false; haptic(it); paintFocus() }
        }
        place(row, .5f, .3f, .9f)
        paintFocus()
        place(tv(getString(R.string.edit_hint), 8.5f, C.DIM2), .5f, .47f, .7f)

        // ‹ › : the other logged sets of this exercise
        if (editI > 0) place(circleBtn("‹", C.CARD, Color.WHITE, 16f) { editI--; eFor = ""; shownKey = ""; render() }, .2f, .55f, .13f, .13f)
        if (editI < n - 1) place(circleBtn("›", C.CARD, Color.WHITE, 16f) { editI++; eFor = ""; shownKey = ""; render() }, .8f, .55f, .13f, .13f)

        // ✓ save (↩ back while nothing changed) · ⌫ remove: tap twice
        val save = circleBtn("↩", C.CARD2, Color.WHITE, 24f) {
            val cur = editSet()
            if (cur != null && editChanged(cur)) {
                buzz(40)
                if (eTimed) Store.edit(editEx, editI, 0.0, 0, eR) else Store.edit(editEx, editI, eW, eR)
            }
            closeEdit()
        }
        editSave = save
        place(save, .5f, .78f, .25f, .25f)
        save.elevation = 8f
        val delHint = tv("", 9f, C.HR)
        place(delHint, .5f, .625f, .7f)
        place(circleBtn("⌫", C.CARD, Color.WHITE, 15f) {
            if (!delArmed) { delArmed = true; buzz(20); delHint.text = getString(R.string.edit_del_hint); return@circleBtn }
            buzz(120); Store.delSet(editEx, editI); closeEdit()
        }, .22f, .70f, .15f, .15f)
        place(circleBtn("✕", C.CARD, Color.WHITE, 15f) { closeEdit() }, .78f, .70f, .15f, .15f)
        paintEditSave()
    }

    // =================================================================== RATE (effort after a set)
    private var rateFor: Pair<Int, Int>? = null      // (exercise index, set index) waiting for a rating
    private var rateVal = 3                          // effort 1-5; saved as RPE rateVal + 5
    private lateinit var rateNum: TextView
    private lateinit var rateWord: TextView
    private lateinit var rateRing: EdgeRing

    /** The logged set being rated, or null if it is gone (undone, or the workout changed). */
    private fun rateTarget(): JSONObject? {
        val (e, i) = rateFor ?: return null
        return session()?.getJSONArray("exercises")?.optJSONObject(e)?.optJSONArray("done")?.optJSONObject(i)
    }

    private fun rateColor(v: Int) = when { v >= 4 -> C.HR; v >= 2 -> C.VOLT; else -> C.DIM }
    /** Same words as the phone's effort buttons, plus the reps-left hint. */
    private fun rateLabel(v: Int) = when (v) {
        5 -> getString(R.string.rate_max)
        4 -> getString(R.string.rate_very_hard)
        3 -> getString(R.string.rate_hard)
        2 -> getString(R.string.rate_moderate)
        else -> getString(R.string.rate_easy)
    }

    private fun paintRate() {
        rateNum.text = rateVal.toString(); rateNum.setTextColor(rateColor(rateVal))
        rateWord.text = rateLabel(rateVal)
        rateRing.color = rateColor(rateVal); rateRing.setProgress(rateVal / 5f, 120)
    }

    private fun buildRate() {
        content.removeAllViews()
        val d = rateTarget() ?: return
        val (e, i) = rateFor!!
        val ex = session()!!.getJSONArray("exercises").getJSONObject(e)
        rateRing = EdgeRing(this).apply { stroke = W * 0.04f; glow = false; track = C.CARD2 }
        content.addView(rateRing, FrameLayout.LayoutParams(-1, -1))
        rateRing.setProgress(rateVal / 5f, 0)
        place(tv(getString(R.string.rate_title), 10f, C.DIM, true).apply { letterSpacing = 0.2f }, .5f, .13f, .6f)
        val w = d.optDouble("w")
        place(tv((if (w > 0) fw(w) + " " + uL() + " × " else "") + d.optInt("r") + " · " +
            ex.getString("name").replace(Regex(" \\(.*\\)"), ""), 10f, C.DIM2, false, 1), .5f, .2f, .66f)
        rateNum = tv(rateVal.toString(), 54f, Color.WHITE, true)
        place(rateNum, .5f, .27f, .5f)
        rateWord = tv("", 11f, Color.WHITE)
        place(rateWord, .5f, .55f, .8f)
        place(circleBtn("−", C.CARD, Color.WHITE, 18f) { stepRate(-1) }, .2f, .42f, .15f, .15f)
        place(circleBtn("+", C.CARD, Color.WHITE, 18f) { stepRate(1) }, .8f, .42f, .15f, .15f)
        place(pill(getString(R.string.ok), C.VOLT, C.ON_ACCENT, 15f) {
            buzz(30); Store.rate(e, i, (rateVal + 5).toDouble()); rateFor = null; shownKey = ""; render()
        }, .5f, .74f, .34f, .14f)
        place(tv(getString(R.string.skip_lower), 10f, C.DIM2).apply { setPadding(0, 16, 0, 16); setOnClickListener { haptic(it); rateFor = null; shownKey = ""; render() } },
            .5f, .82f, .3f)
        paintRate()
    }

    private fun stepRate(dir: Int) {
        val v = (rateVal + dir).coerceIn(1, 5)
        if (v == rateVal) return
        rateVal = v
        if (screen == Screen.RATE && ::rateNum.isInitialized) { paintRate(); bumpView(rateNum, v.toString(), dir > 0) }
        window.decorView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
    }

    // =================================================================== REST
    private lateinit var restRing: EdgeRing
    private lateinit var restText: TextView
    private val restTick = object : Runnable {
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

    private fun buildRest() {
        content.removeAllViews()
        val ex = curEx() ?: return
        addClock(.08f)
        if (ambient) {
            val until = session()!!.getLong("rest_until")
            place(tv(getString(R.string.rest_until), 10f, C.DIM2), .5f, .3f, .8f)
            place(tv(SimpleDateFormat("HH:mm:ss", loc).format(Date(until)), 24f, Color.WHITE), .5f, .4f, .8f)
            place(tv(ex.getString("name"), 11f, C.DIM2, false, 2), .5f, .6f, .7f)
            return
        }
        restRing = EdgeRing(this).apply { stroke = W * 0.05f; track = C.VOLT_DIM }
        content.addView(restRing, FrameLayout.LayoutParams(-1, -1))
        syncDot()
        place(tv(getString(R.string.rest_title), 11f, C.DIM, true).apply { letterSpacing = 0.25f }, .5f, .2f, .6f)
        restText = tv("0:00", 46f, Color.WHITE, true)
        place(restText, .5f, .27f, .8f)
        val t = target(ex)
        place(tv(getString(R.string.rest_next, ex.getString("name").replace(Regex(" \\(.*\\)"), "")), 11f, C.DIM, false, 1), .5f, .52f, .66f)
        place(tv("${if (t.optDouble("w") > 0) fw(t.optDouble("w")) + " " + uL() + " × " else ""}${t.optInt("r")}", 15f, Color.WHITE, true), .5f, .60f, .7f)
        val fin = finishedJustNow(session()!!)
        if (fin != null) {
            // that was the last planned set: one more of it (takes the note's spot; the note is on the set screen)
            val name = session()!!.getJSONArray("exercises").getJSONObject(fin).getString("name").replace(Regex(" \\(.*\\)"), "")
            place(pill(getString(R.string.rest_add_set, name), C.CARD, Color.WHITE, 11f) { buzz(30); Store.addSet(fin) }, .5f, .685f, .56f, .1f)
        } else ex.optString("note", "").takeIf { it.isNotEmpty() }?.let { place(tv("✎ $it", 9.5f, C.VOLT, false, 1), .5f, .685f, .62f) }
        place(pill("+30", C.CARD2, Color.WHITE) { Store.restAdd(30) }, .33f, .80f, .24f, .13f)
        place(pill(getString(R.string.skip), C.VOLT, C.ON_ACCENT) { Store.restSkip() }, .67f, .80f, .24f, .13f)
        place(circleBtn("≡", C.CARD, Color.WHITE, 15f) { go(Screen.LIST) }, .5f, .925f, .13f, .13f)
        ui.removeCallbacks(restTick); restRing.postOnAnimation(restTick)
    }

    /** Exercise whose newest set (the latest in the workout) was its last planned one, else null. */
    private fun finishedJustNow(s: JSONObject): Int? {
        val exs = s.getJSONArray("exercises")
        var best = -1; var bestT = -1L
        for (i in 0 until exs.length()) {
            val e = exs.getJSONObject(i); if (e.optBoolean("cardio")) continue
            val d = e.getJSONArray("done"); if (d.length() == 0) continue
            val t = d.getJSONObject(d.length() - 1).optLong("t")
            if (t >= bestT) { bestT = t; best = i }
        }
        if (best < 0) return null
        val e = exs.getJSONObject(best)
        return if (e.getJSONArray("done").length() >= maxOf(e.optJSONArray("target")?.length() ?: 0, 1)) best else null
    }

    // =================================================================== LIST
    private fun buildList() {
        content.removeAllViews()
        val s = session() ?: return
        val exs = s.getJSONArray("exercises")
        val scroll = ScrollView(this).apply { isVerticalScrollBarEnabled = false; isFocusableInTouchMode = true }
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL; setPadding(W / 8, (W * 0.13f).toInt(), W / 8, (W * 0.22f).toInt()) }
        scroll.addView(col); content.addView(scroll, FrameLayout.LayoutParams(-1, -1))
        val mins = ((Store.now() - s.getLong("started")) / 60000).toInt()
        val sum = Store.summary(s)
        col.addView(tv(s.getString("routine"), 15f, Color.WHITE, true))
        col.addView(tv(getString(R.string.list_stats, mins, nfmt(vol(sum.optInt("volume"))), uL()), 10f, C.DIM))
        for (i in 0 until exs.length()) {
            val e = exs.getJSONObject(i); val n = e.getJSONArray("done").length(); val t = maxOf(e.optJSONArray("target")?.length() ?: 0, 1)
            val rowv = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding(18, 14, 18, 14)
                background = GradientDrawable().apply { cornerRadius = 40f; setColor(if (i == s.optInt("current")) C.CARD2 else C.CARD) }
                setOnClickListener { haptic(this); Store.select(i); go(Screen.EXERCISE) }
            }
            val mr = MiniRing(this).apply { progress = n.toFloat() / t }
            rowv.addView(mr, LinearLayout.LayoutParams((W * 0.08f).toInt(), (W * 0.08f).toInt()).apply { rightMargin = 14 })
            val txt = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            txt.addView(tv(e.getString("name"), 12f, if (n >= t) C.DIM else Color.WHITE, true).apply { gravity = Gravity.START })
            txt.addView(tv(getString(R.string.list_sets, n, t), 9.5f, C.DIM).apply { gravity = Gravity.START })
            rowv.addView(txt, LinearLayout.LayoutParams(0, -2, 1f))
            // − : drop a planned set not done yet (stays on the list) · + : one more set (a copy of the last one), then back to it
            if (!e.optBoolean("cardio")) {
                val canDrop = t > 1 && t > n
                val minus = circleBtn("−", C.CARD2, if (canDrop) Color.WHITE else C.DIM2, 16f) {
                    if (canDrop) { buzz(30); Store.dropSet(i); go(Screen.LIST) }
                }
                minus.contentDescription = getString(R.string.a11y_remove_set, e.getString("name"))
                minus.alpha = if (canDrop) 1f else 0.5f
                rowv.addView(minus, LinearLayout.LayoutParams((W * 0.12f).toInt(), (W * 0.12f).toInt()).apply { leftMargin = 6 })
                val plus = circleBtn("+", C.CARD2, Color.WHITE, 16f) { buzz(30); Store.addSet(i); go(Screen.EXERCISE) }
                plus.contentDescription = getString(R.string.a11y_add_set, e.getString("name"))
                rowv.addView(plus, LinearLayout.LayoutParams((W * 0.12f).toInt(), (W * 0.12f).toInt()).apply { leftMargin = 6 })
            }
            col.addView(rowv, LinearLayout.LayoutParams(-1, -2).apply { topMargin = 8 })
            if (i == s.optInt("current") && i > 0) scroll.post { scroll.scrollTo(0, maxOf(0, rowv.top - (W * 0.3f).toInt())) }
            rowv.alpha = 0f; rowv.animate().alpha(1f).setStartDelay(30L * i).setDuration(250).start()
        }
        col.addView(pill(getString(R.string.back), C.CARD2, Color.WHITE) { go(Screen.EXERCISE) }.apply { setPadding(0, 22, 0, 22) }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = 18 })
        col.addView(pill(getString(R.string.finish_workout), C.VOLT, C.ON_ACCENT) { go(Screen.CONFIRM) }.apply { setPadding(0, 22, 0, 22) }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = 8 })
        col.addView(tv(getString(R.string.hold_to_discard), 9.5f, C.DIM2).apply {
            setPadding(0, 22, 0, 0)
            setOnLongClickListener { buzz(200); Store.discard(); true }
        })
        scroll.requestFocus()
    }

    private fun buildConfirm() {
        content.removeAllViews()
        place(tv(getString(R.string.finish_save_q), 16f, Color.WHITE, true), .5f, .28f, .8f)
        val sum = Store.summary(session()!!)
        val setsTxt = resources.getQuantityString(R.plurals.sets, sum.optInt("sets"), sum.optInt("sets"))
        place(tv(getString(R.string.confirm_stats, setsTxt, nfmt(vol(sum.optInt("volume"))), uL()), 11f, C.DIM), .5f, .40f, .8f)
        place(circleBtn("✓", C.VOLT, C.ON_ACCENT, 24f) { buzz(120); screen = Screen.SUMMARY; Store.finish() }, .62f, .66f, .22f, .22f)
        place(circleBtn("✕", C.CARD2, Color.WHITE, 18f) { go(Screen.LIST) }, .36f, .66f, .18f, .18f)
    }

    // =================================================================== SUMMARY
    private fun buildSummary() {
        content.removeAllViews()
        val s = session() ?: return
        val sum = s.optJSONObject("summary") ?: Store.summary(s)
        // One scrolling column (bezel scrolls it): every block gets its own row, so nothing can overlap
        // however many stat lines there are.
        val scroll = ScrollView(this).apply { isVerticalScrollBarEnabled = false; isFocusableInTouchMode = true }
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL
            setPadding(W / 8, (W * 0.10f).toInt(), W / 8, (W * 0.22f).toInt())
        }
        scroll.addView(col)
        content.addView(scroll, FrameLayout.LayoutParams(-1, -1))
        fun gap(f: Float) = LinearLayout.LayoutParams(-2, -2).apply { topMargin = (W * f).toInt() }

        val check = circleBtn("✓", C.VOLT, C.ON_ACCENT, 20f) {}
        col.addView(check, LinearLayout.LayoutParams((W * 0.15f).toInt(), (W * 0.15f).toInt()))
        check.scaleX = 0f; check.scaleY = 0f
        check.animate().scaleX(1f).scaleY(1f).setDuration(600).setInterpolator(OvershootInterpolator(3f)).start()
        col.addView(tv(getString(R.string.summary_routine_done, s.getString("routine")), 14f, Color.WHITE, true, 2), gap(0.03f))

        val prs = sum.optJSONArray("prs")?.length() ?: 0
        val nSets = sum.optInt("sets")
        val lines = mutableListOf("${sum.optInt("minutes")}" to getString(R.string.unit_min), nfmt(vol(sum.optInt("volume"))) to uL(), "$nSets" to getString(if (nSets == 1) R.string.unit_set else R.string.unit_sets))
        var prLine = -1
        if (prs > 0) { prLine = lines.size; lines.add("$prs" to getString(if (prs == 1) R.string.unit_pr else R.string.unit_prs)) }
        if (!sum.isNull("hr_avg")) lines.add("${sum.optInt("hr_avg")}" to getString(R.string.summary_avg_bpm))
        lines.forEachIndexed { i, (v, u) ->
            val t = tv("", 14f, if (i == prLine) C.PR else Color.WHITE, true)
            col.addView(t, gap(if (i == 0) 0.03f else 0.005f))
            countUp(t, v, u, 250L + i * 120)
        }

        // Level in its own card: label above, XP bar below, clear of the stats.
        (Store.progress?.optJSONObject("overall") ?: Store.lifter)?.let { l ->
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL
                val p = (W * 0.04f).toInt(); setPadding(p * 2, p, p * 2, p + 2)
                background = GradientDrawable().apply { cornerRadius = 40f; setColor(C.CARD) }
            }
            card.addView(tv(getString(R.string.level_badge, l.optInt("lv"), l.optString("tier")), 11f, C.VOLT, true))
            card.addView(XpBar(this).apply { progress = l.optDouble("xp", 0.0).toFloat() },
                LinearLayout.LayoutParams(-1, (W * 0.022f).toInt()).apply { topMargin = (W * 0.025f).toInt() })
            col.addView(card, LinearLayout.LayoutParams((W * 0.62f).toInt(), -2).apply { topMargin = (W * 0.05f).toInt() })
        }

        // Muscle heatmap: worked muscles in red, deeper red = more sets.
        val worked = Muscles.setsFor(s, Store.plan)
        if (worked.isNotEmpty()) {
            col.addView(tv(getString(R.string.muscles_worked), 9f, C.DIM, true).apply { letterSpacing = 0.15f }, gap(0.07f))
            val mw = (W * 0.74f).toInt()
            col.addView(BodyMapView(this).apply { sets = worked },
                LinearLayout.LayoutParams(mw, (mw * 420f / 400f).toInt()).apply { topMargin = (W * 0.02f).toInt() })
            val top = worked.entries.sortedByDescending { it.value }.take(4).joinToString(" · ") { (m, n) ->
                muscleName(m) + " " + fmt(Math.round(n * 2) / 2.0)
            }
            col.addView(tv(top, 9f, C.DIM, false, 3), gap(0.015f))
        }

        col.addView(pill(getString(R.string.done), C.CARD2, Color.WHITE) { Store.close() }.apply { setPadding(0, 22, 0, 22) },
            LinearLayout.LayoutParams((W * 0.4f).toInt(), -2).apply { topMargin = (W * 0.06f).toInt() })
        scroll.requestFocus()
        if (prs > 0) burst.postDelayed({ burst.fire() }, 500)
        maybeRefreshProgress(s)
    }

    /** Rescore once the finish op has been saved; the server writes the CSV before replying. */
    private fun maybeRefreshProgress(s: JSONObject) {
        val id = s.optString("id")
        if (Store.sync != Store.Sync.OK || progressForSession == id) return
        progressForSession = id
        Store.refreshProgress { ok ->
            if (!ok) progressForSession = ""
            else { shownKey = ""; render(); checkLevelUp() }
        }
    }

    /** Same rule as the phone's localStorage gymLv: celebrate only the first sight of a new level. */
    private fun checkLevelUp() {
        val s = Store.session ?: return
        val l = Store.progress?.optJSONObject("overall") ?: return
        val lv = l.optInt("lv")
        val prev = Store.lastLv
        Store.lastLv = lv
        if (prev > 0 && lv > prev && levelUpShownFor != s.optString("id") && !ambient) {
            levelUpShownFor = s.optString("id")
            showLevelUp(prev, lv, l)
        }
    }

    private fun showLevelUp(a: Int, b: Int, l: JSONObject) {
        val unlocks = intArrayOf(R.string.unlock_wristbands, R.string.unlock_headband, R.string.unlock_lifting_belt, R.string.unlock_gold_belt_aura)
        val oldTier = ((a - 1) / 10).coerceIn(0, 4)
        val newTier = ((b - 1) / 10).coerceIn(0, 4)
        val overlay = FrameLayout(this).apply {
            setBackgroundColor(C.withAlpha(C.BG, 0xEE))
            isClickable = true
            alpha = 0f
            animate().alpha(1f).setDuration(260).start()
        }
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER }
        val fig = LifterView(this).apply { score = l.optDouble("score", 0.0).toFloat() }
        col.addView(fig, LinearLayout.LayoutParams((W * 0.42f).toInt(), (W * 0.525f).toInt()))
        col.addView(tv(getString(R.string.level_up), 10f, C.VOLT, true).apply { letterSpacing = 0.25f })
        col.addView(tv(getString(R.string.level_from_to, a, b), 17f, Color.WHITE, true))
        col.addView(tv(l.optString("tier"), 11f, C.DIM, true))
        if (newTier > oldTier && newTier >= 1) {
            val what = if (Store.avatar.isNotEmpty()) getString(R.string.new_look) else getString(R.string.unlocked, getString(unlocks[newTier - 1]))
            col.addView(tv(what, 9f, C.PR, true))
        }
        overlay.addView(col, FrameLayout.LayoutParams(-2, -2).apply { gravity = Gravity.CENTER })
        // between content and Burst, so a Store redraw can't dismiss it and confetti stays on top
        root.addView(overlay, 1, FrameLayout.LayoutParams(-1, -1))
        fig.post { fig.animateTo(l.optDouble("score", 0.0).toFloat(), 700); fig.flex() }
        getSystemService(Vibrator::class.java)?.vibrate(
            VibrationEffect.createWaveform(longArrayOf(0, 60, 60, 60, 60, 160), -1))
        burst.post { burst.fire() }
        val dismiss = Runnable {
            if (overlay.parent != null) overlay.animate().alpha(0f).setDuration(220).withEndAction { content.removeView(overlay) }.start()
        }
        overlay.setOnClickListener { ui.removeCallbacks(dismiss); dismiss.run() }
        ui.postDelayed(dismiss, 4200)
    }

    private fun muscleName(id: String): String = when (id) {
        "abs" -> getString(R.string.muscle_abs)
        "adductors" -> getString(R.string.muscle_adductors)
        "biceps" -> getString(R.string.muscle_biceps)
        "calves" -> getString(R.string.muscle_calves)
        "chest" -> getString(R.string.muscle_chest)
        "forearms" -> getString(R.string.muscle_forearms)
        "front_delts" -> getString(R.string.muscle_front_delts)
        "glutes" -> getString(R.string.muscle_glutes)
        "hamstrings" -> getString(R.string.muscle_hamstrings)
        "lats" -> getString(R.string.muscle_lats)
        "lower_back" -> getString(R.string.muscle_lower_back)
        "obliques" -> getString(R.string.muscle_obliques)
        "quads" -> getString(R.string.muscle_quads)
        "rear_delts" -> getString(R.string.muscle_rear_delts)
        "side_delts" -> getString(R.string.muscle_side_delts)
        "traps" -> getString(R.string.muscle_traps)
        "triceps" -> getString(R.string.muscle_triceps)
        "upper_back" -> getString(R.string.muscle_upper_back)
        else -> id.replace('_', ' ').replaceFirstChar { c -> c.uppercaseChar() }
    }

    private fun countUp(t: TextView, v: String, unit: String, delay: Long) {
        val target = v.replace(",", "").toIntOrNull() ?: 0
        ValueAnimator.ofInt(0, target).apply {
            duration = 900; startDelay = delay; interpolator = DecelerateInterpolator(2f)
            addUpdateListener { t.text = String.format(loc, "%,d %s", it.animatedValue as Int, unit) }
            start()
        }
        t.text = "0 $unit"
    }

    // =================================================================== bezel
    /** One bezel click on a weight. Slow turns move one step (0.5 kg); a fast spin (ticks < 70 ms apart, 3+ in a
     *  row) jumps 2.5 kg and lands on a 2.5 multiple, so big changes don't take 80 clicks. */
    private fun stepWeight(w: Double, dir: Int, ex: JSONObject): Double {
        val now = SystemClock.uptimeMillis()
        fastTicks = if (now - lastTick < 70) fastTicks + 1 else 0
        lastTick = now
        val step = ex.optDouble("step", 0.5).let { if (it <= 0) 0.5 else it }
        return if (isLb) {
            // lb: 2.5 lb a click (10 lb on a fast spin) on the lb grid; an off-grid weight snaps first
            val g = if (fastTicks >= 3) 10.0 else 2.5
            val n = w / LB / g
            val k = if (Math.abs(n - Math.round(n)) < 1e-6) Math.round(n) + dir.toDouble() else if (dir > 0) ceil(n) else floor(n)
            maxOf(0.0, Math.round(k * g * LB * 100) / 100.0)
        } else if (fastTicks >= 3 && step < 2.5) {
            val snapped = if (dir > 0) floor(w / 2.5 + 1e-9) * 2.5 + 2.5 else ceil(w / 2.5 - 1e-9) * 2.5 - 2.5
            maxOf(0.0, snapped)
        } else maxOf(0.0, ((w + dir * step) * 100).roundToInt() / 100.0)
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
