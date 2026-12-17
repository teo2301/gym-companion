package io.github.teo2301.gymcompanion.wear

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Base64
import com.google.android.gms.wearable.DataClient
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * The live workout, shared with the paired phone over the Wear OS Data Layer (no server, no internet).
 * Protocol: see WATCH_LINK_SPEC.md in the Sollevo repo.
 *
 *   watch -> phone  /gym/op/<id>   one queued action (JSON in the "json" field), deleted once acknowledged
 *   phone -> watch  /gym/live      {version, session, summary, server_time}
 *   phone -> watch  /gym/plan      {routines, suggested, week, lifter, generated, progress{overall, weeks}}
 *   phone -> watch  /gym/ack/<id>  "the phone applied op <id>"
 *   phone -> watch  /gym/avatar    {key, size, imgs[5]}: the character's level 1-5 pictures (base64 webp), drawn by
 *                                  the phone with the chosen body, hairstyle and skin tone
 *
 * Offline-first: every action is applied to the local copy straight away (same rules as the web app's
 * GymCore.applyOp), saved, and queued as a Data Layer item. The system delivers queued items whenever the
 * phone is reachable. While anything is still unacknowledged the local copy wins; once the queue is empty
 * the phone's copy is adopted (it is the authority).
 */
object Store {
    const val PREFS = "gym"
    private const val LANG_KEY = "lang"
    private val ui = Handler(Looper.getMainLooper())
    private lateinit var app: Context
    private val prefs by lazy { app.getSharedPreferences(PREFS, 0) }
    private val data: DataClient by lazy { Wearable.getDataClient(app) }

    var session: JSONObject? = null; private set
    var plan: JSONObject? = null; private set
    var lifter: JSONObject? = null; private set     // overall score/level/tier (also inside plan)
    var progress: JSONObject? = null; private set   // {overall, weeks}, refreshed by the phone after a workout
    var version = -1; private set
    /** The phone's character, one picture per level (index 0 = level 1); empty until the phone sends them. */
    var avatar: List<Bitmap> = emptyList(); private set
    private var avatarKey = ""
    var avatarVersion = 0; private set
    var clockSkew = 0L; private set          // always 0: both devices follow network time
    /** The phone's UI language ('en' or 'it'), published in its plan/live JSON; missing means English. */
    var lang = "en"; private set
    var sync = Sync.UNKNOWN; private set
    enum class Sync { UNKNOWN, OK, PENDING, OFFLINE }

    private var queue = JSONArray()
    private val listeners = mutableListOf<() -> Unit>()
    @Volatile private var phoneNear = true
    @Volatile private var liveSeen = false

    fun init(ctx: Context) {
        if (::app.isInitialized) return
        app = ctx.applicationContext
        session = prefs.getString("session", null)?.let { JSONObject(it) }
        plan = prefs.getString("plan", null)?.let { JSONObject(it) }
        C.apply(plan?.optJSONObject("theme"))
        lifter = prefs.getString("lifter", null)?.let { JSONObject(it) }
        progress = prefs.getString("progress", null)?.let { JSONObject(it) }
        prefs.getString("avatar", null)?.let { try { adoptAvatar(JSONObject(it), save = false) } catch (e: Exception) { } }
        queue = JSONArray(prefs.getString("queue", "[]"))
        version = prefs.getInt("version", -1)
        liveSeen = prefs.getBoolean("live_seen", false)
        lang = Lang.normalize(prefs.getString(LANG_KEY, "en"))
        recomputeSync()
    }

    /** Last level the watch celebrated/seen; mirrors the phone's localStorage gymLv. */
    var lastLv: Int
        get() = prefs.getInt("last_lv", 0)
        set(v) { prefs.edit().putInt("last_lv", v).apply() }

