package com.nattviken.hzqr

import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.Result
import com.google.zxing.ResultMetadataType
import com.google.zxing.common.HybridBinarizer

/**
 * Reading a QR code out of a stream of camera frames.
 *
 * A frame that will not read is usually not unreadable — it is noisy, dim,
 * unevenly lit, or the phone moved. Each has a different remedy, and the
 * remedy that rescues one frame spoils another, so this tries several and
 * keeps whichever reads:
 *
 *   PLAIN      the frame as it came, which is what usually works
 *   AVERAGED   several frames averaged, then cleaned — the strongest
 *   CONTRAST   histogram stretched, for a dim or washed-out frame
 *   DENOISED   3x3 median then stretched, for a speckled frame
 *   OTSU       hard global threshold, for a soft or out-of-focus frame
 *   ADAPTIVE   local threshold, for a code lit unevenly or in shadow
 *
 * One remedy per frame, cycling, so the preview never stalls — over a second
 * of video every remedy has been tried on several different frames.
 *
 * AVERAGED is the one that needs more than one photo and the one that pays
 * best: measured on the web build's identical pipeline, across 12 synthetic
 * cases where no single frame could be read (Gaussian noise, sigma 70-120),
 * average + median + stretch read the code in all 12 while a bare average
 * managed 5. Sensor noise differs in every frame and the code does not, so
 * averaging cancels the noise and leaves the code. It only holds while the
 * camera is still, so frames that differ too much reset the history.
 *
 * This mirrors public/imgproc.js deliberately: one description of what to try,
 * in two languages, so the phone and the browser behave the same way.
 */
class FrameReader {

    private enum class Variant { PLAIN, AVERAGED, CONTRAST, DENOISED, OTSU, ADAPTIVE }

    private companion object {
        const val HISTORY = 6          // frames kept for averaging
        const val MOTION_LIMIT = 12    // mean luma difference that means "moved"
    }

