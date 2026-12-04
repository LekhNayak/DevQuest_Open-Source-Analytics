# Deployment

[Back to README](../README.md)

Production runs four containers on one host: Redis, the API, the worker (the same image as the API, started with `node dist/worker.js`) and nginx serving the frontend. PostgreSQL is external (Neon).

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

## Other files

`lambda/sonar_scan.py`, `sonar-setup/`, `dns-record.json`, `ec2-trust.json` and `lambda-trust.json` are leftovers from an AWS Lambda SonarCloud scanner and AWS setup. The application does not call them.
