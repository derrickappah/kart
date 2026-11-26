package cx.kart.app.utils

import android.net.Uri

object KartFormatters {

    enum class ImageVariant(val width: Int, val format: String, val quality: Int) {
        CARD(width = 480, format = "webp", quality = 75),
        DETAIL(width = 1200, format = "webp", quality = 82),
        AVATAR(width = 256, format = "webp", quality = 78)
    }

    private val TRUSTED_MEDIA_HOSTS = setOf(
        "cdn.kart.cx",
        "www.kart.cx",
        "kart.cx",
        "ldenazbzeidskjbqjxwe.supabase.co",
        "lh3.googleusercontent.com",
        "api.dicebear.com",
        "images.unsplash.com"
    )

    @JvmStatic
    fun isTrustedMediaUrl(rawUrl: String?): Boolean {
        if (rawUrl.isNullOrBlank()) return false
        val uri = runCatching { Uri.parse(rawUrl.trim()) }.getOrNull() ?: return false
        if (!"https".equals(uri.scheme, ignoreCase = true)) return false
        val host = uri.host?.lowercase() ?: return false

        return TRUSTED_MEDIA_HOSTS.contains(host) ||
            host.endsWith(".r2.dev") ||
            host.endsWith(".r2.cloudflarestorage.com")
    }

    /**
     * Appends Cloudflare Image Resizing query params when serving from cdn.kart.cx,
     * minimizing mobile data usage on feed cards while keeping crisp 1200px zoom on detail views.
     */
    @JvmStatic
    fun buildOptimizedImageUrl(rawUrl: String?, variant: ImageVariant = ImageVariant.CARD): String {
        if (rawUrl.isNullOrBlank()) return ""
        val trimmed = rawUrl.trim()
        val uri = runCatching { Uri.parse(trimmed) }.getOrNull() ?: return trimmed
        if (!"https".equals(uri.scheme, ignoreCase = true)) return trimmed
        val host = uri.host?.lowercase() ?: return trimmed
        if (host != "cdn.kart.cx") return trimmed

        return uri.buildUpon()
            .clearQuery()
            .apply {
                for (name in uri.queryParameterNames) {
                    if (name != "width" && name != "format" && name != "quality") {
                        for (value in uri.getQueryParameters(name)) {
                            appendQueryParameter(name, value)
                        }
                    }
                }
            }
            .appendQueryParameter("width", variant.width.toString())
            .appendQueryParameter("format", variant.format)
            .appendQueryParameter("quality", variant.quality.toString())
            .build()
            .toString()
    }
}
