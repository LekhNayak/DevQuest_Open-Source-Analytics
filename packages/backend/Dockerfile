# Build context must be the repo root (docker-compose sets context: .)
# so the root package-lock.json is available for npm ci.

# ---- Build stage ----
FROM node:18-alpine AS builder
WORKDIR /app

# Copy workspace manifests + root lock file
COPY package.json package-lock.json ./
COPY packages/backend/package.json  ./packages/backend/
COPY packages/frontend/package.json ./packages/frontend/

# Install all deps (needed for TypeScript compilation)
RUN npm ci

# Copy backend source and compile
COPY packages/backend/tsconfig.json ./packages/backend/
COPY packages/backend/src/          ./packages/backend/src/
RUN npm run build:backend

# ---- Production stage ----
FROM node:18-alpine AS runner
WORKDIR /app/packages/backend

ENV NODE_ENV=production

# Install only backend production deps (standalone, no workspace needed at runtime)
COPY packages/backend/package.json ./
RUN npm install --omit=dev && npm cache clean --force

# Copy compiled output from builder
COPY --from=builder /app/packages/backend/dist ./dist

# tsc does not copy the SQL migrations; migrate.js reads them from its own directory
COPY --from=builder /app/packages/backend/src/db/migrations ./dist/db/migrations

EXPOSE 3000
CMD ["node", "dist/index.js"]
