# Skills Marketplace API

Backend for the bilingual (Hindi / English) marketplace where local workers list their skills and customers find and contact them.

**Stack:** Node 22 · NestJS 11 · PostgreSQL 16 + PostGIS · TypeORM (SQL migrations) · pg-boss (jobs in Postgres) · Jest + Supertest · Docker

---

## Deploying

CI/CD (GitHub Actions → GHCR → Contabo VPS with Docker, HTTPS, nightly off-site backups): see **[deploy/README.md](deploy/README.md)**.

## Quick start (Docker)

```bash
cp .env.example .env              # change secrets before any real deployment
docker compose up --build -d      # Postgres+PostGIS and the API (runs migrations on start)
docker compose exec api npm run seed:prod   # states/cities/areas, skills, Hindi synonyms, agreement v1.0
```

> **Don't skip the seed.** Docker runs migrations automatically but **not** the seed. Without it there are no categories, skills, locations or agreement, so the app looks empty. The seed is safe to run again. You don't need to restart the API afterwards, because the skill list in memory refreshes on its own (immediately when empty, otherwise within 60 s). Check with: `curl localhost:3000/api/v1/categories`, where every category should have a non-empty `skills` list.

- API: http://localhost:3000/api/v1
- Swagger docs (non-production): http://localhost:3000/api/v1/docs
- Health: http://localhost:3000/api/v1/health

## Quick start (without Docker)

Needs PostgreSQL 16 with the PostGIS extension installed.

```bash
npm ci
cp .env.example .env              # point DB_* at your database
npm run migration:run
npm run seed
npm run start:dev
```

## Tests

```bash
createdb marketplace_test         # e2e tests use their own database (reset per test file)
npm test                          # unit + e2e (134 tests)
npm run test:unit                 # fast, no database
npm run test:e2e                  # full HTTP tests against real Postgres + PostGIS
```

The e2e database settings default to `localhost:5432`, `postgres/postgres`, `marketplace_test`; override with `TEST_DB_HOST`, `TEST_DB_PORT`, `TEST_DB_USER`, `TEST_DB_PASSWORD`, `TEST_DB_NAME`.

| Suite | What it proves |
|---|---|
| `google-first.e2e` | Phone login off by default, super admin by email, verify phone before first reveal, merge into an older phone account, code bound to the requesting account, 5 OTPs per account per day |
| `auth.e2e` | WhatsApp OTP login, cooldown, 5-attempt lock, single-use codes, refresh rotation + stolen-token detection, logout, Google sign-in, phone linking, bilingual errors |
| `rbac.e2e` | Every role boundary, and that nobody can read or change someone else's leads, reviews or replies |
| `marketplace.e2e` | Onboarding checklist → listed → search (skill/area/Hindi text) → reveal → outcome → review window → verified job → moderation; availability, consent withdrawal, daily limits, suspension, follow-up notifications |
| `payments.e2e` | Payments off by default, keys encrypted, switch needs keys, orders, webhook signature + idempotency, lead credits, switching off again |
| `photos.e2e` | Signed R2 upload URLs, type/size limits, own-folder rule, upload verification, old photo cleanup, photo shown only with consent |
| `analytics-insights.e2e` | Dashboard reports reflect real activity immediately, previous-period comparison, demand vs supply, top workers with phone masking for analysts, staff-only access, demo generator |
| `referrals-analytics.e2e` | Worker codes, campaign/agent codes, once-only attribution, 7-day window, acquisition report, event rollups, funnel, zero-result searches, area demand |
| unit | Phone parsing, rating formula, Hindi/Hinglish skill matching, roles guard, AES-GCM secrets, referral codes, Razorpay signatures, R2 URL signing, env validation |

## Postman

Import `postman/skills-marketplace.postman_collection.json` and run it top to bottom (or **Run collection**). Requests save tokens and ids into collection variables, so it walks through the whole story: worker onboarding → customer search → reveal → admin. OTP codes come back as `devCode` because `.env.example` uses `OTP_CHANNEL=console`. Regenerate it after API changes with `npm run postman`.

Two limits you may hit when re-running quickly: an OTP can be requested only once every 30 seconds per phone, and 5 times a minute per IP.

