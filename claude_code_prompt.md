# Claude Code — Full Build Prompt
## Open Source Analytics Platform (Coding Phase Only)
---

> Paste this entire file into Claude Code at the start of your session.
> Work through each STEP one at a time. Do not skip ahead.
> Deployment and SonarQube are handled separately after this phase.

---

## CONTEXT — WHAT WE ARE BUILDING

An open source analytics platform for college students to discover
and contribute to GitHub open source projects. The platform pulls
real GitHub repo data, runs on-demand SonarQube scans, scores every
issue by difficulty (Easy / Medium / Hard / Expert), and shows a
3-level AI hint system. Contributors are ranked on a college,
country, and global leaderboard.
  
---

## TECH STACK (NON-NEGOTIABLE)

- Backend        : Node.js + Express
- Frontend       : React + TailwindCSS
- Database       : PostgreSQL (Neon serverless — cloud hosted, no local DB needed)
- Cache          : Redis
- Queue          : BullMQ (Redis-backed, local stand-in for AWS SQS)
- AI Hints       : Grok API (xAI) — model: grok-3
- Data Source    : GitHub REST API (v3) + GitHub Webhooks
- Code Quality   : SonarQube API (stubbed for now, wired in later)
- Auth           : GitHub OAuth 2.0 + college email verification
- Monorepo tool  : npm workspaces

---

## PROJECT STRUCTURE TO GENERATE

```
/
├── packages/
│   ├── backend/          # Express API server
│   └── frontend/         # React app
├── package.json          # Root workspace config
├── .env.example
├── .gitignore
└── README.md
```

---

## STEP 1 — PROJECT SCAFFOLD & ENVIRONMENT

**Prompt to run:**

```
Set up a monorepo using npm workspaces with two packages:
  - packages/backend  (Node.js + Express + TypeScript)
  - packages/frontend (React + Vite + TailwindCSS + TypeScript)

Root level:
  - package.json with workspace config and shared dev scripts
  - .env.example with ALL environment variables we will need:
      PORT
      DATABASE_URL
      REDIS_URL
      GITHUB_CLIENT_ID
      GITHUB_CLIENT_SECRET
      GITHUB_WEBHOOK_SECRET
      GITHUB_API_TOKEN
      GROK_API_KEY
      SONARQUBE_URL
      SONARQUBE_TOKEN
      JWT_SECRET
      CLIENT_URL
      COLLEGE_NAME        ← single college this instance is deployed for
  - .gitignore (node_modules, .env, dist, build)
  - README.md with setup instructions

Backend package.json should include:
  express, cors, dotenv, pg, redis, bullmq, axios,
  openai, jsonwebtoken, passport,
  passport-github2, express-validator, helmet, morgan
  Dev: typescript, ts-node, nodemon, @types/*

Frontend package.json should include:
  react, react-dom, react-router-dom, axios,
  @tanstack/react-query, zustand, react-markdown,
  remark-gfm, recharts, lucide-react
  Dev: vite, tailwindcss, postcss, autoprefixer, typescript

After scaffolding, confirm the full folder structure.
```

---

## STEP 2 — DATABASE SCHEMA

**Prompt to run:**