    fun listen(l: () -> Unit) { listeners.add(l) }
    fun unlisten(l: () -> Unit) { listeners.remove(l) }
    private var tileKey = ""
    private fun changed() {
        listeners.toList().forEach { it() }
        // redraw the watch tile when something it shows changes (routine, current exercise, plan)
        val s = session
        val k = "${s?.optString("id")}|${s?.optBoolean("finished")}|${s?.optInt("current")}|${plan?.optLong("generated")}|$lang"
        if (k != tileKey && ::app.isInitialized) { tileKey = k; GymTile.update(app) }
    }
    fun now() = System.currentTimeMillis() + clockSkew

    /**
     * Synchronous on purpose: the queue is the only record of a set until the phone acknowledges it, so a
     * crash or a dead battery right after the tap must not lose it. The payload is a few KB.
     */
    private fun persist() {
        prefs.edit().putString("session", session?.toString()).putString("queue", queue.toString())
            .putInt("version", version).putBoolean("live_seen", liveSeen).putString(LANG_KEY, lang).commit()
    }

    private fun applyLang(code: String) {
        val n = Lang.normalize(code)
        if (n != lang) {
            lang = n
            prefs.edit().putString(LANG_KEY, n).apply()
        }
    }

    private fun recomputeSync() {
        val pending = synchronized(this) { queue.length() } > 0
        sync = when {
            pending && !phoneNear -> Sync.OFFLINE
            pending -> Sync.PENDING
            liveSeen || plan != null -> Sync.OK
            else -> Sync.UNKNOWN
        }
    }

    // ------------------------------------------------------------------ actions
    fun act(op: JSONObject) = act(op, null)

    /** [op] is applied and saved locally (display data); [wire] is the copy queued and sent to the phone. */
    private fun act(op: JSONObject, wire: JSONObject?) {
        op.put("id", UUID.randomUUID().toString()).put("t", now())
        val send = wire ?: op
        send.put("id", op.getString("id")).put("t", op.getLong("t"))
        applyLocal(op)
        synchronized(this) {
            // one heart-rate reading is enough while the phone is away: drop older unsent ones
            if (op.getString("op") == "hr") {
                val keep = JSONArray()
                for (k in 0 until queue.length()) {
                    val q = queue.getJSONObject(k)
                    if (q.getString("op") == "hr") deleteItem("/gym/op/" + q.getString("id")) else keep.put(q)
                }
                queue = keep
            }
            queue.put(send)
        }
        recomputeSync(); persist(); changed()
        putOp(send)
        checkPhone()
    }

    /**
     * A routine from the phone's plan carries translated display names/whys plus the English originals
     * ("name_en"/"why_en"). The watch shows the translated copy locally, while the queued start op sends the
     * English names back so the phone stores the session in English like any other workout.
     */
    fun start(routine: JSONObject) {
        val localExs = JSONArray(routine.getJSONArray("exercises").toString())
        val wireExs = JSONArray()
        for (i in 0 until localExs.length()) {
            val loc = localExs.getJSONObject(i)
            val wire = JSONObject(loc.toString())
            if (wire.has("name_en")) wire.put("name", wire.getString("name_en"))
            wire.remove("name_en")
            if (wire.has("why_en")) wire.put("why", wire.getString("why_en"))
            wire.remove("why_en")
            wireExs.put(wire)
            loc.remove("name_en"); loc.remove("why_en")
        }
        val base = { exs: JSONArray -> JSONObject().put("op", "start").put("routine", routine.getString("name"))
            .put("exercises", exs).put("last_volume", routine.optInt("last_volume")) }
        act(base(localExs), base(wireExs))
    }
    fun log(ex: Int, w: Double, r: Int) = act(JSONObject().put("op", "log").put("ex", ex).put("w", w).put("r", r))
    fun undo(ex: Int) = act(JSONObject().put("op", "undo").put("ex", ex))
    fun select(ex: Int) = act(JSONObject().put("op", "select").put("ex", ex))
    /** One more set than planned on exercise [ex] (a copy of the last one done); it becomes current. */
    fun addSet(ex: Int) = act(JSONObject().put("op", "add_set").put("ex", ex))
    /** Take back a planned set of exercise [ex] that is not done yet (never below one). */
    fun dropSet(ex: Int) = act(JSONObject().put("op", "drop_set").put("ex", ex))
    /** Fix logged set [i] of exercise [ex]: weight × reps, or seconds for a timed hold ([sec] > 0). */
    fun edit(ex: Int, i: Int, w: Double, r: Int, sec: Int = 0) = act(JSONObject().put("op", "edit").put("ex", ex).put("i", i).apply {
        if (sec > 0) put("sec", sec) else put("w", w).put("r", r)
    })
    /** Remove logged set [i] of exercise [ex] (any one, not only the last). */
    fun delSet(ex: Int, i: Int) = act(JSONObject().put("op", "del_set").put("ex", ex).put("i", i))
    fun restAdd(secs: Int) = act(JSONObject().put("op", "rest_add").put("secs", secs))
    fun restSkip() = act(JSONObject().put("op", "rest_skip"))
    fun finish() = act(JSONObject().put("op", "finish"))
    fun close() = act(JSONObject().put("op", "close"))
    fun discard() = act(JSONObject().put("op", "discard"))
    /** How hard set [i] of exercise [ex] felt (RPE 1-10). The phone adds the coach tip when it applies it. */
    fun rate(ex: Int, i: Int, rpe: Double) = act(JSONObject().put("op", "rate").put("ex", ex).put("i", i).put("rpe", rpe))
    fun warm(ex: Int, i: Int) = act(JSONObject().put("op", "warm").put("ex", ex).put("i", i))
    fun heartRate(bpm: Int) = act(JSONObject().put("op", "hr").put("bpm", bpm))
    /** Log a sprint/cardio interval from the watch: [fields] carries sec, mode, sk and the sk-specific fields. */
    fun clog(ex: Int, fields: JSONObject) = act(JSONObject(fields.toString()).put("op", "clog").put("ex", ex))

