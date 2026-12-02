# LedgerPro: handover document

For the person who will run the system after delivery. You do not need to be a programmer for sections 1 to 3 and 7. Sections 4 to 6 need basic comfort with a terminal and web dashboards.

Fill in the blanks marked `<...>` after the first deployment, and keep this file with the project.

## 1. What you are receiving

LedgerPro lets the clients of an accounting firm book tax consultations and audit reviews online, and lets the accountants manage their appointments.

| Part | Who uses it | What it does | Folder |
|------|-------------|--------------|--------|
| Customer website | Clients | Register, log in, choose a service, pick a free time, book, cancel | `client/` |
| Staff dashboard | Accountants and the owner | Calendar and lists of appointments, edit or cancel them, live updates, analytics charts | `dashboard/` |
| API (backend) | Both websites | All rules and data: logins, bookings, free-slot calculation, analytics, security | `api/` |
| Database | The API | MongoDB (stores users, services, bookings, working hours) | MongoDB Atlas (cloud) |
| Cache (optional) | The API | Redis keeps recent analytics answers for speed; without it a built-in memory cache is used | Redis |

```
 Clients ──► Customer website ─┐
                               ├──► API (Render) ──► MongoDB Atlas
 Staff ────► Staff dashboard ──┘         │
                                         └──► Redis (optional)
```

Live addresses (fill in after deployment):

| What | Address |
|------|---------|
| Customer website | `<https://....onrender.com>` |
| Staff dashboard | `<https://....onrender.com>` |
| API | `<https://....onrender.com/api>` |
| Health check | `<API address>/health` (should show `"status":"ok"`) |
| Source code | `<https://github.com/....>` |

## 2. People and permissions

| Role | Can do | How the account is created |
|------|--------|----------------------------|
| Customer | Book and cancel their own upcoming appointments | Registers on the customer website |
| Staff (accountant) | See and manage only the appointments assigned to them; see their own analytics; set their own working hours | Created by an admin |
| Admin (owner) | Everything staff can, for all staff; create staff accounts | Created once with `create-admin` (section 5, step 6) |

When a customer books, the system assigns the accountant who is working at that time and has the fewest appointments that day. Customers cannot choose the accountant.

## 3. Everyday tasks

The apps have no screens yet for adding services, adding staff or setting working hours. A small tool does these jobs (it needs Node.js 18 or newer on any computer):

```bash
export API_URL=https://<your-api>.onrender.com/api          # Windows PowerShell: $env:API_URL="..."
export EMAIL=owner@yourfirm.com PASSWORD='your password'     # your own login

node scripts/admin-cli.js add-service "Tax Consultation" 60 8 "One-to-one tax session"   # name, minutes, bookings per day, description
node scripts/admin-cli.js add-staff "Ayesha Khan" ayesha@yourfirm.com 'a-strong-password'  # admin only
node scripts/admin-cli.js services                                                         # list services
```
The new accountant then logs in with their own account and sets their own hours:
```bash
EMAIL=ayesha@yourfirm.com PASSWORD='a-strong-password' node scripts/admin-cli.js set-hours mon-fri 09:00 17:00
```
Customers see free times only when at least one accountant has working hours and the service exists.

Free servers sleep when nobody uses them. The first request after a pause can take 30 to 60 seconds; the tool waits for that.

## 4. What you need before you start

| Account / tool | Used for | Cost |
|----------------|----------|------|
| GitHub account | Holds the code and runs the automatic checks and deployment | Free |
| MongoDB Atlas account | The database (free cluster "M0", 512 MB) | Free |
| Render account | Hosts the API and the two websites | Free plan |
| Node.js 22 (only for working on the code or running the tools) | `nodejs.org` | Free |
| Docker Desktop (optional) | Running the whole system on one computer | Free |

## 5. Deploying for the first time (about 45 minutes)

**Step 1: Put the code on GitHub.** Create a repository and push this folder (`git push`). The default branch must be `main`.