```
In packages/backend, create a db/ folder with:

1. db/client.ts        — PostgreSQL connection pool using the pg library
   IMPORTANT: Neon requires SSL. Configure the pool like this:
     new Pool({
       connectionString: process.env.DATABASE_URL,
       ssl: { rejectUnauthorized: false }
     })
   Do NOT use a local pg connection — Neon is the only DB.
2. db/migrate.ts       — migration runner that executes all SQL files in order
3. db/migrations/      — folder containing these SQL migration files:

001_users.sql
  - id (uuid, primary key)
  - github_id (varchar, unique)
  - github_username (varchar)
  - github_avatar_url (varchar)
  - full_name (varchar)               ← entered during onboarding
  - uid (varchar, unique)             ← college UID e.g. "2K22/CO/101"
  - branch (enum: 'CE','CSE','EXTC')  ← entered during onboarding
  - year (enum: 'FE','SE','TE','BE')  ← entered during onboarding
  - profile_complete (boolean, default false)
  - created_at, updated_at

002_repos.sql
  - id (uuid, primary key)
  - github_id (bigint, unique)
  - owner (varchar)
  - name (varchar)
  - full_name (varchar, unique)      ← e.g. "facebook/react"
  - description (text)
  - language (varchar)
  - stars (int)
  - forks (int)
  - watchers (int)
  - open_issues_count (int)
  - license (varchar)
  - topics (text[])
  - default_branch (varchar)
  - homepage (varchar)
  - github_url (varchar)
  - readme_content (text)            ← cached markdown
  - sonarqube_last_scanned_at (timestamp)
  - sonarqube_cache_valid (boolean, default false)
  - created_at, updated_at

003_repo_languages.sql
  - id (uuid, primary key)
  - repo_id (uuid, FK → repos)
  - language (varchar)
  - bytes (int)
  - percentage (numeric 5,2)

004_repo_contributors.sql
  - id (uuid, primary key)
  - repo_id (uuid, FK → repos)
  - github_username (varchar)
  - github_avatar_url (varchar)
  - contributions (int)

005_issues.sql
  - id (uuid, primary key)
  - repo_id (uuid, FK → repos)
  - source (enum: 'github', 'sonarqube')
  - external_id (varchar)            ← GitHub issue number or SonarQube key
  - title (varchar)
  - body (text)
  - state (enum: 'open', 'closed')
  - labels (jsonb)                   ← [{name, color}]
  - assignees (jsonb)
  - author_username (varchar)
  - author_avatar_url (varchar)
  - github_url (varchar)
  - sonarqube_type (varchar)         ← BUG / CODE_SMELL / VULNERABILITY
  - sonarqube_severity (varchar)     ← BLOCKER / CRITICAL / MAJOR / MINOR / INFO
  - sonarqube_file (varchar)
  - sonarqube_line (int)
  - sonarqube_component (varchar)
  - difficulty_score (numeric 5,2)
  - difficulty_label (enum: 'easy', 'medium', 'hard', 'expert')
  - complexity_score (numeric)
  - churn_score (numeric)
  - loc_affected (int)
  - comment_count (int)
  - created_at (timestamp)
  - updated_at (timestamp)
  - closed_at (timestamp)

006_hint_requests.sql
  - id (uuid, primary key)
  - user_id (uuid, FK → users)
  - issue_id (uuid, FK → issues)
  - hint_level (int)                 ← 1, 2, or 3
  - hint_text (text)                 ← cached AI response
  - requested_at (timestamp)

007_leaderboard_scores.sql
  - id (uuid, primary key)
  - user_id (uuid, FK → users)
  - issue_id (uuid, FK → issues)
  - points_earned (numeric)
  - resolved_at (timestamp)

008_watched_repos.sql
  - id (uuid, primary key)
  - user_id (uuid, FK → users)
  - repo_id (uuid, FK → repos)
  - created_at (timestamp)

Also create db/seed.ts with seed data for:
  - A few popular GitHub repos to start with
    (e.g. facebook/react, expressjs/express, vercel/next.js)
  - No countries or colleges needed — single college deployment

Note: branch and year values are fixed enums:
  branch: CE | CSE | EXTC
  year:   FE | SE | TE | BE

Run the migrations and confirm all tables created successfully.
```

---

## STEP 3 — GITHUB OAUTH & AUTH SYSTEM

**Prompt to run:**

```
In packages/backend, build the full auth system:

1. src/auth/passport.ts
   - GitHub OAuth strategy using passport-github2
   - On GitHub login: upsert user in DB with github_id, username, avatar
   - JWT issued after successful OAuth (not sessions)
   - JWT payload: { userId, githubUsername, profileComplete, branch, year }

2. src/auth/middleware.ts
   - authenticateJWT middleware — verifies Bearer token on protected routes
   - optionalAuth middleware — attaches user if token present, doesn't block if not

3. src/routes/auth.ts
   - GET  /auth/github              → redirect to GitHub OAuth
   - GET  /auth/github/callback     → handle callback, issue JWT, redirect to frontend
   - GET  /auth/me                  → returns current user profile (protected)
   - POST /auth/logout              → clears client token (no server state to clear)

4. src/routes/onboarding.ts
   - POST /onboarding/complete
       Accepts: { fullName, uid, branch, year }
       Validates:
         - fullName: non-empty string
         - uid: non-empty string, unique in DB
         - branch: must be one of CE | CSE | EXTC
         - year: must be one of FE | SE | TE | BE
       Updates user record, sets profile_complete = true
       Returns new JWT with updated payload
   - GET  /onboarding/status → returns { profileComplete, user }

No email verification, no OTP, no nodemailer needed.
All routes return consistent JSON: { success, data, error }
```

---

## STEP 4 — GITHUB API SERVICE

**Prompt to run:**

