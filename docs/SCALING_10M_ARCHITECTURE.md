# Kart (`www.kart.cx`) — 10,000,000-User Production Architecture & Rollout Blueprint

## 1. Capacity Model & SLO Targets

| Metric | Early Traction | Target Production Scale |
|---|---|---|
| Registered Users | ~10k–100k | **10,000,000** |
| Daily Active Users (DAU) | ~5k | **1,000,000 – 2,000,000** |
| Peak Concurrent Users | ~1k | **150,000 – 300,000** |
| Peak Request Rate | ~100 rps | **10,000 – 25,000 req/sec** |
| Primary DB Read/Write Split | Single Supabase Postgres | **1 Primary (16–32 vCPU) + 2–3 Read Replicas** behind **Supavisor Transaction Pooler (`:6543`, `prepare: false`)** |
| Feed / Search p95 Latency | >400ms (ILIKE + OFFSET) | **< 50ms** (Edge CDN / Redis ZSET / Meilisearch or Typesense) |
| Search / Feed DB Query Budget | Unbounded scans | **0 `ILIKE '%...%'`**, **0 `OFFSET`**, **< 50ms p95 Postgres statement budget** |
| Media Egress Cost (50 TB/mo) | High origin egress | **\$0 egress via Cloudflare R2 (`cdn.kart.cx`) + Cloudflare Images resizing** |

### Workload Mix (200k Concurrent Simulation)
- **50%** Home & Marketplace Browse / Search (`GET /api/home`, `GET /api/marketplace/products`, `GET /api/campuses`, `GET /api/platform/settings`)
- **20%** Product Detail & Telemetry Counters (`GET /api/profiles/[id]`, `POST /api/products/[id]/increment-views`, `POST /api/products/[id]/increment-shares`, `POST /api/ads/track`)
- **20%** Chat, Unread Badges, Presence & Real-Time WS (`GET /api/messages`, `GET /api/messages/[conversationId]`, `POST /api/messages/[conversationId]`, `GET /api/messages/unread-count`, `GET / POST /api/presence`, `services/chat-ws`)
- **10%** Checkout, Wallets, Idempotency & Paystack Webhooks (`POST /api/orders/create`, `POST /api/orders/pay-with-wallet`, `POST /api/paystack/webhook`)

---

## 2. Prioritized Execution Plan & Remediation Summary

### Phase 0 — Critical Security & Financial Correctness (Immediate)
1. **RPC & Balance Integrity (`2026112602_financial_ledger_and_idempotency.sql`)**:
   - `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO service_role;` on all financial `SECURITY DEFINER` RPCs (`execute_wallet_payment`, `execute_wallet_withdrawal`, `execute_escrow_release`, `execute_wallet_deposit`, `execute_paystack_order_fulfillment`, `execute_admin_order_refund`, `claim_withdrawal_for_payout`, `finalize_withdrawal_payout`).
   - Enforce `quantity >= 1 AND quantity <= 100` (integer) in both routes and SQL RPC to block negative-quantity wallet-credit exploits.
   - Fix `wallet_transactions.reference` `UNIQUE` collision by namespacing ledger references (`purchase:<orderId>`, `escrow_hold:<orderId>`, `escrow_release:<orderId>`, `refund:<orderId>`, `deposit:<ref>`, `withdrawal:<reqId>`).
   - Enforce strict double-entry journals (`ledger_accounts` + `ledger_entries` via `post_double_entry_journal`) and `paystack_webhook_events` deduplication + `idempotency_keys`.
   - Fix Paystack webhook (`app/api/paystack/webhook/route.js`): verify HMAC-SHA512 via `crypto.timingSafeEqual` **before** `JSON.parse`, stop logging `hash_prefix`, validate `GHS` currency & exact amounts on all branches, add `transfer.success`/`transfer.failed`/`transfer.reversed` handlers.
   - Lock down withdrawal payouts (`Pending -> Processing -> Approved/Rejected` with deterministic transfer ref `wd_<uuid>`, checking `verifyTransfer()` on retry, never resetting to `Pending` on post-transfer DB errors, and never trusting client-supplied `amount` or `userId`).
