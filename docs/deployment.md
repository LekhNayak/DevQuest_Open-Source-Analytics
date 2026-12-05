# Deployment

[Back to README](../README.md)

There are two supported setups:

- **Vercel** (current production): the frontend and the API are two Vercel projects from this repository, with Neon for PostgreSQL and Upstash for Redis. Works on the free Hobby plan.
- **Docker** on one host: Redis, the API, a worker and nginx in containers. See [Docker](#docker).

## Vercel

### How jobs run without a worker

Vercel Functions only run while handling a request, so there is no always-on worker. On Vercel the API runs in **drain mode** (`QUEUE_MODE=drain`, the default when `VERCEL=1`): it processes the BullMQ queues itself, in a *drain* that runs after the response has been sent (`waitUntil`) for up to `DRAIN_BUDGET_MS` (200 s), inside the function's 300 s limit (`packages/backend/vercel.json`). A drain is started by:

1. **An enqueue.** Connecting GitHub, a manual sync, a webhook or a stale repo page queues a job and starts a drain at once (`serverless/trigger.ts`).
2. **A request tick.** At most once every `DRAIN_TICK_SECONDS` (600 s), any API request starts a drain. Due delayed jobs and the repeat schedules (user fan-out every 5 min, repo fan-out every 15 min, nightly reconcile) run then, so scheduled syncs keep pace with traffic.
3. **The daily cron.** `vercel.json` calls `GET /api/cron/drain` at 03:05 UTC (Hobby crons run at most once a day), so syncs still run on a day without visitors. Vercel sends `Authorization: Bearer $CRON_SECRET`; other callers get `401`.

Only one drain runs at a time (a Redis lock). Each drain processes jobs with the same concurrency and failure handling as the long-lived worker: retries with backoff, permanent failure on 404 or bad credentials, rate-limit pauses that do not use an attempt. A job whose function was killed mid-run is retried once its lock (330 s) expires. `/api/health` reports `worker: "serverless"` and `lastDrainAt`.

Limits of drain mode: with no visitors, scheduled syncs wait for the daily cron; a single job must finish within about 100 s after the drain budget ends (repo and user syncs take seconds; the nightly reconcile with many users could need to be split).

### 1. Redis (Upstash)

In the Vercel dashboard, **Storage > Create > Upstash for Redis** (Marketplace, free plan), or create a database at upstash.com. Copy its TCP connection string, `rediss://default:<password>@<host>:6379`. Use that as `REDIS_URL`; the REST URL and token are not used. Drain mode does not poll Redis, so the free command quota is enough for a small deployment.

### 2. Database (Neon)

Use Neon's **pooled** connection string (host contains `-pooler`) as `DATABASE_URL`: each function instance opens its own pool. Run migrations from your machine before deploying new code:

```bash
npm run migrate --workspace=packages/backend
```

### 3. API project

**Add New > Project**, import this repository, then:

| Setting | Value |
|---|---|
| Root Directory | `packages/backend` |
| Framework Preset | Express (detected from `src/index.ts`, which exports the app) |
| Build / Install commands | defaults |

Environment variables (Production):

| Variable | Value |
|---|---|
| `DATABASE_URL` | Neon pooled connection string |
| `REDIS_URL` | Upstash `rediss://` URL |
| `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY` | as in `.env`. Changing `TOKEN_ENCRYPTION_KEY` makes stored GitHub tokens unreadable. |
| `GITHUB_API_TOKEN`, `GITHUB_WEBHOOK_SECRET`, `GROQ_API_KEY`, `COLLEGE_NAME` | as in `.env` |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | the production OAuth app (below) |
| `API_URL` | the API's public origin, e.g. `https://devquest-api.vercel.app` (no trailing `/api`) |
| `CLIENT_URL` | the frontend origin, e.g. `https://devquest.lekh.online` |
| `CRON_SECRET` | a random string of 16+ characters, e.g. `openssl rand -hex 32` |

Leave `PORT` and `RUN_INLINE_WORKER` unset. Deploy, then open `https://<api>/api/health`: `db` and `redis` should be `connected` and `worker` `serverless`.

### 4. GitHub

- **OAuth app**: set the Authorization callback URL to `${API_URL}/api/auth/github/callback`. A GitHub OAuth app has one callback URL, so keep a second OAuth app for local development (`http://localhost:3000/api/auth/github/callback`).
- **Webhooks** (optional): point catalog repo webhooks at `${API_URL}/api/webhooks`.

### 5. Frontend project

The frontend project uses Root Directory `packages/frontend` (Vite preset). Set `VITE_API_URL` to `${API_URL}/api` and redeploy: it is read at build time. The browser then calls the API directly; the API's CORS list already includes `CLIENT_URL`, `devquest.lekh.online`, `devquest.vercel.app` and `open-source-analytics-platform-devo.vercel.app`. `packages/frontend/vercel.json` rewrites every path except `/assets/*` to `index.html`, so deep links such as `/repos/facebook/react` load the app.

## Docker

This setup runs four containers on one host: Redis, the API, the worker (the same image as the API, started with `node dist/worker.js`) and nginx serving the frontend. PostgreSQL is external (Neon).

## Images

| Image | Dockerfile | Contents |
|---|---|---|
| backend | `packages/backend/Dockerfile` | Node 18 Alpine. Compiles TypeScript, then copies `dist/` and the SQL migrations (`dist/db/migrations`) into a production-only install. Default command `node dist/index.js`. |
| frontend | `packages/frontend/Dockerfile` | Builds the SPA with `VITE_API_URL` (build arg, default `/api`) and serves it from nginx with `packages/frontend/nginx.conf`, which proxies `/api` to `backend:3000` and falls back to `index.html`. |

Both builds use the repository root as context so the root `package-lock.json` is available.

## Docker Compose

`docker-compose.yml` builds the images locally and starts Redis (append-only, `noeviction`), backend on port 3000, worker and frontend on port 80. It reads secrets from your shell or `.env`, overrides `REDIS_URL` to the Redis container and sets `RUN_INLINE_WORKER=false`.

```bash
docker compose up -d --build
docker compose run --rm backend node dist/db/migrate.js
```

`API_URL` and `CLIENT_URL` are hard-coded in this file to the production host. Change both to your own origin before using it anywhere else, or GitHub sign-in and CORS will point at the wrong host.

`docker-compose.prod.yml` is the same stack using prebuilt images (`BACKEND_IMAGE`, `FRONTEND_IMAGE`), an `env_file: .env`, and `API_URL`/`CLIENT_URL` built from `DEPLOY_HOST`. Redis has no host port.

## GitLab CI

`.gitlab-ci.yml` has three stages:

| Stage | Jobs | Runs on |
|---|---|---|
| lint | `lint:backend`, `lint:frontend`: `npm ci`, then ESLint and `tsc --noEmit` | every pipeline |
| build | `build:backend`, `build:frontend`: Docker-in-Docker, logs in to AWS ECR, builds and pushes `$BACKEND_IMAGE` and `$FRONTEND_IMAGE` tagged with the commit SHA and `latest` | `main` only |
| deploy | `deploy:production`: over SSH, writes `/app/.env` from CI variables, copies `docker-compose.prod.yml`, pulls the images from ECR, runs migrations, then `docker-compose up -d` | `main` only, automatically after build |

`BACKEND_IMAGE` and `FRONTEND_IMAGE` default to `$CI_REGISTRY_IMAGE/backend` and `/frontend` (the GitLab registry), while the deploy job pulls `devquest/backend` and `devquest/frontend` from ECR. Make sure the two point at the same registry in your CI settings.

### CI variables

| Variable | Used for |
|---|---|
| `DEPLOY_SSH_KEY`, `DEPLOY_USER` | SSH access to the host |
| `DEPLOY_HOST` | Set in the file; also builds `API_URL` and `CLIENT_URL` |
| AWS credentials for the `aws` CLI | ECR login in build jobs and on the host |
| `DATABASE_URL`, `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY` | Written to `/app/.env` |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_WEBHOOK_SECRET`, `GITHUB_API_TOKEN` | Written to `/app/.env` |
| `GROQ_API_KEY`, `COLLEGE_NAME`, `SCORING_MIN_REPO_STARS`, `BACKFILL_DAYS` | Written to `/app/.env` |

## Production checklist

- Set `API_URL` to the public origin and register `${API_URL}/api/auth/github/callback` as the OAuth app callback.
- Use `https://` for `API_URL` so the OAuth nonce cookie is sent with `Secure`.
- Add the frontend origin to `CLIENT_URL`. `packages/backend/src/index.ts` also allows three hard-coded origins (`devquest.lekh.online`, `devquest.vercel.app`, `open-source-analytics-platform-devo.vercel.app`).
- Run migrations before starting the new API (`node dist/db/migrate.js`); the deploy job does this.
- Run exactly one kind of worker: the `worker` container with `RUN_INLINE_WORKER=false` everywhere.
- Point GitHub webhooks for catalog repos at `${API_URL}/api/webhooks`.
- Check `GET /api/health`: `db` and `redis` should be `connected` and `worker` should be `up`.
- Do not set `QUEUE_MODE=drain` here: the worker container processes the queues.

## Other files

`lambda/sonar_scan.py`, `sonar-setup/`, `dns-record.json`, `ec2-trust.json` and `lambda-trust.json` are leftovers from an AWS Lambda SonarCloud scanner and AWS setup. The application does not call them.
