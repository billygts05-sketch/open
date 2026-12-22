# infra

Infrastructure et déploiement de BugClear.

- `docker/` : images de production (`api.Dockerfile`, `web.Dockerfile`), reverse proxy `Caddyfile`, `docker-compose.yml`, surcouche HTTPS `docker-compose.tls.yml`, modèle d'environnement `.env.example` et guide de déploiement (`docker/README.md`).
- `ci/` : pipeline d'intégration continue (`.github/workflows/ci.yml`).

But : isoler la configuration d'exécution/déploiement du code applicatif. Le détail de la mise en production (HTTPS, configuration Paddle et webhook, sauvegardes, checklist) est dans `docker/README.md`.