2. **Auth, Upload & Injection Hardening**:
   - Eliminate cross-user file overwrite IDOR & SVG/HTML stored XSS in `app/api/upload/route.js` (strict MIME allowlist, magic-byte validation, 5 MB cap, user-scoped object keys, private signed URLs for `verifications`/`chat-attachments`), and replace proxying with direct presigned R2 uploads (`POST /api/uploads/presign`, `POST /api/media/sign`).
   - Eliminate Reflected XSS in `app/api/auth/callback/route.js` and `app/api/payment-redirect/route.js`, Open Redirect in `app/api/auth/confirm/route.js` and `app/api/paystack/initiate/route.js`, PostgREST `.or()` filter injection in `lib/userBlocks.js`, `lib/marketplaceFeed.js`, and `app/api/subscriptions/manual-activate/route.js`.
   - Enforce atomic OTP verification via `verify_user_otp` (`2026112605_otp_atomic_rpc.sql`), fix `20260829_fix_otp_rls.sql` unquoted `DROP POLICY` syntax, separate `delivery_pin_attempts` from `delivery_otp_attempts`, and close payment reference replay in `paystack/verify` and `subscriptions/manual-activate`.
   - Disable diagnostic/mutation GET endpoints (`debug-status`, `wallet/diagnostic`, `wallet/withdraw-diagnostic`, `webhook-logs`) in production, and require admin auth on `GET /api/admin/subscription-plans`.

### Phase 1 — Caching, Search, Keyset Pagination & Rate Limiting
1. **Redis + Edge SWR (`lib/redis.js`, `lib/cache.js`, `lib/rateLimit.js`)**:
   - Separate runtime `redis` (`cache: 'no-store'`) from ISR `redisStatic` (`cache: 'force-cache'`).
   - Replace `redis.keys()` with O(1) namespace epochs (`ns:marketplace:feed`, `ns:home`, `ns:settings`, `ns:campuses`).
   - Stampede-protected `getOrSetSWR` (in-process singleflight + `SET NX PX` lock + stale background refresh).
   - Sliding-window `@upstash/ratelimit` across auth, OTP, checkout, upload, report, search, counters, and presence.
2. **Keyset Pagination + Dedicated Search + ZSET Feeds (`lib/pagination.js`, `lib/searchEngine.js`, `lib/feedEngine.js`, `lib/marketplaceFeed.js`)**:
   - 3-tier marketplace execution: **Meilisearch/Typesense HA** (with 300ms timeout + 3-strike circuit breaker) -> **Redis ZSET precomputed candidate feeds** -> **Read-Replica Postgres FTS (`search_vector`) & keyset cursor** (`(created_at, id) < ($ts, $id)`). Zero `ILIKE '%...%'` or `md5` scans.
   - New cursor-paginated endpoints: `/api/orders`, `/api/wallet/transactions`, `/api/messages`, `/api/messages/[conversationId]`, `/api/notifications`, `/api/reviews`, `/api/admin/console/[resource]`, plus cursor-aware `/api/marketplace/products`, `/api/wishlist`, `/api/follow/list`.

### Phase 2 — Write-Behind Counters, Outbox Queue & Media R2 CDN
1. **Write-Behind Counters (`lib/counters.js`, `/api/internal/workers/flush-counters`)**:
   - Buffer product views/shares (with per-viewer TTL dedupe + HyperLogLog unique daily counts) and ad views/clicks in Redis hashes; drain atomically via Lua and batch-flush to Postgres every 30–60s via `flush_product_counters`, `flush_ad_counters`, and `flush_ad_daily_stats`.
   - Maintain O(1) per-user Redis unread conversation hashes (`unread:msg:<userId>`) backed by `conversation_read_state` (eliminating the full `conversations` scan in `/api/messages/unread-count`).
2. **Transactional Outbox (`2026112603_transactional_outbox.sql`, `lib/outbox.js`, `lib/workers/outboxProcessor.js`, `workers/outbox-worker.mjs`)**:
   - Drop `pg_net` trigger `on_notification_created`; write `push.dispatch`, `search.product.upsert/delete`, `feed.invalidate`, `email.send`, and `ws.event` rows atomically in `outbox_events`.
   - Batch FCM HTTP v1 calls with `messaging.sendEach` (up to 500/call) and retry with exponential backoff to DLQ.
3. **Cloudflare R2 + CDN Resizing (`lib/r2.js`, `POST /api/uploads/presign`, `POST /api/media/sign`)**:
   - Presigned PUT URLs (5 MB cap, validated MIME, user-scoped keys) direct to `cdn.kart.cx` R2 bucket.
   - Cloudflare Images resizing (`width=480&format=webp&quality=75` cards, `width=1200` detail); private `verifications` and `chat-attachments` served exclusively via short-TTL signed URLs.

