// Security regression tests. Each test checks ONE vulnerability from docs/SECURITY_REPORT.md.
// They need a local MongoDB (default mongodb://127.0.0.1:27017/ledgerpro_security_test).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123456';
process.env.BUSINESS_TZ_OFFSET_MIN = '300';
process.env.CLIENT_ORIGIN = 'http://localhost:5174';
process.env.AUTH_RATE_LIMIT_MAX = '25'; // the brute-force test (last) goes past this

const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const app = require('../src/app');
const cache = require('../src/utils/cache');
const User = require('../src/models/User');
const Service = require('../src/models/Service');
const Booking = require('../src/models/Booking');
const Availability = require('../src/models/Availability');

const PASSWORD = 'Password123!';
let server; let base; let admin; let staff1; let staff2; let customer; let service; let futureBooking; let completedBooking; let pastBooking;
const sign = (u, role = u.role) => jwt.sign({ id: String(u._id), role }, process.env.JWT_SECRET);

const call = async (method, path, { token, body, headers = {}, raw } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined || raw ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  let json = null;
  try { json = await res.json(); } catch { /* not json */ }
  return { status: res.status, body: json, headers: res.headers };
};
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

before(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || 'mongodb://127.0.0.1:27017/ledgerpro_security_test');
  await mongoose.connection.dropDatabase();
  cache.init(undefined);
  const hash = await bcrypt.hash(PASSWORD, 12);
  [admin, staff1, staff2, customer] = await User.create([
    { name: 'Admin', email: 'admin@t.com', password: hash, role: 'admin' },
    { name: 'Staff One', email: 'staff1@t.com', password: hash, role: 'staff' },
    { name: 'Staff Two', email: 'staff2@t.com', password: hash, role: 'staff' },
    { name: 'Customer', email: 'customer@t.com', password: hash, role: 'customer' },
  ]);
  service = await Service.create({ name: 'Tax', durationMins: 60, createdBy: admin._id });
  const hour = 3600000;
  const mk = (start, status) => ({ customer: customer._id, service: service._id, staff: staff1._id, slotStart: new Date(start), slotEnd: new Date(start + hour), status });
  [futureBooking, completedBooking, pastBooking] = await Booking.create([
    mk(Date.now() + 5 * 86400000, 'confirmed'),
    mk(Date.now() - 5 * 86400000, 'completed'),
    mk(Date.now() - 3 * 86400000, 'confirmed'),
  ]);
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
  server?.close();
  await cache.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

// ---------------------------------------------------------------- configuration
test('SEC-01 security headers are sent and the server does not advertise Express', async () => {
  const { headers } = await call('GET', '/health');
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
  assert.equal(headers.get('x-powered-by'), null);
  assert.ok(headers.get('strict-transport-security'), 'missing HSTS');
  assert.ok(headers.get('x-frame-options') || headers.get('content-security-policy'), 'missing clickjacking protection');
});

test('SEC-24 API responses are marked no-store so browsers and proxies do not keep them', async () => {
  for (const path of ['/health', '/services']) {
    assert.equal((await call('GET', path)).headers.get('cache-control'), 'no-store');
  }
});

test('SEC-02 CORS only allows the configured front-end origins', async () => {
  const evil = await call('GET', '/health', { headers: { Origin: 'https://evil.example' } });
  const acao = evil.headers.get('access-control-allow-origin');
  assert.ok(acao !== '*' && acao !== 'https://evil.example', `evil origin was allowed (${acao})`);
  const good = await call('GET', '/health', { headers: { Origin: 'http://localhost:5174' } });
  assert.equal(good.headers.get('access-control-allow-origin'), 'http://localhost:5174');
});

test('SEC-03 a weak or missing JWT secret is refused in production', () => {
  let guard;
  try { guard = require('../src/config/security'); } catch { assert.fail('src/config/security.js does not exist'); }
  assert.throws(() => guard.assertSecureConfig({ NODE_ENV: 'production', JWT_SECRET: 'short' }));
  assert.throws(() => guard.assertSecureConfig({ NODE_ENV: 'production', JWT_SECRET: 'secret-secret-secret-secret-secret', MONGO_URI: '' }));
  assert.doesNotThrow(() => guard.assertSecureConfig({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), MONGO_URI: 'mongodb://h/db' }));
  assert.doesNotThrow(() => guard.assertSecureConfig({ NODE_ENV: 'development', JWT_SECRET: 'short' }));
});

// ---------------------------------------------------------------- injection
test('SEC-04 NoSQL injection in login does not log anyone in', async () => {
  for (const body of [
    { email: { $ne: null }, password: { $ne: null } },
    { email: 'admin@t.com', password: { $gt: '' } },
    { email: { $regex: '.*' }, password: PASSWORD },
  ]) {
    const r = await call('POST', '/auth/login', { body });
    assert.ok([400, 401].includes(r.status), `status ${r.status} for ${JSON.stringify(body)}`);
    assert.equal(r.body?.token, undefined);
  }
});