    // ------------------------------------------------------------------ local copy of the server rules
    private fun e1rm(w: Double, r: Int) = if (w <= 0 || r <= 0) 0.0 else w * (1 + r / 30.0)

    private fun markPr(ex: JSONObject, w: Double, r: Int): String? {
        val best = ex.optJSONObject("best") ?: JSONObject()
        val done = ex.optJSONArray("done") ?: JSONArray()
        var bestE = best.optDouble("e1rm", 0.0); var bestW = best.optDouble("max_w", 0.0)
        for (i in 0 until done.length()) {
            val d = done.getJSONObject(i)
            bestE = maxOf(bestE, e1rm(d.optDouble("w"), d.optInt("r"))); bestW = maxOf(bestW, d.optDouble("w"))
        }
        if (w > 0 && best.optDouble("e1rm", 0.0) > 0 && e1rm(w, r) > bestE) return "e1rm"
        if (w > 0 && best.optDouble("max_w", 0.0) > 0 && w > bestW) return "weight"
        return null
    }

    private fun targets(ex: JSONObject) = ex.optJSONArray("target")?.length() ?: 0

    /** [ex] as it was before set [k]: its bests and only the sets logged before it (for the PR check). */
    private fun prior(ex: JSONObject, k: Int): JSONObject {
        val dn = ex.getJSONArray("done"); val before = JSONArray()
        for (j in 0 until k) before.put(dn.getJSONObject(j))
        return JSONObject().put("best", ex.optJSONObject("best") ?: JSONObject()).put("done", before)
    }