### Phase 3 — High-Scale WebSocket Chat, Partitioning & Observability
1. **Dedicated WebSocket Service (`services/chat-ws/server.mjs`)**:
   - Stateless Node + `ws` + Redis Pub/Sub pods verifying Supabase JWT via JWKS, maintaining `online:<userId>` TTL 45s presence keys, replacing global unfiltered `postgres_changes` subscriptions (`useUnreadMessagesCount.js`, `ConversationList.js`).
   - Query presence only for the visible 20–40 inbox peers via `GET /api/presence`.
2. **Partitioning & Archival (`2026112604_partitioning_and_archival.sql`)**:
   - Monthly/quarterly range partitions (`messages_v2`, `ad_campaigns_v2`, `notifications_v2`, `wallet_transactions_v2`) + automated `ensure_time_partitions` + `purge_expired_ephemeral_records` + `pg_cron` jobs (including `expire_completed_promotions()`).
3. **Terraform, Observability & k6 (`infra/`, `lib/telemetry.js`, `instrumentation.js`, `loadtests/k6/`)**:
   - Provisioning specs for Primary + Read Replicas + Supavisor + Upstash Redis + Meilisearch HA + R2 + ECS WebSocket cluster.
   - OpenTelemetry spans + Sentry capture + 50ms slow-query budget + k6 load tests up to 200k VUs.

---

## 3. Redis Key & TTL Registry

| Key / Pattern | Type | TTL | Purpose & Invalidation |
|---|---|---|---|
| `ns:marketplace:feed` | String (int epoch) | None | Namespace version for marketplace feed cache keys; bumped via `INCR` on product/ad writes |
| `ns:home` | String (int epoch) | None | Namespace version for `/api/home` payload |
| `marketplace:feed:v3:<ns>:<hash>` | String (JSON) | 20s fresh / 60s stale | Cached marketplace feed pages (`getOrSetSWR`) |
| `home:payload:v2:<ns>` | String (JSON) | 60s fresh / 180s stale | Cached `/api/home` hero + featured + latest bundle |
| `home:ads:active` / `home:products:latest` | String (JSON) | 60s fresh / 180s stale | Legacy/SSR home component cache keys; invalidated on product/ad/verification writes |
| `settings:platform` / `settings:public:v1` | String (JSON) | 300s | `platform_settings` full/public maps; deleted on `PUT /api/admin/settings` |
| `campuses:all:v1` | String (JSON) | 600s | `campus_locations` list; deleted on campus admin changes |
| `plans:subscription` / `system:is_subscription_free` | String (JSON) | 300s / 120s | Subscription plans & free-mode flag; deleted on plan CRUD |
| `paystack:banks:<currency>` | String (JSON) | 3600s | Paystack bank/MoMo directory avoiding repeated external calls |
| `product:card:v1:<productId>` | String (JSON) | 300s | Cached hydrated product card for O(1) ZSET `MGET` hydration |
| `product:<productId>:details` | String (JSON) | 120s | Product detail payload; deleted on status/promo/order/review changes |
| `profile:public:v2:<userId>` | String (JSON) | 120s | Public profile + denormalized follow counts; deleted on profile/follow/verification updates |
| `feed:zset:global:newest` | ZSET | Rebuilt every 90s | Score = `epoch_ms`; max 5000 active candidate IDs |
| `feed:zset:global:trending` | ZSET | Rebuilt every 90s | Score = engagement + promotion boost + recency decay |
| `feed:zset:campus:<slug>:newest` / `:trending` | ZSET | Rebuilt every 90s | Campus-partitioned candidate IDs |
| `feed:zset:category:<slug>:newest` | ZSET | Rebuilt every 90s | Category-partitioned candidate IDs |
| `feed:zset:promoted:active` | ZSET | Rebuilt every 90s | Active promoted candidate IDs |
| `lock:swr:<cacheKey>` | String (`SET NX PX`) | 5s | Singleflight stampede protection lock |
| `lock:idem:<scope>:<keyHash>` | String (`SET NX EX`) | 30s | Distributed mutex during in-flight idempotent payment/order operations |
| `wb:product:views` / `wb:product:shares` | Hash (`productId -> delta`) | Drained every 30s | Write-behind product counter deltas flushed via `flush_product_counters` |
| `wb:ad:views` / `wb:ad:clicks` | Hash (`adId -> delta`) | Drained every 30s | Write-behind ad counter deltas + `wb:ad:daily:<YYYY-MM-DD>` |
| `hll:product:views:<YYYY-MM-DD>:<productId>` | HyperLogLog (`PFADD`) | 48h | Unique daily viewers per listing |
| `dedupe:view:<productId>:<viewerKey>` | String (`SET NX EX`) | 300s | Per-viewer view deduplication window |
| `unread:msg:<userId>` | Hash (`convId -> count`) | 86400s | O(1) `HGETALL` unread count & unread conversation IDs |
| `online:<userId>` | String (`"1"`) | 45s | Heartbeat online presence key queried in batch via `MGET` |
| `last_seen:<userId>` | String (ISO8601) | 7d | Last-seen timestamp for offline inbox peers |
| `rl:<bucket>:<ip|userId>` | Ratelimit ZSET/Hash | Window TTL | `@upstash/ratelimit` sliding-window counters |
| `ws:conv:<conversationId>` / `ws:user:<userId>` | Pub/Sub Channel | Ephemeral | Real-time chat message, read-receipt, and unread badge fan-out |