test('SEC-05 operator keys ($..., a.b) in request bodies and queries are rejected with 400', async () => {
  const a = await call('POST', '/auth/login', { body: { email: 'a@b.co', password: 'x', $where: '1' } });
  assert.equal(a.status, 400);
  const b = await call('GET', '/staff/bookings?status[$ne]=cancelled', { token: sign(staff1) });
  assert.equal(b.status, 400);
  const c = await call('POST', '/auth/register', { body: { name: 'x', email: 'x@y.co', password: 'longenough1', 'profile.role': 'admin' } });
  assert.equal(c.status, 400);
});

// ---------------------------------------------------------------- mass assignment
test('SEC-06 registration ignores role and other privileged fields', async () => {
  const r = await call('POST', '/auth/register', { body: { name: 'Mallory', email: 'mallory@t.com', password: 'longenough1', role: 'admin', isAdmin: true } });
  assert.equal(r.status, 201);
  assert.equal(r.body.role, 'customer');
  assert.equal((await User.findOne({ email: 'mallory@t.com' })).role, 'customer');
});

test('SEC-07 service updates ignore fields that are not editable', async () => {
  const before = service.createdBy;
  const r = await call('PATCH', `/services/${service._id}`, { token: sign(staff1), body: { name: 'Tax 2', createdBy: String(customer._id), _id: String(customer._id), __v: 99 } });
  assert.equal(r.status, 200);
  assert.equal(String(r.body.createdBy), String(before));
  assert.equal(String(r.body._id), String(service._id));
});

test('SEC-08 availability update only accepts dayOfWeek, startTime and endTime', async () => {
  const forcedId = '64b64b64b64b64b64b64b64b';
  const r = await call('PUT', '/staff/availability', {
    token: sign(staff1),
    body: { days: [{ _id: forcedId, staff: String(staff2._id), dayOfWeek: 1, startTime: '09:00', endTime: '17:00' }] },
  });
  assert.equal(r.status, 200);
  assert.equal(await Availability.countDocuments({ _id: forcedId }), 0, 'client chose the document _id');
  assert.equal(await Availability.countDocuments({ staff: staff2._id }), 0, 'client wrote into another staff member');
});

// ---------------------------------------------------------------- authentication
test('SEC-09 tokens of deleted users stop working', async () => {
  const ghost = await User.create({ name: 'Ghost', email: 'ghost@t.com', password: 'x', role: 'staff' });
  const token = sign(ghost);
  await User.deleteOne({ _id: ghost._id });
  const r = await call('GET', '/staff/bookings', { token });
  assert.equal(r.status, 401);
});

test('SEC-10 the role is read from the database, not trusted from an old token', async () => {
  const r = await call('GET', '/staff/bookings', { token: sign(customer, 'admin') }); // token says admin, database says customer
  assert.equal(r.status, 403);
});

