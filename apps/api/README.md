# apps/api — Backend API

Backend de BugClear (logique métier, persistance, auth, intégrations, facturation).

## Rôle
- Exposer une API pour le frontend.
- Gérer les utilisateurs/équipes/projets.
- Stocker les rapports et templates.
- Gérer les intégrations (GitHub/Jira/Linear/Slack).
- Gérer la facturation et les limites de plan.

## Structure
- `src/modules/` : modules métier (un domaine = un dossier).
- `src/common/` : code transversal (config, middleware, utils, types).
- `src/database/` : schémas, migrations, seeds.
- `src/jobs/` : traitements asynchrones / tâches planifiées.
- `tests/` : tests unitaires et d'intégration.

## Convention
- Pas de logique métier dans les routes contrôleurs si possible : la mettre dans le module concerné.
- Les accès externes (DB, API tierces) sont encapsulés dans le module correspondant.

## Démarrage

Prérequis : Node.js 20.19+ ou 22.12+ (installé : v24.21.0).

```bash
cd apps/api
npm install
cp .env.example .env   # puis renseigner un JWT_SECRET fort (64 caractères hex)
npm run dev            # http://127.0.0.1:4000
```

Scripts :
- `npm run dev` : serveur de développement (tsx watch).
- `npm run build` : compilation TypeScript vers `dist/`.
- `npm start` : exécution du build compilé.
- `npm test` : tests d'intégration de l'API.
- `npm run typecheck` : vérification TypeScript.

## Variables d'environnement
Voir `.env.example`. Ne jamais committer `.env`.