---

## 4. Transactional Outbox & Queue Event Contracts

| `event_type` | `aggregate_type` | `dedupe_key` Format | Payload Contract | Consumer Behavior | Retry / DLQ Policy |
|---|---|---|---|---|---|
| `push.dispatch` | `notification` | `push:notif:<notification_id>` | `{ notification_id, user_id, sender_id, type, title, message, related_order_id }` | Checks `user_blocks` & `notification_prefs`, loads active `push_subscriptions` (`.limit(50)`), batches FCM via `messaging.sendEach` (500/batch) + Web Push VAPID (`Promise.allSettled`), bulk-deactivates invalid tokens | `max_attempts = 6`, exp backoff `15s * 2^attempt` (capped ~1h), then `status = 'dead_letter'` |
| `search.product.upsert` | `product` | `search:upsert:<product_id>:<updated_epoch>` | `{ product_id, status, title, category, campus, price }` | Hydrates latest product row (plus seller `is_verified`) from Primary/Replica and upserts to Meilisearch/Typesense if `Active`, or deletes otherwise; warms `product:card:v1:<id>` | `max_attempts = 8`, exp backoff, then `dead_letter` |
| `search.product.delete` | `product` | `search:delete:<product_id>:<epoch>` | `{ product_id }` | Removes document from Meilisearch/Typesense and deletes `product:card:v1:<id>` | `max_attempts = 8`, then `dead_letter` |
| `feed.invalidate` | `product` | `feed:inv:<product_id>:<epoch>` | `{ product_id, campus, category }` | Bumps `ns:marketplace:feed` & `ns:home`, clears `product:<id>:details` | `max_attempts = 5`, then `dead_letter` |
| `email.send` | `email` | `email:<scope>:<id>` | `{ to, subject, html, text }` | Dispatches via Resend REST API with 8s timeout | `max_attempts = 5`, then `dead_letter` |
| `ws.event` | `conversation` | `ws:<conv_id>:<msg_id>` | `{ channel, event, data }` | Publishes to Redis Pub/Sub `ws:conv:<id>` & `ws:user:<recipient>` for connected WS pods | `max_attempts = 3`, best-effort |

---

## 5. Backward-Compatible API Contract Matrix

