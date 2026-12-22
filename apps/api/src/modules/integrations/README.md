# Module: integrations

Connecteurs sortants vers les outils externes : création d'issues/tickets GitHub, Jira Cloud, Linear et envoi de notifications Slack depuis un rapport BugClear.

## Fichiers
- `routes.ts` : routes `GET/PUT/DELETE /api/v1/integrations(/:provider)` et `POST /api/v1/reports/:id/export/:provider` ; authentification, contrôle du propriétaire du rapport, **offre Pro ou Team requise pour l'export** (`403 PAYWALL_REQUIRED` pour un compte Free, avant tout appel externe), rate limiting, chiffrement/déchiffrement des secrets, gestion sûre des erreurs (409 intégration absente/invalide, 502 externe générique, 503 sans clé).
- `repository.ts` : accès SQLite à la table `integrations` (par utilisateur et fournisseur).
- `types.ts` : contrat `IntegrationProviderModule`, erreurs de saisie/configuration, helpers de lecture.
- `github/index.ts` : schéma strict `owner`, `repo`, `token` ; issue via `POST https://api.github.com/repos/{owner}/{repo}/issues`.
- `jira/index.ts` : schéma strict `site` (`*.atlassian.net`), `projectKey`, `email`, `apiToken` ; ticket via `POST https://{site}/rest/api/2/issue` (authentification Basic).
- `linear/index.ts` : schéma strict `teamId` (UUID), `apiKey` ; mutation GraphQL `issueCreate` sur `https://api.linear.app/graphql`.
- `slack/index.ts` : schéma strict `webhookUrl` (`https://hooks.slack.com/services/...`) ; message JSON `{ text }`.

## Responsabilités
- Validation/normalisation de la configuration (côté serveur, en plus du schéma Fastify) ; la partie publique est stockée dans `config_json`, la partie secrète est chiffrée en AES-256-GCM (`secret_ciphertext`) avec la clé `INTEGRATIONS_ENCRYPTION_KEY`.
- Mapping du rapport en Markdown (même structure que l'aperçu web) via `src/modules/reports/markdown.ts`.
- Appels HTTP sortants maîtrisés via `src/common/http.ts` : cibles HTTPS verrouillées (anti-SSRF), redirections refusées, délai 10 s, réponse plafonnée à 256 Ko, aucune donnée sensible journalisée ni renvoyée.
- Les secrets ne sont jamais inclus dans les réponses de l'API ; une configuration stockée invalide ou indéchiffrable renvoie 409 `INTEGRATION_INVALID`.

## Limites actuelles
- Pas encore d'OAuth (jetons/API tokens et webhook Slack uniquement) ni de webhooks entrants.
- Tests : `apps/api/tests/integrations.test.ts` avec un `fetch` simulé injecté via `buildApp(config, { fetchImpl })`.
