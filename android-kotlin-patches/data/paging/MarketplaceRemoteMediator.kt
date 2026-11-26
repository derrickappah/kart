package cx.kart.app.data.paging

import androidx.paging.ExperimentalPagingApi
import androidx.paging.LoadType
import androidx.paging.PagingState
import androidx.paging.RemoteMediator
import androidx.room.withTransaction
import cx.kart.app.data.local.KartDatabase
import cx.kart.app.data.local.ProductEntity
import cx.kart.app.data.local.RemoteKeyEntity
import cx.kart.app.data.network.KartCursorApi
import cx.kart.app.utils.KartFormatters
import java.util.concurrent.TimeUnit

data class MarketplaceFilterSpec(
    val search: String? = null,
    val campus: String? = null,
    val category: String? = null,
    val condition: String? = null,
    val minPrice: Double? = null,
    val maxPrice: Double? = null,
    val sort: String = "newest"
) {
    fun cacheKey(): String = listOf(
        search.orEmpty(),
        campus.orEmpty(),
        category.orEmpty(),
        condition.orEmpty(),
        minPrice?.toString().orEmpty(),
        maxPrice?.toString().orEmpty(),
        sort
    ).joinToString("|")
}

@OptIn(ExperimentalPagingApi::class)
class MarketplaceRemoteMediator(
    private val filter: MarketplaceFilterSpec,
    private val database: KartDatabase,
    private val api: KartCursorApi
) : RemoteMediator<Int, ProductEntity>() {

    private val feedKey = "products:${filter.cacheKey()}"
    private val cacheTtlMs = TimeUnit.SECONDS.toMillis(90)

    override suspend fun initialize(): InitializeAction {
        val remoteKey = database.remoteKeyDao().getByFeedKey(feedKey) ?: return InitializeAction.LAUNCH_INITIAL_REFRESH
        val isFresh = System.currentTimeMillis() - remoteKey.updatedAtMs < cacheTtlMs
        return if (isFresh) InitializeAction.SKIP_INITIAL_REFRESH else InitializeAction.LAUNCH_INITIAL_REFRESH
    }

    override suspend fun load(
        loadType: LoadType,
        state: PagingState<Int, ProductEntity>
    ): MediatorResult {
        return try {
            val cursor: String? = when (loadType) {
                LoadType.REFRESH -> null
                LoadType.PREPEND -> return MediatorResult.Success(endOfPaginationReached = true)
                LoadType.APPEND -> {
                    val key = database.remoteKeyDao().getByFeedKey(feedKey)
                    if (key == null || !key.hasMore || key.nextCursor == null) {
                        return MediatorResult.Success(endOfPaginationReached = true)
                    }
                    key.nextCursor
                }
            }

            val pageSize = state.config.pageSize.coerceIn(10, 40)
            val response = api.getMarketplaceProducts(
                cursor = cursor,
                limit = pageSize,
                search = filter.search,
                campus = filter.campus,
                category = filter.category,
                condition = filter.condition,
                minPrice = filter.minPrice,
                maxPrice = filter.maxPrice,
                sort = filter.sort
            )

            val now = System.currentTimeMillis()
            database.withTransaction {
                val baseIndex = if (loadType == LoadType.REFRESH) {
                    database.productDao().clearByFeedKey(feedKey)
                    database.remoteKeyDao().clearByFeedKey(feedKey)
                    0
                } else {
                    database.productDao().countByFeedKey(feedKey)
                }

                val entities = response.products.mapIndexed { idx, dto ->
                    val rawThumb = dto.images?.firstOrNull() ?: dto.imageUrl
                    ProductEntity(
                        id = dto.id,
                        feedKey = feedKey,
                        positionIndex = baseIndex + idx,
                        title = dto.title,
                        price = dto.price,
                        imageUrl = rawThumb?.let { KartFormatters.buildOptimizedImageUrl(it, KartFormatters.ImageVariant.CARD) },
                        campus = dto.campus,
                        category = dto.category,
                        condition = dto.condition,
                        sellerId = dto.sellerId,
                        isBoosted = dto.isBoosted,
                        isFeatured = dto.isFeatured,
                        viewsCount = dto.viewsCount,
                        createdAt = dto.createdAt,
                        cachedAtMs = now
                    )
                }

                database.productDao().insertAll(entities)
                database.remoteKeyDao().upsert(
                    RemoteKeyEntity(
                        feedKey = feedKey,
                        nextCursor = response.nextCursor,
                        hasMore = response.hasMore,
                        updatedAtMs = now
                    )
                )
            }

            MediatorResult.Success(endOfPaginationReached = !response.hasMore || response.nextCursor == null)
        } catch (t: Throwable) {
            MediatorResult.Error(t)
        }
    }
}