    private val reader = MultiFormatReader().apply {
        setHints(mapOf(DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE)))
    }

    private val history = ArrayDeque<ByteArray>()
    private var next = 0
    var attempts = 0
        private set

    fun reset() {
        history.clear()
        next = 0
        attempts = 0
    }

    /** The remedy about to be tried, for the status line. */
    fun currentVariant(): String = Variant.entries[next % Variant.entries.size].name.lowercase()

    /**
     * One frame. [luma] is the Y plane as CameraX delivered it, so [rowStride]
     * may exceed [width] and every pass has to respect that.
     */
    fun read(luma: ByteArray, rowStride: Int, width: Int, height: Int): String? {
        attempts++

        // Work on a tightly packed copy: the image passes are far simpler
        // without a stride, and ZXing wants to know the real row length anyway.
        val packed = pack(luma, rowStride, width, height)

        if (history.isNotEmpty() && distance(history.last(), packed) > MOTION_LIMIT) history.clear()
        history.addLast(packed)
        while (history.size > HISTORY) history.removeFirst()

        val variant = Variant.entries[next++ % Variant.entries.size]
        val prepared = when (variant) {
            Variant.PLAIN -> packed
            Variant.AVERAGED ->
                if (history.size < 2) return null
                else stretch(median3(average(history), width, height))
            Variant.CONTRAST -> stretch(packed)
            Variant.DENOISED -> stretch(median3(packed, width, height))
            Variant.OTSU -> binarize(packed, otsu(packed))
            Variant.ADAPTIVE -> adaptive(packed, width, height)
        }
        return decode(prepared, width, height)
    }

    private fun decode(luma: ByteArray, width: Int, height: Int): String? {
        val source = PlanarYUVLuminanceSource(luma, width, height, 0, 0, width, height, false)
        return try {
            payloadOf(reader.decodeWithState(BinaryBitmap(HybridBinarizer(source))))
        } catch (_: Exception) {
            null                      // a frame that will not read is not news
        } finally {
            reader.reset()
        }
    }

    /**
     * What the symbol carries, as a text payload.
     *
     * A code in byte mode may hold a binary frame: one marker byte >= 0x80
     * and then the codec's bytes, no Base45. ZXing's `.text` is useless for
     * that — it has already guessed a character set and re-encoded the bytes
     * — so the bytes themselves are taken from BYTE_SEGMENTS and turned into
     * the text payload they stand for. Everything else is text as before:
     * no byte segments (an alphanumeric code), or a first byte below 0x80
     * (text that happened to be stored in byte mode).
     *
     * A frame that will not convert falls back to the text too, so that the
     * screen shows a failed decode rather than nothing happening at all.
     */
    private fun payloadOf(result: Result): String? {
        val bytes = byteSegments(result)
        if (!Native.isBinaryFrame(bytes)) return result.text
        return runCatching { Native.fromBinary(bytes!!) }.getOrElse { result.text }
    }

    /** Every byte-mode segment of the symbol, joined; null when there is none. */
    private fun byteSegments(result: Result): ByteArray? {
        val segments = (result.resultMetadata?.get(ResultMetadataType.BYTE_SEGMENTS) as? List<*>)
            ?.filterIsInstance<ByteArray>()
        if (segments.isNullOrEmpty()) return null
        if (segments.size == 1) return segments[0]
        val out = java.io.ByteArrayOutputStream()
        for (s in segments) out.write(s)
        return out.toByteArray()
    }

    // ------------------------------------------------------------- passes
    private fun pack(src: ByteArray, rowStride: Int, width: Int, height: Int): ByteArray {
        if (rowStride == width && src.size == width * height) return src.copyOf()
        val out = ByteArray(width * height)
        for (y in 0 until height) {
            val from = y * rowStride
            if (from + width > src.size) break
            System.arraycopy(src, from, out, y * width, width)
        }
        return out
    }

    /**
     * Stretch the histogram so the darkest and brightest 2 % clip. Clipping at
     * a percentile rather than the true extremes matters: one glare pixel
     * would otherwise set the whole scale and nothing would move.
     */
    private fun stretch(luma: ByteArray): ByteArray {
        val hist = IntArray(256)
        for (b in luma) hist[b.toInt() and 0xff]++
        val want = luma.size * 2 / 100
        var lo = 0; var hi = 255; var acc = 0
        while (lo < 255 && acc < want) acc += hist[lo++]
        acc = 0
        while (hi > 0 && acc < want) acc += hist[hi--]
        if (hi - lo < 8) return luma            // flat image: stretching is noise
        val scale = 255f / (hi - lo)
        val out = ByteArray(luma.size)
        for (i in luma.indices)
            out[i] = (((luma[i].toInt() and 0xff) - lo) * scale).toInt().coerceIn(0, 255).toByte()
        return out
    }

    /**
     * 3x3 median: removes isolated bright and dark pixels while leaving the
     * module edges square, which a blur would not. Borders pass through — a
     * code's finder patterns are never flush against the frame edge.
     */
    private fun median3(luma: ByteArray, width: Int, height: Int): ByteArray {
        val out = luma.copyOf()
        val w = IntArray(9)
        for (y in 1 until height - 1) {
            for (x in 1 until width - 1) {
                var k = 0
                for (dy in -1..1)
                    for (dx in -1..1)
                        w[k++] = luma[(y + dy) * width + x + dx].toInt() and 0xff
                // Nine elements: selecting up to the middle beats a full sort,
                // and this runs once per pixel.
                for (i in 0..4) {
                    var m = i
                    for (j in i + 1 until 9) if (w[j] < w[m]) m = j
                    val t = w[i]; w[i] = w[m]; w[m] = t
                }
                out[y * width + x] = w[4].toByte()
            }
        }
        return out
    }

    /** Otsu's method: the global threshold best separating two populations. */
    private fun otsu(luma: ByteArray): Int {
        val hist = IntArray(256)
        for (b in luma) hist[b.toInt() and 0xff]++
        val total = luma.size
        var sum = 0L
        for (i in 0 until 256) sum += i.toLong() * hist[i]
        var sumB = 0L; var wB = 0; var best = 0; var bestVar = -1.0
        for (i in 0 until 256) {
            wB += hist[i]
            if (wB == 0) continue
            val wF = total - wB
            if (wF == 0) break
            sumB += i.toLong() * hist[i]
            val d = sumB.toDouble() / wB - (sum - sumB).toDouble() / wF
            val v = wB.toDouble() * wF * d * d
            if (v > bestVar) { bestVar = v; best = i }
        }
        return best
    }

    private fun binarize(luma: ByteArray, threshold: Int): ByteArray {
        val out = ByteArray(luma.size)
        for (i in luma.indices)
            out[i] = if ((luma[i].toInt() and 0xff) > threshold) 255.toByte() else 0
        return out
    }

    /**
     * Adaptive threshold: compare each pixel with the mean of the window
     * around it rather than with one number for the whole frame. This is the
     * remedy for uneven lighting — a shadow across half the code — where any
     * global threshold must sacrifice one half or the other. The window mean
     * comes from an integral image, so the cost is independent of the radius.
     */
    private fun adaptive(luma: ByteArray, width: Int, height: Int): ByteArray {
        val r = maxOf(4, minOf(width, height) / 24)
        val bias = 7
        val stride = width + 1
        val sum = LongArray(stride * (height + 1))
        for (y in 0 until height) {
            var row = 0L
            for (x in 0 until width) {
                row += (luma[y * width + x].toInt() and 0xff)
                sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + row
            }
        }
        val out = ByteArray(luma.size)
        for (y in 0 until height) {
            val y0 = maxOf(0, y - r); val y1 = minOf(height, y + r + 1)
            for (x in 0 until width) {
                val x0 = maxOf(0, x - r); val x1 = minOf(width, x + r + 1)
                val area = sum[y1 * stride + x1] - sum[y0 * stride + x1] -
                           sum[y1 * stride + x0] + sum[y0 * stride + x0]
                val mean = area.toDouble() / ((x1 - x0) * (y1 - y0))
                out[y * width + x] =
                    if ((luma[y * width + x].toInt() and 0xff) > mean - bias) 255.toByte() else 0
            }
        }
        return out
    }

    private fun average(frames: Collection<ByteArray>): ByteArray {
        if (frames.size == 1) return frames.first()
        val len = frames.first().size
        val acc = IntArray(len)
        for (f in frames) for (i in 0 until len) acc[i] += (f[i].toInt() and 0xff)
        val out = ByteArray(len)
        val n = frames.size
        for (i in 0 until len) out[i] = (acc[i] / n).toByte()
        return out
    }

    /** How different two frames are, 0..255, sampled rather than exhaustive. */
    private fun distance(a: ByteArray, b: ByteArray): Int {
        if (a.size != b.size) return 255
        var acc = 0L; var n = 0
        var i = 0
        while (i < a.size) {
            acc += kotlin.math.abs((a[i].toInt() and 0xff) - (b[i].toInt() and 0xff))
            n++; i += 37
        }
        return if (n == 0) 255 else (acc / n).toInt()
    }
}