---

## Project structure

```
src/
├── main.ts / app.setup.ts     bootstrap; global pipes, filters, helmet, CORS, Swagger
├── app.module.ts              wiring + global guards (rate limit → JWT → roles)
├── config/                    typed config + env validation (fails fast on bad env)
├── common/
│   ├── auth/                  Role enum, @Public/@Roles/@CurrentUser, JwtAuthGuard, RolesGuard
│   ├── errors/                AppError, error codes with Hindi + English messages, global filter
│   ├── events/                domain event names (how modules talk without importing each other)
│   └── util/                  phone normalisation, hashing helpers
├── database/
│   ├── migrations/            plain SQL migrations (all 36 tables, PostGIS, indexes)
│   └── seeds/                 idempotent starter data
├── health/
└── modules/
    ├── auth/                  OTP (WhatsApp/console channel), Google, JWT + refresh rotation, phone linking
    ├── users/                 accounts, roles, devices
    ├── workers/               worker profile, skills, availability, listing rules
    ├── catalog/               categories, skills, synonyms + in-memory matcher
    ├── locations/             states → cities → areas (with PostGIS centre points)
    ├── agreements/            versioned agreements, proof of acceptance, consents
    ├── search/                worker_search table: indexer (event-driven) + search queries
    ├── leads/                 "show number", outcomes, worker confirmation, follow-up job
    ├── reviews/               reviews, replies, reports, moderation, Bayesian score
    ├── payments/              plans, Razorpay orders/webhooks, lead credits (behind a switch)
    ├── referrals/             worker invite codes, campaign/agent codes, acquisition report
    ├── analytics/             events, hourly rollups, admin reports, worker stats
    ├── storage/               Cloudflare R2 (S3 API) behind an ObjectStorage interface; profile photo uploads
    ├── notifications/         in-app inbox, Gmail email, WhatsApp client, message logs
    ├── settings/              runtime settings/feature flags, encrypted integration keys
    ├── audit/                 admin audit log
    ├── jobs/                  pg-boss wrapper (modules register their own handlers)
    └── admin/                 cross-module staff tools (status, roles, fraud signals)
```

### Module rules (keep these as the code grows)

1. **A module owns its tables.** Only that module's services touch its repositories. Others call its exported service. For example, leads ask `WorkersService` whether a worker can be contacted; they never query `worker_profiles` directly.
2. **Side effects travel as domain events.** When a review, consent or profile changes, the module emits an event (`common/events`). The search indexer listens and rebuilds `worker_search`. Producers never know the search table exists.
3. **Controllers are thin.** They validate (DTOs with `class-validator`), check roles (`@Roles`), take the user from the token (`@CurrentUser`) and call one service method. Business rules live in services.
4. **Ownership is enforced in queries.** Every "my data" query includes the caller's id (`WHERE id = $1 AND customer_id = $2`). Someone else's record answers `404`, never `403`, so ids can't be probed.
5. **Identity always comes from the token.** Unknown body fields are rejected (`forbidNonWhitelisted`), so a client can't sneak in `userId` or `roles`.
6. **Errors are `AppError(code)`.** The filter returns `{ statusCode, code, message }`, with the message in Hindi when the client sends `x-lang: hi` or `Accept-Language: hi`.

## Sign-in

- **Google is the only sign-in method.** `POST /auth/google` with the ID token from Google's button.
- **Phone verified once by WhatsApp OTP**, only when needed: workers before going live, customers before their first "show number" (`PHONE_NOT_VERIFIED` until then). Endpoints: `POST /auth/link/phone/send` then `/auth/link/phone/verify`. A verified number is never asked again unless the person changes it (`PHONE_ALREADY_VERIFIED`).
- **Anti-abuse:** only signed-in accounts can request a verification OTP; max 5 per account per 24h (`PHONE_VERIFY_LIMIT`), plus the per-number cooldown and hourly limit. A code works only for the account that requested it.
- **Older accounts:** if the number already belongs to an older account and this Google account is brand new, verify merges the Google sign-in into the older account (`merged: true` + new tokens), so the person keeps their history.
- **Admins:** Google emails in `SUPER_ADMIN_EMAILS` become super admin on sign-in; no phone needed. Ops/analyst roles are granted from the admin panel.
- **Phone OTP login** (`/auth/otp/*`) is a dev/testing switch: `PHONE_LOGIN_ENABLED=true`. The server refuses to start with it in production. Postman and the tests use it.