```
In packages/backend/src/services/, create githubService.ts

This service wraps the GitHub REST API v3 using axios.
Use the GITHUB_API_TOKEN from env for all requests (Bearer token).
All responses should be cached in Redis with appropriate TTLs.

Implement these methods:

getRepo(owner, repo)
  → GET /repos/{owner}/{repo}
  → Cache TTL: 30 minutes
  → Returns: full repo metadata mapped to our DB schema shape

getRepoLanguages(owner, repo)
  → GET /repos/{owner}/{repo}/languages
  → Cache TTL: 1 hour
  → Returns: { language: bytes } with percentages calculated

getRepoTopics(owner, repo)
  → GET /repos/{owner}/{repo}/topics
  → Cache TTL: 1 hour
  → Returns: string[]

getRepoContributors(owner, repo)
  → GET /repos/{owner}/{repo}/contributors
  → Cache TTL: 1 hour
  → Returns: [{ login, avatar_url, contributions }]

getRepoReadme(owner, repo)
  → GET /repos/{owner}/{repo}/readme
  → Decode base64 content
  → Cache TTL: 2 hours
  → Returns: raw markdown string

getRepoIssues(owner, repo, page, perPage)
  → GET /repos/{owner}/{repo}/issues?state=open&per_page=100
  → Cache TTL: 15 minutes
  → Returns: mapped issue array with labels as [{name, color}]

getFileCommitHistory(owner, repo, filePath)
  → GET /repos/{owner}/{repo}/commits?path={filePath}&per_page=50
  → Cache TTL: 30 minutes
  → Returns: commit count (used for churn score)

getRepoCommitActivity(owner, repo)
  → GET /repos/{owner}/{repo}/stats/commit_activity
  → Cache TTL: 1 hour
  → Returns: weekly commit activity array

searchRepos(query, language, page)
  → GET /search/repositories?q={query}+language:{language}&sort=stars
  → Cache TTL: 10 minutes
  → Returns: mapped repo array

Also create a rate limit guard:
  - Track remaining GitHub API calls in Redis (from response headers)
  - If remaining < 100, log a warning
  - If remaining = 0, throw a RateLimitError with retry-after info
```

---

## STEP 5 — DIFFICULTY SCORING ENGINE

**Prompt to run:**

```
In packages/backend/src/services/, create scoringService.ts

This is the core engine. It calculates a difficulty score (0-100)
for every issue and assigns a label.

LABEL THRESHOLDS:
  0  - 25  → 'easy'
  26 - 50  → 'medium'
  51 - 75  → 'hard'
  76 - 100 → 'expert'

WEIGHTED FORMULA (total = 100 points):

  complexityScore  (40 points max)
    For SonarQube issues:
      Use sonarqube_severity:
        INFO     → 5
        MINOR    → 15
        MAJOR    → 25
        CRITICAL → 35
        BLOCKER  → 40
    For GitHub issues:
      Count labels — 'good first issue' → 5, 'bug' → 20,
      'enhancement' → 15, 'help wanted' → 10, default → 10
      Cap at 40

  churnScore  (30 points max)
    File commit history from GitHub API (getFileCommitHistory)
    For GitHub issues: use body text to guess files mentioned
    For SonarQube: use the sonarqube_file field
      0-5 commits    → 5
      6-20 commits   → 15
      21-50 commits  → 22
      51+ commits    → 30
    If file unknown → default 10

  issueTypeScore  (20 points max)
    For SonarQube:
      CODE_SMELL   → 8
      BUG          → 14
      VULNERABILITY → 20
    For GitHub:
      Based on label analysis, scale 0-20

  locScore  (10 points max)
    For SonarQube: sonarqube_line as proxy
      0-50 lines   → 2
      51-200 lines → 5
      201+ lines   → 10
    For GitHub: body length as proxy
      Short body (<200 chars)  → 2
      Medium body (<800 chars) → 5
      Long body (800+ chars)   → 10

scoreIssue(issue: IssueData, repoOwner: string, repoName: string)
  → runs all 4 sub-scores
  → returns { difficulty_score, difficulty_label, complexity_score,
              churn_score, loc_affected }

scoreBatch(issues: IssueData[], repoOwner: string, repoName: string)
  → runs scoreIssue for all issues in parallel (Promise.all)
  → returns scored issues array sorted by difficulty_score ASC

Also create src/services/issueService.ts:
  syncRepoIssues(repoId, owner, name)
    → fetches GitHub issues via githubService
    → runs scoreBatch on all issues
    → upserts into issues table
    → returns scored issue list

  getIssuesForRepo(repoId, filters: { label?, difficulty?, source? })
    → queries DB, sorted by difficulty_score ASC by default
    → returns paginated result
```

---

## STEP 6 — AI HINT SYSTEM

**Prompt to run:**