| Endpoint | Compatibility Guarantee | 10M-Scale Enhancement |
|---|---|---|
| `GET /api/marketplace/products` | Keeps `{ products, hasMore, error }` and all query params (`page`, `limit`, `search`, `campus`, `category`, `condition`, `minPrice`, `maxPrice`, `sort`) | Adds optional `cursor` param & `nextCursor` field; routes search to Meilisearch/Typesense -> ZSET -> Postgres FTS; `search` rate limit; `s-maxage=15, stale-while-revalidate=60` |
| `GET /api/home` *(new)* | Public JSON bundle `{ heroProducts, featuredProducts, latestProducts, categories, generatedAt }` | Redis SWR (60s/180s) + Edge CDN `s-maxage=30, stale-while-revalidate=120` |
| `GET /api/platform/settings` *(new)* | Public JSON `{ settings, maintenanceMode }` | Safe public subset cached in Redis (300s) + Edge CDN |
| `GET /api/campuses` *(new)* | Public JSON `{ campuses }` | Read-replica `campus_locations` cached in Redis (600s) |
| `GET /api/profiles/[id]` *(new)* | Public JSON `{ profile }` (never selects PII/PIN hashes) | Read-replica + Redis cache (120s) + denormalized follow counts |
| `GET /api/orders` *(new)* | `{ orders, nextCursor, hasMore }` | Keyset pagination `(created_at, id) < (ts, id)` on buyer/seller index |
| `GET /api/wallet/transactions` *(new)* | `{ transactions, nextCursor, hasMore }` | Keyset pagination on `wallet_transactions` |
| `GET /api/messages` *(new)* & `GET/POST /api/messages/[conversationId]` *(new)* | `{ conversations / messages, nextCursor, hasMore }` | Uses `conversations.last_message_*`, `conversation_read_state`, keyset history, Redis unread hash, WS Pub/Sub |
| `GET /api/notifications` *(new)* & `GET /api/reviews` *(new)* | `{ notifications / reviews, nextCursor, hasMore }` | Keyset pagination on `(created_at, id)` |
| `GET/POST /api/presence` *(new)* | `GET ?userIds=...` -> `{ presence }`; `POST` -> `{ ok: true }` | Redis `MGET online:<id>` capped at 40 visible peers; 45s TTL heartbeat |
| `GET /api/admin/console/[resource]` *(new)* | `{ items, nextCursor, hasMore, kpis? }` | Server-side cursor pagination & filtering for Admin (`users`, `products`, `orders`, `withdrawals`, `reports`, `verifications`, `transactions`, `analytics`) |
| `POST /api/uploads/presign` *(new)* & `POST /api/media/sign` *(new)* | `{ uploadUrl, objectKey, publicUrl, expiresIn, headers }` / `{ signedUrl, expiresIn }` | Direct-to-R2 SigV4 PUT (5 MB max, MIME validated) & short-TTL signed URLs for `verifications` & `chat-attachments` |
| `POST /api/upload` | Keeps `{ success: true, publicUrl, filePath }` | Hardened (MIME + magic bytes + 5 MB cap + user-scoped key), uploads to R2 when configured, returns signed URL for private buckets, sets `Deprecation: true` |
| `POST /api/products/[id]/increment-views`, `increment-shares`, `POST /api/ads/track` | Keeps `{ success: true }` / `{ message }` | Zero synchronous DB writes; Redis write-behind buffering + dedupe + rate limiting |
| `GET /api/messages/unread-count` & `POST /api/messages/mark-read` | Keeps `{ unreadCount, unreadConversations }` / `{ success: true, count }` | O(1) Redis `HGETALL` + `conversation_read_state` backfill; `mark_conversation_read` RPC |
| `POST /api/orders/*`, `/api/wallet/*`, `/api/paystack/*`, `/api/promotions/*`, `/api/subscriptions/*`, `/api/admin/withdrawals/*` | Preserves all existing success/error shapes | Adds `Idempotency-Key` support, App Check verification, rate limiting, atomic SQL RPCs, double-entry ledger, and cache invalidation |

---

## 6. Verification & Rollout Gates

1. **Automated Unit & Contract Verification**: `npm test` (`node --test tests/*.test.mjs`) validating cursor encoding/decoding, Redis SWR/rate-limit behavior, R2 SigV4 presigning/MIME/CDN resizing, write-behind counter batching, Paystack HMAC/double-entry/idempotency logic, outbox/search circuit breaker, and SQL migration invariants.
2. **Next.js Production Build**: `npm run build` verifying zero compilation, bundling, or route export issues across Next.js 16 App Router + Instrumentation.
3. **Standalone Service Syntax Checks**: `node --check services/chat-ws/server.mjs` and `node --check workers/outbox-worker.mjs`.
4. **Load & Soak Testing (`loadtests/k6/`)**: Run `kart_10m_mixed_workload.js` and `soak_and_spike.js` against staging before cutover, verifying:
   - Browse/Search p95 < 150ms, p99 < 350ms
   - Checkout/Idempotency p95 < 400ms, 0 duplicate ledger entries
   - Chat/Presence p95 < 100ms
   - Error rate < 0.1% and DB slow queries > 50ms p95 investigated via `infra/postgres/slow_query_budget.sql`.
