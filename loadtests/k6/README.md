# Kart 10M-User k6 Load Testing Suite

## Target SLOs (200k Concurrent Users / 10k–25k req/sec Distributed)
- **Workload Mix**: 50% Home/Marketplace Search (`browse_home_search`), 20% Product Detail + Write-Behind Views (`product_detail_views`), 20% Chat/Presence/WebSocket (`chat_presence_ws`), 10% Checkout & HMAC-Signed Paystack Webhooks (`checkout_and_webhooks`).
- **Browse p95 / p99**: `< 150ms` / `< 350ms`
- **Detail & Chat p95 / p99**: `< 200ms` / `< 450ms`
- **Checkout & Webhook p95 / p99**: `< 400ms` / `< 800ms`
- **5xx / Transport Error Rate**: `< 0.5%` (`rate<0.005`)

## Running Locally (Staging Smoke Check)
```bash
k6 run -e BASE_URL=http://127.0.0.1:3000 -e TARGET_VUS=500 -e DURATION=2m loadtests/k6/kart_10m_mixed_workload.js
```

## Running Distributed 200k Concurrent User Benchmark (10 k6 Cloud / Kubernetes Runners x 20k VUs)
```bash
# Shard 0..9 on distributed k6 Operator pods:
k6 run \
  -e BASE_URL=https://www.kart.cx \
  -e WS_URL=wss://ws.kart.cx \
  -e TARGET_VUS=20000 \
  -e DURATION=15m \
  -e AUTH_TOKEN="$K6_BEARER_TOKEN" \
  -e PAYSTACK_SECRET_KEY="$PAYSTACK_TEST_SECRET" \
  -e SAMPLE_PRODUCT_ID="$K6_SAMPLE_PRODUCT_ID" \
  loadtests/k6/kart_10m_mixed_workload.js
```

After each run, execute `infra/postgres/slow_query_budget.sql` against the Postgres primary/read-replica to verify zero queries exceed the `50ms` mean latency budget.
