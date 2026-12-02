# LedgerPro: online booking for an accounting firm

LedgerPro lets the clients of **LedgerPro Accountants** book tax consultations and audit reviews online, and lets the accountants manage their appointments. It replaces a spreadsheet-based scheduling process.

**Live system:** customer website `<paste address>` | staff dashboard `<paste address>` | API health `<paste address>/api/health`
(Addresses are filled in after the first deployment, see `docs/HANDOVER.md`.)

## What it does

- **Customers** register, choose a service, see only the free times, and book or cancel.
- **Accountants** see their own appointments in a calendar and in lists, edit or cancel them, get live updates, and see analytics (booking trends, peak times, how busy each accountant is).
- **The owner (admin)** sees everything and creates staff accounts.
- Free times follow each accountant's working hours; a booking is automatically assigned to a free accountant.

## How it is built

| Part | Technology | Folder |
|------|------------|--------|
| API | Node.js 22, Express 5, MongoDB (Mongoose), JWT, bcrypt, Socket.IO, Redis cache (optional) | `api/` |
| Staff dashboard | React, Redux Toolkit, FullCalendar, Chart.js | `dashboard/` |
| Customer website | React, Formik, Yup, Axios | `client/` |
| Delivery | Docker, GitHub Actions, Render, MongoDB Atlas, OWASP ZAP | `Dockerfile`s, `.github/`, `render.yaml` |

```
Customer website ─┐
                  ├──► API ──► MongoDB          GitHub Actions: test ► build ► deploy ► live check
Staff dashboard ──┘     └────► Redis (optional)
```

## Run it locally

**With Docker** (everything at once):
```bash
cp .env.example .env              # Windows: copy .env.example .env, then put 32+ random characters after JWT_SECRET=
docker compose up --build
docker compose exec -e NODE_ENV=development -e ADMIN_EMAIL=admin@ledgerpro.com -e ADMIN_PASSWORD=Admin@12345 api node scripts/seed.js   # demo accounts (testing only)
```
Customer website http://localhost:5173, staff dashboard http://localhost:5174, API http://localhost:5000/api/health.

**Without Docker** (Node.js 22 and a MongoDB, local or Atlas):
```bash
cd api       && npm install && cp .env.example .env && npm run seed && npm run seed:demo && npm run dev   # :5000
cd dashboard && npm install && cp .env.example .env && npm run dev                                       # :5174
cd client    && npm install && cp .env.example .env && npm run dev                                       # :5173
```
Demo logins (testing only, never on a live system): staff `staff@ledgerpro.com` / `Staff@12345`, admin `admin@ledgerpro.com` / `Admin@12345`. Customers register on the website.

## Tests

```bash
cd api && npm test            # 33 tests: security (24) and analytics (9); needs a local MongoDB
cd dashboard && npm test      # 11 tests
```

## CI/CD

`.github/workflows/ci-cd.yml` runs on every push and pull request: API tests with real MongoDB and Redis, dependency audit, dashboard tests and build, customer site build, Docker image builds. On a push to `main`, when all of that passed, it deploys to Render and then runs `scripts/smoke-test.js` against the live system, so a broken release turns the run red. A weekly workflow audits dependencies and runs an OWASP ZAP baseline scan. Details and the one-time set-up: `docs/HANDOVER.md`, section 6.

## Security

A security audit found and fixed 16 issues (rate limiting, strict CORS, security headers, token checks against the database, input cleaning, safer defaults, vulnerable dependencies and more). Every fix has a test, and an OWASP ZAP scan of the final API reports no High, Medium or Low alerts. Read `docs/SECURITY_REPORT.md`.

## Performance

Analytics queries were profiled with the MongoDB profiler and `explain`; indexes made lookups 6x to 100x faster, and a Redis cache brings analytics answers from hundreds of milliseconds to about 1 to 2 ms. Measured results: `api/README.md` and `api/docs/benchmark-results.md`.

## Documentation

| Document | For |
|----------|-----|
| `docs/HANDOVER.md` | The client: set-up, settings, deployment, maintenance, troubleshooting |
| `docs/SECURITY_REPORT.md` | Findings, fixes, tests, dependency audit and ZAP results |
| `docs/zap/` | ZAP reports and scan plan |
| `api/README.md` | API reference, decisions, performance findings |
| `dashboard/README.md`, `client/README.md` | The two web apps |

## Repository layout

```
api/                 backend (src, scripts, test, docs, Dockerfile)
dashboard/           staff dashboard
client/              customer website
docs/                handover, security report, ZAP reports
scripts/             smoke-test.js (live check), admin-cli.js (add services, staff, hours)
.github/             CI/CD workflows, Dependabot
render.yaml          Render blueprint (free plan)
docker-compose.yml   whole system on one computer
```