**Step 2: Create the database.**
1. In MongoDB Atlas create a free cluster (M0).
2. *Database Access*: add a database user with a long random password and the role *Read and write to any database*.
3. *Network Access*: add `0.0.0.0/0` (Render's free plan has no fixed address). The password and TLS protect the connection.
4. *Connect, Drivers*: copy the connection string, put your password in, and add the database name: `mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/ledgerpro`. Special characters in the password must be URL-encoded; letters and digits avoid the problem.

**Step 3: Create the services on Render.**
1. Render dashboard, *New, Blueprint*, choose the repository. Render reads `render.yaml` and proposes three services: `ledgerpro-api`, `ledgerpro-dashboard`, `ledgerpro-client`. It generates a strong `JWT_SECRET` for the API by itself.
2. When asked for values, enter `MONGO_URI` (from step 2). Leave the others empty for now and click *Apply*.
3. Wait for `ledgerpro-api` to finish. Its address is shown at the top, for example `https://ledgerpro-api.onrender.com`. Open `<that address>/api/health`: it should say `"status":"ok"` and `"db":"up"`.

**Step 4: Connect the websites to the API.**
1. In `ledgerpro-dashboard`, *Environment*: `VITE_API_URL` = `https://<api address>/api` and `VITE_SOCKET_URL` = `https://<api address>`.
2. In `ledgerpro-client`, *Environment*: `VITE_API_URL` = `https://<api address>/api`.
3. In both, *Manual Deploy, Deploy latest commit* (the address is built into the site while it is built).
4. In `ledgerpro-api`, *Environment*: `CLIENT_ORIGIN` = the two website addresses separated by a comma, with no slash at the end, for example `https://ledgerpro-client.onrender.com,https://ledgerpro-dashboard.onrender.com`. Save: the API restarts. If this is wrong, the browsers block every request (see section 8).

**Step 5: Set up automatic deployment (CI/CD, section 6).**

**Step 6: Create the first admin.** The free Render plan has no command line, so run this on your own computer against the same database:
```bash
cd api && npm install
MONGO_URI='<your Atlas connection string>' ADMIN_EMAIL=owner@yourfirm.com ADMIN_PASSWORD='a-long-password-12-or-more' npm run create-admin
```
Never run `npm run seed` on the live system: it creates demo accounts with public passwords, and refuses to run when `NODE_ENV=production`.

**Step 7: Add services, staff and hours** (section 3) and make a test booking on the customer website. Then run the live check:
```bash
API_URL=https://<api>/api DASHBOARD_URL=https://<dashboard> CLIENT_URL=https://<client> \
SMOKE_EMAIL=owner@yourfirm.com SMOKE_PASSWORD='...' node scripts/smoke-test.js
```
All lines should say PASS.

## 6. CI/CD: what happens on every change

File: `.github/workflows/ci-cd.yml`.

| When | What runs |
|------|-----------|
| Pull request, or push to any branch | API tests (33: security and analytics, with real MongoDB and Redis), dependency audit, dashboard tests and build, customer website build, Docker images build |
| Push to `main`, only if all of the above passed | Starts the Render deployments of the API and both websites, waits for the API to answer, then runs the live check (`scripts/smoke-test.js`). The run turns red if the live system is not healthy |
| Every Monday | Dependency audit and an OWASP ZAP baseline scan of the live API (`security-scan.yml`); Dependabot opens update pull requests |

One-time set-up for the deploy step (GitHub repository, *Settings, Secrets and variables, Actions*):

| Type | Name | Value |
|------|------|-------|
| Secret | `RENDER_API_DEPLOY_HOOK` | Render, `ledgerpro-api`, *Settings, Deploy Hook* (a long URL) |
| Secret | `RENDER_DASHBOARD_DEPLOY_HOOK` | same, for `ledgerpro-dashboard` |
| Secret | `RENDER_CLIENT_DEPLOY_HOOK` | same, for `ledgerpro-client` |
| Variable | `API_URL` | `https://<api address>/api` |
| Variable | `DASHBOARD_URL` | `https://<dashboard address>` |
| Variable | `CLIENT_URL` | `https://<client address>` |

Treat the deploy hooks as passwords: anyone with the URL can start a deployment.

**Undoing a bad release:** Render, the service, *Deploys*, choose an earlier deploy, *Rollback*. Then fix the code and push again (or `git revert` the bad commit and push).

## 7. Running the system on one computer (for testing)

With Docker (everything, including database and cache):
```bash
cp .env.example .env            # Windows: copy .env.example .env  then set JWT_SECRET to 32+ random characters
docker compose up --build
docker compose exec -e NODE_ENV=development -e ADMIN_EMAIL=admin@ledgerpro.com -e ADMIN_PASSWORD=Admin@12345 api node scripts/seed.js   # optional: demo accounts and services
```
Customer website `http://localhost:5173`, staff dashboard `http://localhost:5174`, API `http://localhost:5000/api/health`. Demo logins after the seed (testing only): `staff@ledgerpro.com` / `Staff@12345`. Stop with `docker compose down` (add `-v` to erase the database).

Without Docker you need Node.js 22 and a MongoDB (local or Atlas):
```bash
cd api        && npm install && cp .env.example .env && npm run seed && npm run dev      # API on :5000
cd dashboard  && npm install && cp .env.example .env && npm run dev                      # :5174
cd client     && npm install && cp .env.example .env && npm run dev                      # :5173
npm run seed:demo        # (in api/) adds about 500 demo bookings so the charts are not empty
```

## 8. Settings (environment variables)

**API** (set in Render, *Environment*; locally in `api/.env`)

| Name | Required | Meaning | Example |
|------|----------|---------|---------|
| `NODE_ENV` | yes (live) | `production` switches on the safety checks | `production` |
| `MONGO_URI` | yes | MongoDB connection string | `mongodb+srv://...` |
| `JWT_SECRET` | yes | Signs login tokens; 32+ random characters; the server will not start in production with a weak one | generated by Render |
| `CLIENT_ORIGIN` | yes (live) | Allowed website addresses, comma separated, no trailing slash | `https://a.onrender.com,https://b.onrender.com` |
| `PORT` | no | Set by Render | `10000` |
| `JWT_EXPIRES_IN` | no | Login lifetime | `1d` |
| `BUSINESS_TZ_OFFSET_MIN` | no | Office time zone in minutes ahead of UTC (Pakistan 300) | `300` |
| `REDIS_URL` | no | Enables the Redis cache | `rediss://...` |
| `RATE_LIMIT_MAX` | no | Requests per 15 minutes per IP | `600` |
| `AUTH_RATE_LIMIT_MAX` | no | Failed logins per 15 minutes per IP | `20` |
| `SLOW_REQUEST_MS` | no | Requests slower than this are written to the log | `300` |

**Websites** (Vite reads these *while building*, so redeploy after changing them)

| App | Name | Meaning |
|-----|------|---------|
| dashboard | `VITE_API_URL`, `VITE_SOCKET_URL` | API address with `/api`, and without |
| client | `VITE_API_URL`, `VITE_TIME_ZONE` | API address with `/api`; time zone used to show times (`Asia/Karachi`) |

**Secrets never go into the code or into GitHub files**: only into Render's *Environment* page or GitHub *Secrets*.

## 9. Looking after the system

| How often | Task | How |
|-----------|------|-----|
| Every week | Merge Dependabot update pull requests (the pipeline tests them) | GitHub, *Pull requests* |
| Every week | Look at the red/green result of "Security scan" | GitHub, *Actions* |
| Every month | **Back up the database** (Atlas M0 has no automatic backups) | `mongodump --uri "<Atlas string>" --gzip --archive=ledgerpro-YYYY-MM-DD.gz` and keep the file safe. Restore with `mongorestore --uri "<new string>" --gzip --archive=<file>` |
| Every 6 months, or when someone leaves | Rotate secrets: change the Atlas user password (and `MONGO_URI` in Render); change `JWT_SECRET` in Render (this logs everybody out once) | Atlas and Render dashboards |
| When staff leave | Ask a developer to delete their user in the database (their login stops working at once); reassign their future bookings | Atlas, *Browse collections* |
| When needed | Keep the free server awake: a free monitor (for example UptimeRobot) calling `<API>/health` every 5 minutes also alerts you when the system is down | Optional |

Where to look when something is wrong: Render, the service, *Logs* (the API prints `SLOW REQUEST` for slow calls); the health address; GitHub *Actions* for failed deployments.

Limits of the free plans: Render's free API sleeps after about 15 minutes without traffic (first request is slow) and has limited monthly hours; Atlas M0 holds 512 MB. The database measurements in `api/README.md` show that 200,000 bookings take about 36 MB of data plus 11 MB of indexes, so storage is not a concern for a long time.

## 10. When something goes wrong

| What you see | Likely cause | What to do |
|--------------|--------------|------------|
| Website says "Cannot reach the server" | API is asleep, or down | Wait a minute and retry; open `<API>/health`; check Render logs |
| Browser console shows a CORS error | `CLIENT_ORIGIN` does not match the website address exactly | Fix it in Render (https, no trailing slash, both sites, comma separated) |
| Website still calls `localhost` | `VITE_API_URL` was set after the build | Set it, then deploy the website again |
| Everybody was logged out | `JWT_SECRET` changed | Normal: log in again |
| "Too many requests" (429) | Rate limit (many wrong passwords or heavy use from one address) | Wait 15 minutes |
| `/health` shows `"db":"down"` | Atlas address list or password wrong, or cluster paused | Atlas *Network Access* needs `0.0.0.0/0`; check the user and `MONGO_URI` |
| API will not start; log says "Unsafe production configuration" | `JWT_SECRET` too short or a placeholder, or `MONGO_URI` missing | Set proper values |
| Customers see no free times | No staff working hours, or a weekend, or the day is full | Set hours (section 3) |
| Charts are empty | No bookings in the chosen period | Choose another period |
| Deploy step in GitHub fails with "Secret ... is not set" | Section 6 table not completed | Add the secrets |
| Live check fails after a deploy | New version did not start | Render logs, then *Rollback* |

## 11. Security in short

Full report: `docs/SECURITY_REPORT.md` (16 findings, all fixed, with tests). Before real customer data goes in, check this list:

- [ ] `NODE_ENV=production` on the API, and `JWT_SECRET` is the generated random value
- [ ] The first admin was created with `create-admin`; the demo seed was **not** run
- [ ] `CLIENT_ORIGIN` lists only your two websites
- [ ] The Atlas database user has a long random password used nowhere else
- [ ] Deploy hooks and `MONGO_URI` exist only in Render and GitHub secrets
- [ ] Everyone with access to GitHub, Render and Atlas uses two-step login
- [ ] The monthly backup is in the calendar

## 12. What is not included yet (suggested next steps)

- Screens for adding services, staff and working hours (today: `scripts/admin-cli.js`)
- E-mail or SMS confirmations and reminders to customers
- Letting customers choose their accountant; rescheduling by customers (today: cancel and book again)
- Two-step login and an audit log of who changed what
- A paid database and hosting plan for automatic backups, no sleeping and a service agreement
- A manual penetration test by a security professional before large-scale use

## 13. Contacts

| Role | Name | Contact |
|------|------|---------|
| Developer | `<name>` | `<e-mail>` |
| System owner (client) | `<name>` | `<e-mail>` |