    private fun applyLocal(op: JSONObject) {
        val kind = op.getString("op"); val t = op.getLong("t")
        val s = session
        if (kind == "start") {
            if (s != null && !s.optBoolean("finished")) return
            val exs = JSONArray()
            val src = op.getJSONArray("exercises")
            for (i in 0 until src.length()) exs.put(JSONObject(src.getJSONObject(i).toString()).put("done", JSONArray()))
            session = JSONObject().put("id", op.getString("id")).put("routine", op.getString("routine"))
                .put("started", t).put("exercises", exs).put("current", 0).put("rest_until", JSONObject.NULL)
                .put("rest_total", 0).put("hr_log", JSONArray()).put("finished", false)
                .put("last_volume", op.optInt("last_volume"))
            return
        }
        if (kind == "close") { if (s != null && s.optBoolean("finished")) session = null; return }
        if (s == null || s.optBoolean("finished")) return
        val exs = s.getJSONArray("exercises")
        val i = op.optInt("ex", s.optInt("current"))
        val ex = if (i in 0 until exs.length()) exs.getJSONObject(i) else null
        when (kind) {
            "log" -> if (ex != null) {
                val w = op.getDouble("w"); val r = op.getInt("r")
                val pr = markPr(ex, w, r)
                ex.getJSONArray("done").put(JSONObject().put("w", w).put("r", r).put("t", t).put("pr", pr ?: JSONObject.NULL))
                ex.remove("tip")                      // the phone's coach tip was about this set (as gym_api / gymcore)
                s.put("current", i)
                val secs = ex.optInt("rest", 90)
                s.put("rest_until", t + secs * 1000L).put("rest_total", secs)
                if (ex.getJSONArray("done").length() >= targets(ex)) {
                    val order = (i + 1 until exs.length()) + (0 until i)
                    order.firstOrNull { exs.getJSONObject(it).getJSONArray("done").length() < targets(exs.getJSONObject(it)) }
                        ?.let { s.put("current", it) }
                }
            }
            "undo" -> if (ex != null) {
                val d = ex.getJSONArray("done")
                if (d.length() > 0) d.remove(d.length() - 1)
                s.put("current", i).put("rest_until", JSONObject.NULL)
            }
            "select" -> if (ex != null) s.put("current", i)
            "add_set" -> if (ex != null && !ex.optBoolean("cardio")) {     // as gymcore.applyOp / gym_api._apply
                val tg = ex.optJSONArray("target") ?: JSONArray()
                val dn = ex.getJSONArray("done")
                if (maxOf(tg.length(), dn.length()) < 20) {
                    val base = if (dn.length() > 0 && dn.length() >= tg.length()) dn.optJSONObject(dn.length() - 1) else tg.optJSONObject(tg.length() - 1)
                    fun copy() = (if (base != null) JSONObject().put("w", base.optDouble("w", 0.0)).put("r", base.optInt("r"))
                                  else JSONObject().put("w", 0.0).put("r", 10))
                        .also { if (base != null && base.optDouble("sec", 0.0) > 0) it.put("sec", base.opt("sec")) }
                    while (tg.length() < dn.length()) tg.put(copy())
                    tg.put(copy()); ex.put("target", tg); s.put("current", i)
                }
            }
            "edit" -> if (ex != null) {                                    // as gymcore.applyOp 'edit'
                val dn = ex.getJSONArray("done"); val k = op.optInt("i", -1)
                if (k in 0 until dn.length()) {
                    val d = dn.getJSONObject(k)
                    if (op.has("sec")) d.put("w", 0.0).put("r", 0).put("sec", op.getInt("sec").coerceIn(1, 600))
                    else d.put("w", op.optDouble("w", d.optDouble("w"))).put("r", op.optInt("r", d.optInt("r")))
                    d.put("pr", markPr(prior(ex, k), d.optDouble("w"), d.optInt("r")) ?: JSONObject.NULL)
                }
            }
            "del_set" -> if (ex != null) {                                 // as gymcore.applyOp 'del_set'
                val dn = ex.getJSONArray("done"); val k = op.optInt("i", -1)
                if (k in 0 until dn.length()) {
                    dn.remove(k)
                    if (!ex.optBoolean("cardio")) for (j in k until dn.length()) {
                        val d = dn.getJSONObject(j)
                        if (!(d.optInt("r") <= 0 && d.optDouble("sec", 0.0) > 0))
                            d.put("pr", markPr(prior(ex, j), d.optDouble("w"), d.optInt("r")) ?: JSONObject.NULL)
                    }
                }
            }
            "drop_set" -> if (ex != null) {
                val tg = ex.optJSONArray("target") ?: JSONArray()
                val n = ex.getJSONArray("done").length()
                if (tg.length() > 1 && tg.length() > n) {
                    tg.remove(tg.length() - 1)
                    if (s.optInt("current") == i && n >= tg.length()) {      // that completed it: move on, as after a log
                        ((i + 1 until exs.length()) + (0 until i))
                            .firstOrNull { exs.getJSONObject(it).getJSONArray("done").length() < targets(exs.getJSONObject(it)) }
                            ?.let { s.put("current", it) }
                    }
                }
            }
            "rate" -> if (ex != null) {
                val d = ex.getJSONArray("done").optJSONObject(op.getInt("i"))
                d?.put("rpe", (Math.round(op.getDouble("rpe").coerceIn(1.0, 10.0) * 2) / 2.0))
            }
            "warm" -> if (ex != null) {
                val k = op.getInt("i")
                val wd = ex.optJSONArray("warm_done") ?: JSONArray().also { ex.put("warm_done", it) }
                val at = (0 until wd.length()).firstOrNull { wd.getInt(it) == k }
                if (at != null) wd.remove(at)
                else if (k in 0 until (ex.optJSONArray("warmup")?.length() ?: 0)) {
                    wd.put(k); s.put("rest_until", t + 60_000L).put("rest_total", 60)
                }
            }
            "rest_add" -> if (!s.isNull("rest_until")) {
                s.put("rest_until", s.getLong("rest_until") + op.getInt("secs") * 1000L)
                s.put("rest_total", s.optInt("rest_total") + op.getInt("secs"))
            }
            "rest_skip" -> s.put("rest_until", JSONObject.NULL)
            "hr" -> { s.put("hr", JSONObject().put("bpm", op.getInt("bpm")).put("t", t)); s.getJSONArray("hr_log").put(op.getInt("bpm")) }
            "clog" -> if (ex != null) {                     // a sprint / cardio entry, as gymcore.cardioEntry
                val e = JSONObject().put("w", 0).put("r", 0).put("t", t).put("pr", JSONObject.NULL)
                    .put("sec", op.optDouble("sec", 0.0)).put("km", op.optDouble("km", 0.0))
                    .put("kmh", op.optDouble("kmh", 0.0)).put("inc", op.optDouble("inc", 0.0))
                    .put("kcal", Math.round(op.optDouble("kcal", 0.0))).put("mode", op.optString("mode", "sprint"))
                if (op.has("sk")) e.put("sk", op.getString("sk"))
                for (k in listOf("on", "off", "rounds", "rd", "m")) if (op.has(k)) e.put(k, op.getInt(k))
                ex.getJSONArray("done").put(e)
                s.put("current", i).put("rest_until", JSONObject.NULL)
            }
            "finish" -> { s.put("ended", t).put("finished", true).put("rest_until", JSONObject.NULL); s.put("summary", summary(s)) }
            "discard" -> session = null
        }
    }