```
In packages/backend/src/services/, create hintService.ts

Uses the Grok API (xAI) to generate 3 levels of progressive hints.
Grok uses an OpenAI-compatible API — use the 'openai' npm package
pointed at Grok's base URL.

Setup:
  import OpenAI from 'openai'
  const grok = new OpenAI({
    apiKey: process.env.GROK_API_KEY,
    baseURL: 'https://api.x.ai/v1'
  })
  Model to use: 'grok-3'

generateHint(issue: IssueData, hintLevel: 1 | 2 | 3): Promise<string>

  Call pattern for all hint levels:
    const response = await grok.chat.completions.create({
      model: 'grok-3',
      messages: [
        { role: 'system', content: <system prompt below> },
        { role: 'user',   content: <user prompt below> }
      ],
      max_tokens: 300
    })
    return response.choices[0].message.content

  hintLevel 1 — "What is this issue?"
    System prompt:
      "You are a helpful coding mentor for college students learning
       open source contribution. Explain code issues in plain, friendly
       English. Be concise (max 3 sentences). No code snippets."
    User prompt:
      "Explain this issue to a student:
       Type: {sonarqube_type or 'GitHub Issue'}
       Title: {title}
       File: {sonarqube_file or 'N/A'}
       Details: {body or sonarqube component}
       Explain what it is and why it matters. Do not tell them how to fix it."

  hintLevel 2 — "Where should you look?"
    System prompt:
      Same mentor persona. Max 4 sentences. You may mention file names
      and function names but NO code fixes.
    User prompt:
      "A student wants to fix this issue:
       {same issue data}
       Tell them which file to look at, what part of the code,
       and what concept is involved. Do not give the solution."

  hintLevel 3 — "How do you fix it?"
    System prompt:
      Same mentor persona. You may now include a small pseudocode
      or code direction. Max 6 sentences.
    User prompt:
      "The student has looked at the code and needs a fix direction:
       {same issue data}
       Give them a concrete direction on how to fix it.
       You can include a short code snippet if it helps."

Cache strategy (Redis):
  Key: hint:{issueId}:{hintLevel}
  TTL: 7 days (hints don't change often)
  Always check cache before calling Anthropic API

Create src/routes/hints.ts (protected routes):
  POST /hints/:issueId/1   → returns hint level 1
  POST /hints/:issueId/2   → returns hint level 2 (logs usage)
  POST /hints/:issueId/3   → returns hint level 3 (logs usage)

Each request:
  1. Check if hintLevel > 1 — verify user has already requested previous level
     (check hint_requests table — cannot skip levels)
  2. Check Redis cache
  3. If miss: call Claude API
  4. Store in hint_requests table (user_id, issue_id, hint_level, hint_text)
  5. Return { hintLevel, text, cached }
```

---

## STEP 7 — REPO ROUTES & FULL SYNC

**Prompt to run:**

```
In packages/backend/src/routes/, create repos.ts

All routes return { success, data, error } JSON.

GET /repos/search?q=&language=&page=
  - Calls githubService.searchRepos()
  - Returns paginated repo list with basic metadata
  - No auth required

GET /repos/:owner/:repo
  - Checks if repo exists in our DB
  - If yes: return cached DB version
  - If no: fetch from GitHub API, store in DB, return
  - Triggers background sync of issues (non-blocking, via BullMQ)
  - Returns: full repo object including languages, topics, contributors
  - No auth required

GET /repos/:owner/:repo/issues?difficulty=&source=&page=
  - Returns issues for this repo from DB
  - Filter by difficulty_label and/or source ('github'|'sonarqube')
  - Sorted by difficulty_score ASC (easiest first)
  - Pagination: 20 per page
  - No auth required

GET /repos/:owner/:repo/contributors
  - Returns contributors list for this repo
  - No auth required

GET /repos/:owner/:repo/activity
  - Returns weekly commit activity array
  - No auth required

POST /repos/watch  (protected)
  - Body: { owner, repo }
  - Adds to watched_repos table for the logged-in user
  - Returns updated watch list

DELETE /repos/watch/:repoId  (protected)
  - Removes from watched_repos

GET /repos/watched  (protected)
  - Returns the current user's watched repos list

Also create src/queues/repoSyncQueue.ts using BullMQ:
  Queue name: 'repo-sync'
  Worker processes jobs:
    Job type 'sync-issues':
      - Calls issueService.syncRepoIssues()
      - Logs completion and issue count
    Job type 'invalidate-sonarqube':
      - Sets repo.sonarqube_cache_valid = false in DB
      - Logs which repo was invalidated
  Concurrency: 3 jobs at a time
```

---

## STEP 8 — LEADERBOARD SYSTEM

**Prompt to run:**

