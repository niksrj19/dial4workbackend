# Deploying dial4work

```
dial4work.com ──────────► Vercel (Next.js web app, deployed by Vercel from GitHub)
                              │ server-to-server, with a shared secret
api.dial4work.com ──► Contabo VPS
                       edge-caddy (/opt/edge, shared by all apps) ─► dial4work api (/opt/dial4work)
                                                                       ├─ Postgres + PostGIS (private)
                                                                       └─ nightly backup ─► R2 (off-server)
```

- **API:** a GitHub push to `main` runs the tests (real PostGIS), builds the image, pushes it to GHCR, deploys it over SSH, and checks it's healthy. If the new version isn't healthy, the previous version is put back automatically.
- **Web:** Vercel deploys it from GitHub. GitHub Actions only runs type-check, tests and build.
- **Database:** migrations run automatically when the API starts. **Nothing is seeded**: production starts empty, and the demo-data generator is not in the production image.
- **Shared proxy:** the API is published through the shared proxy (`deploy/edge/`), so any other backend on this VPS can be published the same way.

## 1. Accounts and DNS

| Need | Notes |
|---|---|
| DNS for `dial4work.com` | `api` → **A record** to the VPS IP. The root domain and `www` → Vercel (Vercel shows the records to add). |
| Two GitHub repos | `skills-marketplace-api`, `skills-marketplace-web`. |
| Google OAuth client (Web) | Authorized JavaScript origins: `https://dial4work.com` (and `http://localhost:3001`). |
| WhatsApp Cloud API | Phone number ID, permanent token, approved **authentication** template (`login_otp`). Required in production. |
| Cloudflare R2 | A **public** bucket for photos and a **private** bucket for DB backups, with a token for each. |

## 2. The VPS (your current server)

Docker and the `deploy` user already exist. Once:

1. **Shared proxy:** follow `deploy/edge/README.md` (create the `edge` network, start `/opt/edge`, move smartcity behind it).
2. **App folder and settings:**
   ```bash
   sudo mkdir -p /opt/dial4work && sudo chown deploy:deploy /opt/dial4work
   cd /opt/dial4work
   nano .env       # from deploy/.env.example
   nano api.env    # from deploy/api.env.example
   chmod 600 .env api.env
   ```
   Generate secrets with `openssl rand -base64 48` (also for `POSTGRES_PASSWORD`); the Razorpay keys come from your Razorpay dashboard. **Save a copy of both files somewhere safe**, because restoring backups needs them.
3. **Key for GitHub Actions** (on your PC):
   ```bash
   ssh-keygen -t ed25519 -f dial4work_deploy -C github-actions -N ""
   ssh-copy-id -i dial4work_deploy.pub deploy@<VPS-IP>
   ssh-keyscan -H <VPS-IP>          # → secret VPS_KNOWN_HOSTS
   ```
   For a brand-new server, `deploy/setup-vps.sh` does all of this: Docker, user, firewall, updates, swap, folders, `edge` network.

## 3. GitHub (API repo)

Settings → Secrets and variables → Actions → **Secrets**:

| Secret | Value |
|---|---|
| `VPS_HOST` | VPS IP |
| `VPS_USER` | `deploy` |
| `VPS_SSH_KEY` | contents of `dial4work_deploy` (private key) |
| `VPS_KNOWN_HOSTS` | output of `ssh-keyscan -H <VPS-IP>` |

Optional: Settings → Environments → `production` → required reviewers, if you want to approve each deploy.

## 4. Vercel (web repo)

1. **Import the repo:** Vercel → Add New → Project → import `skills-marketplace-web` (framework: Next.js).
2. **Environment variables** (Production, and Preview if wanted):

   | Name | Value |
   |---|---|
   | `BACKEND_URL` | `https://api.dial4work.com/api/v1` |
   | `APP_ORIGIN` | `https://dial4work.com` |
   | `INTERNAL_API_SECRET` | the **same** value as in the API's `api.env` |
   | `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Google OAuth client ID |
   | `NEXT_PUBLIC_MEDIA_HOST` | e.g. `media.dial4work.com` |
   | `ACCESS_TOKEN_TTL_MIN` / `REFRESH_TOKEN_TTL_DAYS` | `15` / `90` (must match the API) |
   | `REVALIDATE_SECRET` | optional |

3. **Domains:** add `dial4work.com` and `www.dial4work.com`.
4. **Function region:** Settings → Functions → **Region**. Pick the one closest to the VPS, because every page calls the API from there. Use Mumbai `bom1` if the VPS is in India, or Frankfurt `fra1` / `nbg1`-near if it's in Germany.
5. In GitHub, set the repository variables `NEXT_PUBLIC_GOOGLE_CLIENT_ID` and `NEXT_PUBLIC_MEDIA_HOST` too, so the CI build matches.

**Why the shared secret?** The web app calls the API from Vercel's servers, so the API sees Vercel's IP. With the secret, the web app passes the visitor's real IP, and the API trusts it only from callers that have the secret. That keeps OTP and login limits per person.

## 5. First deploy

1. Push the API repo to `main` (or Actions → API CI/CD → Run workflow). Check: `https://api.dial4work.com/api/v1/health`.
2. Push the web repo (Vercel deploys it). Open `https://dial4work.com` and sign in with `niksrj.tak@gmail.com`; you're super admin.

## 6. Operations (on the VPS, in /opt/dial4work)

| Task | Command |
|---|---|
| Status / logs | `docker compose ps` · `docker compose logs -f api` |
| Roll back | `./deploy.sh api <older-commit-sha>` |
| Change a setting | edit `api.env`, then `docker compose up -d api` |
| Backup now | `docker compose exec backup sh /backup/backup.sh` |
| List backups | `docker compose exec backup sh /backup/restore.sh` |
| Restore | `docker compose stop api` → `docker compose exec backup sh /backup/restore.sh <file>` → `docker compose start api` |

The restore script **replaces** the database: it drops and recreates the database, then restores. Files not on the server come from R2. Test one restore before launch. To roll back the web app, use Vercel → Deployments → previous deployment → **Promote to Production**.

## 7. Real data (production starts empty)

Before launch, add:
1. **States → cities → areas.**
2. **Categories and skills** (Hindi names and search words).
3. **The worker agreement** in Hindi and English. Workers must accept it to go live.

The API has admin endpoints for all three (`/admin/locations/*`, `/admin/categories`, `/admin/skills`, `/admin/agreements`), but the admin panel has no screens for them yet.

## Notes

- **Restart time:** each API deploy replaces the container, so expect a few seconds of downtime. Fine for phase 1.
- **Never point Postman at production.** Phone login and the console OTP are refused there anyway.
