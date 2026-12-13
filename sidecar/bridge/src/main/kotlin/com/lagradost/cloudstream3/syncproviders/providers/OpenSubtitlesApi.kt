package com.lagradost.cloudstream3.syncproviders.providers

/**
 * Only the companion's `headers`, which 3isk (قصة عشق) sends to its own site as
 * a ready-made user-agent map in `search` and `loadLinks`; without the class
 * every search failed with `NoClassDefFoundError` (2026-12-12).
 *
 * Upstream's map also carries the OpenSubtitles API key the Android app signs
 * its subtitle requests with. That key is not this app's to send, and 3isk's
 * site answers without it, so it is left out. The subtitle account features
 * are not reproduced: the desktop finds subtitles through its own keyless
 * service.
 */
class OpenSubtitlesApi {
    companion object {
        const val userAgent = "Cloudstream3 v0.2"
        val headers = mapOf("user-agent" to userAgent)
    }
}
