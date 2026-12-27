package com.cloudstream.desktop.bridge

import com.lagradost.cloudstream3.app
import com.lagradost.cloudstream3.utils.AppUtils.parseJson
import java.util.Collections
import java.util.WeakHashMap
import okhttp3.Call
import okhttp3.Cookie
import okhttp3.EventListener
import okhttp3.Interceptor
import okhttp3.Response

/**
 * Sends a site the cookies of the viewer's own visit to it, on behalf of the one
 * source the viewer opened it from.
 *
 * A site with a login page answers an extension like a stranger, and there is no
 * bot check for `CloudflareKiller` to notice. The app puts the visit on that
 * source's calls (`siteWindow.ts`); every other call runs without one, so
 * another extension cannot use the session.
 *
 * A *network* interceptor, because it sees every hop of a redirect: a cookie
 * added any earlier would follow to whichever host the site points at. And
 * OkHttp works on threads of its own, so what a request belongs to is noted
 * where it is made, which is where an [EventListener] is asked for.
 *
 * Covers what goes through `app`, or a client made from it. An extension that
 * builds an `OkHttpClient` from nothing gets no visit.
 */
internal object SiteVisits {

    private class Owner(val call: String?, val visit: String)

    private val owners = Collections.synchronizedMap(WeakHashMap<Call, Owner>())

    fun install() {
        app.baseClient = app.baseClient.newBuilder()
            .eventListenerFactory { call ->
                HostBridge.visit.get()?.let { owners[call] = Owner(HostBridge.forCall.get(), it) }
                EventListener.NONE
            }
            .addNetworkInterceptor(Interceptor(::withVisit))
            .build()
    }

    /** The app's call that [call] was made for, when that one carries a visit. */
    fun callOf(call: Call): String? = owners[call]?.call

    private fun withVisit(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val owner = owners[chain.call()] ?: return chain.proceed(request)
        val visit = runCatching { parseJson<HostVisit>(owner.visit) }.getOrNull()
            ?: return chain.proceed(request)

        // What the extension sends itself stands: it may have signed in on its own.
        val sent = request.header("Cookie").orEmpty()
        val names = sent.split(';').map { it.substringBefore('=').trim() }
        val added = visit.cookies.filter { it.name !in names && it.isFor(request) }
        if (added.isEmpty()) return chain.proceed(request)

        val cookies = listOf(sent).filter { it.isNotBlank() } + added.map { "${it.name}=${it.value}" }
        return chain.proceed(
            request.newBuilder()
                .header("Cookie", cookies.joinToString("; "))
                // A session is often tied to the browser it began in.
                .apply { visit.userAgent?.takeIf { it.isNotBlank() }?.let { header("User-Agent", it) } }
                .build()
        )
    }

    private fun HostCookie.isFor(request: okhttp3.Request): Boolean = runCatching {
        Cookie.Builder().name(name).value(value).path(path)
            .apply { if (hostOnly) hostOnlyDomain(domain) else domain(domain) }
            .apply { if (secure) secure() }
            .build()
            .matches(request.url)
    }.getOrDefault(false)
}

/** What `SiteWindows.visitFor` writes; every field defaulted, bound by name. */
internal data class HostVisit(
    val cookies: List<HostCookie> = emptyList(),
    val userAgent: String? = null,
)

internal data class HostCookie(
    val name: String = "",
    val value: String = "",
    val domain: String = "",
    val path: String = "/",
    val hostOnly: Boolean = true,
    val secure: Boolean = false,
)
