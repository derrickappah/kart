import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'https://www.kart.cx').replace(/\/+$/, '');
const PEAK_VUS = Math.max(50, parseInt(__ENV.PEAK_VUS || '5000', 10));
const errorRate = new Rate('spike_errors');

export const options = {
  scenarios: {
    flash_sale_spike: {
      executor: 'ramping-arrival-rate',
      startRate: 100,
      timeUnit: '1s',
      preAllocatedVUs: Math.min(PEAK_VUS, 2000),
      maxVUs: PEAK_VUS,
      stages: [
        { duration: '1m', target: 500 },
        { duration: '30s', target: 2500 }, // Sudden campus flash spike
        { duration: '3m', target: 2500 },
        { duration: '1m', target: 200 },
      ],
    },
  },
  thresholds: {
    spike_errors: ['rate<0.01'],
    http_req_duration: ['p(95)<250', 'p(99)<600'],
  },
};

export default function () {
  const home = http.get(`${BASE_URL}/api/home`);
  const feed = http.get(`${BASE_URL}/api/marketplace/products?limit=12`);
  const settings = http.get(`${BASE_URL}/api/platform/settings`);

  errorRate.add(home.status >= 500 || feed.status >= 500 || settings.status >= 500);

  check(feed, {
    'feed status 200': (r) => r.status === 200,
  });

  sleep(0.3);
}