```
In packages/backend/src/routes/, create leaderboard.ts
In packages/backend/src/services/, create leaderboardService.ts

SCORING RULES:
  easy   resolved → 10 points
  medium resolved → 25 points
  hard   resolved → 50 points
  expert resolved → 100 points

leaderboardService methods:

getOverallLeaderboard(page, limit)
  → All users, sorted by total_points DESC
  → Returns: [{ rank, full_name, uid, branch, year, github_username,
                github_avatar_url, total_points, issues_resolved,
                breakdown: {easy, medium, hard, expert} }]

getBranchLeaderboard(branch: 'CE'|'CSE'|'EXTC', page, limit)
  → Same but WHERE branch = branch
  → Returns ranked list within that branch

getYearLeaderboard(year: 'FE'|'SE'|'TE'|'BE', page, limit)
  → Same but WHERE year = year
  → Returns ranked list within that year

getBranchYearLeaderboard(branch, year, page, limit)
  → WHERE branch = branch AND year = year
  → e.g. all CSE TE students ranked

getUserRanks(userId)
  → Returns user's rank in all views simultaneously:
    {
      overall:    { rank, total },
      branch:     { rank, total, branch },
      year:       { rank, total, year },
      branchYear: { rank, total }
    }

Routes in leaderboard.ts:

GET /leaderboard/overall?page=&limit=
  → getOverallLeaderboard()

GET /leaderboard/branch/:branch?page=&limit=
  → getBranchLeaderboard() — branch: CE | CSE | EXTC

GET /leaderboard/year/:year?page=&limit=
  → getYearLeaderboard() — year: FE | SE | TE | BE

GET /leaderboard/branch/:branch/year/:year?page=&limit=
  → getBranchYearLeaderboard() — e.g. /leaderboard/branch/CSE/year/TE

GET /leaderboard/my-rank  (protected)
  → getUserRanks() for logged-in user

POST /leaderboard/resolve  (protected)
  → Body: { issueId }
  → Mark an issue as resolved by this user
  → Award points to leaderboard_scores table
  → Return updated user ranks
  → Note: Honour system for MVP (no PR verification yet)
```

---

## STEP 9 — GITHUB WEBHOOK HANDLER

**Prompt to run:**

```
In packages/backend/src/routes/, create webhooks.ts

POST /webhooks/github
  - Verify HMAC signature using GITHUB_WEBHOOK_SECRET
    (X-Hub-Signature-256 header, sha256 of raw body)
  - If signature invalid: return 401

  Handle these event types (from X-GitHub-Event header):

  'push'
    - Extract repo full_name from payload
    - Find repo in DB
    - If found: queue job 'invalidate-sonarqube' for that repo
    - Also queue 'sync-issues' to refresh GitHub issues
    - Return 200

  'issues'
    - If action is 'opened' or 'edited' or 'closed':
      - Find repo in DB
      - Queue 'sync-issues' for that repo
    - Return 200

  'ping'
    - Return 200 { message: 'pong' }

  All others → return 200 (acknowledge but ignore)

Important: Use express.raw() middleware ONLY for this route
to get the raw body for HMAC verification.
All other routes use express.json() as normal.

Also create src/utils/webhookVerifier.ts:
  verifyGithubSignature(secret, payload, signature): boolean
  Uses crypto.timingSafeEqual for comparison.
```

---

## STEP 10 — SONARQUBE SERVICE (STUBBED)

**Prompt to run:**

```
In packages/backend/src/services/, create sonarqubeService.ts

NOTE: SonarQube will be fully wired later. For now create a
complete stub that returns realistic mock data so the frontend
can be built against it.

The real implementation will use SONARQUBE_URL + SONARQUBE_TOKEN
from env to call the SonarQube Web API.

Stub all these methods with realistic mock data:

triggerScan(repoFullName: string): Promise<{ taskId: string }>
  → In real version: POST /api/ce/submit to SonarQube
  → Stub: return { taskId: 'stub-task-' + Date.now() }

getScanStatus(taskId: string): Promise<'PENDING'|'IN_PROGRESS'|'SUCCESS'|'FAILED'>
  → Stub: always return 'SUCCESS' after 1 second delay

getIssues(projectKey: string): Promise<SonarIssue[]>
  → Stub: return array of 8-12 realistic mock issues with:
    - Varying types (BUG, CODE_SMELL, VULNERABILITY)
    - Varying severities (INFO through BLOCKER)
    - Realistic file paths, component names, line numbers
    - Real-sounding messages (e.g. "Remove this useless assignment",
      "Cognitive Complexity of 24 is too high (max 15)")

In repos.ts — add this route:

POST /repos/:owner/:repo/scan  (no auth required for now)
  1. Check repo.sonarqube_cache_valid in DB
  2. If valid: return cached SonarQube issues from DB
  3. If not valid:
     a. Call sonarqubeService.triggerScan()
     b. Poll sonarqubeService.getScanStatus() until SUCCESS or FAILED
     c. Call sonarqubeService.getIssues()
     d. Run scoreBatch() on all SonarQube issues
     e. Upsert into issues table with source='sonarqube'
     f. Set repo.sonarqube_cache_valid = true, sonarqube_last_scanned_at = now
     g. Return scored SonarQube issues
  4. Return { issues, scannedAt, cached: boolean }
```

---

## STEP 11 — FRONTEND: BASE SETUP & ROUTING

**Prompt to run:**

