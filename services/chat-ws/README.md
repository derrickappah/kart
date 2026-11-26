# Kart Stateless WebSocket Chat & Presence Service (`kart-chat-ws`)

Horizontally scalable WebSocket gateway replacing global Supabase Realtime subscriptions at 150k–300k concurrent users.

## Features
- **JWT Verification**: Supports `SUPABASE_JWT_SECRET` (HS256) and Supabase JWKS (`ES256`/`RS256`).
- **Authorized Room Subscriptions**: Verifies `user:<id>` identity match and `conv:<id>` conversation participant membership (cached 5m in-memory LRU, backed by Postgres read replica or Supabase REST).
- **Reference-Counted Redis Pub/Sub**: Only subscribes to `ws:conv:<id>` / `ws:user:<id>` when at least one local client joins that room.
- **Ephemeral Presence**: Refreshes `SET online:<userId> <ts> EX 45` on auth and 25s heartbeats — zero database writes and zero global room broadcasts.
- **Health & Prometheus Metrics**: `GET /healthz`, `GET /readyz`, `GET /metrics`.

## Environment Variables
- `PORT` (default `8080`)
- `REDIS_URL` or `UPSTASH_REDIS_TCP_URL`
- `DATABASE_READ_REPLICA_URL` or `DATABASE_URL`
- `NEXT_PUBLIC_SUPABASE_URL`
- `SUPABASE_JWT_SECRET` (optional when JWKS URL is reachable)
- `SUPABASE_SERVICE_ROLE_KEY` (only if `DATABASE_URL` is omitted)
