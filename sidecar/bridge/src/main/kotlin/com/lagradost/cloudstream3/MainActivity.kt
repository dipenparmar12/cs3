package com.lagradost.cloudstream3

import androidx.appcompat.app.AppCompatActivity
import com.lagradost.cloudstream3.utils.Event

/**
 * Stub for CloudStream's main activity.
 */
open class MainActivity : AppCompatActivity() {
    companion object {
        @JvmStatic
        var mainActivity: MainActivity? = null

        /*
         * Upstream's events, by the same names. Extensions subscribe to them in
         * load(); Ultima lost every provider to the missing
         * bookmarksUpdatedEvent (2026-12-12). Nothing on desktop raises them,
         * so a subscriber is kept and never called.
         */
        val afterPluginsLoadedEvent = Event<Boolean>()
        val mainPluginsLoadedEvent = Event<Boolean>()
        val afterRepositoryLoadedEvent = Event<Boolean>()
        val bookmarksUpdatedEvent = Event<Boolean>()
        val reloadHomeEvent = Event<Boolean>()
        val reloadLibraryEvent = Event<Boolean>()
        val reloadAccountEvent = Event<Boolean>()
    }
}
