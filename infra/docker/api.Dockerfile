# syntax=docker/dockerfile:1
# Image de production de l'API BugClear (contexte de build : racine du dépôt).
FROM node:24-alpine AS build

WORKDIR /app

COPY apps/api/package.json apps/api/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY apps/api/tsconfig.json ./
COPY apps/api/src ./src
RUN npm run build

FROM node:24-alpine AS runtime

ENV NODE_ENV=production
WORKDIR /app

COPY apps/api/package.json apps/api/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY --from=build /app/dist ./dist

# La base SQLite vit dans /app/data (volume persistant), accessible à l'utilisateur non privilégié.
RUN mkdir -p /app/data && chown -R node:node /app/data

USER node
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.API_PORT || 4000) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/server.js"]
