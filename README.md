# OSS Contribution Platform

A monorepo containing a Node.js/Express backend and a React/Vite frontend, scaffolded with npm workspaces.

## Prerequisites

- Node.js >= 18
- npm >= 9
- PostgreSQL
- Redis

## Setup

### 1. Clone and install dependencies

```bash
git clone <repo-url>
cd <repo>
npm install
```

### 2. Configure environment variables

```bash
cp .env.example .env
```

Edit `.env` and fill in all values (database credentials, GitHub OAuth app keys, etc.).

### 3. Run in development

```bash
# Both packages in parallel
npm run dev

# Backend only
npm run dev:backend

# Frontend only
npm run dev:frontend
```

The backend starts on `http://localhost:3000` (configurable via `PORT`).  
The frontend Vite dev server starts on `http://localhost:5173`.

### 4. Build for production

```bash
npm run build
```

## Project structure

```
.
├── package.json              # Root workspace config
├── .env.example              # All required environment variables
├── .gitignore
├── README.md
├── packages/
│   ├── backend/              # Express + TypeScript API
│   │   ├── src/
│   │   │   └── index.ts
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── nodemon.json
│   └── frontend/             # React + Vite + TailwindCSS
│       ├── src/
│       │   ├── main.tsx
│       │   └── App.tsx
│       ├── index.html
│       ├── package.json
│       ├── tsconfig.json
│       ├── vite.config.ts
│       ├── tailwind.config.js
│       └── postcss.config.js
```

## Environment variables

| Variable | Description |
|---|---|
| `PORT` | Backend server port (default: 3000) |
| `DATABASE_URL` | PostgreSQL connection string |
| `REDIS_URL` | Redis connection string |
| `GITHUB_CLIENT_ID` | GitHub OAuth App client ID |
| `GITHUB_CLIENT_SECRET` | GitHub OAuth App client secret |
| `GITHUB_WEBHOOK_SECRET` | Secret used to verify GitHub webhook payloads |
| `GITHUB_API_TOKEN` | Personal access token or GitHub App token |
| `GROK_API_KEY` | xAI Grok API key |
| `SONARQUBE_URL` | SonarQube server URL |
| `SONARQUBE_TOKEN` | SonarQube authentication token |
| `JWT_SECRET` | Secret for signing JWTs |
| `CLIENT_URL` | Frontend origin (used for CORS) |
| `COLLEGE_NAME` | Name of the college this instance is deployed for |
