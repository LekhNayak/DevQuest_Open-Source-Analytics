# DevQuest

DevQuest is a gamified open-source contribution platform designed for college students. It allows students to discover GitHub repositories, solve real-world issues, earn points, and compete on branch-wise and year-wise leaderboards—all integrated with their college identity.

---

## 🎨 Neobrutalist Design
The platform features a distinct **Neobrutalist UI**, characterized by:
- High-contrast color palettes (Brand Blue, Solid Black, Surface Gray).
- Thick black borders (`border-[3px]`).
- Hard shadows (`neo-shadow`) that give components a "pop" effect.
- Bold typography using **Space Grotesk** for headings and **Inter** for body text.
- Interactive micro-animations powered by **Framer Motion**.

---

## ✨ Features
- **GitHub Integration**: Discover and track repositories directly from GitHub.
- **Gamified Leaderboard**: Earn points based on issue difficulty (Easy: 10, Medium: 25, Hard: 50, Expert: 100).
- **Academic Context**: Leaderboards are split by branch (CSE, CE, EXTC) and year (FE, SE, TE, BE).
- **AI-Powered Hints**: Unlock progressive hints for difficult issues (powered by Groq AI).
- **PR Verification**: Automated security check that verifies the author of a submitted Pull Request matches the claimant before awarding points.
- **Community Integrity**: Built-in warning modals and security checks to prevent unauthorized point claims.

---

## 🛠️ Prerequisites
- **Node.js 18+** and **npm 9+**
- **Redis** (local or cloud — used for caching and rate limiting)
- **PostgreSQL** (compatible with Neon serverless Postgres)
- **GitHub OAuth App** — for user authentication
- **GitHub Personal Access Token** — for high-limit API access
- **Groq API key** — for AI-powered hints

---

## 🚀 Setup

### 1. Clone and Install
```bash
git clone https://github.com/somanshu1105/devquest.git
cd devquest
npm install
```

### 2. Configure Environment
```bash
cp .env.example .env
```
Fill in the following essential variables:
- `DATABASE_URL`: Your PostgreSQL connection string.
- `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`: From your GitHub OAuth App.
- `GITHUB_API_TOKEN`: Your Personal Access Token.
- `GROQ_API_KEY`: Your Groq console key.
- `JWT_SECRET`: A random 32+ character string.

### 3. Initialize Database
```bash
npm run migrate --workspace=packages/backend
npm run seed --workspace=packages/backend    # optional sample data
```

### 4. Start Development
```bash
npm run dev
```
Starts backend (port 3000) and frontend (port 5173). Visit `http://localhost:5173`.

---

## 🏗️ Architecture
DevQuest is a **TypeScript Monorepo**:
- **Backend**: Express.js REST API with PostgreSQL (via `pg`) and Redis. Uses BullMQ for background synchronization and Passport.js for GitHub OAuth.
- **Frontend**: React 18 SPA built with Vite. Uses TanStack Query for state management, Zustand for auth, and Tailwind CSS for neobrutalist styling.

---

## 🔐 Security & Verification
To maintain a fair competition, DevQuest implements a **Pull Request Verification System**:
1. When a user marks an issue as "Resolved", they must provide a valid GitHub PR URL.
2. The backend fetches the PR details from the GitHub API.
3. The system verifies that the **PR Author** is the same as the **Logged-in User**.
4. Points are awarded only if the verification passes.
5. Unauthorized attempts trigger a **Security Warning Modal** and are logged on the server.

---

## 🔌 API Summary

### Auth & Onboarding
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/auth/github` | — | Initiate GitHub OAuth flow |
| GET | `/api/auth/me` | JWT | Get current user profile |
| POST | `/api/onboarding/complete` | JWT | Complete college profile |

### Repositories & Issues
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/repos` | — | List all tracked repositories |
| GET | `/api/repos/:owner/:repo/issues` | — | Get repo issues |
| GET | `/api/issues/:id` | — | Get specific issue details |
| POST | `/api/hints/:issueId/:level` | JWT | Unlock AI-generated hints |

### Leaderboard
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/leaderboard/overall` | — | Global rankings |
| GET | `/api/leaderboard/branch/:branch` | — | Branch-specific rankings |
| POST | `/api/leaderboard/resolve` | JWT | Resolve issue (Requires `prUrl`) |

---

## 📈 Rate Limits
- **General API**: 200 requests / 15 mins.
- **AI Hints**: 30 requests / hour per user.
- **Auth**: 10 attempts / 15 mins.
