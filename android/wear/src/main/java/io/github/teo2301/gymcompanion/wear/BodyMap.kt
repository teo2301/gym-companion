package io.github.teo2301.gymcompanion.wear

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.view.View
import android.view.animation.DecelerateInterpolator
import androidx.core.graphics.PathParser
import org.json.JSONArray
import org.json.JSONObject

/**
 * Which muscles an exercise works. Same order as the phone's gymcore.js `musclesFor`: the muscles the phone
 * sent with the exercise (custom + exact table), then the same exercise in the routine plan, then a port of
 * the phone's keyword RULES.
 */
object Muscles {
    private val RULES = listOf(
        Triple("close grip bench|dip", listOf("triceps", "chest"), listOf("front_delts")),
        Triple("incline.*(press|bench)", listOf("chest", "front_delts"), listOf("triceps")),
        Triple("bench|chest press|push ?up", listOf("chest"), listOf("front_delts", "triceps")),
        Triple("fly|pec deck|crossover", listOf("chest"), listOf("front_delts")),
        Triple("lateral raise|upright row", listOf("side_delts"), listOf("traps")),
        Triple("rear delt|reverse fly|face pull", listOf("rear_delts"), listOf("upper_back")),
        Triple("shoulder press|overhead press|military|arnold", listOf("front_delts"), listOf("side_delts", "triceps")),
        Triple("shrug", listOf("traps"), listOf()),
        Triple("pulldown|pull ?up|chin ?up", listOf("lats"), listOf("biceps", "upper_back")),
        Triple("row|cable pull", listOf("upper_back", "lats"), listOf("rear_delts", "biceps")),
        Triple("deadlift|good morning|hyperextension|back extension", listOf("hamstrings", "glutes", "lower_back"), listOf("traps")),
        Triple("hip thrust|glute|pull through|kickback", listOf("glutes"), listOf("hamstrings")),
        Triple("leg curl|hamstring", listOf("hamstrings"), listOf()),
        Triple("leg extension", listOf("quads"), listOf()),
        Triple("squat|leg press|lunge|step up|hack", listOf("quads", "glutes"), listOf("adductors")),
        Triple("adductor|adduction", listOf("adductors"), listOf()),
        Triple("calf", listOf("calves"), listOf()),
        Triple("hammer", listOf("biceps", "forearms"), listOf()),
        Triple("curl", listOf("biceps"), listOf("forearms")),
        Triple("tricep|skull|pushdown|kickback", listOf("triceps"), listOf()),
        Triple("wrist|grip|farmer", listOf("forearms"), listOf()),
        Triple("crunch|sit ?up|leg raise|plank|ab ", listOf("abs"), listOf("obliques")),
        Triple("twist|woodchop|side bend", listOf("obliques"), listOf("abs")),
    ).map { (re, p, s) -> Triple(Regex(re, RegexOption.IGNORE_CASE), p, s) }

    private fun strings(a: JSONArray?) = (0 until (a?.length() ?: 0)).mapNotNull { a!!.optString(it).takeIf { s -> s.isNotEmpty() } }

    private fun fromJson(m: JSONObject?): Pair<List<String>, List<String>>? {
        m ?: return null
        val p = strings(m.optJSONArray("primary")); val s = strings(m.optJSONArray("secondary"))
        return if (p.isEmpty() && s.isEmpty()) null else p to s
    }

    private fun fromPlan(name: String, plan: JSONObject?): Pair<List<String>, List<String>>? {
        val routines = plan?.optJSONArray("routines") ?: return null
        for (i in 0 until routines.length()) {
            val exs = routines.optJSONObject(i)?.optJSONArray("exercises") ?: continue
            for (j in 0 until exs.length()) {
                val e = exs.optJSONObject(j) ?: continue
                if (e.optString("name") == name) fromJson(e.optJSONObject("muscles"))?.let { return it }
            }
        }
        return null
    }

    /** (primary, secondary) muscle ids for one session exercise. */
    fun of(ex: JSONObject, plan: JSONObject?): Pair<List<String>, List<String>> {
        val name = ex.optString("name")
        return fromJson(ex.optJSONObject("muscles")) ?: fromPlan(name, plan)
            ?: RULES.firstOrNull { it.first.containsMatchIn(name) }?.let { it.second to it.third }
            ?: (emptyList<String>() to emptyList())
    }

