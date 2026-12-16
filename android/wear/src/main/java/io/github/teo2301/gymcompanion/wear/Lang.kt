package io.github.teo2301.gymcompanion.wear

import android.content.Context
import android.content.res.Configuration
import java.util.Locale

/**
 * The watch UI follows the phone's language. The phone publishes it ("lang") with every plan and live state;
 * Store saves it in the "gym" SharedPreferences (key "lang"), so every context can wrap itself before the
 * strings are read. A missing lang (older phone app) means English.
 */
object Lang {
    private const val KEY = "lang"
    private const val MISSING = "en"

    fun normalize(code: String?): String = if (code == "it") "it" else MISSING

    fun code(ctx: Context): String =
        normalize(ctx.getSharedPreferences(Store.PREFS, 0).getString(KEY, MISSING))

    fun locale(code: String): Locale = if (normalize(code) == "it") Locale.ITALY else Locale.UK

    fun localized(ctx: Context, code: String): Context {
        val cfg = Configuration(ctx.resources.configuration)
        cfg.setLocale(locale(code))
        return ctx.createConfigurationContext(cfg)
    }

    fun wrap(ctx: Context): Context = localized(ctx, code(ctx))
}
