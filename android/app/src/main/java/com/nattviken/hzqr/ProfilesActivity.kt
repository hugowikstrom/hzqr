package com.nattviken.hzqr

import android.os.Bundle
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File

/**
 * What the installation actually carries. Mostly here so the claim is
 * checkable rather than asserted: a thousand profiles, their languages, and
 * how much space they take on the device.
 */
class ProfilesActivity : AppCompatActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_profiles)
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.proot)) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.updatePadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        val view: TextView = findViewById(R.id.list)
        view.setText(R.string.reading)

        lifecycleScope.launch {
            val text = withContext(Dispatchers.IO) { summarise() }
            view.text = text
        }
    }

    private fun summarise(): String {
        val dir = Catalog.dir(this)
        val dirs = dir.listFiles { f: File -> f.isDirectory }?.sortedBy { it.name } ?: emptyList()
        if (dirs.isEmpty()) return getString(R.string.nothing_installed)

        var bytes = 0L
        val byLang = sortedMapOf<String, Int>()
        val byFamily = sortedMapOf<String, Int>()
        val sample = StringBuilder()
        for (d in dirs) {
            d.listFiles()?.forEach { bytes += it.length() }
            val cfg = File(d, "profile.json").takeIf { it.exists() }?.readText() ?: continue
            val type = runCatching { JSONObject(cfg).optString("type") }.getOrNull().orEmpty()
            if (type.isEmpty()) continue
            val parts = type.split("-")
            byFamily[parts.first()] = (byFamily[parts.first()] ?: 0) + 1
            byLang[parts.last()] = (byLang[parts.last()] ?: 0) + 1
            if (sample.length < 400) sample.append("  ").append(type)
                .append("  ").append(d.name).append("\n")
        }
        return buildString {
            append(getString(R.string.installed_count, dirs.size, bytes / 1048576.0)).append("\n\n")
            append(getString(R.string.by_language)).append("\n")
            byLang.forEach { (k, v) -> append("  $k  $v\n") }
            append("\n").append(getString(R.string.by_family)).append("\n")
            byFamily.forEach { (k, v) -> append("  ${k.padEnd(14)}$v\n") }
            append("\n").append(getString(R.string.first_few)).append("\n").append(sample)
        }
    }
}
