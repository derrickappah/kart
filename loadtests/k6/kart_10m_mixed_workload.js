import http from 'k6/http';
import ws from 'k6/ws';
import crypto from 'k6/crypto';
import { check, group, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'https://www.kart.cx').replace(/\/+$/, '');
const WS_URL = (__ENV.WS_URL || '').trim();
const TARGET_VUS = Math.max(10, parseInt(__ENV.TARGET_VUS || '2000', 10));
const DURATION = __ENV.DURATION || '5m';
const AUTH_TOKEN = __ENV.AUTH_TOKEN || '';
const PAYSTACK_SECRET_KEY = __ENV.PAYSTACK_SECRET_KEY || '';
const SAMPLE_PRODUCT_ID = __ENV.SAMPLE_PRODUCT_ID || '00000000-0000-4000-8000-000000000001';
const SAMPLE_PEER_IDS = __ENV.SAMPLE_PEER_IDS || '00000000-0000-4000-8000-000000000002,00000000-0000-4000-8000-000000000003';
const ALLOW_UNAUTH = __ENV.ALLOW_UNAUTH === 'true';

const browseTrend = new Trend('kart_browse_duration', true);
const detailTrend = new Trend('kart_detail_duration', true);
const chatTrend = new Trend('kart_chat_duration', true);
const checkoutTrend = new Trend('kart_checkout_duration', true);
const sloErrorRate = new Rate('kart_slo_errors');

// Allocate 50% Browse, 20% Detail, 20% Chat/Presence, 10% Checkout/Webhooks
const vusBrowse = Math.max(1, Math.round(TARGET_VUS * 0.50));
const vusDetail = Math.max(1, Math.round(TARGET_VUS * 0.20));
const vusChat = Math.max(1, Math.round(TARGET_VUS * 0.20));
const vusCheckout = Math.max(1, Math.round(TARGET_VUS * 0.10));

export const options = {
  discardResponseBodies: false,
  scenarios: {
    browse_home_search: {
      executor: 'ramping-vus',
      exec: 'browseScenario',
      startVUs: 0,
      stages: [
        { duration: '30s', target: vusBrowse },
        { duration: DURATION, target: vusBrowse },
        { duration: '30s', target: 0 },
      ],
      tags: { workload: 'browse' },
    },
    product_detail_views: {
      executor: 'ramping-vus',
      exec: 'detailScenario',
      startVUs: 0,
      stages: [
        { duration: '30s', target: vusDetail },
        { duration: DURATION, target: vusDetail },
        { duration: '30s', target: 0 },
      ],
      tags: { workload: 'detail' },
    },
    chat_presence_ws: {
      executor: 'ramping-vus',
      exec: 'chatScenario',
      startVUs: 0,
      stages: [
        { duration: '30s', target: vusChat },
        { duration: DURATION, target: vusChat },
        { duration: '30s', target: 0 },
      ],
      tags: { workload: 'chat' },
    },
    checkout_and_webhooks: {
      executor: 'ramping-vus',
      exec: 'checkoutScenario',
      startVUs: 0,
      stages: [
        { duration: '30s', target: vusCheckout },
        { duration: DURATION, target: vusCheckout },
        { duration: '30s', target: 0 },
      ],
      tags: { workload: 'checkout' },
    },
  },
  thresholds: {
    kart_slo_errors: ['rate<0.005'],
    kart_browse_duration: ['p(95)<150', 'p(99)<350'],
    kart_detail_duration: ['p(95)<200', 'p(99)<400'],
    kart_chat_duration: ['p(95)<200', 'p(99)<450'],
    kart_checkout_duration: ['p(95)<400', 'p(99)<800'],
  },
};

const SEARCH_TERMS = ['laptop', 'iphone', 'fridge', 'mattress', 'calculator', 'sneakers'];
const CAMPUSES = ['', 'UG', 'KNUST', 'UCC', 'UPSA'];

function authHeaders(extra = {}) {
  const h = { 'Content-Type': 'application/json', ...extra };
  if (AUTH_TOKEN) {
    h.Authorization = `Bearer ${AUTH_TOKEN}`;
  }
  return h;
}

export function browseScenario() {
  group('browse_home_search', () => {
    const homeRes = http.get(`${BASE_URL}/api/home`, { tags: { group_type: 'browse' } });
    browseTrend.add(homeRes.timings.duration);
    sloErrorRate.add(homeRes.status >= 500 || homeRes.status === 0);
    check(homeRes, { 'GET /api/home 200': (r) => r.status === 200 });

    const campus = CAMPUSES[Math.floor(Math.random() * CAMPUSES.length)];
    const feedUrl = `${BASE_URL}/api/marketplace/products?limit=12${campus ? `&campus=${campus}` : ''}`;
    const feedRes = http.get(feedUrl, { tags: { group_type: 'browse' } });
    browseTrend.add(feedRes.timings.duration);
    sloErrorRate.add(feedRes.status >= 500 || feedRes.status === 0);

    let nextCursor = null;
    if (feedRes.status === 200) {
      try {
        const body = feedRes.json();
        nextCursor = body?.nextCursor || null;
      } catch {}
    }

    if (nextCursor) {
      const p2 = http.get(
        `${BASE_URL}/api/marketplace/products?limit=12&cursor=${encodeURIComponent(nextCursor)}`,
        { tags: { group_type: 'browse' } }
      );
      browseTrend.add(p2.timings.duration);
      sloErrorRate.add(p2.status >= 500 || p2.status === 0);
    }

    if (Math.random() < 0.25) {
      const term = SEARCH_TERMS[Math.floor(Math.random() * SEARCH_TERMS.length)];
      const sRes = http.get(`${BASE_URL}/api/marketplace/products?search=${encodeURIComponent(term)}&limit=12`, {
        tags: { group_type: 'browse' },
      });
      browseTrend.add(sRes.timings.duration);
      sloErrorRate.add(sRes.status >= 500 || sRes.status === 0);
    }
  });
  sleep(1 + Math.random() * 2);
}

