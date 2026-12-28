# syntax=docker/dockerfile:1
# Image de production du frontend BugClear : build statique Vite servi par Caddy,
# qui relaie aussi /api et /health vers l'API (même origine). Contexte de build : racine du dépôt.
FROM node:24-alpine AS build

WORKDIR /app

COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY apps/web/tsconfig.json apps/web/vite.config.ts apps/web/index.html ./
COPY apps/web/public ./public
COPY apps/web/src ./src

# Vide = appels API sur la même origine (/api), recommandé pour le cookie de session SameSite=Strict.
ARG VITE_API_URL=""
ENV VITE_API_URL=${VITE_API_URL}

# Informations légales publiques (intégrées au build ; vide = « Non communiqué » sur les pages légales).
ARG VITE_LEGAL_PUBLISHER_NAME=""
ARG VITE_LEGAL_PUBLISHER_FORM=""
ARG VITE_LEGAL_PUBLISHER_CAPITAL=""
ARG VITE_LEGAL_PUBLISHER_ADDRESS=""
ARG VITE_LEGAL_REGISTRATION=""
ARG VITE_LEGAL_VAT=""
ARG VITE_LEGAL_DIRECTOR=""
ARG VITE_LEGAL_CONTACT_EMAIL=""
ARG VITE_LEGAL_HOST_NAME=""
ARG VITE_LEGAL_HOST_ADDRESS=""
ARG VITE_LEGAL_HOST_PHONE=""
ARG VITE_LEGAL_MEDIATOR=""
ARG VITE_LEGAL_MEDIATOR_URL=""
ENV VITE_LEGAL_PUBLISHER_NAME=${VITE_LEGAL_PUBLISHER_NAME} \
    VITE_LEGAL_PUBLISHER_FORM=${VITE_LEGAL_PUBLISHER_FORM} \
    VITE_LEGAL_PUBLISHER_CAPITAL=${VITE_LEGAL_PUBLISHER_CAPITAL} \
    VITE_LEGAL_PUBLISHER_ADDRESS=${VITE_LEGAL_PUBLISHER_ADDRESS} \
    VITE_LEGAL_REGISTRATION=${VITE_LEGAL_REGISTRATION} \
    VITE_LEGAL_VAT=${VITE_LEGAL_VAT} \
    VITE_LEGAL_DIRECTOR=${VITE_LEGAL_DIRECTOR} \
    VITE_LEGAL_CONTACT_EMAIL=${VITE_LEGAL_CONTACT_EMAIL} \
    VITE_LEGAL_HOST_NAME=${VITE_LEGAL_HOST_NAME} \
    VITE_LEGAL_HOST_ADDRESS=${VITE_LEGAL_HOST_ADDRESS} \
    VITE_LEGAL_HOST_PHONE=${VITE_LEGAL_HOST_PHONE} \
    VITE_LEGAL_MEDIATOR=${VITE_LEGAL_MEDIATOR} \
    VITE_LEGAL_MEDIATOR_URL=${VITE_LEGAL_MEDIATOR_URL}

RUN npm run build

FROM caddy:2-alpine AS runtime

COPY infra/docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv

EXPOSE 8080
