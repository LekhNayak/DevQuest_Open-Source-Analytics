<a href="https://devquest.lekh.online"><img src="docs/banner.png" alt="DevQuest banner: the hexagon logo, the line 'Merged pull requests, ranked for your college', the catalog issue bonuses Easy +10, Medium +25, Hard +50 and Expert +100, and the College, Branch, Year and Branch-Year leaderboard groups" width="100%"></a>

# DevQuest

DevQuest ranks a college's students by the pull requests they get merged into open-source projects, and helps them find issues to start with.

Students connect GitHub once. A background worker finds their merged PRs, scores each one, and updates leaderboards for the whole college, each branch, each year and each branch-year class.

**[Live app](https://devquest.lekh.online)** · [Features](#features) · [Architecture](#architecture) · [Quick start](#quick-start) · [Docs](#documentation)

<p align="center">
  <img src="docs/screenshots/dashboard.png" alt="Student dashboard showing 631 points, 29 merged PRs, rank 1 in the college and in CSE TE, a 6-day streak, the latest merged PRs with points per PR, and ranks in four groups" width="100%">
</p>

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/leaderboard.png" alt="College leaderboard with branch, year and period filters, overview tiles for members, merged PRs, points and repositories, and the ranked member table"></td>
    <td width="50%"><img src="docs/screenshots/profile.png" alt="Public profile with points, merged PRs, repositories, catalog issues and streak tiles above a weekly activity bar chart and a contribution calendar"></td>
  </tr>
  <tr>
    <td><b>Leaderboard</b>: filter by branch, year and period.</td>
    <td><b>Profile</b>: totals, streaks, weekly chart and calendar.</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/repo.png" alt="Repository page for a TypeScript project with stars, forks, a language bar and open issues tagged Easy, Medium, Hard and Expert with their point values"></td>
    <td><img src="docs/screenshots/issue.png" alt="Issue page with the description, instructions for earning the bonus with Closes #101, and two unlocked AI hints in the Hints Hub"></td>
  </tr>
  <tr>
    <td><b>Repository</b>: issues sorted by scored difficulty.</td>
    <td><b>Issue</b>: how to earn the bonus, plus three levels of hints.</td>
  </tr>
</table>

<sub>Screenshots use fictional students and repositories on a local database.</sub>

## Features

**Find something to work on**
- Browse the repository catalog by language, stars, forks, open issues or recent activity, or search all of GitHub.
- Every open issue gets a difficulty (Easy, Medium, Hard, Expert) scored from its labels, its description and how often the files it touches change.
- Watch repositories to keep them in your dashboard and refreshed hourly.
- Unlock up to three AI hints per issue, one level at a time. Hints are cached, so the same hint is generated once.

**Get credit without filing claims**
- Sign up with email and password or with GitHub. Either way, connecting GitHub through OAuth is what proves who you are.
- On first connect, DevQuest imports your merged PRs from the last 365 days. After that it re-syncs every 20 minutes while you are active, about 30 seconds after a merge it hears about by webhook, and when you press **Sync now**.
- Each merged PR earns 3 to 30 points by size and repository stars. A PR that closes a catalog issue also earns that issue's bonus (10 to 100). See [docs/scoring.md](docs/scoring.md).
- PRs to your own repos, forks, or repos under 10 stars are listed but earn nothing. Daily caps stop PR splitting.

**Compete**
- Leaderboards for the college, each branch (CE, CSE, EXTC), each year (FE, SE, TE, BE) and each branch-year pair, for this week, this month or all time.
- Your rank in every group you belong to, on the dashboard and on your public profile.

**Track progress**
- Dashboard with points, ranks, current streak and recent PRs.
- Public profile with a weekly activity chart, a contribution calendar, top repositories and a filterable list of every PR with its status.

## Architecture

DevQuest is an npm workspaces monorepo: an Express API and a React single-page app, with PostgreSQL as the source of truth and Redis for job queues and caches. The API only answers requests and enqueues jobs; a separate worker process (the same image, started with `node dist/worker.js`) does all GitHub syncing. In development, `RUN_INLINE_WORKER=true` runs the workers inside the API process. On Vercel there is no worker process: the API runs the same jobs itself in short queue drains after requests and from a daily cron ([deployment](docs/deployment.md#vercel)).

```mermaid
flowchart TB
  browser([Browser]) --> nginx["nginx<br/>React SPA + /api proxy"]
  nginx --> api["Express API"]
  groq["Groq<br/>AI hints"]
  api -- hint prompts --> groq
  api -- enqueue jobs --> redis[("Redis<br/>BullMQ queues, caches")]
  redis -- jobs --> worker["Worker<br/>repo-sync, user-sync, maintenance"]
  api -- reads, writes --> pg[("PostgreSQL")]
  worker -- PRs, scores, issues --> pg
  worker -- fetch repos and merged PRs --> github["GitHub<br/>OAuth, REST, GraphQL"]
  github -- webhooks, OAuth callback --> api
```

How a user's contributions get synced, including what happens when GitHub fails:

```mermaid
flowchart TB
  t1["Connect GitHub"] --> q
  t2["Sync now<br/>(once per 2 min)"] --> q
  t3["Webhook: PR merged<br/>(30 s delay)"] --> q
  t4["Every 5 min: accounts due<br/>(20 min active, 6 h idle)"] --> q
  t5["Nightly 03:00 UTC:<br/>re-scan last 30 days"] --> q
  q[["user-sync queue<br/>one job per user"]] --> s1["Search merged PRs<br/>in 30-day windows"]
  s1 --> s2["Score each PR,<br/>link closed catalog issues"]
  s2 --> s3["Apply daily caps,<br/>advance sync watermark"]
  s3 --> ok(["Leaderboards updated"])

  s1 -. "user token rejected" .-> fb["Mark token invalid,<br/>continue on server token"] --> s1
  s1 -. "rate limited" .-> rl["Delay job until reset<br/>(server token: pause queue)"] --> q
  s1 -. "404 / bad credentials" .-> dead(["Fail job, no retry"])
  s1 -. "other error" .-> retry["Retry up to 5 times,<br/>exponential backoff"] --> q
```

How one merged PR is scored:

```mermaid
flowchart TB
  pr(["Merged PR"]) --> rules["Own repo, fork,<br/>under 10 stars, or<br/>self-merged under<br/>100 stars?"]
  rules -- yes --> ex(["Excluded"])
  rules -- no --> base["Base points<br/>size tier 3 to 15<br/>× stars 1 to 2"]
  base --> bonus["Closes an unpaid<br/>catalog issue?"]
  bonus -- "yes: +10 / 25 / 50 / 100" --> cap
  bonus -- no --> cap["Over 5 PRs that day,<br/>or 2 in one repo?"]
  cap -- yes --> capped(["Capped"])
  cap -- no --> counted(["Counted"])
```

More detail, including the data model and the sign-in flow: [docs/architecture.md](docs/architecture.md).

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 18, Vite 5, TypeScript, React Router 6, TanStack Query 5, Zustand, Tailwind CSS, Recharts, Framer Motion |
| API | Node.js 18+, Express 4, TypeScript, express-validator, helmet, express-rate-limit |
| Jobs | BullMQ on Redis: three queues, a separate worker process, scheduled maintenance jobs |
| Database | PostgreSQL (Neon in production) via `pg`, 17 plain SQL migrations |
| Auth | Email and password (`scrypt`), GitHub OAuth, JWT sessions, AES-256-GCM encrypted GitHub tokens |
| AI hints | Groq API (`llama-3.1-8b-instant`) through the `openai` SDK |
| Deploy | Vercel (frontend, and the API as a function with queue drains), Neon, Upstash Redis; or Docker, nginx, GitLab CI on AWS |

## Quick start

You need Node.js 18 or newer, a PostgreSQL database that accepts SSL (a free [Neon](https://neon.tech) database works), Redis (6.2 or newer recommended), and a GitHub personal access token.

```bash
git clone https://github.com/LekhNayak/open-source-analytics-platform-devops.git
cd open-source-analytics-platform-devops
npm install
cp .env.example .env
```

In PowerShell, use `Copy-Item .env.example .env` for the last step. Then open `.env` and set at least `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY` and `GITHUB_API_TOKEN`, and change `API_URL` to `http://localhost:3000`.

```bash
npm run migrate --workspace=packages/backend
npm run seed --workspace=packages/backend
npm run dev
```

Open http://localhost:5173. The API runs on port 3000, and Vite proxies `/api` to it. The seed adds six real GitHub repositories to the catalog, and the inline worker fetches their issues.

To sign in with GitHub and earn points locally, you also need a GitHub OAuth app. [docs/setup.md](docs/setup.md) covers that, every environment variable, and running the worker on its own.

## Documentation

| Guide | What's in it |
|---|---|
| [Setup](docs/setup.md) | Local development, environment variables, GitHub OAuth app and webhooks |
| [Architecture](docs/architecture.md) | Processes, queues and schedules, data model, sign-in flow |
| [Scoring](docs/scoring.md) | Points per PR, exclusions, bonuses, caps, issue difficulty |
| [API](docs/api.md) | Every HTTP endpoint, auth and rate limits |
| [Deployment](docs/deployment.md) | Vercel (Hobby), Docker Compose, the GitLab CI pipeline, production settings |
| [Troubleshooting](docs/troubleshooting.md) | Common errors and their fixes |

## Good to know

- **One college per deployment.** `COLLEGE_NAME` names it. The branches (CE, CSE, EXTC) and years (FE, SE, TE, BE) are fixed in the onboarding validation and in migration `015_groups.sql`.
- **Only connected accounts compete.** A student who signs up with email but never connects GitHub has no points and does not appear on leaderboards.
- **Postgres must accept SSL.** The connection pool always requests SSL, so a default local Postgres install without SSL refuses the connection.
- **Points can lag.** GitHub's search index can take a few minutes to include a new merge. The scheduled sync and the nightly 30-day re-scan pick up anything a webhook sync missed.
- **SonarQube is not wired up.** The schema and difficulty scorer still handle SonarQube issues, but no endpoint runs a scan and issue lists show GitHub issues only. `SONARQUBE_URL` and `SONARQUBE_TOKEN` are not read by the code.
- **Rooms are schema-only.** The `groups` table supports custom rooms, and the leaderboard shows them if they exist, but there is no API or UI to create one yet.
- **No automated tests.** CI runs ESLint and the TypeScript compiler on both packages.

## Authors

Built by [Lekh Nayak](https://github.com/LekhNayak) and [Somanshu Mahajan](https://github.com/the404packet).

## License

Released under [CC0 1.0 Universal](LICENSE), a public domain dedication.