## Roles

| Role | How you get it | Can do |
|---|---|---|
| `customer` | `POST /me/roles` | search; reveal numbers (after verifying their own phone once), outcomes, reviews, own contacts |
| `worker` | `POST /me/roles` (needs a verified phone) | onboarding, availability, own leads, reply to/report reviews, referral code |
| `analyst` | granted by super admin | read analytics, referral reports, user list |
| `ops_admin` | granted by super admin | everything analysts can, plus moderation, user suspension, catalog/locations, agreements, campaign codes, ordinary settings |
| `super_admin` | Google email in `SUPER_ADMIN_EMAILS` (or, in dev, phone in `SUPER_ADMIN_PHONES`) | everything staff can, plus staff roles, payments switch, Razorpay keys, plans, audit log |

A super admin passes every *staff* check but **not** customer/worker routes. They pick those roles like anyone else.

## Key flows

**Login.** `POST /auth/otp/send` → `POST /auth/otp/verify` returns a 15-minute access token (JWT, `JWT_ACCESS_SECRET`) and a 90-day refresh token (JWT, separate `JWT_REFRESH_SECRET`, also stored hashed in the database). A refresh token must pass both the signature check and the database check. Neither token type is accepted in place of the other. Refresh tokens rotate on every use; re-using an old one revokes every session from that login. After choosing a role, call `/auth/refresh` to get a token that carries it.

**Worker becomes visible** only when the checklist passes: verified phone, name, at least one skill, area, experience, the current agreement accepted, `show_phone` consent granted, account active. `GET /workers/me/profile` returns the checklist for the onboarding UI.

**Search.** `GET /search/workers?skillId=…&areaId=…` (or `q=नल`, `cityId`, `stateId`, `minRating`, `sort=rating|distance`) reads only the flat `worker_search` table through dedicated indexes. Results never include phone numbers.

**Show number.** `POST /workers/:id/reveal` creates a lead after checking consent, listing, availability, the daily limit and (when payments are on) lead credits. A second tap within 24 hours reuses the same lead.

**Ratings.** These are only accepted for your own lead marked `hired`, 24 hours to 30 days after the reveal, once per lead. When the worker confirms the job, the review becomes a verified job (weight 1.0 instead of 0.6). Ranking uses a Bayesian score with a time decay.

**Payments (built, OFF).** Every payment endpoint returns `PAYMENTS_DISABLED` until a super admin:
1. saves Razorpay keys: `PUT /admin/integrations/razorpay/test` (AES-256-GCM with `SECRETS_MASTER_KEY`, only the last 4 characters ever shown);
2. optionally checks them: `POST /admin/integrations/razorpay/test/test`;
3. creates plans: `POST /admin/plans` (prices in paise);
4. turns it on: `PUT /admin/settings/payments_enabled {"value": true}` (refused while the active mode has no keys).

Webhooks (`POST /webhooks/razorpay`) are signature-checked and idempotent, and they write double-entry ledger rows. While payments are off, workers are free and unlimited.

**Photos (Cloudflare R2).** The file never passes through the API:
1. `POST /me/photo/upload-url { contentType, sizeBytes }` returns a 5-minute signed `uploadUrl` plus a `key` in the user's own folder. JPG, PNG or WebP only, max `MAX_UPLOAD_MB`. Type and size are part of the signature.
2. The app `PUT`s the (already compressed, ~1080px) image to `uploadUrl` with the returned headers.
3. `PUT /me/photo { key }`: the API checks the object exists, sits in this user's folder, and has the right size and type. Then it saves the public URL and deletes the previous photo. `DELETE /me/photo` removes it.

A worker's photo shows in search and on their profile only with the `show_photo` consent. Without the R2 settings, uploads answer `STORAGE_NOT_CONFIGURED`.

