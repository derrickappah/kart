# Kart Kotlin Android Client 10M-Scale Patches

> **Note**: This workspace (`kart`) hosts the Next.js (`www.kart.cx`) web/API platform, Supabase SQL migrations, workers, and Capacitor Android wrapper (`android/`). The standalone native Kotlin Android app repository lives separately, so these production-ready Kotlin/Gradle drop-in files are delivered here for direct integration into that repo without breaking existing API contracts.

## Included Modules

1. **`build.gradle.kts.snippet`**: Dependencies for Room (`2.6.1`), Paging 3 (`3.3.5`), Firebase App Check (Play Integrity), OkHttp (`4.12.0`), Retrofit (`2.11.0`), and Coil (`2.7.0`).
2. **`utils/KartFormatters.kt`**:
   - Updates `isTrustedMediaUrl` to allow `cdn.kart.cx`, `*.r2.dev`, `*.r2.cloudflarestorage.com` alongside legacy Supabase storage hosts.
   - Adds `buildOptimizedImageUrl(rawUrl, ImageVariant.CARD | DETAIL | AVATAR)` injecting Cloudflare Image Resizing params (`?width=480&format=webp&quality=75` for feed cards, `width=1200` for product detail).
3. **`data/local/KartDatabase.kt`**: Offline-first Room entities & DAOs (`ProductEntity`, `OrderEntity`, `ChatMessageEntity`, `RemoteKeyEntity`) replacing in-memory lists and raw JSON caches.
4. **`data/paging/MarketplaceRemoteMediator.kt`**: Paging 3 `@OptIn(ExperimentalPagingApi::class)` `RemoteMediator` driving cursor-based `GET /api/marketplace/products?cursor=...` inside `database.withTransaction`.
5. **`data/network/KartCursorApi.kt`**: Retrofit interfaces & DTOs for all cursor-paginated endpoints (`/api/marketplace/products`, `/api/orders`, `/api/wallet/transactions`, `/api/wishlist`, `/api/notifications`, `/api/reviews`, `/api/messages`, `/api/messages/{conversationId}`, `/api/presence`, `/api/admin/console/{resource}`).
6. **`data/network/AppCheckInterceptor.kt`**: OkHttp interceptor attaching Firebase App Check (`X-Firebase-AppCheck`) on auth, OTP, checkout, and wallet mutations, plus deterministic `Idempotency-Key` headers.
7. **`data/upload/DirectR2Uploader.kt`**: Direct-to-R2 streaming uploader calling `POST /api/uploads/presign`, streaming bytes via OkHttp `PUT` straight to Cloudflare R2 (bypassing Vercel 4.5 MB limits), with automatic `/api/upload` fallback.