```
In packages/frontend, set up the full React app structure.

Folder structure:
  src/
  ├── api/           ← axios instances and API call functions
  ├── components/    ← shared reusable components
  │   ├── ui/        ← base components (Button, Badge, Avatar, Card...)
  │   └── layout/    ← Navbar, Sidebar, Footer
  ├── pages/         ← one folder per route
  ├── stores/        ← Zustand stores
  ├── hooks/         ← custom React hooks
  ├── types/         ← TypeScript interfaces
  └── utils/         ← helper functions

Set up React Router v6 with these routes:
  /                         → HomePage (explore repos, search)
  /login                    → LoginPage (GitHub OAuth button)
  /onboarding               → OnboardingPage (college email verify + picker)
  /repos/:owner/:name       → RepoPage (repo detail, issues list)
  /repos/:owner/:name/issues/:id  → IssuePage (single issue + hints)
  /leaderboard              → LeaderboardPage (global/country/college tabs)
  /profile/:username        → ProfilePage (user stats)
  /dashboard                → DashboardPage (personalized feed, protected)

Create src/stores/authStore.ts (Zustand):
  State: { user, token, isAuthenticated, isLoading }
  User shape: { userId, githubUsername, githubAvatarUrl, fullName, uid,
                branch, year, profileComplete }
  Actions: setUser, setToken, logout, checkAuth

Create src/api/client.ts:
  - axios instance with baseURL from env (VITE_API_URL)
  - Request interceptor: attach Bearer token from authStore
  - Response interceptor: on 401, clear auth and redirect to /login

Create src/api/ files:
  auth.ts        ← loginWithGithub, getMe, verifyCollegeEmail, confirmOtp
  repos.ts       ← searchRepos, getRepo, getRepoIssues, triggerScan, watchRepo
  leaderboard.ts ← getOverall, getBranch, getYear, getBranchYear, getMyRank, resolveIssue
  hints.ts       ← getHint (level 1/2/3)

Create @tanstack/react-query QueryClient in main.tsx.
All API calls should use useQuery / useMutation hooks.
```

---

## STEP 12 — FRONTEND: SHARED UI COMPONENTS

**Prompt to run:**

```
Build the shared component library in src/components/ui/ and
src/components/layout/. Use TailwindCSS throughout.
Design should feel clean, modern, and developer-focused —
dark mode as default, similar aesthetic to GitHub/Linear.

Color palette:
  Background: #0d1117 (primary), #161b22 (secondary), #21262d (tertiary)
  Border: #30363d
  Text: #e6edf3 (primary), #8b949e (secondary)
  Accent: #2f81f7 (blue), #3fb950 (green), #f85149 (red), #d29922 (yellow)
  Easy: #3fb950    Medium: #d29922    Hard: #f0883e    Expert: #f85149

Components to build:

src/components/ui/Badge.tsx
  Props: label, color (hex), size ('sm'|'md')
  Used for: GitHub issue labels, difficulty labels, topics

src/components/ui/DifficultyBadge.tsx
  Props: label ('easy'|'medium'|'hard'|'expert')
  Shows coloured pill with icon:
    easy → green circle, medium → yellow diamond,
    hard → orange triangle, expert → red hexagon

src/components/ui/Avatar.tsx
  Props: src, username, size ('sm'|'md'|'lg')
  Circular avatar with fallback initials

src/components/ui/LanguageBar.tsx
  Props: languages [{ language, percentage, color }]
  Full-width segmented bar like GitHub's language bar
  With legend below showing each language + %
  Use standard GitHub language colors (predefined map)

src/components/ui/RepoCard.tsx
  Props: repo (full repo object)
  Shows: owner/name, description, language dot + name,
         stars, forks, last updated, topic pills (max 3)
  Clicking navigates to /repos/:owner/:name

src/components/ui/IssueRow.tsx
  Props: issue (full issue object)
  Shows: open/closed icon, title, labels, DifficultyBadge,
         source badge (GitHub/SonarQube), age, comment count
  Clicking navigates to issue detail page

src/components/ui/Spinner.tsx
  Animated loading spinner, size prop

src/components/ui/EmptyState.tsx
  Props: icon, title, description, action button

src/components/layout/Navbar.tsx
  Left: logo + platform name "DevQuest"
  Center: search bar (searches repos)
  Right: Leaderboard link, Dashboard link (if authed),
         user avatar + dropdown (if authed), Login button (if not)

src/components/layout/PageLayout.tsx
  Wraps all pages with Navbar + main content area + max-width container
```

---

## STEP 13 — FRONTEND: CORE PAGES

**Prompt to run:**

