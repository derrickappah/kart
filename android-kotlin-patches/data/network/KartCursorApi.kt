package cx.kart.app.data.network

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

@Serializable
data class ProductDto(
    val id: String,
    val title: String,
    val price: Double,
    @SerialName("image_url") val imageUrl: String? = null,
    val images: List<String>? = null,
    val condition: String? = null,
    val campus: String? = null,
    val category: String? = null,
    @SerialName("seller_id") val sellerId: String? = null,
    @SerialName("is_boosted") val isBoosted: Boolean = false,
    @SerialName("is_featured") val isFeatured: Boolean = false,
    @SerialName("views_count") val viewsCount: Int = 0,
    @SerialName("created_at") val createdAt: String = ""
)

@Serializable
data class MarketplacePageResponse(
    val products: List<ProductDto> = emptyList(),
    val hasMore: Boolean = false,
    val nextCursor: String? = null,
    val source: String? = null
)

@Serializable
data class CursorListResponse(
    val items: List<JsonObject> = emptyList(),
    val hasMore: Boolean = false,
    val nextCursor: String? = null
)

@Serializable
data class OrdersCursorResponse(
    val orders: List<JsonObject> = emptyList(),
    val hasMore: Boolean = false,
    val nextCursor: String? = null
)

@Serializable
data class WalletTransactionsResponse(
    val transactions: List<JsonObject> = emptyList(),
    val hasMore: Boolean = false,
    val nextCursor: String? = null
)

@Serializable
data class NotificationsCursorResponse(
    val notifications: List<JsonObject> = emptyList(),
    val unreadCount: Int = 0,
    val hasMore: Boolean = false,
    val nextCursor: String? = null
)

@Serializable
data class PresignRequest(
    val bucket: String = "products",
    val contentType: String,
    val fileSize: Long,
    val conversationId: String? = null
)

@Serializable
data class PresignResponse(
    val provider: String,
    val uploadUrl: String,
    val method: String = "PUT",
    val objectKey: String,
    val publicUrl: String,
    val isPrivate: Boolean = false,
    val expiresIn: Int = 300,
    val headers: Map<String, String> = emptyMap()
)

interface KartCursorApi {

    @GET("api/marketplace/products")
    suspend fun getMarketplaceProducts(
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 12,
        @Query("search") search: String? = null,
        @Query("campus") campus: String? = null,
        @Query("category") category: String? = null,
        @Query("condition") condition: String? = null,
        @Query("minPrice") minPrice: Double? = null,
        @Query("maxPrice") maxPrice: Double? = null,
        @Query("sort") sort: String = "newest"
    ): MarketplacePageResponse

    @GET("api/orders")
    suspend fun getOrders(
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 20,
        @Query("role") role: String = "buyer",
        @Query("status") status: String? = null
    ): OrdersCursorResponse

    @GET("api/wallet/transactions")
    suspend fun getWalletTransactions(
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 25,
        @Query("type") type: String? = null
    ): WalletTransactionsResponse

    @GET("api/wishlist")
    suspend fun getWishlist(
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 20
    ): CursorListResponse

    @GET("api/notifications")
    suspend fun getNotifications(
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 25,
        @Query("unreadOnly") unreadOnly: Boolean = false
    ): NotificationsCursorResponse

    @GET("api/reviews")
    suspend fun getReviews(
        @Query("productId") productId: String? = null,
        @Query("sellerId") sellerId: String? = null,
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 20
    ): CursorListResponse

    @GET("api/messages")
    suspend fun getConversations(
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 25
    ): JsonObject

    @GET("api/messages/{conversationId}")
    suspend fun getConversationMessages(
        @Path("conversationId") conversationId: String,
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 50
    ): JsonObject

    @POST("api/messages/{conversationId}")
    suspend fun sendConversationMessage(
        @Path("conversationId") conversationId: String,
        @Body payload: Map<String, String>
    ): JsonObject

    @GET("api/presence")
    suspend fun getPresenceBatch(
        @Query("userIds") userIdsCsv: String
    ): JsonObject

    @GET("api/admin/console/{resource}")
    suspend fun getAdminConsolePage(
        @Path("resource") resource: String,
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 25,
        @Query("search") search: String? = null,
        @Query("status") status: String? = null,
        @Query("campus") campus: String? = null
    ): CursorListResponse

    @POST("api/uploads/presign")
    suspend fun requestPresignedUpload(
        @Body body: PresignRequest
    ): PresignResponse

    @POST("api/orders/create")
    suspend fun createOrder(
        @Header("Idempotency-Key") idempotencyKey: String,
        @Body body: JsonObject
    ): JsonObject
}
