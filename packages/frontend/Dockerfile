# Build context must be the repo root (docker-compose sets context: .)
# so the root package-lock.json is available for npm ci.

# ---- Build stage ----
FROM node:18-alpine AS builder
WORKDIR /app

# Copy workspace manifests + root lock file
COPY package.json package-lock.json ./
COPY packages/backend/package.json  ./packages/backend/
COPY packages/frontend/package.json ./packages/frontend/

RUN npm ci

# Copy frontend source and build
COPY packages/frontend/ ./packages/frontend/

# /api is relative — Nginx on the same host proxies it to backend:3000
ARG VITE_API_URL=/api
ENV VITE_API_URL=$VITE_API_URL

RUN npm run build:frontend

# ---- Production stage ----
FROM nginx:stable-alpine AS runner

COPY --from=builder /app/packages/frontend/dist /usr/share/nginx/html
COPY packages/frontend/nginx.conf               /etc/nginx/conf.d/default.conf

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
