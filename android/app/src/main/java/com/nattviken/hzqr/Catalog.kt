package com.nattviken.hzqr

import android.content.Context
import android.util.Log
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.util.zip.GZIPInputStream

/**
 * The catalogue, carried inside the installation.
 *
 * catalog.tar.gz ships in the APK's assets and is unpacked on first launch,
 * so all thousand profiles are on the device before the app has ever seen a
 * network. That is the whole point: a printed code has to decode in a
 * basement, on a ferry, on a phone in flight mode.
 *
 * Only what the bundle does not hold — someone's own profile, or a dictionary
 * version added after the APK was built — needs fetching, and only when there
 * happens to be a connection.
 */
object Catalog {
    private const val TAG = "hzqr"
    // Named .dat on purpose: an asset called .tar.gz gets its gzip layer
    // unpacked by the build and the result stored raw, which doubles the APK.
    // An extension the packager does not recognise is left exactly as given.
    private const val ASSET = "catalog.dat"
    private const val MARKER = ".unpacked-v1"

    fun dir(ctx: Context): File = File(ctx.filesDir, "catalog/profiles")

    fun isReady(ctx: Context): Boolean = File(ctx.filesDir, "catalog/$MARKER").exists()

    fun count(ctx: Context): Int = dir(ctx).listFiles { f -> f.isDirectory }?.size ?: 0

    /** Unpack the bundled catalogue. Idempotent, and a no-op after the first run. */
    suspend fun install(ctx: Context, onProgress: (Int) -> Unit = {}) =
        withContext(Dispatchers.IO) {
            if (isReady(ctx)) return@withContext
            val root = File(ctx.filesDir, "catalog")
            root.mkdirs()
            var written = 0
            ctx.assets.open(ASSET).use { raw ->
                GZIPInputStream(raw).use { gz ->
                    // A plain tar reader. The archive is ours, every entry is a
                    // regular file or a directory, and pulling in a tar library
                    // for sixty lines would be the heavier choice.
                    val header = ByteArray(512)
                    while (gz.readFully(header)) {
                        if (header.all { it.toInt() == 0 }) break
                        val name = String(header, 0, 100).substringBefore('\u0000').trim()
                        val size = String(header, 124, 12).substringBefore('\u0000')
                            .trim().toLongOrNull(8) ?: 0L
                        val type = header[156].toInt().toChar()
                        val target = File(root, name)
                        // Never trust a path out of an archive.
                        if (!target.canonicalPath.startsWith(root.canonicalPath))
                            throw SecurityException("unsafe path in archive: $name")
                        if (type == '5') {
                            target.mkdirs()
                        } else {
                            target.parentFile?.mkdirs()
                            target.outputStream().use { out ->
                                var left = size
                                val buf = ByteArray(64 * 1024)
                                while (left > 0) {
                                    val got = gz.read(buf, 0, minOf(left, buf.size.toLong()).toInt())
                                    if (got <= 0) break
                                    out.write(buf, 0, got)
                                    left -= got
                                }
                            }
                            if (name.endsWith("profile.json") && ++written % 100 == 0)
                                onProgress(written)
                        }
                        // Entries are padded to a 512-byte boundary.
                        val pad = ((size + 511) / 512 * 512 - size)
                        if (pad > 0) gz.skipFully(pad)
                    }
                }
            }
            File(root, MARKER).writeText("ok")
            Log.i(TAG, "catalogue unpacked: ${count(ctx)} profiles")
        }

    /** Profile configuration for an id, or null when it is not installed. */
    fun config(ctx: Context, id: String): String? =
        File(dir(ctx), "$id/profile.json").takeIf { it.exists() }?.readText()

    fun dictionary(ctx: Context, id: String, version: Int): ByteArray? =
        File(dir(ctx), "$id/dict-v$version.bin").takeIf { it.exists() }?.readBytes()

    fun typeOf(ctx: Context, id: String): String? = config(ctx, id)?.let {
        runCatching { JSONObject(it).optString("type", id) }.getOrNull()
    }

    private fun InputStream.readFully(buf: ByteArray): Boolean {
        var off = 0
        while (off < buf.size) {
            val n = read(buf, off, buf.size - off)
            if (n < 0) return false
            off += n
        }
        return true
    }

    private fun InputStream.skipFully(n: Long) {
        var left = n
        while (left > 0) {
            val s = skip(left)
            if (s > 0) { left -= s; continue }
            if (read() < 0) return
            left--
        }
    }
}
