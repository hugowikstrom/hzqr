package com.nattviken.hzqr

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.util.Log
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.concurrent.Executors

/**
 * Scan a code, show the JSON. Everything after the camera happens on this
 * device: the catalogue is unpacked out of the APK on first launch, and the
 * format core is the same C++ the command line tool runs.
 */
class MainActivity : AppCompatActivity() {

    private companion object {
        // HTTPS://HOST/R/<id> — the Link type. Uppercase in the QR because
        // that is what the alphanumeric mode encodes most cheaply.
        val LINK = Regex("(?i)https?://([\\w.-]+)/r/([A-Za-z0-9]{8})/?")
    }

    private lateinit var preview: PreviewView
    private lateinit var status: TextView
    private lateinit var result: TextView
    private lateinit var payloadBox: EditText
    private lateinit var startBtn: Button
    private lateinit var stopBtn: Button

    private val analysisExecutor = Executors.newSingleThreadExecutor()
    private var provider: ProcessCameraProvider? = null
    private var scanning = false
    private var lastJson: String? = null

    private val frames = FrameReader()

    private val askCamera = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted -> if (granted) startCamera() else say(getString(R.string.need_camera)) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        // targetSdk 36 draws edge to edge: without this the title sits under
        // the clock in the status bar.
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.root)) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.updatePadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        // hz is blue, QR is black — the wordmark, same as the launcher icon.
        findViewById<TextView>(R.id.title).text =
            androidx.core.text.HtmlCompat.fromHtml(
                getString(R.string.title), androidx.core.text.HtmlCompat.FROM_HTML_MODE_LEGACY)

        preview = findViewById(R.id.preview)
        status = findViewById(R.id.status)
        result = findViewById(R.id.result)
        payloadBox = findViewById(R.id.payload)
        startBtn = findViewById(R.id.start)
        stopBtn = findViewById(R.id.stop)

        startBtn.setOnClickListener { requestCamera() }
        stopBtn.setOnClickListener { stopCamera() }
        findViewById<Button>(R.id.unpack).setOnClickListener {
            val text = payloadBox.text.toString().trim()
            if (text.isNotEmpty()) handlePayload(text)
        }
        findViewById<Button>(R.id.copy).setOnClickListener { copyResult() }
        findViewById<Button>(R.id.profiles).setOnClickListener {
            startActivity(Intent(this, ProfilesActivity::class.java))
        }

        // Codec A primes its model on first use and keeps it here. The decode
        // that does the priming runs in handlePayload, on Dispatchers.Default.
        Native.setAurgusCache(cacheDir.absolutePath)

        installCatalogue()
        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    /**
     * A payload can also arrive from another app: shared text, or an extra
     * named "payload". Useful on its own — any scanner can hand its result
     * here — and it is the only way to drive the app from a script, since
     * typing a 267-character payload through the soft keyboard is hopeless.
     */
    private fun handleIntent(intent: Intent?) {
        val text = when {
            intent?.hasExtra("payload") == true -> intent.getStringExtra("payload")
            intent?.action == Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)
            else -> null
        }?.trim().orEmpty()
        if (text.isEmpty()) return
        payloadBox.setText(text)
        // The catalogue may still be unpacking on first launch; wait for it.
        lifecycleScope.launch {
            runCatching { Catalog.install(this@MainActivity) }
            handlePayload(text)
        }
    }

    /** Unpack the bundled catalogue once, before anything else can need it. */
    private fun installCatalogue() = lifecycleScope.launch {
        if (Catalog.isReady(this@MainActivity)) {
            status.text = getString(R.string.ready, Catalog.count(this@MainActivity))
            return@launch
        }
        status.text = getString(R.string.unpacking)
        startBtn.isEnabled = false
        runCatching {
            Catalog.install(this@MainActivity) { n ->
                lifecycleScope.launch { status.text = getString(R.string.unpacking_n, n) }
            }
        }.onFailure {
            status.text = getString(R.string.unpack_failed, it.message ?: "")
            Log.e("hzqr", "catalogue install failed", it)
        }.onSuccess {
            status.text = getString(R.string.ready, Catalog.count(this@MainActivity))
        }
        startBtn.isEnabled = true
    }

    // ------------------------------------------------------------- camera
    private fun requestCamera() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
            == PackageManager.PERMISSION_GRANTED) startCamera()
        else askCamera.launch(Manifest.permission.CAMERA)
    }

    private fun startCamera() {
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            provider = future.get()
            val p = Preview.Builder().build().also { it.surfaceProvider = preview.surfaceProvider }
            val analysis = ImageAnalysis.Builder()
                .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                .build()
            analysis.setAnalyzer(analysisExecutor, ::analyse)
            runCatching {
                provider?.unbindAll()
                provider?.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, p, analysis)
                // A new scan is a new scene: the frame history from the last
                // one would only poison the average.
                frames.reset()
                scanning = true
                showScanning(true)
            }.onFailure { say(it.message ?: "camera failed") }
        }, ContextCompat.getMainExecutor(this))
    }

    private fun stopCamera() {
        scanning = false
        provider?.unbindAll()
        showScanning(false)
    }

    private fun showScanning(on: Boolean) {
        preview.visibility = if (on) View.VISIBLE else View.GONE
        stopBtn.visibility = if (on) View.VISIBLE else View.GONE
        startBtn.visibility = if (on) View.GONE else View.VISIBLE
        if (on) status.setText(R.string.scanning)
    }

    /**
     * One frame, handed to the multi-frame reader. It keeps a short history
     * and cycles through its remedies, so a code that will not read in any
     * single frame can still come out of several — which is the whole reason
     * scanning continues instead of giving up on the first failure.
     */
    private fun analyse(image: ImageProxy) {
        if (!scanning) { image.close(); return }
        try {
            val plane = image.planes[0]
            val data = ByteArray(plane.buffer.remaining()).also { plane.buffer.get(it) }
            val width = minOf(plane.rowStride, image.width)
            val text = frames.read(data, plane.rowStride, width, image.height)
            if (text != null) runOnUiThread {
                stopCamera()
                handlePayload(text)
            } else if (frames.attempts > 8 && frames.attempts % 6 == 0) {
                // Say it is working, not stuck. A difficult code is SUPPOSED
                // to take several frames, and the count makes that visible.
                val variant = frames.currentVariant()
                runOnUiThread {
                    if (scanning)
                        status.text = getString(R.string.trying, frames.attempts,
                            getString(variantLabel(variant)))
                }
            }
        } catch (_: Exception) {
            // A frame that will not read is not news.
        } finally {
            image.close()
        }
    }

    private fun variantLabel(name: String): Int = when (name) {
        "averaged" -> R.string.v_averaged
        "contrast" -> R.string.v_contrast
        "denoised" -> R.string.v_denoised
        "otsu" -> R.string.v_otsu
        "adaptive" -> R.string.v_adaptive
        else -> R.string.v_plain
    }

    // ------------------------------------------------------------ decoding
    // Off the UI thread: the first Aurgus (HZ1:PA:) payload primes the model,
    // which is 10-30 s on a phone, and "decoding" stays on screen meanwhile.
    private fun handlePayload(payload: String) = lifecycleScope.launch {
        // The first Aurgus code on a device primes the model, which takes many
        // seconds; say that it is a one-off rather than leave "Decoding…" up.
        val primes = payload.trimStart().startsWith("HZ1:PA:") && !Native.aurgusReady()
        status.setText(if (primes) R.string.preparing else R.string.decoding)
        result.text = ""
        val out = withContext(Dispatchers.Default) { runCatching { decode(payload) } }
        out.onSuccess { (label, json) ->
            status.text = label
            result.text = json
            lastJson = json
        }.onFailure {
            status.text = getString(R.string.failed, it.message ?: "")
            result.text = payload
            lastJson = payload
        }
    }

    /** Returns a label for the status line and the decoded JSON. */
    private fun decode(payload: String): Pair<String, String> {
        // A link carries an address, not data. Following it is the only way to
        // read one — and it means the server holding it sees the request and
        // owns the content, which no other payload type does. Say so each time.
        LINK.matchEntire(payload.trim())?.let { m ->
            val url = "https://${m.groupValues[1].lowercase()}/r/${m.groupValues[2].uppercase()}"
            return getString(R.string.link_hit, m.groupValues[1].lowercase()) to fetch(url)
        }

        val id = Native.profileId(payload)
        if (id.isEmpty()) return getString(R.string.packed) to Native.decode(payload, "", null)

        val config = Catalog.config(this, id)
            ?: throw RuntimeException(getString(R.string.no_profile, id))
        val version = Native.dictVersion(payload).coerceAtLeast(1)
        val dict = Catalog.dictionary(this, id, version)
            ?: throw RuntimeException(getString(R.string.no_dict, version, id))
        val json = Native.decode(payload, config, dict)
        val type = Catalog.typeOf(this, id) ?: id
        return getString(R.string.profile_hit, type, id, version) to json
    }

    private fun copyResult() {
        val text = lastJson ?: return
        val cm = getSystemService(CLIPBOARD_SERVICE) as android.content.ClipboardManager
        cm.setPrimaryClip(android.content.ClipData.newPlainText("hzQR", text))
        say(getString(R.string.copied))
    }

    /** A plain HTTPS GET: one request, one body, explicit timeouts. */
    private fun fetch(url: String): String {
        val c = (java.net.URL(url).openConnection() as java.net.HttpURLConnection).apply {
            connectTimeout = 10_000
            readTimeout = 15_000
            requestMethod = "GET"
            setRequestProperty("Accept", "application/json")
        }
        try {
            if (c.responseCode != 200)
                throw RuntimeException(getString(R.string.link_failed, c.responseCode))
            val body = c.inputStream.bufferedReader().readText()
            // Pretty-print so a link result reads like every other result.
            return runCatching { org.json.JSONObject(body).toString(2) }
                .recoverCatching { org.json.JSONArray(body).toString(2) }
                .getOrDefault(body)
        } finally {
            c.disconnect()
        }
    }

    private fun say(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_LONG).show()

    override fun onPause() {
        super.onPause()
        if (scanning) stopCamera()
    }

    override fun onDestroy() {
        super.onDestroy()
        analysisExecutor.shutdown()
    }
}
