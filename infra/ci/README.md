# infra/ci

Le pipeline d'intégration continue est défini dans `.github/workflows/ci.yml` (GitHub Actions, Node 24).

## Jobs

- **web** : `npm ci`, build TypeScript + Vite (`npm run build`), audit des dépendances (`npm audit --audit-level=high`).
- **api** : `npm ci`, vérification TypeScript (`npm run typecheck`), tests d'intégration (`npm test`), build (`npm run build`), audit des dépendances.
- **docker** : construction des images `infra/docker/api.Dockerfile` et `infra/docker/web.Dockerfile`, puis test de fumée de l'image API (démarrage en configuration de production et vérification de `/health`).

Le pipeline ne fait aucun déploiement : la mise en ligne reste manuelle (voir `infra/docker/README.md`) ou peut être ajoutée plus tard (registre d'images, déploiement VPS/PaaS) selon l'hébergement choisi.