```
Build all the main pages. Each page should use the shared
components and feel cohesive. Dark theme throughout.

--- HomePage (/):
  - Hero: "Find open source issues you can actually fix"
    Subtext: "Difficulty-scored issues from GitHub, with AI hints"
    CTA button: "Explore Repos" + "Sign in with GitHub"
  - Search bar: search repos by name or topic
  - Filter row: language filter dropdown, sort by (stars/updated/issues)
  - Grid of RepoCards (from search or featured repos)
  - Uses useQuery to call searchRepos API

--- LoginPage (/login):
  - Centered card
  - GitHub OAuth button (redirects to /auth/github on backend)
  - Brief explanation of what happens (reads public repo access)
  - After OAuth callback, token stored in authStore, redirect to /onboarding
    if profileComplete is false, else to /dashboard

--- OnboardingPage (/onboarding):
  - Protected (must be logged in, profile_complete must be false)
  - Single form page with:
      Full Name (text input)
      UID (text input, e.g. "2K22/CO/101")
      Branch (dropdown: CE / CSE / EXTC)
      Year (dropdown: FE / SE / TE / BE)
  - Submit calls POST /onboarding/complete
  - On success: redirect to /dashboard
  - Clean card layout, GitHub avatar shown at top so user
    knows they're signed in as the right account

--- RepoPage (/repos/:owner/:name):
  - Fetch repo from API on mount (triggers background issue sync)
  - LAYOUT exactly like GitHub's repo page:
    Top: owner avatar + full_name, description, star/fork/watch counts
    Below: topic pills, license, last updated
    Language bar (full width)
    Two-column layout:
      LEFT (70%): README rendered as markdown (react-markdown + remark-gfm)
      RIGHT (30%): About section (stars, forks, license, topics)
                   Contributors section (avatars grid, up to 10)
                   Branches count, Tags count
  - Issues tab toggle below the header:
      Tabs: [All Issues] [GitHub Issues] [SonarQube Issues]
      Trigger SonarQube scan button (calls POST /scan, shows loading)
      Filter by difficulty: [All] [Easy] [Medium] [Hard] [Expert]
      List of IssueRows sorted easiest first
      "SonarQube scan results are cached — rescan triggered on new push"

--- IssuePage (/repos/:owner/:name/issues/:id):
  - Back link to repo
  - Issue header: title, source badge, DifficultyBadge, state (open/closed)
  - Metadata row: author avatar, opened date, labels, assignees
  - Issue body rendered as markdown
  - SonarQube details section (if source=sonarqube):
      File path, line number, type, severity
  - AI Hints section (the main feature):
      Hint 1 card — always shown (fetched on page load)
      "Reveal Hint 2" button — appears after user sees Hint 1
      Hint 2 card — shown after click
      "Reveal Hint 3" button — appears after Hint 2 is shown
      Hint 3 card — shown after click
      Each card has a lightbulb icon, animated reveal transition
  - "Mark as Resolved" button (protected, calls POST /leaderboard/resolve)
    Shows points to be earned based on difficulty

--- LeaderboardPage (/leaderboard):
  - Four tabs: [Overall] [By Branch] [By Year] [Branch + Year]

  - Overall tab:
      Table: Rank | Avatar | Name | UID | Branch | Year | Points | Issues Resolved
      Pagination

  - By Branch tab:
      Branch selector pills: [CE] [CSE] [EXTC]
      Same table filtered to selected branch

  - By Year tab:
      Year selector pills: [FE] [SE] [TE] [BE]
      Same table filtered to selected year

  - Branch + Year tab:
      Branch pills + Year pills (both selectable)
      e.g. select CSE + TE → shows all CSE TE students ranked
      Useful for classmates competing directly

  - If logged in: floating "Your Rank" card fixed at bottom
      Shows: Overall rank · Branch rank · Year rank · Branch+Year rank
      Updates live when user marks issues resolved

--- DashboardPage (/dashboard, protected):
  - Personalised header: "Hey {full_name} 👋"
  - Rank cards row: Overall · Branch ({branch}) · Year ({year}) · {branch} {year}
  - Stats row: total points, issues resolved, breakdown by difficulty
  - "Easy issues in your watched repos" section — list of IssueRows
  - "Repos you're watching" section — grid of RepoCards
  - If no watched repos: EmptyState with CTA to explore

--- ProfilePage (/profile/:username):
  - GitHub avatar, full_name, github_username, UID
  - Branch badge + Year badge
  - Stats: total points, issues resolved by difficulty
  - Rank strip: Overall · Branch · Year · Branch+Year
  - Activity: recent issues resolved (list)
  - Public page (no auth required)
```

---

## STEP 14 — WIRE EVERYTHING TOGETHER

**Prompt to run:**