    fun summary(s: JSONObject): JSONObject {
        val exs = s.getJSONArray("exercises")
        var sets = 0; var vol = 0.0; val prs = JSONArray(); var exDone = 0
        for (i in 0 until exs.length()) {
            val e = exs.getJSONObject(i); val d = e.getJSONArray("done")
            if (d.length() > 0) exDone++
            for (k in 0 until d.length()) {
                val x = d.getJSONObject(k); sets++; vol += x.optDouble("w") * x.optInt("r")
                if (!x.isNull("pr")) prs.put(JSONObject().put("ex", e.getString("name")).put("w", x.optDouble("w")).put("r", x.optInt("r")).put("kind", x.optString("pr")))
            }
        }
        val hr = s.optJSONArray("hr_log") ?: JSONArray()
        var sum = 0; var mx = 0
        for (k in 0 until hr.length()) { sum += hr.getInt(k); mx = maxOf(mx, hr.getInt(k)) }
        val end = if (s.has("ended")) s.getLong("ended") else now()
        return JSONObject().put("minutes", ((end - s.getLong("started")) / 60000.0).toInt()).put("sets", sets)
            .put("volume", vol.toInt()).put("prs", prs).put("exercises_done", exDone)
            .put("last_volume", s.opt("last_volume")).put("hr_avg", if (hr.length() > 0) sum / hr.length() else JSONObject.NULL)
            .put("hr_max", if (hr.length() > 0) mx else JSONObject.NULL)
    }

