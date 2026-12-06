import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '15s', target: 50 },
    { duration: '30s', target: 100 },
    { duration: '15s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<150'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:5174';

export default function () {
  const res1 = http.get(`${BASE_URL}/healthz`);
  check(res1, { 'healthz 200': (r) => r.status === 200 });

  const res2 = http.get(`${BASE_URL}/api/problems`);
  check(res2, { 'problems 200': (r) => r.status === 200 });

  const res3 = http.get(`${BASE_URL}/api/analysis`);
  check(res3, { 'analysis 200': (r) => r.status === 200 });

  sleep(0.2);
}
