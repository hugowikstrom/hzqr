package com.nattviken.hzqr

/**
 * The format, implemented in C++ and shared verbatim with the command line
 * tool. Kotlin hands over the payload, the profile configuration and the
 * dictionary bytes; it gets a string back, or a RuntimeException carrying a
 * message fit to put on screen.
 */
object Native {
    init { System.loadLibrary("hzqr") }

    /** The profile id a payload names, or "" when it needs no profile. */
    external fun profileId(payload: String): String

    /** The dictionary version a payload was packed with; 0 if not a profile payload. */
    external fun dictVersion(payload: String): Int

    external fun decode(payload: String, configJson: String, dict: ByteArray?): String
    external fun encode(docJson: String, configJson: String, dict: ByteArray?): String

    /**
     * The text payload a binary frame stands for. A QR code in byte mode
     * carries the codec's bytes with one marker byte in front and no Base45;
     * the result goes through [profileId] and [decode] like any scanned text.
     * Throws when the bytes are not a frame.
     */
    external fun fromBinary(frame: ByteArray): String

    /** A binary frame starts with a byte >= 0x80; no text payload does. */
    fun isBinaryFrame(bytes: ByteArray?): Boolean =
        bytes != null && bytes.isNotEmpty() && (bytes[0].toInt() and 0xff) >= 0x80

    /**
     * Where codec A (Aurgus) keeps its primed model, about 52 MB. Priming is
     * tens of seconds on a phone and happens inside the first [decode] of an
     * A payload, so that call must never be on the UI thread. Call once at
     * start-up with the app's cacheDir.
     */
    external fun setAurgusCache(dir: String)

    /** Whether the next A payload opens at once rather than priming first. */
    external fun aurgusReady(): Boolean
}
