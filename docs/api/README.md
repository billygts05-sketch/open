# Contrat d'API — BugClear

API REST JSON versionnée (`/api/v1`), servie par Fastify 5 (`apps/api`). Cette page décrit les endpoints, les payloads, les erreurs et les règles de sécurité utiles pour le frontend (`apps/web`) et les tests d'intégration (`apps/api/tests`).

## Conventions générales

- **Base** : même origine que l'interface (`/api/v1/...`). En développement, Vite relaie `/api` vers `http://127.0.0.1:4000`. `VITE_API_URL` permet une autre origine de même site.
- **Format** : requêtes et réponses JSON UTF-8. Les requêtes avec corps utilisent `Content-Type: application/json`. Taille maximale : 128 Ko (`413 PAYLOAD_TOO_LARGE`), 256 Ko pour le webhook Paddle. Type non pris en charge : `415 UNSUPPORTED_MEDIA_TYPE`.
- **Validation** : schémas Fastify/Ajv stricts (`additionalProperties: false`). Toute propriété inconnue, tout type invalide ou toute valeur hors bornes est refusé en `400 VALIDATION_ERROR` (jamais retiré silencieusement).
- **Dates** : chaînes ISO 8601 UTC (`2026-12-21T10:15:00.000Z`).
- **Identifiants** : UUID (`users`, `reports`, `teams`, `projects`). Les identifiants de facturation Paddle (`ctm_…`, `sub_…`, `txn_…`) et les secrets ne sont jamais exposés.
- **404 générique** : ressources inexistantes, ou inaccessibles à l'utilisateur (aucune fuite d'existence).

### Authentification et session

- La session repose sur un **JWT signé HS256** (durée 7 jours) transporté uniquement dans le cookie `bugclear_session` (`HttpOnly`, `SameSite=Strict`, `Path=/`, `Secure` en production). Le jeton n'est jamais renvoyé dans un corps JSON ni accepté dans un en-tête `Authorization`.
- Le claim `pwv` porte la version de session de l'utilisateur (`users.token_version`). Toute réinitialisation de mot de passe l'incrémente : les sessions existantes sont immédiatement invalidées. Un compte supprimé est également rejeté (401) même si le jeton n'a pas expiré.
- Un second cookie `bugclear_csrf` (lisible par JavaScript, `SameSite=Strict`, `Secure` en production) porte un jeton aléatoire. Toute méthode non sûre (`POST`, `PUT`, `PATCH`, `DELETE`) sur une route authentifiée exige l'en-tête `X-CSRF-Token` égal à ce cookie (comparaison à temps constant), sinon `403 CSRF_INVALID`.
- La connexion Google utilise un cookie temporaire `bugclear_oauth_state` (`HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth/google`, `Secure` en production, 10 minutes), supprimé au retour de Google. Il contient un état OAuth signé et le vérificateur PKCE.
- Les routes publiques (inscription, connexion, mot de passe oublié, réinitialisation, connexion Google, catalogue des offres, santé, modèles) n'exigent pas de jeton CSRF.
- `POST /api/v1/auth/logout`, `POST /api/v1/auth/reset-password` et `DELETE /api/v1/auth/account` effacent les deux cookies.
- **CORS** : origines listées dans `CORS_ORIGIN`, `credentials: true`, en-têtes autorisés `Content-Type` et `X-CSRF-Token`.

### Format d'erreur

Toutes les erreurs partagent la forme suivante :

```json
{
  "error": {
    "code": "CODE_STABLE",
    "message": "Message lisible en français."
  }
}
```

Les erreurs internes (`500 INTERNAL_ERROR`) et les échecs de services externes ne contiennent aucun détail technique, aucune pile ni aucun message du fournisseur.

### Limitation de débit

Réponse `429` avec `{ "error": { "code": "RATE_LIMITED", "message": "Trop de requêtes. Réessayez plus tard." } }`.