    // ------------------------------------------------------------------ Data Layer transport
    private fun uri(path: String): Uri = Uri.Builder().scheme("wear").path(path).build()

    private fun deleteItem(path: String) { try { data.deleteDataItems(uri(path)) } catch (e: Exception) { } }

    private fun putOp(op: JSONObject) {
        try {
            val req = PutDataMapRequest.create("/gym/op/" + op.getString("id"))
            req.dataMap.putString("json", op.toString())
            data.putDataItem(req.asPutDataRequest().setUrgent())
        } catch (e: Exception) { /* stays queued; re-sent on the next start */ }
    }

    /** Re-send everything still queued (the system ignores items that are already delivered). */
    private fun flush() {
        val pending = synchronized(this) { JSONArray(queue.toString()) }
        for (k in 0 until pending.length()) putOp(pending.getJSONObject(k))
    }

    private fun checkPhone() {
        try {
            Wearable.getNodeClient(app).connectedNodes.addOnSuccessListener { nodes ->
                val near = nodes.isNotEmpty()
                ui.post { if (near != phoneNear) { phoneNear = near; recomputeSync(); changed() } }
            }
        } catch (e: Exception) { }
    }

    /** Read every item the phone has published (they persist) and apply them. */
    private fun readAll(done: (Boolean) -> Unit = {}) {
        try {
            data.getDataItems(uri("/gym/"), DataClient.FILTER_PREFIX).addOnSuccessListener { buf ->
                val items = ArrayList<Pair<String, String>>()
                try {
                    for (item in buf) {
                        val path = item.uri.path ?: continue
                        val json = try { DataMapItem.fromDataItem(item).dataMap.getString("json") } catch (e: Exception) { null }
                        if (json != null) items.add(path to json)
                    }
                } finally { buf.release() }
                ui.post {
                    // live last: it is adopted only when the acks above emptied the queue
                    items.sortedBy { if (it.first == "/gym/live") 2 else if (it.first.startsWith("/gym/ack/")) 1 else 0 }
                        .forEach { onItem(it.first, it.second, quiet = true) }
                    recomputeSync(); changed()
                    done(plan != null)
                }
            }.addOnFailureListener { ui.post { done(plan != null) } }
        } catch (e: Exception) { done(plan != null) }
    }

    /** Called by PhoneListener (items changing while we run) and readAll (items already there). */
    fun onItem(path: String, json: String, quiet: Boolean = false) {
        val o = try { JSONObject(json) } catch (e: Exception) { return }
        when {
            path == "/gym/plan" -> adoptPlan(o)
            path == "/gym/live" -> adoptLive(o)
            path == "/gym/avatar" -> adoptAvatar(o)
            path.startsWith("/gym/ack/") -> ack(path.removePrefix("/gym/ack/"))
        }
        if (!quiet) { recomputeSync(); changed() }
    }

    private fun adoptPlan(p: JSONObject) {
        // an older generated stamp is a stale item, not a new plan (it would show LV 1 / Untrained)
        val gen = p.optLong("generated", 0L)
        if (gen > 0L && plan != null && gen < plan!!.optLong("generated", 0L)) return
        applyLang(p.optString("lang", ""))
        p.optJSONObject("progress")?.let { progress = it; prefs.edit().putString("progress", it.toString()).apply() }
        p.remove("progress")
        plan = p
        C.apply(p.optJSONObject("theme"))
        p.optJSONObject("lifter")?.let { lifter = it }
        progress?.optJSONObject("overall")?.let { lifter = it }
        prefs.edit().putString("plan", p.toString()).putString("lifter", lifter?.toString()).apply()
    }

