# DevQuest

A platform for college students to discover open-source repositories, work on real GitHub and SonarQube issues, earn points, and compete on a leaderboard — all tied to their college identity.

---

## Prerequisites

- **Node.js 18+** and **npm 9+**
- **Redis** (local or cloud — used for caching and job queues)
- **Neon account** for PostgreSQL ([neon.tech](https://neon.tech)) — no local PostgreSQL needed
- **GitHub OAuth App** — for user authentication
- **GitHub Personal Access Token** — raises API rate limit from 60 → 5,000 req/hr
- **Groq API key** — for AI-powered hints ([console.groq.com](https://console.groq.com))
- **SonarQube instance** — for code quality analysis (optional)

---

## Setup

### 1. Clone and install

```bash
git clone https://github.com/your-org/devquest.git
cd devquest
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
```

Open `.env` and fill in every variable. Key steps:

- **DATABASE_URL** — paste your Neon connection string (Neon dashboard → Connection Details). No local PostgreSQL install needed — Neon is a cloud-hosted serverless PostgreSQL service.
- **GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET** — create a GitHub OAuth App at Settings → Developer settings → OAuth Apps. Set the callback URL to `http://localhost:3000/api/auth/github/callback`
- **JWT_SECRET** — generate a random 32+ character string: `openssl rand -hex 32`
- **GROQ_API_KEY** — grab from the Groq console

### 3. Run migrations and seed

```bash
npm run migrate --workspace=packages/backend
npm run seed --workspace=packages/backend    # optional sample data
```

### 4. Start development servers

```bash
npm run dev
```

This starts both the backend (port 3000) and the Vite frontend (port 5173) in parallel. Visit [http://localhost:5173](http://localhost:5173).

---

## Architecture

DevQuest is a TypeScript monorepo with two packages. The **backend** is an Express.js REST API backed by a Neon-hosted PostgreSQL database and Redis (for caching GitHub API responses and powering BullMQ job queues that sync repository issues in the background). GitHub OAuth via Passport.js issues short-lived JWTs that the **frontend** — a React 18 + Vite SPA using TanStack Query for data fetching and Zustand for auth state — sends on every authenticated request. SonarQube scans are triggered on-demand and cached per repo; AI hints are generated via the Groq API and shared across users to minimise redundant API calls.

---

## API Endpoints

All routes are prefixed with `/api`.

### Auth
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/auth/github` | — | Initiate GitHub OAuth flow |
| GET | `/auth/github/callback` | — | OAuth callback (redirects to frontend) |
| GET | `/auth/me` | JWT | Return current user profile |
| POST | `/auth/logout` | — | Stateless logout (client drops token) |

### Onboarding
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/onboarding/complete` | JWT | Save college details (name, UID, branch, year) |
| GET | `/onboarding/status` | JWT | Check if profile is complete |

### Repositories
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/repos` | — | List all synced repos (paginated, filterable by language) |
| GET | `/repos/search?q=` | — | Live search via GitHub API (Redis-cached 10 min) |
| GET | `/repos/watched` | JWT | List repos the user is watching |
| POST | `/repos/watch` | JWT | Add a repo to the user's watch list |
| DELETE | `/repos/watch/:repoId` | JWT | Remove a repo from the watch list |
| GET | `/repos/:owner/:repo` | — | Get full repo details (syncs from GitHub on miss) |
| GET | `/repos/:owner/:repo/issues` | — | List open issues for a repo (filterable) |
| GET | `/repos/:owner/:repo/contributors` | — | List contributors |
| GET | `/repos/:owner/:repo/activity` | — | Weekly commit activity (Redis-cached 1 hr) |
| POST | `/repos/:owner/:repo/scan` | — | Trigger SonarQube scan (or return cached results) |

### Issues
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/issues` | — | Global issue list across all repos (filterable) |
| GET | `/issues/:id` | — | Get single issue by UUID |
| POST | `/issues/:id/hint?level=1\|2\|3` | JWT | Request AI hint for an issue |

### Hints
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/hints/:issueId/1` | JWT | Request hint level 1 (rate-limited: 30/hr per user) |
| POST | `/hints/:issueId/2` | JWT | Request hint level 2 (requires level 1 first) |
| POST | `/hints/:issueId/3` | JWT | Request hint level 3 (requires level 2 first) |

### Leaderboard
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/leaderboard/overall` | — | Overall leaderboard (paginated) |
| GET | `/leaderboard/branch/:branch` | — | Leaderboard filtered by branch |
| GET | `/leaderboard/year/:year` | — | Leaderboard filtered by year |
| GET | `/leaderboard/branch/:branch/year/:year` | — | Combined branch + year leaderboard |
| GET | `/leaderboard/my-rank` | JWT | Return the authenticated user's ranks |
| POST | `/leaderboard/resolve` | JWT | Mark an issue resolved and award points |

### Webhooks & Health
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/webhooks` | HMAC sig | Receive GitHub webhook events (push, issues) |
| GET | `/health` | — | Check DB + Redis connectivity |

---

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `PORT` | No | HTTP port (default: `3000`) |
| `NODE_ENV` | No | `development` or `production` |
| `DATABASE_URL` | **Yes** | Neon PostgreSQL connection string |
| `REDIS_URL` | No | Redis URL (default: `redis://localhost:6379`) |
| `GITHUB_CLIENT_ID` | **Yes** | GitHub OAuth App client ID |
| `GITHUB_CLIENT_SECRET` | **Yes** | GitHub OAuth App client secret |
| `GITHUB_WEBHOOK_SECRET` | **Yes** | Secret for verifying GitHub webhook payloads |
| `GITHUB_API_TOKEN` | **Yes** | Personal access token for GitHub REST API |
| `GROQ_API_KEY` | **Yes** | Groq API key for hint generation |
| `SONARQUBE_URL` | No | SonarQube server URL (default: `http://localhost:9000`) |
| `SONARQUBE_TOKEN` | No | SonarQube authentication token |
| `JWT_SECRET` | **Yes** | Secret for signing JWTs (min 32 chars) |
| `CLIENT_URL` | **Yes** | Frontend origin for CORS (e.g. `http://localhost:5173`) |
| `COLLEGE_NAME` | No | Displayed in the `/api/health` response |

---

## Rate Limits

| Scope | Limit |
|-------|-------|
| General API (per IP) | 200 requests / 15 minutes |
| Auth routes (per IP) | 10 requests / 15 minutes |
| Hint routes (per authenticated user) | 30 requests / hour |