| Portée | Limite |
| --- | --- |
| Global (toutes routes, par IP réelle) | 120 requêtes / minute |
| `POST /auth/register`, `POST /auth/login` | 10 / minute |
| `GET /auth/google/start` | 20 / minute |
| `GET /auth/google/callback` | 30 / minute |
| `POST /auth/forgot-password` | 5 / minute |
| `POST /auth/reset-password` | 10 / minute |
| `DELETE /auth/account` | 5 / minute |
| `POST /billing/checkout`, `POST /billing/portal` | 10 / minute |
| `PUT /integrations/:provider`, `POST /reports/:id/export/:provider` | 20 / minute |
| `POST /billing/webhook` | 60 / minute |

Derrière un reverse proxy, l'IP réelle est lue dans `X-Forwarded-For` uniquement si le pair appartient à `TRUST_PROXY`.

### Santé

`GET /health` — public.

- `200 { "status": "ok" }` : l'API répond et la base SQLite est interrogeable (`SELECT 1`).
- `503 { "status": "error" }` : base indisponible (utilisé par la supervision et le healthcheck Docker).

---

## Modèles

`GET /api/v1/templates` — public. Renvoie les trois modèles de rapport (`ui`, `api`, `perf`) avec préfixe, environnement, étapes, attendu, observé, preuves et impact.

```json
{ "templates": { "ui": { "prefix": "[UI] ", "steps": "…" }, "api": { "…": "…" }, "perf": { "…": "…" } } }
```

---

## Authentification (`/api/v1/auth`)

### `GET /api/v1/auth/options` — public

Indique les fonctionnalités actives, pour que l'interface n'affiche pas un lien inutilisable.

```json
{ "passwordResetEnabled": true, "googleEnabled": true }
```

`passwordResetEnabled` vaut `true` uniquement si un fournisseur d'email est configuré (`EMAIL_PROVIDER`, `EMAIL_API_KEY`, `EMAIL_FROM`). `googleEnabled` vaut `true` uniquement si la connexion Google est configurée (`GOOGLE_CLIENT_ID` et `GOOGLE_CLIENT_SECRET`).

### `POST /api/v1/auth/register` — public (10/min)

Corps : `{ "email": "vous@exemple.com", "password": "12 caractères minimum" }` (`email` 5–254 caractères, `password` 12–128 caractères). L'email est normalisé (espaces retirés, minuscules).

- `201 { "user": { "id": "…", "email": "vous@exemple.com" } }` + cookies de session et CSRF. L'utilisateur est directement connecté. Le mot de passe est haché avec scrypt (sel aléatoire).
- `400 INVALID_EMAIL` : format d'email refusé.
- `409 EMAIL_TAKEN` : un compte existe déjà avec cet email.

### `POST /api/v1/auth/login` — public (10/min)

Corps : `{ "email", "password" }`.

- `200 { "user": { "id", "email" } }` + cookies de session et CSRF.
- `401 INVALID_CREDENTIALS` : message identique pour un email inconnu ou un mot de passe faux (comparaison avec un hachage factice pour limiter les attaques temporelles).
- `429 RATE_LIMITED`.

### `GET /api/v1/auth/google/start` et `GET /api/v1/auth/google/callback` — publics (20/min et 30/min)

Connexion Google OAuth 2.0 / OpenID Connect (flux code + PKCE S256). Routes présentes uniquement si `GOOGLE_CLIENT_ID` et `GOOGLE_CLIENT_SECRET` sont configurés (sinon `404 NOT_FOUND`).

- `start` pose le cookie signé `bugclear_oauth_state` (10 minutes) et redirige (302) vers `https://accounts.google.com/o/oauth2/v2/auth` (`scope=openid email profile`, `prompt=select_account`).
- `callback` vérifie l'état signé, échange le code auprès de `https://oauth2.googleapis.com/token` (avec le vérificateur PKCE), récupère le profil via `https://openidconnect.googleapis.com/v1/userinfo` et exige `email_verified: true`. Aucun jeton Google n'est stocké.
- Compte retrouvé par `google_sub` (colonne `users.google_sub`, index unique), sinon par email normalisé : un compte existant sans Google est rattaché, un compte déjà rattaché à un autre identifiant Google est refusé (`google-conflict`), sinon le compte est créé sans mot de passe utilisable (`hasPassword: false`).
- Redirection finale vers `<première origine CORS>/?auth=google-success|google-cancelled|google-error|google-conflict|google-unavailable` ; en cas de succès, cookies de session et CSRF posés comme pour une connexion classique.