    private fun adoptAvatar(a: JSONObject, save: Boolean = true) {
        val key = a.optString("key")
        if (key.isNotEmpty() && key == avatarKey) return
        val imgs = a.optJSONArray("imgs") ?: return
        val out = ArrayList<Bitmap>()
        for (i in 0 until imgs.length()) {
            val b = try { Base64.decode(imgs.getString(i), Base64.DEFAULT) } catch (e: Exception) { return }
            out.add(BitmapFactory.decodeByteArray(b, 0, b.size) ?: return)
        }
        if (out.size != 5) return
        avatar = out; avatarKey = key; avatarVersion++
        if (save) prefs.edit().putString("avatar", a.toString()).apply()
    }

    /** The phone applied this op: forget it, and tidy up its items. */
    private fun ack(id: String) {
        var removed = false
        synchronized(this) {
            val keep = JSONArray()
            for (k in 0 until queue.length()) { val q = queue.getJSONObject(k); if (q.getString("id") == id) removed = true else keep.put(q) }
            queue = keep
        }
        if (!removed) return
        deleteItem("/gym/op/$id")
        persist()
        if (synchronized(this) { queue.length() } == 0) readLiveOnly()
    }

    private fun readLiveOnly() {
        try {
            data.getDataItems(uri("/gym/live")).addOnSuccessListener { buf ->
                var json: String? = null
                try { for (item in buf) json = try { DataMapItem.fromDataItem(item).dataMap.getString("json") } catch (e: Exception) { json } } finally { buf.release() }
                json?.let { j -> ui.post { try { adoptLive(JSONObject(j)); recomputeSync(); changed() } catch (e: Exception) { } } }
            }
        } catch (e: Exception) { }
    }

    /** Adopt the phone's state, unless local actions are still waiting to be acknowledged. */
    private fun adoptLive(st: JSONObject) {
        liveSeen = true
        applyLang(st.optString("lang", ""))
        if (synchronized(this) { queue.length() } > 0) return
        val v = st.optInt("version", -1)
        val next = if (st.isNull("session")) null else st.optJSONObject("session")
        // The Data Layer keeps the last item, and a background page can read it before the phone has
        // published this workout. Never let an older item (or a same-version "no workout") clear a live
        // session: that was the watch dropping back to Home mid-workout. Only a NEWER null can clear it.
        if (v >= 0 && v < version) return
        if (next == null && session != null && !session!!.optBoolean("finished") && v <= version) return
        if (v == version && (session != null) == (next != null)) return
        version = v
        session = next
        persist()
    }

    /** Re-read the phone's published plan. done(true) if a plan is available. */
    fun refreshPlan(done: (Boolean) -> Unit = {}) { checkPhone(); readAll(done) }

    /** The phone republishes progress after a workout; just re-read it. */
    fun refreshProgress(done: (Boolean) -> Unit = {}) = readAll { done(progress != null) }

    /** Actions still waiting for the phone to acknowledge them. */
    fun pending(): Int = synchronized(this) { queue.length() }

    /** True when the phone is on the network (so pending work means "phone app not running"). */
    fun phoneReachable(): Boolean = phoneNear

    /** Push the queue again, nudge the phone and re-read its state (the "N waiting" chip). */
    fun resend() { flush(); nudge(); checkPhone(); readAll(); changed() }

    /**
     * Ask the phone to re-read every action still waiting and apply them. Re-putting an unchanged data item
     * does not wake the phone again, so when its background sync was killed (or failed) the queue would sit
     * there until the phone app is opened. A message always wakes the phone's listener; replays are harmless
     * because the phone ignores op ids it has already applied. Only goes out while something is pending.
     */
    fun nudge() {
        if (!::app.isInitialized || pending() == 0) return
        try {
            Wearable.getNodeClient(app).connectedNodes.addOnSuccessListener { nodes ->
                val near = nodes.isNotEmpty()
                ui.post { if (near != phoneNear) { phoneNear = near; recomputeSync(); changed() } }
                for (n in nodes) Wearable.getMessageClient(app).sendMessage(n.id, "/gym/nudge", ByteArray(0))
            }
        } catch (e: Exception) { }
    }

    /** Called when a screen or the workout service starts: resend the queue and pick up what the phone sent. */
    fun startLoop() { flush(); nudge(); checkPhone(); readAll() }
    fun stopLoop() { }
}