**R2 setup (one time):**
- Create a bucket (e.g. `marketplace-media`).
- Connect a custom domain such as `media.yourdomain.in` (served through Cloudflare's CDN, no egress fees) and put it in `R2_PUBLIC_BASE_URL`.
- Create an API token with *Object Read & Write* on that bucket and fill in `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`.
- Add a bucket CORS rule allowing `PUT` from your app origins with the headers `Content-Type` and `Content-Length`.

**Referrals.** Every worker has a code (`GET /workers/me/referral`). New users record how they came, once, within 7 days: `POST /me/referral` with `{ "code": "RAMESH7K2" }` or `{ "channel": "poster" }`. Ops create campaign and field-agent codes. `GET /admin/analytics/referrals` shows signups and listed workers per channel, per code type, and the top referrers.

**Analytics.** The server records trusted events (search, reveal, outcome, review, signup…). The app batches screen and tap events to `POST /events`. An hourly job (`analytics-rollup`) fills small rollup tables, and admin reports read only those. Each report first re-runs today's rollup if it is more than 2 minutes old, so new activity shows up right away.

Admin dashboard endpoints (staff only; all take `from`, `to` as YYYY-MM-DD IST and optional `cityId`):

| Endpoint | Answers |
| --- | --- |
| `GET /admin/analytics/summary` | Headline numbers vs the previous period of the same length; worker supply (live, available, no calls) |
| `GET /admin/analytics/trend` | Searches / calls / jobs / sign-ups per day |
| `GET /admin/analytics/skills` | Which work people search for most, next to how many workers offer it; per-category share |
| `GET /admin/analytics/top-workers` | Workers getting the most calls (`sort=reveals\|profileViews\|hires\|impressions`). Full phone for ops/super admin; analysts see the last 4 digits |
| `GET /admin/analytics/area-demand` | Area × work where demand is higher than supply: where to recruit |
| `GET /admin/analytics/areas`, `/cities` | Most active areas (with their most searched work) and cities |
| `GET /admin/analytics/search-terms?zeroOnly=true` | Words people typed that found no worker |
| `GET /admin/analytics/peak-hours` | Searches and calls by hour of day |

**Demo data (dev only).** `npm run seed:demo` creates 70 workers, 150 customers and 30 days of realistic activity, then rebuilds the rollups, so the dashboard can be evaluated. Use `-- --days=60` for more, or `-- --clear` to remove it. Demo users have phones starting `+917000`. It refuses to run with `NODE_ENV=production`. In Docker: `docker compose exec api npm run seed:demo:dist`.

**Rating emails.** `PATCH /me` accepts `email` (an empty string removes it). The follow-up job (default 24h after a reveal) emails the customer a link to rate the worker if they marked "hired", or to their contacts if they haven't said yet. Workers get an email for every new rating. Emails are bilingual HTML with a plain-text version; without Gmail credentials they are only logged.

**Worker availability.** Completing the profile always makes a worker available (visible to customers). `PATCH /workers/me/availability` still works, but the app hides that button for now.

## Configuration

See `.env.example`. In production you **must** set: strong and *different* `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` (the app refuses to start if they are equal), `OTP_PEPPER`, `SECRETS_MASTER_KEY` (`openssl rand -base64 32`), `OTP_CHANNEL=whatsapp` with WhatsApp Cloud API credentials (the app refuses to start with `console` in production), `GOOGLE_CLIENT_ID`, `TURNSTILE_SECRET`, `CORS_ORIGINS`, and the `R2_*` settings for photos. Keep `SECRETS_MASTER_KEY` safe: losing it means re-entering the Razorpay keys.

## Not done yet / next steps

- CI/CD pipeline: run `npm ci && npm run lint && npm test` against a PostGIS service container, then build and push the image.
- The agreement text in the seed is a **placeholder**. A lawyer must draft both language versions, then you publish them with `POST /admin/agreements`.
- Get the WhatsApp OTP template approved by Meta (Authentication category) before going live.
- Add a monthly job that creates `events` partitions per month (everything currently lands in the default partition, which works fine at the start).
- When there is more than one API instance, swap the in-memory settings and catalog caches for Redis, or keep the short TTL that is already there.


# steps to runon local docker compose up -d --build api