test('SEC-11 unsigned (alg none) and wrongly signed tokens are rejected', async () => {
  const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ id: String(admin._id), role: 'admin' })).toString('base64url')}.`;
  assert.equal((await call('GET', '/staff/bookings', { token: none })).status, 401);
  const forged = jwt.sign({ id: String(admin._id), role: 'admin' }, 'some-other-secret');
  assert.equal((await call('GET', '/staff/bookings', { token: forged })).status, 401);
});

test('SEC-12 login takes about the same time for unknown emails (no user enumeration by timing)', async () => {
  const time = async (email) => {
    const t = [];
    for (let i = 0; i < 4; i += 1) {
      const s = process.hrtime.bigint();
      await call('POST', '/auth/login', { body: { email, password: 'WrongPassword1' } });
      t.push(Number(process.hrtime.bigint() - s) / 1e6);
    }
    return median(t);
  };
  const known = await time('customer@t.com');
  const unknown = await time('nobody-here@t.com');
  assert.ok(unknown > known * 0.5, `unknown email answered in ${unknown.toFixed(0)} ms, known in ${known.toFixed(0)} ms`);
});

test('SEC-13 passwords longer than 72 characters are refused (bcrypt would silently cut them)', async () => {
  const r = await call('POST', '/auth/register', { body: { name: 'Long', email: 'long@t.com', password: 'a'.repeat(100) } });
  assert.equal(r.status, 400);
});

// ---------------------------------------------------------------- input handling
test('SEC-14 HTML in names and notes is removed before it is stored', async () => {
  const reg = await call('POST', '/auth/register', { body: { name: '<script>alert(1)</script>Eve', email: 'eve@t.com', password: 'longenough1' } });
  assert.equal(reg.status, 201);
  assert.ok(!String(reg.body.name).includes('<'), `name stored as ${reg.body.name}`);
  const patch = await call('PATCH', `/staff/bookings/${futureBooking._id}`, { token: sign(staff1), body: { staffNotes: '<img src=x onerror=alert(1)>call back' } });
  assert.equal(patch.status, 200);
  assert.ok(!String(patch.body.staffNotes).includes('<'), `note stored as ${patch.body.staffNotes}`);
});

test('SEC-15 errors do not leak internals or echo the request path', async () => {
  const bad = await call('POST', '/auth/login', { raw: '{"email": ' });
  assert.equal(bad.status, 400);
  assert.ok(!JSON.stringify(bad.body).match(/stack|node_modules|\bat\s.+\(/i));
  const nf = await call('GET', '/nope-12345');
  assert.equal(nf.status, 404);
  assert.ok(!JSON.stringify(nf.body).includes('nope-12345'), 'the 404 message repeats the URL');
});

test('SEC-16 oversized request bodies are refused', async () => {
  const r = await call('POST', '/auth/login', { body: { email: 'a@b.co', password: 'x'.repeat(20000) } });
  assert.equal(r.status, 413);
});

// ---------------------------------------------------------------- business rules
test('SEC-17 customers cannot cancel completed or past bookings', async () => {
  const token = sign(customer);
  assert.equal((await call('PATCH', `/customer/bookings/${completedBooking._id}/cancel`, { token })).status, 409);
  assert.equal((await call('PATCH', `/customer/bookings/${pastBooking._id}/cancel`, { token })).status, 409);
  assert.equal((await Booking.findById(completedBooking._id)).status, 'completed');
});

// ---------------------------------------------------------------- access control (already safe, kept as regression tests)
test('SEC-18 staff cannot read or change another staff member\'s booking (IDOR)', async () => {
  const t2 = sign(staff2);
  assert.equal((await call('GET', `/staff/bookings/${futureBooking._id}`, { token: t2 })).status, 404);
  assert.equal((await call('PATCH', `/staff/bookings/${futureBooking._id}`, { token: t2, body: { status: 'cancelled' } })).status, 404);
  assert.equal((await call('GET', `/staff/bookings/${futureBooking._id}/slots?date=2026-12-01`, { token: t2 })).status, 404);
  const list = await call('GET', '/staff/bookings?from=2000-01-01', { token: t2 });
  assert.equal(list.body.length, 0);
});

test('SEC-19 customers cannot reach staff, admin or analytics routes', async () => {
  const token = sign(customer);
  assert.equal((await call('GET', '/staff/bookings', { token })).status, 403);
  assert.equal((await call('POST', '/auth/staff', { token, body: { name: 'x', email: 'x@y.co', password: 'longenough1' } })).status, 403);
  assert.equal((await call('GET', '/analytics/summary', { token })).status, 403);
  assert.equal((await call('GET', '/analytics/summary')).status, 401);
});

test('SEC-20 only admins can create staff accounts', async () => {
  const body = { name: 'New Staff', email: 'newstaff@t.com', password: 'longenough1' };
  assert.equal((await call('POST', '/auth/staff', { token: sign(staff1), body })).status, 403);
  assert.equal((await call('POST', '/auth/staff', { token: sign(admin), body })).status, 201);
});

test('SEC-22 the demo seed (public passwords) refuses to run in production', () => {
  const { spawnSync } = require('node:child_process');
  const r = spawnSync(process.execPath, ['scripts/seed.js'], { env: { ...process.env, NODE_ENV: 'production', MONGO_URI: 'mongodb://127.0.0.1:1/none' }, encoding: 'utf8', timeout: 20000 });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /create-admin/);
});

test('SEC-23 health check reports database and cache state without secrets', async () => {
  const r = await call('GET', '/health');
  assert.equal(r.status, 200);
  assert.equal(r.body.db, 'up');
  assert.ok(['redis', 'memory'].includes(r.body.cache));
  assert.deepEqual(Object.keys(r.body).sort(), ['cache', 'db', 'status', 'uptime']);
});

// ---------------------------------------------------------------- brute force (keep LAST: it uses up the login rate limit)
test('SEC-21 repeated wrong passwords are rate limited', async () => {
  let limited = 0;
  for (let i = 0; i < 45; i += 1) {
    const r = await call('POST', '/auth/login', { body: { email: 'customer@t.com', password: `wrong-password-${i}` } });
    if (r.status === 429) { limited += 1; assert.equal(r.body.error, 'RATE_LIMITED'); }
  }
  assert.ok(limited > 0, 'never got a 429 after 45 wrong passwords');
});
