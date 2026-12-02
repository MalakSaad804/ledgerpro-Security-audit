# Security audit report

**System:** LedgerPro booking platform (API, staff dashboard, customer website)
**Scope:** the API (`api/`), both React apps, the Docker and deployment configuration.
**Method:** code review, automated tests written for every finding, dependency audit (`npm audit`), and an OWASP ZAP scan.
**Result:** 16 findings (6 high, 6 medium, 4 low). All 16 are fixed, and each fix has a test that fails without it.

## 1. How the audit was done

| Step | What was done | Evidence in the repository |
|------|---------------|----------------------------|
| 1. Review | Read every route, controller and middleware for the OWASP Top 10 problems: broken access control, injection, mass assignment, weak authentication, security misconfiguration, vulnerable dependencies, data exposure | this report |
| 2. Tests first | Wrote 24 security tests (`api/test/security.test.js`), one per risk, and ran them against the code **before any fix** | `api/docs/security-test-before-fixes.tap`: **14 of 21 tests failed** (the first run had 21 tests, three were added later) |
| 3. Fix | Fixed each finding and documented it below | section 3 |
| 4. Re-test | Ran all tests again | `api/docs/security-test-after-fixes.tap`: **33 of 33 pass** (24 security + 9 analytics) |
| 5. Dependency audit | `npm audit` for the three apps | section 4 |
| 6. ZAP scan | OWASP ZAP 2.17.0, authenticated passive and active scan of the API | `docs/zap/zap-report.html` and section 5 |
| 7. Keep it checked | The same tests, audit and smoke test run on every push (GitHub Actions); a weekly ZAP baseline scan and Dependabot run on a schedule | `.github/workflows/` |

## 2. Findings at a glance

| ID | Finding | Severity | Test | Status |
|----|---------|----------|------|--------|
| F-01 | No protection against password guessing (brute force) | High | SEC-21 | Fixed |
| F-02 | A weak or placeholder `JWT_SECRET` could run in production | High | SEC-03 | Fixed |
| F-03 | Tokens of deleted users kept working | High | SEC-09 | Fixed |
| F-04 | The role inside an old token was trusted (a demoted user kept their access) | High | SEC-10 | Fixed |
| F-05 | The demo seed creates accounts with public passwords | High | SEC-22 | Fixed |
| F-06 | Vulnerable dependencies (3 high advisories) | High | CI audit | Fixed |
| F-07 | No security headers; Express was advertised | Medium | SEC-01 | Fixed |
| F-08 | CORS allowed every website (`*`) | Medium | SEC-02 | Fixed |
| F-09 | HTML was stored in names and notes (stored XSS risk) | Medium | SEC-14 | Fixed |
| F-10 | Customers could cancel completed and past bookings | Medium | SEC-17 | Fixed |
| F-11 | Mass assignment in the availability update (client could choose `_id`) | Medium | SEC-08 | Fixed |
| F-12 | Login timing revealed which emails have accounts | Medium | SEC-12 | Fixed |
| F-13 | Passwords over 72 characters were accepted (bcrypt cuts them) | Low | SEC-13 | Fixed |
| F-14 | Oversized request returned `500`; the 404 message repeated the URL | Low | SEC-15, SEC-16 | Fixed |
| F-15 | Mongo operator names (`$`, `.`) were not rejected (defence in depth) | Low | SEC-05 | Fixed |
| F-16 | API answers could be stored by browsers and proxies | Low | SEC-24 | Fixed |

### Checked and found safe (kept as regression tests)

| Risk | Test | Result |
|------|------|--------|
| NoSQL injection in login (`{"$ne": null}`, `$gt`, `$regex`) | SEC-04 | Safe before and after: values are treated as text and refused |
| Mass assignment at registration (`role: "admin"`) | SEC-06 | Safe: the role is never read from the request |
| Mass assignment when editing a service | SEC-07 | Safe: only whitelisted fields are copied |
| Staff reading or changing another staff member's bookings (IDOR) | SEC-18 | Safe: `404` for other people's bookings |
| Customers reaching staff, admin or analytics routes | SEC-19, SEC-20 | Safe: `403` |
| Unsigned (`alg: none`) and wrongly signed tokens | SEC-11 | Safe: `401` |

## 3. Details and fixes

Each entry: what was wrong, how it was shown, what was changed.

