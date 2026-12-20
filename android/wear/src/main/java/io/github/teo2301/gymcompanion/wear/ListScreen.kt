package io.github.teo2301.gymcompanion.wear

import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import io.github.teo2301.gymcompanion.wear.MainActivity.Screen

// Workout overview (exercises, add/remove sets) and the finish confirmation. Split out of MainActivity.kt; state lives there.

// =================================================================== LIST
internal fun MainActivity.buildList() {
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

internal fun MainActivity.buildConfirm() {
    content.removeAllViews()
    place(tv(getString(R.string.finish_save_q), 16f, Color.WHITE, true), .5f, .28f, .8f)
    val sum = Store.summary(session()!!)
    val setsTxt = resources.getQuantityString(R.plurals.sets, sum.optInt("sets"), sum.optInt("sets"))
    place(tv(getString(R.string.confirm_stats, setsTxt, nfmt(vol(sum.optInt("volume"))), uL()), 11f, C.DIM), .5f, .40f, .8f)
    place(circleBtn("✓", C.VOLT, C.ON_ACCENT, 24f) { buzz(120); screen = Screen.SUMMARY; Store.finish() }, .62f, .66f, .22f, .22f)
    place(circleBtn("✕", C.CARD2, Color.WHITE, 18f) { go(Screen.LIST) }, .36f, .66f, .18f, .18f)
}
