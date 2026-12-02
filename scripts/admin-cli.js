#!/usr/bin/env node
/* Small command line tool for the daily set-up jobs that have no screen in the apps yet.
 * Needs only Node 18+. It logs in with YOUR account, so the normal permissions apply.
 *
 *   API_URL=https://ledgerpro-api.onrender.com/api EMAIL=you@example.com PASSWORD='...' \
 *     node scripts/admin-cli.js <command>
 *
 * Commands
 *   services                                         list services
 *   add-service "Tax Consultation" 60 8 "About it"   name, minutes, bookings per day, description   (staff or admin)
 *   add-staff "Ayesha Khan" ayesha@firm.com 'pass'   create a staff account                         (admin)
 *   set-hours mon-fri 09:00 17:00                    set YOUR OWN weekly working hours              (staff)
 *   my-hours                                         show your working hours                        (staff)
 */
const API = (process.env.API_URL || '').replace(/\/$/, '');
const { EMAIL, PASSWORD } = process.env;
const [cmd, ...args] = process.argv.slice(2);
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const die = (msg) => { console.error(msg); process.exit(1); };
if (!API || !cmd) die('Usage: API_URL=... EMAIL=... PASSWORD=... node scripts/admin-cli.js <services|add-service|add-staff|set-hours|my-hours> ...');

async function call(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000), // a sleeping free server needs up to a minute to wake up
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) die(`Request failed (${res.status}): ${data?.message || data?.error || 'unknown error'}`);
  return data;
}

function parseDays(text) {
  const t = text.toLowerCase();
  if (t.includes('-')) {
    const [a, b] = t.split('-').map((d) => DAYS.indexOf(d.slice(0, 3)));
    if (a < 0 || b < 0 || a > b) die('Days like mon-fri');
    return Array.from({ length: b - a + 1 }, (_, i) => a + i);
  }
  const list = t.split(',').map((d) => DAYS.indexOf(d.trim().slice(0, 3)));
  if (list.some((d) => d < 0)) die('Days like mon,wed,fri');
  return list;
}

(async () => {
  if (cmd === 'services') {
    const list = await call('/services');
    list.forEach((s) => console.log(`${s.name}: ${s.durationMins} min, ${s.dailyCapacity} per day (${s._id})`));
    return;
  }
  if (!EMAIL || !PASSWORD) die('Set EMAIL and PASSWORD (your own login).');
  const { token, role } = await call('/auth/login', { method: 'POST', body: { email: EMAIL, password: PASSWORD } });
  console.log(`Logged in as ${role}`);

  if (cmd === 'add-service') {
    const [name, minutes, capacity, description = ''] = args;
    if (!name || !minutes) die('add-service "Name" minutes [perDay] [description]');
    const s = await call('/services', { method: 'POST', token, body: { name, durationMins: Number(minutes), dailyCapacity: Number(capacity || 5), description } });
    console.log(`Service created: ${s.name} (${s._id})`);
  } else if (cmd === 'add-staff') {
    const [name, email, password] = args;
    if (!name || !email || !password) die('add-staff "Name" email password');
    const u = await call('/auth/staff', { method: 'POST', token, body: { name, email, password } });
    console.log(`Staff created: ${u.name} <${u.email}>. Ask them to log in and run set-hours.`);
  } else if (cmd === 'set-hours') {
    const [days, startTime, endTime] = args;
    if (!days || !startTime || !endTime) die('set-hours mon-fri 09:00 17:00');
    const rows = await call('/staff/availability', { method: 'PUT', token, body: { days: parseDays(days).map((dayOfWeek) => ({ dayOfWeek, startTime, endTime })) } });
    console.log(`Working hours saved for ${rows.length} day(s).`);
  } else if (cmd === 'my-hours') {
    (await call('/staff/availability', { token })).forEach((r) => console.log(`${DAYS[r.dayOfWeek]} ${r.startTime}-${r.endTime}`));
  } else {
    die(`Unknown command: ${cmd}`);
  }
})().catch((e) => die(e.message));