### `POST /api/v1/auth/logout` — authentifié + CSRF

- `204` sans corps, cookies effacés.

### `GET /api/v1/auth/me` — authentifié

- `200 { "user": { "id", "email", "createdAt", "hasPassword" } }` (`hasPassword` vaut `false` pour un compte créé uniquement via Google).
- `401 UNAUTHORIZED` : session absente, expirée, révoquée ou compte supprimé.

### `POST /api/v1/auth/forgot-password` — public (5/min)

Corps : `{ "email" }`.

- `202 { "message": "Si un compte existe avec cet email, un lien de réinitialisation a été envoyé." }` : réponse **identique** que le compte existe ou non (pas d'énumération d'emails).
- Si le compte existe : un jeton aléatoire de 32 octets (64 caractères hexadécimaux) est généré ; seul son condensat SHA-256 est stocké dans `password_reset_tokens` (durée de vie 30 minutes, usage unique, un seul jeton actif par compte : les demandes précédentes sont invalidées). Le lien envoyé est `<première origine CORS>/?reset=<jeton>`. L'email est expédié via Resend ou Brevo ; un échec du fournisseur est journalisé (sans secret) mais la réponse reste `202`.
- `400 VALIDATION_ERROR` / `INVALID_EMAIL` : email invalide.
- `503 EMAIL_DISABLED` : aucun fournisseur d'email configuré sur le serveur.

### `POST /api/v1/auth/reset-password` — public (10/min)

Corps : `{ "token": "<64 caractères hexadécimaux>", "password": "nouveau mot de passe" }`.

- `200 { "message": "Mot de passe mis à jour. Vous pouvez vous connecter." }` : le mot de passe est remplacé, `users.token_version` est incrémenté (toutes les sessions existantes sont invalidées), les jetons de réinitialisation du compte sont supprimés et les cookies sont effacés. Le jeton est à usage unique : une seconde tentative échoue.
- `400 INVALID_RESET_TOKEN` : jeton inconnu, expiré ou déjà utilisé. Un jeton expiré est supprimé.
- `400 VALIDATION_ERROR` : jeton mal formé ou mot de passe trop court.

---

## Compte et données personnelles (RGPD)

### `GET /api/v1/auth/account/export` — authentifié

Renvoie toutes les données personnelles de l'utilisateur dans un fichier JSON téléchargeable. En-têtes : `Cache-Control: no-store`, `Content-Disposition: attachment; filename="bugclear-export.json"`.

```json
{
  "exportedAt": "2026-12-21T10:15:00.000Z",
  "user": { "id": "…", "email": "vous@exemple.com", "createdAt": "…" },
  "reports": [
    {
      "id": "…", "title": "…", "severity": "Majeure", "environment": "…", "version": "…",
      "steps": "…", "expected": "…", "actual": "…", "evidence": "…", "impact": "…",
      "projectId": null, "createdAt": "…", "updatedAt": "…"
    }
  ],
  "teams": [{ "id": "…", "name": "…", "role": "admin", "createdAt": "…" }],
  "projects": [{ "id": "…", "teamId": "…", "name": "…", "description": "…", "createdAt": "…", "updatedAt": "…" }],
  "integrations": [{ "provider": "github", "createdAt": "…", "updatedAt": "…" }],
  "subscription": { "plan": "free", "status": null, "currentPeriodEnd": null, "updatedAt": "…" }
}
```

- `reports` : uniquement les rapports possédés par l'utilisateur ; `teams` : équipes dont il est membre (avec son rôle) ; `projects` : projets des équipes dont il est membre.
- `subscription` vaut `null` si aucun enregistrement n'existe.
- **Aucun secret** : ni configuration ni secret d'intégration (même chiffré), ni identifiant de facturation Paddle (`ctm_…`, `sub_…`, `txn_…`), ni hachage de mot de passe, ni jeton.

### `DELETE /api/v1/auth/account` — authentifié + CSRF (5/min)

Corps : `{ "password": "mot de passe actuel" }` pour un compte avec mot de passe, ou `{ "confirmation": "SUPPRIMER" }` pour un compte sans mot de passe (créé via Google).

