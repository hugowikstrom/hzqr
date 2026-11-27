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
}
