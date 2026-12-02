#!/usr/bin/env node
/* Checks that a deployed system really works. Needs only Node 18+ (no packages).
 *
 *   API_URL=https://ledgerpro-api.onrender.com/api \
 *   DASHBOARD_URL=https://ledgerpro-dashboard.onrender.com \
 *   CLIENT_URL=https://ledgerpro-client.onrender.com \
 *   node scripts/smoke-test.js
 *
 * Optional: SMOKE_EMAIL and SMOKE_PASSWORD (a staff or admin account) to also test login and analytics.
 * Optional: SMOKE_WAIT_MINUTES (default 10): free Render services sleep and need a minute to wake up
 *           or to finish a new deploy, so the API health check is retried for this long.
 */
const API = (process.env.API_URL || '').replace(/\/$/, '');
const DASH = (process.env.DASHBOARD_URL || '').replace(/\/$/, '');
const CLIENT = (process.env.CLIENT_URL || '').replace(/\/$/, '');
const WAIT_MIN = Number(process.env.SMOKE_WAIT_MINUTES || 10);

if (!API) {
  console.error('Set API_URL, for example https://ledgerpro-api.onrender.com/api');
  process.exit(2);
}

let failed = 0;
const ok = (name, detail = '') => console.log(`  PASS  ${name}${detail ? ` (${detail})` : ''}`);
const bad = (name, detail = '') => { failed += 1; console.log(`  FAIL  ${name}${detail ? ` (${detail})` : ''}`); };
const check = (cond, name, detail) => (cond ? ok(name, detail) : bad(name, detail));
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function get(url, opts = {}) {
  const res = await fetch(url, { signal: AbortSignal.timeout(30000), ...opts });
  let body = null;
  try { body = await res.clone().json(); } catch { /* not json */ }
  return { res, body };
}

async function waitForHealth() {
  const until = Date.now() + WAIT_MIN * 60000;
  let last = '';
  while (Date.now() < until) {
    try {
      const { res, body } = await get(`${API}/health`);
      if (res.ok && body?.status === 'ok') return body;
      last = `HTTP ${res.status}`;
    } catch (e) { last = e.message; }
    console.log(`  waiting for the API (${last})...`);
    await sleep(15000);
  }
  return null;
}

(async () => {
  console.log(`API:       ${API}\nDashboard: ${DASH || '(not set)'}\nClient:    ${CLIENT || '(not set)'}\n`);

  console.log('1. API is up');
  const health = await waitForHealth();
  check(health, 'health check answers ok', health ? `db ${health.db}, cache ${health.cache}` : 'no answer in time');
  if (!health) { console.log('\nThe API did not start. Check the Render logs.'); process.exit(1); }
  check(health.db === 'up', 'database connected');

  console.log('\n2. Security basics');
  const h = await get(`${API}/health`, { headers: { Origin: 'https://evil.example' } });
  check(h.res.headers.get('x-content-type-options') === 'nosniff', 'security headers present');
  check(!h.res.headers.get('x-powered-by'), 'Express is not advertised');
  const acao = h.res.headers.get('access-control-allow-origin');
  check(acao !== '*' && acao !== 'https://evil.example', 'CORS refuses an unknown website', `allow-origin: ${acao}`);
  check(API.startsWith('https://') || API.includes('localhost') || API.includes('127.0.0.1'), 'API is served over HTTPS');

  const noToken = await get(`${API}/analytics/summary`);
  check(noToken.res.status === 401, 'protected route refuses a request without a token', `HTTP ${noToken.res.status}`);

  const badLogin = await get(`${API}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'nobody@example.com', password: 'wrong-password' }),
  });
  check(badLogin.res.status === 401, 'wrong login is refused', `HTTP ${badLogin.res.status}`);

  const inject = await get(`${API}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: { $ne: null }, password: { $ne: null } }),
  });
  check([400, 401].includes(inject.res.status) && !inject.body?.token, 'NoSQL injection attempt is refused', `HTTP ${inject.res.status}`);

  console.log('\n3. Public data');
  const services = await get(`${API}/services`);
  check(services.res.ok && Array.isArray(services.body), 'services list loads', services.body ? `${services.body.length} services` : '');

  if (process.env.SMOKE_EMAIL && process.env.SMOKE_PASSWORD) {
    console.log('\n4. Login and analytics');
    const login = await get(`${API}/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: process.env.SMOKE_EMAIL, password: process.env.SMOKE_PASSWORD }),
    });
    check(login.res.ok && login.body?.token, 'login works', `role ${login.body?.role}`);
    if (login.body?.token) {
      const a = await get(`${API}/analytics/summary`, { headers: { Authorization: `Bearer ${login.body.token}` } });
      check(a.res.ok && typeof a.body?.total === 'number', 'analytics answers', `HTTP ${a.res.status}`);
    }
  } else {
    console.log('\n4. Login check skipped (set SMOKE_EMAIL and SMOKE_PASSWORD to include it)');
  }

  console.log('\n5. Websites');
  for (const [label, url] of [['staff dashboard', DASH], ['customer website', CLIENT]]) {
    if (!url) { console.log(`  skip  ${label} (URL not set)`); continue; }
    const page = await get(url);
    const html = await page.res.text();
    check(page.res.ok && html.includes('id="root"'), `${label} loads`, `HTTP ${page.res.status}`);
    const deep = await get(`${url}/login`);
    check(deep.res.ok, `${label} opens a deep link (/login)`, `HTTP ${deep.res.status}`);
  }

  console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