    /** Working sets per muscle for a session (primary = 1 set, secondary = ½), like the phone's Growth counts. */
    fun setsFor(session: JSONObject, plan: JSONObject?): Map<String, Double> {
        val out = HashMap<String, Double>()
        val exs = session.optJSONArray("exercises") ?: return out
        for (i in 0 until exs.length()) {
            val e = exs.optJSONObject(i) ?: continue
            val n = e.optJSONArray("done")?.length() ?: 0
            if (n == 0) continue
            val (p, s) = of(e, plan)
            p.forEach { out[it] = (out[it] ?: 0.0) + n }
            s.forEach { out[it] = (out[it] ?: 0.0) + n * 0.5 }
        }
        return out
    }
}

/**
 * Front + back figure with each muscle shaded red by how much it was worked. Paths are the phone's body.js
 * (viewBox 400x420, left half drawn and mirrored), so the watch and the phone show the same body.
 */
class BodyMapView(ctx: Context) : View(ctx) {
    /** Sets per muscle id; regions fade in from grey to red on set. */
    var sets: Map<String, Double> = emptyMap()
        set(v) {
            field = v
            ValueAnimator.ofFloat(0f, 1f).apply {
                duration = 900; startDelay = 200; interpolator = DecelerateInterpolator(2f)
                addUpdateListener { reveal = it.animatedValue as Float; invalidate() }
                start()
            }
        }
    private var reveal = 0f

    private class Region(val muscle: String, val path: Path)