1. Si le compte possède un mot de passe, il est vérifié → `403 INVALID_PASSWORD` sinon (la session reste active). Sinon `confirmation` doit valoir exactement `SUPPRIMER` → `400 CONFIRMATION_REQUIRED` sinon.
2. Si un abonnement payant est actif (`plan` différent de `free`) :
   - sans configuration Paddle ou sans identifiant d'abonnement : `409 SUBSCRIPTION_ACTIVE` (résiliation manuelle requise) ;
   - sinon l'abonnement est résilié immédiatement auprès de Paddle (`POST https://api.paddle.com/subscriptions/{id}/cancel` avec `effective_from: "immediately"` ; un abonnement déjà annulé — `400` avec `subscription_is_canceled_action_invalid` — ou introuvable — `404` — est accepté comme déjà résilié) ; un échec renvoie `502 PAYMENT_UNAVAILABLE` et **aucune donnée n'est supprimée**.
3. Dans une transaction SQLite : pour chaque équipe où l'utilisateur est administrateur, le premier autre membre (`user_id` croissant) est promu administrateur ; s'il est le dernier membre, l'équipe est supprimée. Puis l'utilisateur est supprimé : rapports, appartenances, intégrations, abonnement et jetons de réinitialisation sont effacés en cascade.
4. `204` sans corps, cookies effacés.

---

## Rapports (`/api/v1/reports`) — authentifié

Champs d'un rapport (`SavedReport`) : `id`, `userId`, `projectId` (`null` si personnel), `title` (1–160), `severity` (`Bloquante` | `Majeure` | `Mineure` | `Cosmétique`), `environment` (1–200), `version` (0–120), `steps` (1–4000), `expected` (1–2000), `actual` (1–2000), `evidence` (0–500), `impact` (0–500), `createdAt`, `updatedAt`.

### `POST /api/v1/reports`

Corps : champs obligatoires `title`, `severity`, `environment`, `steps`, `expected`, `actual` ; optionnels `version`, `evidence`, `impact`, `projectId` (`null` ou identifiant de projet accessible).

- `201 { "report": { … } }`.
- `400 VALIDATION_ERROR`.
- `404 PROJECT_NOT_FOUND` : projet inexistant ou inaccessible (non-membre).
- `403 PLAN_LIMIT_REACHED` : quota de rapports possédés atteint (Free 20, Pro 500, Team illimité).

### `GET /api/v1/reports`

Paramètres : `limit` (1–100, défaut 20), `offset` (0–100000, défaut 0), `projectId` (optionnel).

- Sans `projectId` : rapports personnels de l'utilisateur, du plus récent au plus ancien. `{ "reports": [...], "total": n, "limit": 20, "offset": 0 }`.
- Avec `projectId` : rapports rattachés au projet, visibles par les membres de l'équipe (lecture partagée), quel qu'en soit le propriétaire. `404 PROJECT_NOT_FOUND` pour un non-membre.

### `GET /api/v1/reports/:id`

- `200 { "report": { … } }` si l'utilisateur est propriétaire ou membre de l'équipe du projet.
- `404 REPORT_NOT_FOUND` sinon (sans distinguer inexistant et inaccessible).

### `PATCH /api/v1/reports/:id`

Corps : un ou plusieurs champs modifiables (`minProperties: 1`), `projectId` non modifiable.

- `200 { "report": { … } }` pour le propriétaire.
- `403 FORBIDDEN` pour un autre membre de l'équipe ; `404 REPORT_NOT_FOUND` sinon.

### `DELETE /api/v1/reports/:id`

- `204` pour le propriétaire ; `403 FORBIDDEN` pour un autre membre ; `404 REPORT_NOT_FOUND` sinon.

---

## Équipes (`/api/v1/teams`) — authentifié

### `GET /api/v1/teams`

`200 { "teams": [{ "id", "name", "createdAt", "role": "admin" | "membre" }] }` : équipes dont l'utilisateur est membre.

### `POST /api/v1/teams`

Corps : `{ "name": "2 à 80 caractères" }` (espaces de début/fin retirés). L'auteur devient administrateur.

- `201 { "team": { "id", "name", "createdAt" } }`.
- `400 VALIDATION_ERROR` : nom trop court.
- `409 TEAM_NAME_TAKEN` : nom déjà utilisé.
- `403 PLAN_LIMIT_REACHED` : limite d'équipes administrées atteinte (Free 1, Pro 1, Team illimité).

