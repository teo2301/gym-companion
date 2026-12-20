package io.github.teo2301.gymcompanion

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.JsResult
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import java.io.File
import org.json.JSONObject

/**
 * Phone-only shell for the bundled Gym PWA. Nothing leaves the asset sandbox except explicit
 * external links, which are handed to the browser. The screen stays on while it's open.
 */
class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView

    /** Serves app/src/main/assets/ at https://appassets.androidplatform.net/assets/ so the page gets a
     *  real https origin (stable IndexedDB/localStorage) and file:// access can stay off. */
    private val assetLoader by lazy {
        WebViewAssetLoader.Builder().addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build()
    }

    /** <input type="file"> in the page (profile / progress photos): WebView needs the app to answer it.
     *  Images go through the system photo picker (no storage permission); anything else via the file picker.
     *  The callback must always be answered (null = cancelled) or the page's file input stays stuck. */
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val pickImageLauncher = registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        fileCallback?.onReceiveValue(uri?.let { arrayOf(it) }); fileCallback = null
    }
    private val pickAnyLauncher = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        fileCallback?.onReceiveValue(uri?.let { arrayOf(it) }); fileCallback = null
    }
    /** "From files" in the photo card: the system file manager, filtered to pictures (not the photo picker). */
    private val pickImageFilesLauncher = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        fileCallback?.onReceiveValue(uri?.let { arrayOf(it) }); fileCallback = null
    }

    private val openDocumentLauncher = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) {   // cancelled: settle the page's pending pickFile() promise instead of leaving it hanging
            webView.evaluateJavascript("window.GymFilePicked && window.GymFilePicked('', '')", null)
            return@registerForActivityResult
        }
        val displayName = queryDisplayName(uri)
        val text = try {
            contentResolver.openInputStream(uri)?.use { it.bufferedReader(Charsets.UTF_8).readText() } ?: ""
        } catch (e: Exception) { "" }
        webView.evaluateJavascript(
            "window.GymFilePicked(${JSONObject.quote(text)}, ${JSONObject.quote(displayName)})", null
        )
    }

    /** Android 13+ asks for notifications once, the first time a rest timer starts (restAlarm below). */
    private val notifyPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    private fun askNotifyOnce() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || RestAlert.hasPermission(this)) return
        if (!RestAlert.askOnce(this)) return
        try { notifyPermission.launch(android.Manifest.permission.POST_NOTIFICATIONS) } catch (e: Exception) { }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val bg = Color.parseColor("#0c0e12")
        webView = WebView(this)
        val root = FrameLayout(this)
        root.setBackgroundColor(bg)
        root.addView(webView, FrameLayout.LayoutParams(-1, -1))
        setContentView(root)
        webView.setBackgroundColor(bg)
        // targetSdk 36 is edge-to-edge: keep the page clear of the bars, cut-out and keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            insets
        }

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            cacheMode = android.webkit.WebSettings.LOAD_NO_CACHE   // bundled assets must refresh with each app update
            // Everything is served via WebViewAssetLoader, so no file:// or content:// access is needed.
            allowFileAccess = false
            allowContentAccess = false
        }
        webView.addJavascriptInterface(GymBridge(), "GymBridge")
        webView.addJavascriptInterface(GymWatchNative(applicationContext), "GymWatchNative")   // watch link
        webView.webChromeClient = object : WebChromeClient() {
            /** Deleting a photo (or a workout) asks with confirm(); answer it with a normal dialog so the
             *  action can go through on every WebView version. */
            override fun onJsConfirm(view: WebView, url: String?, message: String?, result: JsResult): Boolean {
                AlertDialog.Builder(this@MainActivity)
                    .setMessage(message)
                    .setPositiveButton("OK") { _, _ -> result.confirm() }
                    .setNegativeButton("Cancel") { _, _ -> result.cancel() }
                    .setOnCancelListener { result.cancel() }
                    .show()
                return true
            }

            override fun onJsAlert(view: WebView, url: String?, message: String?, result: JsResult): Boolean {
                AlertDialog.Builder(this@MainActivity)
                    .setMessage(message)
                    .setPositiveButton("OK") { _, _ -> result.confirm() }
                    .setOnCancelListener { result.confirm() }
                    .show()
                return true
            }

            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>,
                                           params: FileChooserParams): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                return try {
                    // The page marks its "From files" input with this type so we open the file manager
                    // (images only) instead of the photo picker, which can be cloud-only on some phones.
                    if (params.acceptTypes.any { it.equals(STORAGE_PICK, true) })
                        pickImageFilesLauncher.launch(arrayOf("image/*"))
                    else if (params.acceptTypes.any { it.startsWith("image") })
                        pickImageLauncher.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                    else pickAnyLauncher.launch(arrayOf("*/*"))
                    true
                } catch (e: Exception) {
                    fileCallback = null; false
                }
            }
        }
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                assetLoader.shouldInterceptRequest(request.url)

            /** Renderer killed (OOM) or crashed: rebuild the activity instead of crashing the app.
             *  Data lives in IndexedDB/localStorage, so nothing is lost. */
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                (view.parent as? FrameLayout)?.removeView(view)
                view.destroy()
                recreate()
                return true
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                if (isAssetUrl(uri)) return false
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, uri))
                } catch (e: ActivityNotFoundException) {
                    // Nothing can handle the link; stay on the current page.
                }
                return true
            }
        }


        // Debug builds only: lets Chrome DevTools / Playwright attach for emulator testing (never in release).
        if ((applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true)
        installBackHandler()
        if (savedInstanceState == null) webView.loadUrl(START_URL) else webView.restoreState(savedInstanceState)
    }


    /** targetSdk 36 never calls onBackPressed() for back gestures, so Back is routed through the
     *  dispatcher: first let the page close what's on top (sheet, level-up overlay, workout summary),
     *  then page history, then leave the app. */
    private fun installBackHandler() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(PAGE_BACK_JS) { handled ->
                    if (handled == "true") return@evaluateJavascript
                    if (webView.canGoBack()) { webView.goBack(); return@evaluateJavascript }
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                    isEnabled = true
                }
            }
        })
    }

    override fun onSaveInstanceState(outState: Bundle) { super.onSaveInstanceState(outState); webView.saveState(outState) }
    override fun onPause() { super.onPause(); if (current === this) current = null; webView.onPause() }
    override fun onResume() { super.onResume(); current = this; webView.onResume() }
    override fun onDestroy() { if (current === this) current = null; super.onDestroy() }

    /** The watch sent something: have the page apply it and answer (watchlink.js). */
    fun pokeWatch() {
        webView.evaluateJavascript("window.GymWatch && GymWatch.poke()", null)
    }

    /** Only the bundled app (https://appassets.androidplatform.net/assets/gym/...) stays in the WebView. */
    private fun isAssetUrl(uri: Uri): Boolean =
        uri.scheme == "https" && uri.host == ASSET_HOST && (uri.path ?: "").startsWith("/assets/gym/")

    /** Real MIME type so other apps open exports properly (JSON backup, CSV). */
    private fun mimeFor(fileName: String): String = when (fileName.substringAfterLast('.', "").lowercase()) {
        "json" -> "application/json"
        "csv" -> "text/csv"
        else -> "text/plain"
    }

    private fun queryDisplayName(uri: Uri): String = try {
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (index >= 0) cursor.getString(index) else null
            } else null
        } ?: uri.lastPathSegment ?: "picked.txt"
    } catch (e: Exception) {
        uri.lastPathSegment ?: "picked.txt"
    }

    private fun safeFileName(fileName: String): String {
        val base = fileName.substringAfterLast('/', fileName.substringAfterLast('\\', fileName)).trim()
        val cleaned = base.replace(Regex("[^A-Za-z0-9._-]"), "_").trim('.').take(120)
        return cleaned.ifEmpty { "gym-export.txt" }
    }

    /** MediaStore.Downloads on 29+, direct Downloads file on older devices; no storage permission. */
    private fun saveToDownloads(fileName: String, text: String): Boolean {
        val bytes = text.toByteArray(Charsets.UTF_8)
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, fileName)
                    put(MediaStore.MediaColumns.MIME_TYPE, mimeFor(fileName))
                    put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return false
                val out = contentResolver.openOutputStream(uri)
                if (out == null) {
                    contentResolver.delete(uri, null, null)
                    return false
                }
                out.use { it.write(bytes) }
                true
            } else {
                @Suppress("DEPRECATION")
                val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                if (!dir.exists() && !dir.mkdirs()) return false
                File(dir, fileName).writeBytes(bytes)
                true
            }
        } catch (e: Exception) {
            false
        }
    }

    inner class GymBridge {

        /** Opens an external http(s) link (the exercise how-to videos) with the system browser (Intent.ACTION_VIEW). */
        @JavascriptInterface
        fun openExternal(url: String) {
            val uri = Uri.parse(url)
            if (uri.scheme != "https" && uri.scheme != "http") return
            runOnUiThread { try { startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (e: Exception) { } }
        }
        @JavascriptInterface
        fun saveFile(fileName: String, text: String): Boolean = saveToDownloads(safeFileName(fileName), text)

        /** The page can offer a "From files" picker (system file manager) for photos. */
        @JavascriptInterface
        fun filesSupported(): Boolean = true

        @JavascriptInterface
        fun pickFile() {
            // @JavascriptInterface methods run on a WebView binder thread; launch from the UI thread.
            runOnUiThread { openDocumentLauncher.launch(arrayOf("*/*")) }
        }

        @JavascriptInterface
        fun mode(): String = "public"

        /** Rest timer in the background (restalarm.js): countdown on the lock screen + an exact wake-up that
         *  buzzes when the rest is over. Called whenever the live workout's rest_until changes. */
        @JavascriptInterface
        fun restAlarm(untilMs: Long, next: String): Boolean {
            runOnUiThread {
                askNotifyOnce()
                try { RestAlert.start(this@MainActivity, untilMs, next, System.currentTimeMillis()) } catch (e: Exception) { }
            }
            return true
        }

        /** Rest skipped, +30 s undone, workout finished/discarded or the app came back to the foreground. */
        @JavascriptInterface
        fun restCancel() {
            runOnUiThread { try { RestAlert.stop(this@MainActivity) } catch (e: Exception) { } }
        }

        /** Workout share card (PNG, base64): Android share menu (Instagram, Strava, WhatsApp...). */
        @JavascriptInterface
        fun shareImage(base64: String, fileName: String): Boolean {
            val f = writeShareImage(base64, safeFileName(fileName)) ?: return false
            runOnUiThread {
                try {
                    val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.share", f)
                    val send = Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, uri)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    startActivity(Intent.createChooser(send, "Share workout").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
                } catch (e: Exception) { }
            }
            return true
        }

        /** Workout share card into the gallery (Pictures/Sollevo). Android 10+ only (no permission needed). */
        @JavascriptInterface
        fun saveImage(base64: String, fileName: String): Boolean {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
            return try {
                val bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
                if (bytes.size > MAX_IMAGE) return false
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, safeFileName(fileName))
                    put(MediaStore.MediaColumns.MIME_TYPE, "image/png")
                    put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Sollevo")
                }
                val uri = contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: return false
                val out = contentResolver.openOutputStream(uri) ?: run { contentResolver.delete(uri, null, null); return false }
                out.use { it.write(bytes) }
                true
            } catch (e: Exception) { false }
        }
    }

    /** Decode into cache/share/ (cleared each time, so old cards don't pile up). */
    private fun writeShareImage(base64: String, fileName: String): File? = try {
        val bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
        if (bytes.size > MAX_IMAGE) null else {
            val dir = File(cacheDir, "share").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
            File(dir, fileName).apply { writeBytes(bytes) }
        }
    } catch (e: Exception) { null }

    companion object {
        /** Bring the one running copy forward from outside the app (widget, notification): CLEAR_TOP + SINGLE_TOP
         *  reuse the existing activity wherever it is in the task instead of stacking a second WebView on top. */
        fun openIntent(ctx: Context): Intent = Intent(ctx, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)

        /** The visible activity, if any (the watch listener pokes it instead of starting a background page). */
        @Volatile var current: MainActivity? = null
        /** Closes the top-most layer of the Gym page; returns true if it handled Back. */
        private const val PAGE_BACK_JS = """(function () {
  var on = function (id) { var e = document.getElementById(id); return !!(e && e.classList.contains('on')); };
  if (typeof window.GymBack === 'function') return !!window.GymBack();
  if (on('sheet') && typeof closeSheet === 'function') { closeSheet(); return true; }
  if (on('lvup')) { document.getElementById('lvup').classList.remove('on'); return true; }
  if (on('done') && document.getElementById('homeBtn')) { document.getElementById('homeBtn').click(); return true; }
  return false;
})()"""
        const val ASSET_HOST = WebViewAssetLoader.DEFAULT_DOMAIN
        private const val STORAGE_PICK = "application/x-gym-files"
        private const val MAX_IMAGE = 15 * 1024 * 1024
        const val START_URL = "https://$ASSET_HOST/assets/gym/index.html"
    }
}