    private val front: List<Region>
    private val back: List<Region>
    private val silhouette: Path
    private val lines = mutableMapOf<Boolean, Path>()

    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val edge = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE; color = C.BG; strokeWidth = 1.6f; strokeJoin = Paint.Join.ROUND; strokeCap = Paint.Cap.ROUND
    }
    private val label = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = C.DIM2; textAlign = Paint.Align.CENTER; textSize = 15f; isFakeBoldText = true }
    private val frontLabel = ctx.getString(R.string.body_front)
    private val backLabel = ctx.getString(R.string.body_back)

    init {
        fun mirrored(d: String): Path {
            val p = PathParser.createPathFromPathData(d)
            val m = Path(p); m.transform(Matrix().apply { setScale(-1f, 1f); postTranslate(200f, 0f) })
            p.addPath(m); return p
        }
        front = FRONT.map { (m, d) -> Region(m, mirrored(d)) }
        back = BACK.map { (m, d) -> Region(m, mirrored(d)) }
        silhouette = mirrored(SIL)
        lines[true] = PathParser.createPathFromPathData(LINES_FRONT)
        lines[false] = PathParser.createPathFromPathData(LINES_BACK)
    }

    /** Grey for untouched, then deeper red the more sets (6+ sets = full red). */
    private fun colorFor(n: Double): Int {
        if (n <= 0) return UNWORKED
        val k = (0.35 + 0.65 * minOf(n / 6.0, 1.0)).toFloat() * reveal
        return blend(UNWORKED, RED, k)
    }

    private fun blend(a: Int, b: Int, t: Float) = Color.rgb(
        (Color.red(a) + (Color.red(b) - Color.red(a)) * t).toInt(),
        (Color.green(a) + (Color.green(b) - Color.green(a)) * t).toInt(),
        (Color.blue(a) + (Color.blue(b) - Color.blue(a)) * t).toInt(),
    )

    override fun onDraw(c: Canvas) {
        val s = minOf(width / 400f, height / 420f)
        c.save()
        c.translate((width - 400f * s) / 2f, (height - 420f * s) / 2f)
        c.scale(s, s)
        for ((x, regions, isFront) in listOf(Triple(0f, front, true), Triple(200f, back, false))) {
            c.save(); c.translate(x, 0f)
            fill.color = SILHOUETTE; c.drawPath(silhouette, fill)
            for (r in regions) {
                fill.color = colorFor(sets[r.muscle] ?: 0.0)
                c.drawPath(r.path, fill); edge.strokeWidth = 1.2f; c.drawPath(r.path, edge)
            }
            edge.strokeWidth = 1.6f; c.drawPath(lines.getValue(isFront), edge)
            c.drawText(if (isFront) frontLabel else backLabel, 100f, 418f, label)
            c.restore()
        }
        c.restore()
    }

    companion object {
        private val UNWORKED = Color.parseColor("#252A33")
        private val SILHOUETTE = Color.parseColor("#15181E")
        private val RED = Color.parseColor("#FF2D2D")

        // ---- copied from static/gym/body.js (keep in sync)
        private val FRONT = listOf(
            "front_delts" to "M71,83 C62,82 55,87 52,95 C51,100 52,104 53,108 C57,103 62,100 69,99 C71,94 72,88 71,83Z",
            "side_delts" to "M64,80 C55,80 47,86 45,96 C44,102 45,107 47,111 C49,104 50,98 53,93 C56,87 61,83 67,82Z",
            "chest" to "M98,88 C88,86 79,86 72,90 C70,96 69,103 70,109 C73,118 81,124 91,124 C95,124 98,122 98,119Z",
            "biceps" to "M52,111 C47,113 44,121 43,131 C42,141 44,150 47,154 C51,150 55,141 57,131 C58,123 57,116 55,111Z",
            "forearms" to "M45,157 C40,162 37,172 36,183 C35,193 36,201 37,206 L42,206 C45,197 49,186 51,176 C53,168 52,161 49,157Z",
            "abs" to "M99,127 C92,127 87,128 85,131 L85,150 C85,163 86,180 88,194 C91,203 95,207 99,208Z",
            "obliques" to "M83,128 C78,128 74,131 73,137 C72,150 73,166 76,180 C79,190 83,196 86,199 C84,182 83,164 83,148Z",
            "traps" to "M90,70 C86,74 80,77 73,80 C79,81 86,82 92,84 C95,80 97,75 97,70Z",
            "adductors" to "M97,222 C93,222 89,226 87,233 C86,245 87,258 89,268 C92,262 95,250 97,238Z",
            "quads" to "M84,214 C76,216 70,224 68,236 C66,252 67,270 70,286 C73,296 78,302 84,303 C89,298 91,286 90,272 C89,256 87,240 86,226 C86,221 86,217 84,214Z",
            "calves" to "M73,318 C69,326 67,338 67,351 C67,364 70,376 74,384 L80,384 C82,372 83,358 83,345 C83,333 81,323 78,317Z",
        )
        private val BACK = listOf(
            "traps" to "M99,68 C95,72 88,77 77,81 C84,84 90,88 94,94 C96,104 98,116 99,124Z",
            "rear_delts" to "M70,82 C60,81 51,87 47,97 C46,102 46,107 47,111 C52,106 58,103 66,102 C70,96 72,89 70,82Z",
            "side_delts" to "M47,111 C45,104 45,96 49,89 C52,85 56,82 62,81 C55,88 51,96 50,106Z",
            "upper_back" to "M92,96 C86,92 79,90 72,92 C71,99 72,106 75,112 C80,116 87,118 93,118 C95,111 94,103 92,96Z",
            "lats" to "M74,115 C72,124 72,136 74,148 C77,162 83,174 90,182 C93,176 95,166 96,154 C96,142 95,130 93,121 C87,120 80,118 74,115Z",
            "lower_back" to "M98,160 C95,170 92,182 90,194 C92,202 95,206 99,207Z",
            "triceps" to "M52,111 C47,114 44,122 43,132 C42,142 44,150 47,154 C51,149 55,140 56,130 C57,122 56,116 54,111Z",
            "forearms" to "M45,157 C40,162 37,172 36,183 C35,193 36,201 37,206 L42,206 C45,197 49,186 51,176 C53,168 52,161 49,157Z",
            "glutes" to "M98,206 C90,204 81,206 76,213 C72,221 72,231 76,238 C82,244 91,245 98,241Z",
            "hamstrings" to "M85,248 C77,248 71,255 70,266 C69,280 71,293 75,303 C79,306 84,306 88,303 C91,292 92,278 91,264 C90,256 88,250 85,248Z",
            "calves" to "M72,316 C67,324 66,336 67,348 C68,358 71,366 75,370 C79,366 82,356 82,345 C82,333 80,323 77,316Z",
        )
        private const val SIL = "M100,10 C88,10 81,19 81,31 C81,41 85,49 91,54 L91,66 C84,72 74,77 64,79 C52,82 45,90 43,101 C40,114 40,128 40,142 " +
            "C38,152 35,164 33,178 C31,192 31,202 32,212 C33,220 36,226 38,226 C41,226 43,220 43,212 C44,200 47,188 51,176 " +
            "C54,166 56,156 58,146 C60,134 62,122 66,112 C68,124 69,138 70,150 C70,170 70,190 69,206 C67,226 66,248 66,270 " +
            "C66,290 68,306 68,318 C66,334 65,350 66,366 C67,378 69,388 70,396 C68,402 66,408 70,410 L86,410 C88,404 85,396 84,388 " +
            "C85,372 86,352 86,334 C86,322 88,312 90,302 C93,284 95,264 97,244 L99,232 L100,232Z"
        private const val LINES_FRONT = "M100,127 L100,206 M86,148 C92,150 108,150 114,148 M87,168 C93,170 107,170 113,168 M88,187 C94,189 106,189 112,187 M100,88 L100,123"
        private const val LINES_BACK = "M100,96 L100,206 M100,206 L100,240"
    }
}