### `GET /api/v1/teams/:id`

`200 { "team": { "id", "name", "createdAt", "role", "members": [{ "userId", "email", "role" }] } }` pour un membre ; `404 TEAM_NOT_FOUND` sinon.

### `GET /api/v1/teams/:id/members`

`200 { "members": [{ "userId", "email", "role" }] }` pour un membre ; `404 TEAM_NOT_FOUND` sinon.

### `POST /api/v1/teams/:id/members` — administrateur

Corps : `{ "email": "membre@exemple.com" }` (compte existant requis).

- `201 { "member": { "userId", "email", "role": "membre" } }`.
- `404 TEAM_NOT_FOUND` (non-membre ou équipe inexistante), `403 FORBIDDEN` (membre simple), `404 USER_NOT_FOUND`, `409 ALREADY_MEMBER`, `403 PLAN_LIMIT_REACHED` (limite de membres selon l'offre de l'administrateur : Free 3, Pro 5, Team 25, administrateur inclus).

### `PATCH /api/v1/teams/:id/members/:userId` — administrateur

Corps : `{ "role": "admin" | "membre" }`.

- `200 { "member": { … } }`.
- `404 TEAM_NOT_FOUND`, `403 FORBIDDEN`, `404 MEMBER_NOT_FOUND`, `409 LAST_ADMIN` (l'équipe doit conserver au moins un administrateur).

### `DELETE /api/v1/teams/:id/members/:userId` — administrateur

Retire un membre ; un administrateur peut se retirer lui-même (bouton « Quitter »).

- `204`.
- `404 TEAM_NOT_FOUND`, `403 FORBIDDEN` (membre simple), `404 MEMBER_NOT_FOUND`, `409 LAST_ADMIN` (un administrateur ne peut pas se retirer s'il est le dernier).

---

## Projets (`/api/v1/projects`) — authentifié

### `GET /api/v1/projects`

Paramètre optionnel `teamId`. `200 { "projects": [{ "id", "teamId", "name", "description", "createdAt", "updatedAt" }] }` : projets des équipes dont l'utilisateur est membre.

### `POST /api/v1/projects`

Corps : `{ "teamId", "name": "1 à 120 caractères", "description"?: "500 caractères max" }`. Tout membre de l'équipe peut créer un projet.

- `201 { "project": { … } }`.
- `400 VALIDATION_ERROR`, `404 TEAM_NOT_FOUND` (équipe inexistante ou non-membre).

### `GET /api/v1/projects/:id`

`200 { "project": { … } }` pour un membre de l'équipe ; `404 PROJECT_NOT_FOUND` sinon.

### `PATCH /api/v1/projects/:id`

Corps : `{ "name"?, "description"? }` (`minProperties: 1`). `200 { "project": { … } }` ; `404 PROJECT_NOT_FOUND` pour un non-membre.

### `DELETE /api/v1/projects/:id`

`204` ; les rapports rattachés sont détachés (`projectId` remis à `null`) sans être supprimés. `404 PROJECT_NOT_FOUND` pour un non-membre.

---

## Intégrations (`/api/v1/integrations`) — authentifié

Fournisseurs : `github`, `jira`, `linear`, `slack`. Les secrets sont chiffrés en base (AES-256-GCM, données associées `userId:provider`) et ne sont **jamais** renvoyés ni journalisés. Sans clé `INTEGRATIONS_ENCRYPTION_KEY`, toutes les routes de ce module répondent `503 INTEGRATIONS_DISABLED`.

### `GET /api/v1/integrations`

`200 { "enabled": true, "integrations": [{ "provider", "configured": bool, "config": { … } | null, "updatedAt": "…" | null }] }` — toujours les quatre fournisseurs dans l'ordre `github`, `jira`, `linear`, `slack`. `config` ne contient que des champs non secrets (`github` : `owner`, `repo` ; `jira` : `site`, `projectKey` ; `linear` : `teamId` ; `slack` : `{}`). Pour Jira, l'email et le jeton d'API sont chiffrés avec le secret et ne sont jamais renvoyés.

### `PUT /api/v1/integrations/:provider` (20/min)

- `github` : `{ "owner", "repo", "token" }`
- `jira` : `{ "site", "projectKey", "email", "apiToken" }`
- `linear` : `{ "teamId", "apiKey" }`
- `slack` : `{ "webhookUrl": "https://hooks.slack.com/services/…" }`

`200 { "integration": { "provider", "configured": true, "config", "updatedAt" } }`. `400 VALIDATION_ERROR` si un champ est invalide (message explicite), `409 INTEGRATION_INVALID` si la configuration stockée est illisible, `503 INTEGRATIONS_DISABLED`.

### `DELETE /api/v1/integrations/:provider`

`204` (idempotent) ; `503 INTEGRATIONS_DISABLED`.

### `POST /api/v1/reports/:id/export/:provider` (20/min)

Exporte un rapport personnel vers l'outil choisi (issue GitHub/Linear, ticket Jira, message Slack).

- `200 { "export": { "provider", "summary", "url"?, "externalId"? } }`.
- `403 PAYWALL_REQUIRED` : offre Free (contrôle effectué avant toute lecture d'intégration ou appel externe).
- `404 REPORT_NOT_FOUND` (inexistant, ou rapport d'un collègue), `403 FORBIDDEN` pour un rapport partagé non possédé.
- `409 INTEGRATION_NOT_CONFIGURED`, `409 INTEGRATION_INVALID`, `503 INTEGRATIONS_DISABLED`.
- `502 EXTERNAL_ERROR` : échec ou réponse invalide de l'outil externe (message générique, aucun détail externe).

Les appels sortants sont limités à des cibles HTTPS fixes : `api.github.com`, `*.atlassian.net`, `api.linear.app`, `hooks.slack.com` ; redirections refusées, délai 10 s, réponse plafonnée à 256 Ko.

---

## Facturation (`/api/v1/billing`)

Voir `apps/api/README.md` pour la configuration Paddle Billing. Sans configuration Paddle, la facturation en ligne est désactivée (`billingEnabled: false`), le paywall et les limites restent appliqués. Paddle agit comme revendeur officiel (Merchant of Record) : encaissement, factures et TVA.

### `GET /api/v1/billing/plans` — public

Catalogue des offres construit par `buildPlanCatalog` (source unique des limites et des prix affichés).

```json
{
  "billingEnabled": true,
  "teamPlanAvailable": true,
  "clientToken": "live_…",
  "plans": [
    { "id": "free", "name": "Free", "priceCents": 0, "limits": { "reports": 20, "teams": 1, "teamMembers": 3 }, "purchasable": false },
    { "id": "pro", "name": "Pro", "priceCents": 900, "limits": { "reports": 500, "teams": 1, "teamMembers": 5 }, "purchasable": true },
    { "id": "team", "name": "Team", "priceCents": 2900, "limits": { "reports": null, "teams": null, "teamMembers": 25 }, "purchasable": true }
  ]
}
```

- `clientToken` : jeton client Paddle.js **public** (`test_…` en sandbox, `live_…` en live) permettant à l'interface d'ouvrir l'overlay de paiement ; jamais la clé API Paddle (`pdl_…`). `null` si la facturation en ligne est désactivée.
- `priceCents` : prix mensuel forfaitaire par compte en centimes d'euro, **hors taxes** (configurable via `PRICE_PRO_MONTHLY` / `PRICE_TEAM_MONTHLY`, défauts 900 / 2900). Ces montants sont ceux affichés : ils doivent correspondre aux prix réels configurés dans Paddle (la TVA est ajoutée par Paddle au paiement).
- `limits` : `null` = illimité.
- `purchasable` : `true` seulement si la facturation est activée et que le prix Paddle de l'offre est configuré (`pro` : `PADDLE_PRICE_PRO`, `team` : `PADDLE_PRICE_TEAM`). L'offre `free` n'est jamais achetée en ligne.

### `GET /api/v1/billing/me` — authentifié

```json
{
  "billingEnabled": true,
  "plan": "free",
  "teamPlanAvailable": true,
  "portalAvailable": false,
  "subscription": null
}
```

`subscription` vaut `{ "status": "active", "currentPeriodEnd": "2027-01-21T…" }` lorsqu'un enregistrement existe. Aucun identifiant Paddle (`ctm_…`, `sub_…`, `txn_…`) ni secret n'est exposé.

### `POST /api/v1/billing/checkout` — authentifié + CSRF (10/min)

Corps optionnel : `{ "plan": "pro" | "team" }` (Pro par défaut ; `400 VALIDATION_ERROR` si forme ou offre invalide).

- `200 { "url": "<origine>/?_ptxn=txn_…" }` : lien de paiement sur notre propre origine. L'API crée une transaction Paddle (`POST https://api.paddle.com/transactions` avec `items`, `custom_data: { userId, plan, binding }` et `customer_id` si connu ; `checkout.url` n'est pas envoyé : Paddle utilise le lien de paiement par défaut configuré via `PATCH /settings/checkout-url`, ce qui évite le refus d'un domaine non approuvé), puis vérifie que l'URL de checkout renvoyée par Paddle conserve exactement notre origine et le `_ptxn` de la transaction créée. L'interface revalide cette URL (origine exacte, `_ptxn` unique, aucun autre paramètre) puis charge Paddle.js qui ouvre l'overlay.
- `409 PLAN_UNAVAILABLE` : offre Team sans prix Paddle configuré.
- `409 ALREADY_SUBSCRIBED` : une offre payante (Pro ou Team) est déjà active, ou un abonnement non résilié (`past_due`, `paused`, etc.) reste à régler via le portail.
- `502 PAYMENT_UNAVAILABLE` : échec Paddle ou URL de retour non conforme.
- `503 BILLING_DISABLED` : facturation non configurée.

Données transmises à Paddle : `custom_data: { userId, plan, binding }` (`binding` = HMAC-SHA256 du `userId` émis par le serveur, non falsifiable ; `custom_data.plan` n'est qu'informatif) et `customer_id` si un client Paddle est déjà associé au compte. Après paiement, Paddle redirige vers `<origine>/?billing=success`.

### `POST /api/v1/billing/portal` — authentifié + CSRF (10/min)

`200 { "url": "https://customer-portal.paddle.com/…" }` (ou `https://sandbox-customer-portal.paddle.com/…` en sandbox ; hôtes strictement validés côté serveur et côté interface) ; `409 NO_CUSTOMER` si aucun client Paddle n'est associé au compte ; `503 BILLING_DISABLED` ; `502 PAYMENT_UNAVAILABLE`.

### `POST /api/v1/billing/webhook` — signature Paddle (60/min)

- Sans JWT ni CSRF ; authentifié par l'en-tête `Paddle-Signature: ts=<unix>;h1=<hex>` (HMAC-SHA256 sur `${ts}:${corps brut}`, tolérance 300 s, comparaison à temps constant, plusieurs `h1` acceptés pour la rotation). Signature absente, horodatage hors fenêtre ou contenu altéré : `400 INVALID_SIGNATURE`.
- Événements gérés : `subscription.created`, `subscription.activated`, `subscription.updated`, `subscription.canceled`, `subscription.past_due`, `subscription.paused`, `subscription.resumed`, `subscription.trialing`. Les autres événements (`transaction.*`, etc.) sont acquittés sans effet.
- Le compte est retrouvé par `data.custom_data.userId` seulement si le `binding` HMAC émis par l'API lors du checkout est valide (protection contre un `custom_data` forgé via le jeton public Paddle.js), sinon par `data.customer_id` déjà associé ; un changement de client Paddle ou un conflit de rattachement est ignoré. L'offre payante (`items[].price.id` comparés à `PADDLE_PRICE_PRO`/`PADDLE_PRICE_TEAM` ; `custom_data.plan` est ignoré) n'est appliquée que si le statut est `active` ou `trialing` ; retour en Free sinon. La fin de période provient de `current_billing_period.ends_at`. Les événements plus anciens (`occurred_at`) que le dernier événement d'abonnement appliqué sont ignorés.
- Idempotence par `event_id` (`evt_…` validé) dans `billing_webhook_events` ; enregistrement de l'événement et application dans une même transaction SQLite (échec = rollback, Paddle peut réessayer) ; historique purgé au-delà de 30 jours.
- `200 { "received": true }` pour un événement traité, déjà traité ou non géré ; `400 INVALID_EVENT` si le JSON ne respecte pas le format attendu ; `503 BILLING_DISABLED` si Paddle n'est pas configuré.

---

## Récapitulatif des codes d'erreur

| Code | Statut | Signification |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | Corps, paramètres ou requête invalides |
| `INVALID_EMAIL` | 400 | Format d'email refusé (inscription, mot de passe oublié) |
| `INVALID_RESET_TOKEN` | 400 | Jeton de réinitialisation inconnu, expiré ou déjà utilisé |
| `CONFIRMATION_REQUIRED` | 400 | Confirmation `SUPPRIMER` absente ou incorrecte pour un compte Google sans mot de passe |
| `INVALID_SIGNATURE` / `INVALID_EVENT` | 400 | Webhook Paddle non signé, altéré, hors fenêtre ou mal formé |
| `UNAUTHORIZED` | 401 | Session absente, expirée ou révoquée |
| `INVALID_CREDENTIALS` | 401 | Email ou mot de passe incorrect |
| `CSRF_INVALID` | 403 | En-tête `X-CSRF-Token` absent ou différent du cookie |
| `FORBIDDEN` | 403 | Action réservée au propriétaire ou à un administrateur |
| `PAYWALL_REQUIRED` | 403 | Export d'intégration réservé aux offres Pro/Team |
| `PLAN_LIMIT_REACHED` | 403 | Quota de l'offre atteint (rapports, équipes, membres) |
| `INVALID_PASSWORD` | 403 | Mot de passe incorrect lors de la suppression du compte avec mot de passe |
| `NOT_FOUND`, `REPORT_NOT_FOUND`, `TEAM_NOT_FOUND`, `PROJECT_NOT_FOUND`, `MEMBER_NOT_FOUND`, `USER_NOT_FOUND` | 404 | Ressource inexistante ou inaccessible |
| `EMAIL_TAKEN` | 409 | Email déjà enregistré |
| `TEAM_NAME_TAKEN`, `ALREADY_MEMBER` | 409 | Nom d'équipe déjà pris, utilisateur déjà membre |
| `LAST_ADMIN` | 409 | L'équipe doit conserver au moins un administrateur |
| `INTEGRATION_INVALID` | 409 | Configuration d'intégration stockée illisible |
| `INTEGRATION_NOT_CONFIGURED` | 409 | Intégration non configurée pour l'export |
| `PLAN_UNAVAILABLE`, `ALREADY_SUBSCRIBED`, `NO_CUSTOMER` | 409 | Offre Team non achetable, abonnement déjà actif, pas de client Paddle |
| `SUBSCRIPTION_ACTIVE` | 409 | Suppression impossible sans résiliation préalable de l'abonnement |
| `PAYLOAD_TOO_LARGE` | 413 | Corps au-delà de la limite |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | `Content-Type` non JSON |
| `RATE_LIMITED` | 429 | Limitation de débit dépassée |
| `INTERNAL_ERROR` | 500 | Erreur interne (aucun détail exposé) |
| `EXTERNAL_ERROR`, `PAYMENT_UNAVAILABLE` | 502 | Échec masqué d'un service externe (intégration, Paddle) |
| `BILLING_DISABLED`, `INTEGRATIONS_DISABLED`, `EMAIL_DISABLED` | 503 | Fonctionnalité non configurée sur le serveur |

## Limites par offre

Source unique : `apps/api/src/modules/billing/plans.ts` (réutilisée par le catalogue public et l'interface).

| Offre | Rapports possédés | Équipes administrées | Membres par équipe | Export intégrations | Prix indicatif (HT/mois/compte) |
| --- | --- | --- | --- | --- | --- |
| Free | 20 | 1 | 3 | Non | 0 € |
| Pro | 500 | 1 | 5 | Oui | 9 € |
| Team | Illimité | Illimité | 25 | Oui | 29 € |

Le quota de rapports compte les rapports dont l'utilisateur est propriétaire ; le quota d'équipes compte les équipes qu'il administre ; le quota de membres s'applique au total de l'équipe (administrateur inclus) selon l'offre de l'administrateur qui effectue l'ajout.