export function detailScenario() {
  group('product_detail_views', () => {
    const viewRes = http.post(
      `${BASE_URL}/api/products/${SAMPLE_PRODUCT_ID}/increment-views`,
      JSON.stringify({}),
      { headers: authHeaders(), tags: { group_type: 'detail' } }
    );
    detailTrend.add(viewRes.timings.duration);
    sloErrorRate.add(viewRes.status >= 500 || viewRes.status === 0);

    const revRes = http.get(
      `${BASE_URL}/api/reviews?productId=${SAMPLE_PRODUCT_ID}&limit=10`,
      { tags: { group_type: 'detail' } }
    );
    detailTrend.add(revRes.timings.duration);
    sloErrorRate.add(revRes.status >= 500 || revRes.status === 0);
  });
  sleep(1 + Math.random() * 2);
}

export function chatScenario() {
  group('chat_presence_ws', () => {
    if (AUTH_TOKEN) {
      const headers = authHeaders();
      const unreadRes = http.get(`${BASE_URL}/api/messages/unread-count`, { headers, tags: { group_type: 'chat' } });
      chatTrend.add(unreadRes.timings.duration);
      sloErrorRate.add(unreadRes.status >= 500 || unreadRes.status === 0);

      const presRes = http.get(
        `${BASE_URL}/api/presence?userIds=${encodeURIComponent(SAMPLE_PEER_IDS)}`,
        { headers, tags: { group_type: 'chat' } }
      );
      chatTrend.add(presRes.timings.duration);
      sloErrorRate.add(presRes.status >= 500 || presRes.status === 0);
    } else if (!ALLOW_UNAUTH) {
      const res = http.get(`${BASE_URL}/api/campuses`, { tags: { group_type: 'chat' } });
      chatTrend.add(res.timings.duration);
    }

    if (WS_URL && AUTH_TOKEN) {
      ws.connect(WS_URL, {}, (socket) => {
        socket.on('open', () => {
          socket.send(JSON.stringify({ type: 'auth', token: AUTH_TOKEN }));
        });
        socket.on('message', () => {
          socket.send(JSON.stringify({ type: 'ping' }));
        });
        socket.setTimeout(() => socket.close(), 2500);
      });
    }
  });
  sleep(1 + Math.random() * 2);
}

export function checkoutScenario() {
  group('checkout_and_webhooks', () => {
    const ref = `k6_ref_${__VU}_${__ITER}_${Date.now()}`;
    if (PAYSTACK_SECRET_KEY) {
      const payload = JSON.stringify({
        event: 'charge.success',
        data: {
          id: Date.now(),
          reference: ref,
          status: 'success',
          amount: 1000,
          currency: 'GHS',
        },
      });
      const sig = crypto.hmac('sha512', PAYSTACK_SECRET_KEY, payload, 'hex');
      const whRes = http.post(`${BASE_URL}/api/paystack/webhook`, payload, {
        headers: {
          'Content-Type': 'application/json',
          'x-paystack-signature': sig,
        },
        tags: { group_type: 'checkout' },
      });
      checkoutTrend.add(whRes.timings.duration);
      sloErrorRate.add(whRes.status >= 500 || whRes.status === 0);
      check(whRes, { 'webhook acknowledged <500': (r) => r.status < 500 });
    } else if (AUTH_TOKEN) {
      const idemKey = `k6-${__VU}-${__ITER}`;
      const orderRes = http.post(
        `${BASE_URL}/api/orders/create`,
        JSON.stringify({ productId: SAMPLE_PRODUCT_ID, quantity: 1 }),
        { headers: authHeaders({ 'Idempotency-Key': idemKey }), tags: { group_type: 'checkout' } }
      );
      checkoutTrend.add(orderRes.timings.duration);
      sloErrorRate.add(orderRes.status >= 500 || orderRes.status === 0);
    } else {
      const pkRes = http.get(`${BASE_URL}/api/paystack/public-key`, { tags: { group_type: 'checkout' } });
      checkoutTrend.add(pkRes.timings.duration);
      sloErrorRate.add(pkRes.status >= 500 || pkRes.status === 0);
    }
  });
  sleep(2 + Math.random() * 2);
}