```
Wire up the full stack and make sure everything connects:

1. In packages/backend/src/app.ts:
   - Set up Express with helmet, cors (allow CLIENT_URL), morgan
   - express.json() for all routes EXCEPT /webhooks/github
   - Mount all routers:
       /auth        → authRoutes
       /repos       → repoRoutes
       /leaderboard → leaderboardRoutes
       /hints       → hintRoutes
       /webhooks    → webhookRoutes
       /onboarding  → onboardingRoutes
   - Global error handler middleware
   - 404 handler

2. In packages/backend/src/index.ts:
   - Connect to PostgreSQL (run migrations if tables don't exist)
   - Connect to Redis
   - Start BullMQ workers
   - Start Express server on PORT

3. In packages/frontend/src/main.tsx:
   - Wrap app in QueryClientProvider + BrowserRouter
   - AuthStore initializes by calling GET /auth/me on mount
     (if token exists in localStorage)

4. In packages/frontend, create .env:
   VITE_API_URL=http://localhost:4000

5. Add root-level package.json scripts:
   "dev": runs both backend (nodemon) and frontend (vite) concurrently
   "dev:backend": runs backend only
   "dev:frontend": runs frontend only
   "migrate": runs db/migrate.ts
   "seed": runs db/seed.ts

6. Test the full flow manually:
   a. Run migrations + seed
   b. Start both servers
   c. Visit http://localhost:5173
   d. Sign in with GitHub OAuth
   e. Complete onboarding with a college email
   f. Search for a repo (try "facebook/react")
   g. Open the repo — confirm GitHub metadata loads
   h. Trigger SonarQube scan — confirm stub issues appear with scores
   i. Open an issue — confirm all 3 hint levels work
   j. Mark an issue resolved — confirm points appear on leaderboard

Fix any connection issues, TypeScript errors, or missing imports.
Confirm the full flow works end to end.
```

---

## STEP 15 — FINAL POLISH & ERROR HANDLING

**Prompt to run:**

```
Do a full pass across the codebase for production readiness:

Backend:
  - Add input validation using express-validator on all POST routes
  - Add rate limiting using express-rate-limit:
      General API: 200 req/15min per IP
      Auth routes: 10 req/15min per IP
      Hint routes: 30 req/hour per user
  - Add request logging with morgan in 'combined' format
  - Ensure all async route handlers have try/catch
  - Standardise all responses to { success: bool, data: any, error: string|null }
  - Add a GET /health endpoint that checks DB + Redis connectivity

Frontend:
  - Add loading skeletons for: RepoPage, IssuesList, LeaderboardTable
  - Add error boundaries around main route components
  - Handle API errors gracefully with toast notifications (or inline error states)
  - Add empty states for: no search results, no issues, no watched repos
  - Make Navbar responsive (hamburger menu on mobile)
  - Confirm all protected routes redirect to /login if not authenticated
  - Add page titles (document.title) for each route

Code quality:
  - Add ESLint config to both packages
  - Run ESLint and fix all warnings
  - Ensure no console.log statements left in production paths
    (use a logger utility instead)
  - Check all TypeScript types are explicit (no implicit any)

Write a final README.md at root level with:
  - Project overview
  - Prerequisites (Node 18+, Redis, Neon account for PostgreSQL)
  - Setup steps (clone, install, .env setup — paste Neon connection string,
    migrate, seed, dev)
  - Note: No local PostgreSQL needed — Neon is cloud-hosted
  - Architecture overview (one paragraph)
  - API endpoint list
  - Environment variables reference
```

---

## AFTER CODING IS DONE — WHAT COMES NEXT

The following are SEPARATE sessions handled after the code is complete:

Phase 2 — SonarQube Integration
  Replace sonarqubeService.ts stubs with real SonarQube Web API calls.
  Set up a local SonarQube instance with Docker for testing.
  Wire the scanner to actually analyse GitHub repos.

Phase 3 — AWS Deployment
  Containerise backend with Docker.
  Neon replaces AWS RDS entirely (already cloud-hosted, no migration needed).
  Set up ElastiCache (Redis), SQS (replace BullMQ).
  Deploy backend on ECS Fargate.
  Deploy frontend on S3 + CloudFront.
  Set up GitLab CI pipeline for automated deploys.

---

## NOTES FOR CLAUDE CODE

- Build one STEP at a time. Confirm each step works before moving on.
- If a step is too large, break it into sub-tasks yourself.
- Always check TypeScript types compile before moving to next step.
- Use realistic placeholder data wherever external APIs aren't ready.
- The SonarQube service is intentionally stubbed — do not try to connect
  to a real SonarQube instance during this coding phase.
- GitHub API calls require a valid GITHUB_API_TOKEN in .env — remind
  the user to add this before running Steps 4 onwards.
- Grok API requires GROK_API_KEY in .env — get it from console.x.ai.
  Remind the user to add this before running Step 6.
- DATABASE_URL is the Neon connection string. SSL is required —
  make sure ssl: { rejectUnauthorized: false } is set in pg Pool config.
  Never hardcode the connection string — always read from process.env.

================================================================
END OF PROMPT — GOOD LUCK, LET'S BUILD 🚀
================================================================
