package com.lagradost.cloudstream3.utils

import com.lagradost.cloudstream3.CloudStreamApp
import com.lagradost.cloudstream3.Score
import com.lagradost.cloudstream3.SearchQuality
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.TvType

/**
 * The part of upstream's `:app` `DataStoreHelper` extensions link against:
 * local accounts and resume-watching records.
 *
 * Ultima (phisher98's `builds` copy, the one installs pick) backs up and
 * restores accounts and reads resume-watching rows; without this class it
 * failed at load with `NoClassDefFoundError` (2026-12-12).
 *
 * Names, types and nullability are upstream's: these bind through Jackson by
 * constructor parameter name (see `AniListApi`). `accounts` and
 * `selectedKeyIndex` are stored as upstream's `PreferenceDelegate` stores them,
 * through `CloudStreamApp`'s keys, so an extension reads back what it wrote and
 * starts from upstream's defaults (no accounts, index 0). The desktop's viewer
 * profiles are not offered here: they are not Android accounts.
 *
 * Nothing on desktop produces a [ResumeWatchingResult]; the type exists so an
 * extension that checks for one links.
 */
object DataStoreHelper {
    const val TAG = "data_store_helper"

    data class Account(
        val keyIndex: Int,
        val name: String,
        val customImage: String? = null,
        val defaultImageIndex: Int,
        val lockPin: String? = null,
    )

    data class PosDur(
        val position: Long,
        val duration: Long,
    )

    data class ResumeWatchingResult(
        override val name: String,
        override val url: String,
        override val apiName: String,
        override var type: TvType? = null,
        override var posterUrl: String?,
        val watchPos: PosDur?,
        override var id: Int?,
        val parentId: Int?,
        val episode: Int?,
        val season: Int?,
        val isFromDownload: Boolean,
        override var quality: SearchQuality? = null,
        override var posterHeaders: Map<String, String>? = null,
        override var score: Score? = null,
    ) : SearchResponse

    var accounts: Array<Account>
        get() = CloudStreamApp.getKey("$TAG/account", Array<Account>::class.java) ?: arrayOf()
        set(value) = CloudStreamApp.setKey("$TAG/account", value)

    var selectedKeyIndex: Int
        get() = CloudStreamApp.getKey("$TAG/account_key_index", Int::class.javaObjectType) ?: 0
        set(value) = CloudStreamApp.setKey("$TAG/account_key_index", value)
}