### F-01 No brute-force protection (High)
- **Problem:** nothing stopped an attacker from trying thousands of passwords.
- **Evidence:** SEC-21 sent 45 wrong passwords in a row: no `429` response was ever returned.
- **Fix:** `express-rate-limit` in `api/src/app.js`: login allows 20 *failed* attempts per 15 minutes per IP address, registration 20 per hour, everything else 600 requests per 15 minutes. The answer is `429` with the code `RATE_LIMITED`. Settings: `AUTH_RATE_LIMIT_MAX`, `RATE_LIMIT_MAX`.
- **Remaining limit:** counted per IP and per server instance (the free plan runs one instance). Behind a very large shared network many users share one address.

### F-02 Weak secret allowed in production (High)
- **Problem:** if `JWT_SECRET` were short or a placeholder, anyone could forge an admin token.
- **Fix:** `api/src/config/security.js`: with `NODE_ENV=production` the server **refuses to start** unless `JWT_SECRET` is at least 32 characters and not a known placeholder, and `MONGO_URI` is set. Render generates a random secret through `render.yaml`.

### F-03 Tokens of deleted users kept working (High)
- **Evidence:** SEC-09: after the user was deleted the old token still answered `200`.
- **Fix:** `api/src/middleware/auth.js` now looks the user up in the database on every request (one lookup by primary key). Deleted users get `401`. Tokens are also pinned to the `HS256` algorithm.

### F-04 Role trusted from the token (High)
- **Evidence:** SEC-10: a token claiming `admin` for a user who is a `customer` in the database was accepted (`200` on a staff route).
- **Fix:** the role is read from the database, never from the token, so a demoted staff member loses access at once. The Socket.IO connection uses the same check.

### F-05 Demo accounts with public passwords (High)
- **Problem:** `npm run seed` creates `admin@ledgerpro.com` / `Admin@12345` and two staff accounts. These passwords are written in the README. On a live system that is a back door.
- **Fix:** the seed refuses to run when `NODE_ENV=production` (SEC-22). New command `npm run create-admin` creates only the first admin from environment variables and demands a password of 12 or more characters. The handover document says to use it.

### F-06 Vulnerable dependencies (High)
See section 4.

### F-07 Missing security headers (Medium)
- **Evidence:** SEC-01: no `X-Content-Type-Options`, no HSTS, `X-Powered-By: Express` visible.
- **Fix:** `helmet` in the API. The static sites send their own headers (`render.yaml`, `nginx.conf`): Content-Security-Policy, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`.

### F-08 CORS open to every website (Medium)
- **Evidence:** SEC-02: `Access-Control-Allow-Origin: *` was returned for `https://evil.example`.
- **Fix:** only the origins listed in `CLIENT_ORIGIN` are allowed (API and Socket.IO). Others get no CORS header, so browsers block them.

### F-09 HTML stored in names and notes (Medium)
- **Evidence:** SEC-14: the name `<script>alert(1)</script>Eve` was stored as it was sent.
- **Fix:** `cleanText()` removes HTML tags and control characters from names, notes, staff notes and service texts before saving. React already escapes text on screen; this protects every other program that reads the API.

### F-10 Cancelling completed or past bookings (Medium)
- **Evidence:** SEC-17: a customer could cancel a `completed` booking and one in the past (`200`).
- **Fix:** only `pending` or `confirmed` bookings that have not started can be cancelled by the customer; others return `409` (`BOOKING_CLOSED`, `BOOKING_PAST`). History stays trustworthy.

### F-11 Mass assignment in availability (Medium)
- **Evidence:** SEC-08: the client could send its own `_id` and it was used.
- **Fix:** the update copies only `dayOfWeek`, `startTime` and `endTime`; the staff id always comes from the token.

### F-12 User enumeration by timing (Medium)
- **Evidence:** SEC-12: an unknown email was answered in about 2 ms, a known one in about 200 ms (password hashing only ran for real accounts).
- **Fix:** for unknown emails the server compares against a dummy hash, so both cases take the same time. The message was already the same for both.
- **Remaining limit:** registering an existing email still answers "Email already registered" (needed for a usable sign-up form). The rate limit makes mass checking slow.

### F-13 Very long passwords (Low)
- **Evidence:** SEC-13: a 100-character password was accepted. bcrypt silently ignores everything after 72 bytes.
- **Fix:** passwords must be 8 to 72 characters.

### F-14 Error handling (Low)
- **Evidence:** SEC-16: a 20 KB body returned `500`. SEC-15: the 404 answer repeated the requested URL.
- **Fix:** too-large bodies return `413` (`PAYLOAD_TOO_LARGE`); the 404 text no longer echoes the URL. Details of unexpected errors stay in the server log.

### F-15 Operator names in requests (Low)
- **Evidence:** SEC-05: `{"$where": "1"}` in a login body was not refused (`401` instead of `400`). Injection was not possible (SEC-04), but the request should not get that far.
- **Fix:** JSON bodies with field names containing `$` or `.` get `400`; query strings with `$` names too (for example `status[$ne]=x`).