- `API_HOST`, `API_PORT` : adresse d'écoute (par défaut `127.0.0.1:4000` ; en conteneur, `API_HOST=0.0.0.0`).
- `CORS_ORIGIN` : origines autorisées, séparées par des virgules, sans chemin ni identifiants (ex. `https://app.exemple.fr`). En production, HTTPS est obligatoire sauf hôte local (`localhost`, `127.0.0.1`). La première origine sert de lien de paiement Paddle (`<origine>/?_ptxn=…`) et de base au lien de réinitialisation de mot de passe.
- `JWT_SECRET` : clé de signature des jetons (minimum 32 caractères, 64 recommandés). En production, une valeur d'exemple ou une clé triviale est refusée au démarrage.
- `DATABASE_PATH` : chemin de la base locale (par défaut `./data/bugclear.db` ; `:memory:` interdit en production).
- `TRUST_PROXY` : reverse proxies de confiance devant l'API, sous forme d'adresses/plages séparées par des virgules (`loopback`, `linklocal`, `uniquelocal`, IP ou CIDR) ou `false` (défaut). Permet de lire l'IP réelle du client via `X-Forwarded-For` pour le rate limiting et les journaux. `true` est refusé, de même qu'un simple nombre de sauts (Fastify refuse volontairement le hop-count seul, car un client direct pourrait usurper l'en-tête). Derrière Caddy en Compose : `uniquelocal` ; proxy sur la même machine : `loopback`.
- `LOG_LEVEL` : niveau de journalisation Fastify (`info`, `silent`, etc.).
- `INTEGRATIONS_ENCRYPTION_KEY` : clé hexadécimale de 64 caractères (32 octets) pour chiffrer les secrets d'intégration avec AES-256-GCM. Absente ou vide = connecteurs désactivés (503) ; format invalide = refus au démarrage. Générer par exemple : `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
- `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_PRICE_PRO`, `PADDLE_CLIENT_TOKEN` : facturation Paddle Billing. Clé API secrète `pdl_sdbx_apikey_...` (sandbox) ou `pdl_live_apikey_...` (live), secret de destination de notification `pdl_ntfset_...` (ou `ntfset_...`), identifiant de prix `pri_...` de l'offre Pro, jeton client Paddle.js **public** `test_...` (sandbox) ou `live_...` (live, exposé par `GET /api/v1/billing/plans`). Les quatre doivent être définies ensemble et valides, sinon le serveur refuse de démarrer ; laisser vides pour désactiver la facturation en ligne (503 sur checkout/portail/webhook), le paywall et les limites restant appliqués. Ne jamais mettre de clé API Paddle dans le jeton client ni dans le frontend.
- `PADDLE_PRICE_TEAM` (optionnelle) : identifiant du prix Paddle de l'offre Team (`pri_...`). Si elle est vide, l'offre Team n'est pas achetable en ligne (409 `PLAN_UNAVAILABLE` sur checkout) ; si elle est renseignée, les quatre variables Paddle ci-dessus sont obligatoires.
- `PADDLE_ENVIRONMENT` (optionnelle) : `sandbox` ou `live`. Déduite de la clé API si vide (`pdl_sdbx_...` = sandbox, `pdl_live_...` = live) ; une valeur incohérente avec la clé ou le jeton client est refusée au démarrage.
- `PRICE_PRO_MONTHLY`, `PRICE_TEAM_MONTHLY` (optionnelles) : prix affichés dans l'interface et le catalogue public, en euros HT par mois et par compte (forfait). Formats acceptés : `9`, `9.90`, `12,50` (0 à 10 000 €). Défauts : `9` et `29`. À aligner sur les prix réels configurés dans Paddle (la TVA est ajoutée par Paddle au paiement).
- `EMAIL_PROVIDER`, `EMAIL_API_KEY`, `EMAIL_FROM` (optionnelles) : envoi des emails de réinitialisation de mot de passe via **Resend** (`resend`) ou **Brevo** (`brevo`). Les trois vont ensemble (partielles = refus au démarrage ; toutes vides = « Mot de passe oublié » désactivé, 503 `EMAIL_DISABLED`, lien masqué dans l'interface). `EMAIL_FROM` accepte `contact@exemple.fr` ou `BugClear <contact@exemple.fr>` ; les caractères de contrôle et retours à la ligne sont refusés. Le lien envoyé pointe vers la première origine de `CORS_ORIGIN` (`/?reset=<jeton>`). Aucune dépendance ajoutée : appels HTTPS directs vers `api.resend.com` / `api.brevo.com`.
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (optionnelles) : connexion Google (OAuth 2.0 / OpenID Connect, flux code + PKCE). `GOOGLE_CLIENT_ID` et `GOOGLE_CLIENT_SECRET` vont ensemble ; vides = bouton Google masqué et routes `/api/v1/auth/google/*` absentes (404). `GOOGLE_REDIRECT_URI` par défaut : `<première origine CORS>/api/v1/auth/google/callback`, doit pointer vers ce même chemin sur l'une des origines `CORS_ORIGIN` (HTTPS en production hors hôte local). Déclarer exactement cette URL dans Google Cloud Console. Le compte est rattaché par l'identifiant Google (`sub`) ou, à défaut, par l'adresse email vérifiée par Google ; un conflit avec un autre compte Google est refusé. Un compte créé uniquement via Google n'a pas de mot de passe (suppression confirmée par la saisie de `SUPPRIMER`).

## Endpoints actuels
Contrat détaillé (payloads, réponses, codes d'erreur, limites de débit) : `docs/api/README.md`.

- `GET /health` : état du service ; vérifie l'accès à la base (`SELECT 1`) et répond `200 {"status":"ok"}` ou `503 {"status":"error"}`.
- `GET /api/v1/templates` : modèles Interface / API / Performance (public).
- `GET /api/v1/auth/options` : fonctionnalités d'authentification actives (`{ passwordResetEnabled, googleEnabled }`, public).
- `POST /api/v1/auth/register` : création de compte (pose les cookies de session et CSRF, aucun jeton dans le corps).
- `POST /api/v1/auth/login` : connexion (mêmes cookies).
- `GET /api/v1/auth/google/start` et `GET /api/v1/auth/google/callback` : connexion Google (si configurée ; état signé + PKCE en cookie `HttpOnly` `SameSite=Lax` de 10 minutes, vérification `email_verified`, redirection vers `/?auth=google-success|google-cancelled|google-error|google-conflict|google-unavailable`).
- `POST /api/v1/auth/logout` : déconnexion (authentifié + CSRF, efface les deux cookies, 204).
- `GET /api/v1/auth/me` : utilisateur courant (authentifié), avec `hasPassword` indiquant si le compte possède un mot de passe.
- `POST /api/v1/auth/forgot-password` : demande de réinitialisation (public, 5/min, 202 générique sans énumération d'emails ; 503 `EMAIL_DISABLED` si aucun fournisseur n'est configuré). Jeton aléatoire de 32 octets stocké uniquement sous forme de condensat SHA-256 dans `password_reset_tokens` (30 minutes, usage unique, un seul jeton actif par compte).
- `POST /api/v1/auth/reset-password` : nouveau mot de passe avec `{ token, password }` (public, 10/min, 400 `INVALID_RESET_TOKEN` si inconnu/expiré/déjà utilisé). Incrémente `users.token_version` (toutes les sessions existantes sont invalidées), supprime les jetons du compte et efface les cookies.
- `GET /api/v1/auth/account/export` : export JSON des données personnelles de l'utilisateur connecté (`exportedAt`, `user`, `reports`, `teams`, `projects`, `integrations` sans secrets, `subscription` sans identifiants de facturation Paddle), en-têtes `Cache-Control: no-store` et `Content-Disposition: attachment`.
- `DELETE /api/v1/auth/account` : suppression définitive du compte (authentifié + CSRF, 5/min ; corps `{ password }` pour un compte avec mot de passe → 403 `INVALID_PASSWORD`, ou `{ confirmation: "SUPPRIMER" }` pour un compte Google sans mot de passe → 400 `CONFIRMATION_REQUIRED`). Un abonnement payant actif est résilié immédiatement auprès de Paddle (409 `SUBSCRIPTION_ACTIVE` sans configuration ou identifiant d'abonnement, 502 `PAYMENT_UNAVAILABLE` si Paddle échoue, 400 `subscription_is_canceled_action_invalid` ou 404 Paddle acceptés comme déjà résilié) ; puis, en transaction : promotion d'un autre membre administrateur (ou suppression de l'équipe s'il est seul), suppression de l'utilisateur et de ses données en cascade, cookies effacés (204).
- `POST /api/v1/reports` : créer un rapport (authentifié) ; `projectId` optionnel pour le rattacher à un projet accessible. Limité selon l'offre (20 rapports en Free, 500 en Pro, illimité en Team) : 403 `PLAN_LIMIT_REACHED` une fois la limite atteinte.
- `GET /api/v1/reports` : lister ses rapports, pagination `limit`/`offset` (authentifié) ; avec `projectId`, lister les rapports partagés du projet (membre de l'équipe requis).
- `GET /api/v1/reports/:id` : lire un rapport (propriétaire ou membre de l'équipe du projet).
- `PATCH /api/v1/reports/:id` : modifier un rapport (propriétaire uniquement ; 403 pour un autre membre, 404 sinon).
- `DELETE /api/v1/reports/:id` : supprimer un rapport (propriétaire uniquement ; 403 pour un autre membre, 404 sinon).
- `GET /api/v1/teams` : équipes de l'utilisateur connecté (authentifié).
- `POST /api/v1/teams` : créer une équipe ; l'auteur devient administrateur ; 409 si le nom est déjà pris ; limité aux équipes administrées (1 en Free et Pro, illimité en Team) avec 403 `PLAN_LIMIT_REACHED`.
- `GET /api/v1/teams/:id` : équipe détaillée avec ses membres (membre requis).
- `GET /api/v1/teams/:id/members` : membres de l'équipe (membre requis).
- `POST /api/v1/teams/:id/members` : ajouter un membre par email (administrateur requis) ; limité à 3 membres par équipe en Free, 5 en Pro, 25 en Team (selon l'offre de l'administrateur qui ajoute) avec 403 `PLAN_LIMIT_REACHED`.
- `PATCH /api/v1/teams/:id/members/:userId` : changer le rôle d'un membre (`admin` ou `membre`) ; administrateur requis ; 409 `LAST_ADMIN` si l'équipe perdrait son dernier administrateur.
- `DELETE /api/v1/teams/:id/members/:userId` : retirer un membre (administrateur requis ; un administrateur peut se retirer lui-même) ; 409 `LAST_ADMIN` si l'équipe perdrait son dernier administrateur.
- `GET /api/v1/projects` : projets visibles (optionnel filtre `teamId`).
- `POST /api/v1/projects` : créer un projet dans une équipe dont l'utilisateur est membre.
- `GET /api/v1/projects/:id` : lire un projet (accès via équipe de l'utilisateur).
- `PATCH /api/v1/projects/:id` : modifier `name` ou `description` (accès requis).
- `DELETE /api/v1/projects/:id` : supprimer un projet (accès requis).
- `GET /api/v1/integrations` : état des connecteurs GitHub, Jira, Linear et Slack de l'utilisateur (`enabled` + `configured`/`config`/`updatedAt`), sans aucun secret.
- `PUT /api/v1/integrations/:provider` : configurer/remplacer un connecteur (`github` : `owner`, `repo`, `token` ; `jira` : `site`, `projectKey`, `email`, `apiToken` ; `linear` : `teamId`, `apiKey` ; `slack` : `webhookUrl`). Le secret est chiffré en base et n'est jamais renvoyé.
- `DELETE /api/v1/integrations/:provider` : supprimer sa configuration (204).
- `POST /api/v1/reports/:id/export/:provider` : créer une issue GitHub/Linear, un ticket Jira ou une notification Slack depuis un rapport. Réservé au propriétaire du rapport (403 pour un autre membre, 404 sinon) **et aux offres Pro/Team** (403 `PAYWALL_REQUIRED` pour un compte Free, avant tout appel externe), limité à 20/min, 409 `INTEGRATION_NOT_CONFIGURED` si le connecteur n'est pas configuré, 502 `EXTERNAL_ERROR` générique si l'outil externe échoue (aucun détail externe renvoyé).
- `GET /api/v1/billing/plans` : catalogue public des offres (`billingEnabled`, `teamPlanAvailable`, `clientToken` : jeton client Paddle.js public ou `null`, `plans` : `id`, `name`, `priceCents`, `limits`, `purchasable`), construit par `buildPlanCatalog` (source unique des limites et des prix).
- `GET /api/v1/billing/me` : offre de l'utilisateur (`billingEnabled`, `plan` `free`/`pro`/`team`, `teamPlanAvailable`, `portalAvailable`, `subscription` `status`/`currentPeriodEnd`), sans identifiant Paddle ni secret.
- `POST /api/v1/billing/checkout` : créer une transaction Paddle Billing (authentifié, 10/min). Corps optionnel `{ "plan": "pro" | "team" }` (Pro par défaut ; 400 si forme ou offre invalide). La transaction porte `items: [{ price_id, quantity: 1 }]`, `custom_data: { userId, plan, binding }` (binding = HMAC-SHA256 du `userId`, émis par le serveur), `customer_id` si connu (sans `checkout.url` : Paddle utilise le lien de paiement par défaut configuré côté Paddle, ce qui évite le refus d'un domaine non approuvé) ; l'API renvoie `{ "url": "<origine>/?_ptxn=txn_…" }` après avoir vérifié que l'URL renvoyée par Paddle conserve exactement notre origine et le `_ptxn` de la transaction. 409 `PLAN_UNAVAILABLE` si l'offre Team n'a pas de prix configuré, 409 `ALREADY_SUBSCRIBED` si une offre payante (Pro ou Team) est déjà active ou qu'un abonnement non résilié (`past_due`, `paused`, etc.) existe encore, 502 `PAYMENT_UNAVAILABLE` générique en cas d'échec Paddle, 503 `BILLING_DISABLED` sans configuration.
- `POST /api/v1/billing/portal` : créer une session du portail client Paddle et renvoyer `{ "url": "https://customer-portal.paddle.com/…" }` (ou `sandbox-customer-portal.paddle.com`) ; 409 `NO_CUSTOMER` si aucun client Paddle n'est encore associé au compte, 502 `PAYMENT_UNAVAILABLE` en cas d'échec.
- `POST /api/v1/billing/webhook` : webhook Paddle (sans JWT, en-tête `Paddle-Signature: ts=<unix>;h1=<hex>` vérifié sur le corps brut, HMAC-SHA256 sur `${ts}:${corps}`, tolérance 300 s, plusieurs `h1` acceptés, 256 Ko max). Gère `subscription.created|activated|updated|canceled|past_due|paused|resumed|trialing` : compte retrouvé par `data.custom_data.userId` uniquement avec un `binding` HMAC valide, sinon par `data.customer_id` déjà associé (conflit de client ou de rattachement ignoré) ; offre payante déduite uniquement des prix `items[].price.id` configurés (`custom_data.plan` ignoré), appliquée si statut `active`/`trialing`, retour Free sinon, fin de période via `current_billing_period.ends_at` ; événements plus anciens (`occurred_at`) ignorés ; événements inconnus (`transaction.*`, etc.) acquittés sans effet. Traitement idempotent par `event_id` (`evt_...` validé) : un doublon acquitté en 200 sans réapplication ; enregistrement et application dans une même transaction SQLite (échec = rollback, Paddle peut réessayer) ; historique purgé au-delà de 30 jours.

## Offres et limites
Définies dans `src/modules/billing/plans.ts` et contrôlées côté serveur avant toute création (403 `PLAN_LIMIT_REACHED`).

| Offre | Rapports possédés | Équipes administrées | Membres par équipe | Export intégrations |
| --- | --- | --- | --- | --- |
| Free | 20 | 1 | 3 | Non |
| Pro | 500 | 1 | 5 | Oui |
| Team | Illimité | Illimité | 25 | Oui |

- Le quota de rapports compte les rapports dont l'utilisateur est propriétaire (y compris ceux rattachés à un projet).
- Le quota d'équipes compte les équipes où l'utilisateur est administrateur ; être simple membre d'autres équipes ne le consomme pas.
- Le quota de membres s'applique au nombre total de membres de l'équipe (administrateur inclus) et utilise l'offre de l'administrateur qui effectue l'ajout.
- Un abonnement non résilié (offre payante active, ou statut `past_due`/`paused`/etc.) ne permet pas de racheter une offre via Checkout : la gestion ou la régularisation se fait par le portail client (`ALREADY_SUBSCRIBED` sinon).

## Sécurité mise en place
- Mots de passe hachés avec **scrypt** (sel aléatoire, comparaison à temps constant).
- **Session** : JWT signé (7 jours, secret obligatoire d'au moins 32 caractères) transporté uniquement dans un cookie `httpOnly`, `SameSite=Strict`, `Path=/`, `Secure` en production ; jamais renvoyé dans le corps JSON ni accepté en en-tête `Authorization`. Un cookie CSRF non-`httpOnly` (`bugclear_csrf`) accompagne la session ; les méthodes non sûres (`POST`, `PUT`, `PATCH`, `DELETE`) exigent l'en-tête `X-CSRF-Token` correspondant (comparaison à temps constant), sinon 403 `CSRF_INVALID`. `POST /api/v1/auth/logout` efface les deux cookies. Chaque requête authentifiée vérifie que l'utilisateur existe encore et que le claim `pwv` correspond à `users.token_version` (incrémenté à chaque réinitialisation de mot de passe) : un compte supprimé ou un jeton révoqué est refusé en 401 même avant expiration.
- **Mot de passe oublié** : jeton aléatoire de 32 octets transmis une seule fois par email, stocké uniquement en SHA-256, TTL 30 minutes, un seul jeton actif par compte, consommation atomique en transaction, réponse 202 identique que le compte existe ou non, lien de réinitialisation non journalisé. Échec du fournisseur d'email journalisé sans secret, réponse 202 conservée.
- **Suppression de compte (RGPD)** : mot de passe revérifié, résiliation Paddle préalable obligatoire pour un abonnement payant (aucune donnée supprimée si Paddle échoue), transaction SQLite pour la promotion d'un administrateur de remplacement ou la suppression des équipes orphelines, puis suppression en cascade. L'export ne contient aucun secret, identifiant Paddle ni hachage.
- **CORS** limité aux origines configurées, avec `credentials: true` et en-têtes autorisés `Content-Type` et `X-CSRF-Token` (déploiement recommandé en même origine via reverse proxy).
- Isolation par propriétaire sur chaque rapport (`user_id` dans les requêtes d'écriture et dans la liste personnelle).
- Partage en lecture seule : un rapport rattaché à un projet est lisible par les membres de l'équipe du projet ; modification et suppression réservées au propriétaire (403 pour un autre membre).
- Rôles sur les équipes : seul un administrateur peut ajouter, retirer ou changer le rôle d'un membre ; une équipe conserve toujours au moins un administrateur.
- Accès aux équipes/projets vérifié via l'appartenance à l'équipe (`src/common/access.ts`).
- Absence de fuite d'existence : accès refusé renvoie 404 (pas de différence de message) pour les non-membres et les projets inexistants.
- Validation stricte des entrées (schémas Fastify/Ajv, propriétés supplémentaires rejetées en 400 et non retirées silencieusement).
- **Rate limiting** global et renforcé sur les routes d'authentification (réponse 429 `RATE_LIMITED`), clé = IP réelle du client ; derrière un reverse proxy, `TRUST_PROXY` doit lister uniquement les proxies de confiance (sinon tous les clients partagent le quota du proxy, ou l'en-tête est ignoré).
- **Helmet** (en-têtes de sécurité : CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, HSTS, etc.) et **CORS** restreint décrit ci-dessus.
- Taille maximale de requête limitée (128 Ko, 256 Ko pour le webhook Paddle ; 413 `PAYLOAD_TOO_LARGE`), types de contenu non pris en charge refusés (415), journalisation avec en-têtes sensibles masqués (cookie, `Authorization`, `X-CSRF-Token`, `Set-Cookie`).
- Erreurs internes non détaillées vers le client, requêtes SQL paramétrées.
- **Secrets d'intégration** : chiffrés en base avec AES-256-GCM (IV aléatoire, données associées `userId:provider`), jamais renvoyés par l'API ni journalisés ; clé absente = connecteurs désactivés. Les appels sortants sont limités à des cibles HTTPS verrouillées (anti-SSRF) : `api.github.com`, `*.atlassian.net` (format validé), `api.linear.app`, `hooks.slack.com`. Redirections refusées, délai maximal 10 s, réponse plafonnée à 256 Ko, erreurs externes masquées.
- **Export** : seul le propriétaire du rapport peut l'exporter, et seulement avec une offre Pro ou Team ; contrôle du plan côté serveur avant toute lecture d'intégration ou appel externe. Le contenu envoyé est généré côté serveur en Markdown à partir des champs du rapport (jamais de HTML), avec échappement/encodage d'URL.
- **Facturation Paddle** : clé API (`pdl_…`), secret de webhook et identifiants de facturation (`ctm_…`, `sub_…`, `txn_…`) jamais renvoyés par l'API ni journalisés ; seul le jeton client Paddle.js (`test_…`/`live_…`, public par conception) est exposé via le catalogue. Le jeton client étant public, `custom_data` est considéré comme contrôlable par le payeur : le plan accordé est déduit **uniquement des prix Paddle souscrits** (`items[].price.id`), jamais de `custom_data.plan` ; le rattachement à un compte exige un `binding` HMAC-SHA256 émis par l'API (ou un `customer_id` déjà associé), et un changement de client Paddle est refusé. Webhook authentifié uniquement par HMAC-SHA256 (`ts` + `h1`, comparaison à temps constant, fenêtre 300 s anti-rejeu, plusieurs signatures `h1` pour la rotation) sur le corps brut ; gestion des événements dans le désordre (`occurred_at` du dernier événement d'abonnement) ; les URL renvoyées sont validées strictement côté serveur et côté interface : checkout sur notre propre origine uniquement (`<origine>/?_ptxn=txn_…`, paramètre unique), portail sur `https://customer-portal.paddle.com` ou `https://sandbox-customer-portal.paddle.com` (sans port ni identifiants). Un paiement confirmé n'est pris en compte que via webhook signé ; un compte Free reste limité même si le webhook n'est pas encore arrivé.

## Base de données
PostgreSQL était prévu, mais PostgreSQL et Docker ne sont pas installés sur la machine de développement. Le stockage utilise **SQLite intégré à Node.js** (`node:sqlite`), dans `data/bugclear.db` (ignoré par Git), y compris en production dans un volume persistant dédié (`infra/docker/`, déploiement mono-instance). Le passage à PostgreSQL géré (plusieurs instances, sauvegardes managées) nécessite d'adapter les dépôts à un client asynchrone ; il reste planifié.

Les tables `users`, `reports`, `teams`, `team_memberships`, `projects`, `integrations`, `subscriptions`, `billing_webhook_events` et `password_reset_tokens` sont créées à l'ouverture de la base (`CREATE TABLE IF NOT EXISTS`). `integrations` stocke par utilisateur et fournisseur la configuration non secrète (`config_json`), le secret chiffré (`secret_ciphertext`) et les dates ; `subscriptions` stocke par utilisateur l'offre (`free`/`pro`/`team`), les identifiants de facturation génériques (`billing_customer_id`, `billing_subscription_id`), le statut, la fin de période et l'horodatage du dernier événement ; `billing_webhook_events` mémorise les identifiants d'événements Paddle traités (`event_id` clé primaire, type, date) pour l'idempotence ; `password_reset_tokens` stocke le condensat SHA-256 du jeton (`token_hash` clé primaire), l'utilisateur, la date de création et l'expiration, avec index sur `user_id` ; `ON DELETE CASCADE` sur l'utilisateur. Les bases existantes sont migrées en douceur : ajout de `reports.project_id` (`REFERENCES projects(id) ON DELETE SET NULL`) si la colonne manque, ajout de `users.token_version` (`INTEGER NOT NULL DEFAULT 0`, les sessions existantes restent valides), reconstruction de `subscriptions` pour accepter l'offre `team` dans sa contrainte `CHECK` et convertir d'éventuelles colonnes `stripe_customer_id`/`stripe_subscription_id` en `billing_customer_id`/`billing_subscription_id` (lignes conservées), et reprise de l'ancienne table `stripe_webhook_events` vers `billing_webhook_events` avant suppression. Supprimer un projet détache donc les rapports sans les supprimer.

La couche d'accès aux rapports est isolée dans `src/modules/reports/repository.ts` ; les équipes et projets ont leurs propres modules (`src/modules/teams`, `src/modules/projects`).

## Tests
`npm test` exécute les tests d'intégration : santé, inscription, doublon, connexion, accès non authentifié, CRUD rapport, validation, isolation entre utilisateurs, suppression ; puis équipe/projets, ajout de membre, règles de rôle, isolation entre utilisateurs, changement de rôle, retrait et protection du dernier administrateur ; et rapports rattachés à un projet (lecture partagée, écriture réservée au propriétaire, refus hors équipe, validation, suppression du projet) ; intégrations avec un `fetch` simulé (validation stricte des quatre fournisseurs, chiffrement et absence de fuite des secrets, mapping des rapports, refus du non-propriétaire, intégration absente, panne externe masquée, suppression, 503 sans clé) ; facturation Paddle avec un `fetch` simulé (offre Free par défaut, jeton client public dans le catalogue, paywall sur l'export, création de transaction Paddle et validation de l'URL de retour, portail, signature `Paddle-Signature` obligatoire/anti-rejeu/rotation, validation des événements, anti-désordre, idempotence, activation Pro/Team puis retour Free, 503 sans configuration, validation de la configuration Paddle) ; `plans.test.ts` (limites Free/Pro/Team sur les rapports, les équipes et les membres, achat et activation de l'offre Team, export débloqué puis bloqué après résiliation, offre Team indisponible sans prix, migration SQLite d'une base existante avec colonnes `stripe_*` et anciens événements) ; enfin `security.test.ts` (en-têtes Helmet, CORS avec credentials et préflight, validation générique, 413/415/404, cookies `httpOnly`/`SameSite=Strict`/`Secure` en production, CSRF absent ou falsifié → 403, déconnexion, isolation IDOR entre trois comptes sur toutes les routes protégées, absence de fuite de secrets/mots de passe/jetons/identifiants Paddle dans les réponses et les journaux, rate limiting 429, rate limiting par IP réelle derrière un reverse proxy avec `TRUST_PROXY` et rejet des en-têtes usurpés, validation de la configuration de production : origines CORS strictes et HTTPS, secret de session non factice, base non éphémère, `TRUST_PROXY`) ; `account.test.ts` (sonde `/health` avec vérification de la base, catalogue public des offres et options d'authentification, mot de passe oublié avec envoi Resend puis Brevo simulé : réponse générique, jeton stocké haché, lien reçu, réinitialisation, invalidation des sessions existantes, jeton à usage unique, compte inexistant ; export JSON sans secret ni identifiant Paddle ; suppression de compte avec vérifications de mot de passe, résiliation Paddle immédiate (ou déjà annulée), relais d'erreur Paddle, promotion d'un administrateur de remplacement, suppression d'équipe isolée et effacement en cascade ; validation des variables d'environnement prix, email et Google) ; et `google-auth.test.ts` (connexion Google avec `fetch` simulé : bouton masqué et routes absentes sans configuration, flux code + PKCE et cookie d'état signé, création de compte Google-only et suppression par `SUPPRIMER`, rattachement par email vérifié, conflit, email non vérifié, annulation, panne Google, code et état absents des journaux). Total : 76 tests.

## Déploiement
Voir `infra/docker/README.md` : image de production (`infra/docker/api.Dockerfile`), stack Compose avec reverse proxy Caddy sur la même origine, variables d'environnement de production (`.env.example`), configuration Paddle et webhook réel, sauvegardes SQLite et checklist de mise en ligne. En production, l'API n'est pas exposée directement : seul le reverse proxy la joint sur le réseau privé.

## État actuel
- API Fastify 5 + TypeScript, dépendances auditées (`npm audit` : 0 vulnérabilité).
- Authentification et CRUD des rapports opérationnels.
- Équipes et projets avec rôles et accès par appartenance (modules `teams` et `projects`).
- Rapports rattachables à un projet : lecture partagée entre membres de l'équipe, écriture réservée au propriétaire.
- Connecteurs GitHub/Jira/Linear/Slack opérationnels en mode jetons/webhook (module `integrations`, secrets chiffrés) ; OAuth non inclus dans cette première version.
- Facturation Paddle, paywall et limites d'usage opérationnels (module `billing` : transaction Paddle Billing Pro/Team, portail client, webhook signé et idempotent, offres `free`/`pro`/`team`, quotas de rapports/équipes/membres avec 403 `PLAN_LIMIT_REACHED`, export des intégrations réservé à Pro/Team).
- Durcissement sécurité livré : session en cookies `httpOnly`/`SameSite=Strict`/`Secure` en production, protection CSRF par double-submit, déconnexion serveur, CORS avec credentials, journalisation masquée, tests IDOR/anti-fuite et webhook idempotent.
- Déploiement préparé : images Docker de production (API non-root, système de fichiers en lecture seule ; web servi par Caddy), stack Compose avec reverse proxy même origine (`/api/*`, `/health`), surcouche HTTPS automatique pour VPS, configuration de production validée au démarrage (`CORS_ORIGIN` HTTPS strict, `JWT_SECRET`, `DATABASE_PATH`, `TRUST_PROXY`), procédure Paddle/webhook réel et de sauvegarde SQLite documentée dans `infra/docker/README.md`. Validation de l'image web et de l'image API non effectuée localement (Docker absent de la machine) : le build des images est vérifié par le job `docker` de la CI ; les étapes de build et l'exécution de production de l'API ont été simulées localement avec succès.
- Compte et conformité : mot de passe oublié par email (Resend ou Brevo), sessions invalidables (`token_version`), export JSON des données personnelles et suppression définitive du compte avec résiliation Paddle préalable.
- Supervision : `GET /health` vérifie la base ; journaux Pino avec en-têtes sensibles masqués (voir `infra/docker/README.md` pour la supervision externe et les alertes).
- Reste à faire hors code : créer les comptes d'hébergement, Paddle et email, configurer le domaine, le lien de paiement par défaut et le domaine approuvé dans Paddle, les secrets, les enregistrements SPF/DKIM, la destination de notification et le webhook réels, sauvegardes externalisées, renseigner l'identité légale. Évolutions prévues : PostgreSQL géré, OAuth/SSO, audit logs persistants.
