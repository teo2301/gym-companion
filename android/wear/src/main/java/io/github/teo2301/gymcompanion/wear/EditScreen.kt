package io.github.teo2301.gymcompanion.wear

import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.widget.LinearLayout
import org.json.JSONObject
import io.github.teo2301.gymcompanion.wear.MainActivity.Screen

// Fix a logged set. Split out of MainActivity.kt; state lives there.

internal fun MainActivity.editSet(): JSONObject? =
    session()?.getJSONArray("exercises")?.optJSONObject(editEx)?.optJSONArray("done")?.optJSONObject(editI)

internal fun MainActivity.openEdit(ex: Int, i: Int) { editEx = ex; editI = i; eFor = ""; go(Screen.EDIT) }

internal fun MainActivity.closeEdit() { editEx = -1; editI = -1; eFor = ""; go(Screen.EXERCISE) }

internal fun MainActivity.editChanged(d: JSONObject) =
    if (eTimed) eR != d.optInt("sec") else (Math.abs(eW - d.optDouble("w")) > 1e-9 || eR != d.optInt("r"))

internal fun MainActivity.paintEditSave() {
    val d = editSet() ?: return; val b = editSave ?: return
    val on = editChanged(d)
    b.text = if (on) "✓" else "↩"
    (b.background as? GradientDrawable)?.setColor(if (on) C.VOLT else C.CARD2)
    b.setTextColor(if (on) C.ON_ACCENT else Color.WHITE)
}

internal fun MainActivity.buildEdit() {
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