### F-16 Cacheable API answers (Low)
- **Evidence:** the ZAP scan reported the services answer as cacheable.
- **Fix:** every API answer has `Cache-Control: no-store` (SEC-24).

## 4. Dependency audit

`npm audit` before the fixes:

| App | Package | Severity | Advisory | Fix |
|-----|---------|----------|----------|-----|
| api | body-parser 2.0.0 to 2.3.0 | High | GHSA-27r3-jxmh-p828 (denial of service by trailing bytes in compressed bodies) | updated to 2.4.0 |
| api | mongoose 9.0.0 to 9.11.3 | High | GHSA-gg4r-jv3p-qx3c and GHSA-wr5m-5jph-8m96 (filter sanitising bypass, discriminator key poisoning) | updated to 9.13.1 |
| client | follow-redirects 1.16.0 to 1.16.1 | High | GHSA-mrwp-f3q8-3g9p (custom credentials can follow redirects) | updated |
| dashboard | none | | | |

After the fixes `npm audit --omit=dev` reports **0 vulnerabilities** in all three apps. One **accepted** item remains: `nodemon` (developer tool, moderate, through `minimatch`). It is not part of the production image or the production dependencies.

The pipeline runs `npm audit --omit=dev --audit-level=high` on every push, so a new high advisory stops a deployment. Dependabot proposes updates weekly.

## 5. OWASP ZAP scan

- **Tool:** OWASP ZAP 2.17.0 (automation framework). Plan: `docs/zap/zap-plan.template.yaml`. Reports: `docs/zap/zap-report.html` and `.json`.
- **Target:** a staging copy of the API running in `NODE_ENV=production` with demo data. The rate limits were raised for the scan only, otherwise the scanner would be blocked.
- **What was scanned:** 14 requests seeded into ZAP (health, services, slots, login, register, profile, all analytics routes, staff bookings including a `PATCH`), sent with an admin token; then a passive scan and an active scan (attack payloads on every parameter and JSON field), limited to 2 minutes with 1 minute per rule.

| Run | High | Medium | Low | Informational |
|-----|-----:|-------:|----:|--------------:|
| First run (before the last two fixes) | 1 | 0 | 0 | 2 |
| Final run | **0** | **0** | **0** | 2 |

**The one High alert was a false positive.** ZAP reported "Spring4Shell" (CVE-2022-22965) on 19 URLs. This is a Java/Spring vulnerability; the API is Node.js and cannot be affected. ZAP raises the alert when a request with a parameter named `class.module.classLoader...` gets a `400` answer, and our own validation returned `400` for names containing a dot. In query strings a dot cannot become a database path, so only `$` is refused there now (dots are still refused in JSON bodies). The alert disappeared in the final run.

**The two informational notes in the final run** are expected: "Authentication Request Identified" (the login route) and "Retrieved from Cache" (our own `X-Cache` header that shows the server-side analytics cache is working; browsers are told not to store answers).

**Not covered by this scan:** customer-only routes (the scan used an admin token), the static websites, the live Render deployment, and TLS settings (handled by Render). The weekly GitHub workflow `security-scan.yml` runs a passive ZAP baseline against the live API. A manual penetration test is recommended before the system holds real customer data.

## 6. Residual risks (accepted, with reasons)

| Risk | Why accepted | Reduced by |
|------|--------------|-----------|
| The login token is kept in the browser's `localStorage`: a script injection (XSS) could steal it | Simple for a separate front-end host; no cookie/CSRF handling needed | Content-Security-Policy, HTML removal on input, React escaping, 1-day tokens, role checked in the database |
| No way to revoke a single token before it expires (except deleting the user) | Needs a token store; low value at this size | 1-day lifetime, database check, secret rotation logs everyone out |
| Rate limits are in memory, per instance and per IP | One instance on the free plan | Move limits to Redis if more instances are added |
| Email enumeration at sign-up | Needed for usable sign-up | Rate limit on registration |
| No multi-factor login, no audit log of staff actions | Out of scope | Listed in the handover document as next steps |
| Free hosting has no uptime guarantee | Client chose free hosting | Health check, smoke test, handover instructions |

## 7. How to repeat the checks

```bash
cd api && npm test                       # 33 tests (needs a local MongoDB)
cd api && npm audit --omit=dev           # dependency check
node scripts/smoke-test.js               # checks a live system (see docs/HANDOVER.md)
# ZAP baseline scan with Docker (passive, safe on a live site):
docker run --rm -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t https://<your-api>.onrender.com/api/health
```
