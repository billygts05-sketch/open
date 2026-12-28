# infra/docker — Déploiement de BugClear

Images de production, reverse proxy et orchestration de la stack BugClear (API + interface sur la même origine).

## Vue d'ensemble

```text
Internet (HTTPS) ─▶ web (Caddy : fichiers statiques + reverse proxy)
                       ├─ /            → application React buildée (/srv)
                       ├─ /api/*       → api:4000 (réseau Docker privé, port non publié)
                       └─ /health      → api:4000
                                            │
                                            └─ volume api_data (/app/data/bugclear.db, SQLite)
```

- **Même origine** : l'interface appelle `/api/...` sur son propre domaine ; le cookie de session `SameSite=Strict` et le cookie CSRF fonctionnent sans configuration CORS cross-origin.
- **En-têtes de sécurité** : Caddy en ajoute pour les documents et ressources statiques, y compris la page 404 (CSP, HSTS, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) ; l'API applique Helmet sur ses propres réponses. La CSP autorise Paddle.js (`script-src https://cdn.paddle.com`) et l'overlay de paiement (`https://*.paddle.com` pour `style-src`, `connect-src`, `frame-src`, `img-src`, `font-src`) ; `Permissions-Policy` ne bloque pas `payment` (nécessaire à certains moyens de paiement Paddle).
- **Images** : build multi-étapes à partir de la racine du dépôt (`.dockerignore` exclut `.env`, bases, `node_modules`, `dist`). L'image API tourne avec l'utilisateur non privilégié `node`, sans dépendances de développement ; l'image web sert le build Vite via Caddy.

## Fichiers

- `docker-compose.yml` : stack principale (`api` + `web`), volume persistant SQLite.
- `docker-compose.tls.yml` : surcouche HTTPS automatique pour un VPS avec nom de domaine (Caddy obtient et renouvelle le certificat).
- `api.Dockerfile` : image de production de l'API Fastify (Node 24 alpine, `NODE_ENV=production`, healthcheck `/health`).
- `web.Dockerfile` : build Vite puis image Caddy (`VITE_API_URL` vide par défaut = même origine ; build args `VITE_LEGAL_*` pour l'identité légale affichée).
- `Caddyfile` : serveur statique + reverse proxy `/api/*` et `/health`, en-têtes de sécurité, compression ; un chemin inconnu renvoie la page 404 statique (`404.html`) avec le statut HTTP 404 et les mêmes en-têtes de sécurité ; les assets `/assets/*` sont servis en cache long immuable.
- `.env.example` : modèle de configuration (à copier en `.env`, ignoré par Git).

## Prérequis

- Docker Engine avec le plugin Compose v2.24 ou plus récent (directive `!override` de la surcouche TLS).
- Un nom de domaine pour la production (HTTPS).

## Essai local de la stack (HTTP)

```bash
cd infra/docker
cp .env.example .env
# Générer un secret de session et le renseigner dans .env (JWT_SECRET=...)
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:8080/health
```

- Par défaut, `PUBLIC_URL=http://localhost:8080` et le port n'est publié que sur `127.0.0.1:8080`.
- En `NODE_ENV=production`, les cookies de session et CSRF portent l'attribut `Secure` : utiliser `http://localhost:8080` dans un navigateur récent (hôte local considéré comme sûr) ou un déploiement HTTPS pour un essai complet avec authentification.
- Logs : `docker compose logs -f api` / `docker compose logs -f web`.
- Arrêt : `docker compose down` (les volumes sont conservés ; `docker compose down -v` efface les données).

## Production sur un VPS avec HTTPS automatique

1. Faire pointer l'enregistrement DNS `A`/`AAAA` du domaine vers le serveur.
2. Ouvrir les ports `80/tcp`, `443/tcp` et `443/udp` (HTTP/3).
3. Dans `infra/docker/.env` (droits restreints, `chmod 600`) :
   ```dotenv
   PUBLIC_URL=https://app.exemple.fr
   SITE_ADDRESS=app.exemple.fr
   JWT_SECRET=<64 caractères hexadécimaux aléatoires>
   INTEGRATIONS_ENCRYPTION_KEY=<64 caractères hexadécimaux aléatoires>
   TRUST_PROXY=uniquelocal
   ```
4. Lancer la stack avec la surcouche TLS :
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.tls.yml up -d --build
   ```
5. Caddy obtient le certificat Let's Encrypt et le renouvelle automatiquement (stocké dans le volume `caddy_data`). Vérifier : `curl -fsS https://app.exemple.fr/health`.
6. Compléter `infra/docker/.env` selon les besoins : identité légale (`VITE_LEGAL_*`, intégrée au build web), emails (`EMAIL_*`), connexion Google (`GOOGLE_*`), prix (`PRICE_*`), facturation (`PADDLE_*`). Reconstruire : `docker compose -f docker-compose.yml -f docker-compose.tls.yml up -d --build`.
7. Créer la première sauvegarde après validation (voir « Données et sauvegardes »).

## PaaS ou équilibreur TLS en amont

- La plateforme termine TLS et relaie le trafic vers le conteneur `web` sur le port `8080` : laisser `SITE_ADDRESS=:8080`, `PUBLIC_URL=https://<domaine>` et exposer le port web selon les conventions de la plateforme (adapter `HTTP_BIND`/`HTTP_PORT`).
- Si l'API est un service séparé sur la plateforme, indiquer son URL privée dans `API_UPSTREAM` (ex. `api.railway.internal:4000`) et publier le port de l'API uniquement sur le réseau privé.
- `TRUST_PROXY` doit correspondre aux adresses des proxies qui précèdent réellement l'API : `uniquelocal` (réseau Docker privé), `loopback` (proxy sur la même machine), ou liste IP/CIDR. Ne jamais utiliser `true` : Fastify refuse d'ailleurs un simple nombre de sauts, car un client direct pourrait usurper `X-Forwarded-For`.
- Caddy n'accorde pas confiance aux en-têtes `X-Forwarded-*` entrants d'un client inconnu : il transmet l'IP réelle du client à l'API, utilisée pour le rate limiting et les journaux.

## Variables d'environnement

| Variable | Rôle |
| --- | --- |
| `PUBLIC_URL` | URL publique de l'application (servie en même origine que l'API), passée à `CORS_ORIGIN`. HTTPS obligatoire en production, sauf hôte local (`localhost`, `127.0.0.1`). Sert aussi de page de paiement Paddle (`https://<domaine>/?_ptxn=…`) : c'est l'URL à déclarer comme lien de paiement par défaut dans Paddle. |
| `SITE_ADDRESS` | Adresse d'écoute de Caddy : `:8080` (HTTP, essai local ou TLS en amont) ou nom de domaine (HTTPS automatique avec la surcouche TLS). |
| `HTTP_BIND`, `HTTP_PORT` | Publication du port web sur l'hôte en mode HTTP (`127.0.0.1:8080` par défaut, donc non exposé publiquement). |
| `API_UPSTREAM` | Cible du reverse proxy Caddy (`api:4000` par défaut). |
| `JWT_SECRET` | Clé de signature des sessions (obligatoire, 32 caractères minimum ; 64 caractères hexadécimaux recommandés). En production, une valeur d'exemple ou une clé triviale est refusée au démarrage. |
| `INTEGRATIONS_ENCRYPTION_KEY` | Clé AES-256 (64 caractères hexadécimaux) des secrets d'intégration. Vide = connecteurs désactivés (503 côté API). |
| `TRUST_PROXY` | Adresses/plages des reverse proxies de confiance (`uniquelocal` par défaut dans Compose, `loopback`, IP/CIDR, ou `false`). |
| `LOG_LEVEL` | Niveau des journaux Pino (`info` par défaut). Les en-têtes sensibles sont masqués. |
| `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_PRICE_PRO`, `PADDLE_CLIENT_TOKEN` | Facturation Paddle Billing : obligatoires ensemble si renseignées, sinon l'API refuse de démarrer. Vides = facturation en ligne désactivée (le paywall et les limites restent appliqués). Clé API secrète `pdl_sdbx_apikey_...` (sandbox) ou `pdl_live_apikey_...` (live), secret de destination de notification `pdl_ntfset_...` (ou `ntfset_...`), prix `pri_...` de l'offre Pro, jeton client Paddle.js **public** `test_...` (sandbox) ou `live_...` (live). |
| `PADDLE_PRICE_TEAM` | Prix Paddle de l'offre Team (`pri_...`, optionnel ; vide = offre Team non achetable en ligne). |
| `PADDLE_ENVIRONMENT` | `sandbox` ou `live` (optionnel ; déduit de la clé API si vide, doit rester cohérent avec la clé et le jeton client). |
| `PRICE_PRO_MONTHLY`, `PRICE_TEAM_MONTHLY` | Prix affichés dans l'interface et le catalogue public, en euros HT par mois et par compte (forfait) (`9`, `9.90` ou `12,50` ; 0 à 10 000). Défauts : `9` et `29`. À aligner sur les prix réels configurés dans Paddle (la TVA est ajoutée par Paddle au paiement). |
| `EMAIL_PROVIDER`, `EMAIL_API_KEY`, `EMAIL_FROM` | Réinitialisation de mot de passe par email (Resend ou Brevo). Les trois vont ensemble ; vides = fonction désactivée (`503 EMAIL_DISABLED`, lien masqué dans l'interface). Voir « Emails transactionnels ». |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Connexion Google OAuth 2.0 / OpenID Connect (optionnelle). L'identifiant et le secret client vont ensemble ; vides = bouton « Continuer avec Google » masqué et routes `/api/v1/auth/google/*` absentes. `GOOGLE_REDIRECT_URI` est optionnel (défaut : `PUBLIC_URL/api/v1/auth/google/callback`). Le secret reste strictement côté serveur. Voir « Connexion Google ». |
| `VITE_API_URL` | Vide par défaut (même origine, recommandé). Toute variable `VITE_*` est visible dans le navigateur : aucun secret. |
| `VITE_LEGAL_*` | Informations publiques affichées sur les pages légales (éditeur, immatriculation, hébergeur, médiateur, email de contact). Intégrées au **build** de l'image web : reconstruire `web` après modification. Une valeur vide affiche « Non communiqué ». |

Validation au démarrage (`NODE_ENV=production`) : `CORS_ORIGIN` (donc `PUBLIC_URL`) doit être en HTTPS hors hôte local, `DATABASE_PATH` ne peut pas être `:memory:`, les variables Paddle partielles, invalides ou incohérentes (environnement, jeton client, préfixe de clé) sont refusées, les variables email partielles ou invalides, les variables Google partielles ou invalides (URI de retour hors origine autorisée ou sans HTTPS en production hors hôte local) et les prix hors bornes aussi, `TRUST_PROXY` doit être `false` ou une liste de proxies valides. Un échec de configuration arrête le serveur avec un message explicite dans les journaux.

## Paddle Billing réel (production)

Paddle agit comme **revendeur officiel (Merchant of Record)** : il encaisse les paiements, établit les factures, collecte la TVA et gère le portail client. BugClear ne reçoit aucune donnée bancaire. La facturation est optionnelle : sans configuration Paddle complète, l'API désactive le paiement en ligne tout en conservant le paywall et les limites d'offre.

### 1. Compte Paddle (à faire par l'utilisateur)

1. Créer un compte Paddle et vérifier l'éligibilité de l'entreprise (Burundi : statut à confirmer auprès de Paddle) ainsi que le moyen de versement (virement bancaire ou Payoneer ; minimum de versement 100 USD ; frais indicatifs 5 % + 0,50 USD par transaction).
2. Commencer en **sandbox** (`sandbox-vendors.paddle.com`) pour valider le parcours complet, puis basculer en **live** (`vendors.paddle.com`) après validation du compte.
3. Configurer **Checkout → Checkout settings** : renseigner le **lien de paiement par défaut** (Default payment link) sur `https://<domaine>/` — c'est la page BugClear qui charge Paddle.js et ouvre l'overlay ; en live, faire approuver le domaine (`https://<domaine>`) par Paddle. L'API n'envoie pas `checkout.url` lors de la création de la transaction : Paddle refuse un `checkout.url` dont le domaine n'est pas approuvé (`transaction_checkout_url_domain_is_not_approved`, y compris en sandbox) et utilise donc ce lien par défaut, auquel il ajoute `?_ptxn=txn_...`. En sandbox, ce lien peut pointer temporairement vers un tunnel HTTPS (voir « Essai sandbox local » ci-dessous).
4. Créer les produits et prix : un seul produit **BugClear** (catégorie fiscale `saas`) avec deux prix récurrents mensuels en EUR **hors taxes**, au forfait par compte : **Pro** 9 €/mois et **Team** 29 €/mois (quantité 1 à 1, sans essai), puis relever les identifiants `pro_...`/`pri_...` → `PADDLE_PRICE_PRO` et `PADDLE_PRICE_TEAM`. Les montants affichés (`PRICE_PRO_MONTHLY` / `PRICE_TEAM_MONTHLY`) doivent correspondre à ces prix. En sandbox, le script `scripts/setup-paddle-sandbox.mjs` effectue ces créations de façon idempotente à partir de `infra/docker/.env` (clé sandbox uniquement).
5. Créer un **jeton client Paddle.js** (Developer tools → Authentication → Client-side tokens) : `test_...` en sandbox ou `live_...` en live → `PADDLE_CLIENT_TOKEN`. Ce jeton est **public par conception** et transmis au navigateur par `GET /api/v1/billing/plans` ; il ne permet pas d'appeler l'API Paddle. Restreindre si possible les domaines autorisés à `https://<domaine>`.
6. Créer une **clé API** (Developer tools → Authentication → API keys) avec les seules permissions nécessaires : `transaction.write` (création des transactions), `subscription.write` (résiliation immédiate à la suppression de compte), `customer_portal_session.write` (portail client) → `PADDLE_API_KEY`. Occasionnellement (catalogue, jeton client, webhook), les permissions `product.write`, `price.write`, `client_token.write` et `notification_setting.write` peuvent être ajoutées à une clé dédiée puis retirées. Elle reste strictement côté serveur.
7. Déclarer la **destination de notification** (Developer tools → Notifications) : type URL, URL `https://<domaine>/api/v1/billing/webhook`, et cocher au minimum les événements d'abonnement :
   - `subscription.created`
   - `subscription.activated`
   - `subscription.updated`
   - `subscription.canceled`
   - `subscription.past_due`
   - `subscription.paused`
   - `subscription.resumed`
   - `subscription.trialing`
   Copier le secret de signature (`pdl_ntfset_...` ou `ntfset_...`) → `PADDLE_WEBHOOK_SECRET`.
8. Renseigner `infra/docker/.env` (les quatre variables obligatoires ensemble, `PADDLE_PRICE_TEAM` et `PADDLE_ENVIRONMENT` en option), puis appliquer : `docker compose up -d` (le conteneur API est recréé avec les nouvelles variables).
9. Vérifier : `GET /api/v1/billing/me` (connecté) renvoie `billingEnabled: true` et `teamPlanAvailable` selon la présence du prix Team ; `GET /api/v1/billing/plans` expose `clientToken`. Tester un paiement sandbox avec une carte de test Paddle : l'overlay s'ouvre sur `https://<domaine>/?_ptxn=txn_...`, le webhook signé active l'offre déduite des prix Paddle réellement souscrits (`items[].price.id`, `custom_data.plan` ignoré), et le retour `https://<domaine>/?billing=success` rafraîchit l'offre.

### Notes Paddle

- Ne jamais mélanger les modes sandbox et live : clé API (`pdl_sdbx_...` / `pdl_live_...`), jeton client (`test_...` / `live_...`), prix (`pri_...`), destination de notification et secret doivent appartenir au même environnement. L'API refuse au démarrage une clé ou un jeton incohérent avec `PADDLE_ENVIRONMENT` (déduit de la clé si vide).
- Le checkout renvoyé par l'API pointe toujours sur notre propre origine (`https://<domaine>/?_ptxn=txn_...`) : Paddle.js n'est chargé qu'à ce moment, depuis `https://cdn.paddle.com/paddle/v2/paddle.js`. La CSP de Caddy autorise `cdn.paddle.com` et `*.paddle.com` (overlay et appels éventuels, y compris `style-src`) ; si Paddle change ses domaines, ajuster `infra/docker/Caddyfile`. Si `PUBLIC_URL` change, mettre à jour le lien de paiement par défaut et la destination webhook dans Paddle (en sandbox, `node scripts/setup-paddle-sandbox-webhook.mjs` le fait à partir de `PUBLIC_URL`).
- Un paiement n'est pris en compte que par **webhook signé** (`Paddle-Signature`, HMAC-SHA256, tolérance 300 s, anti-désordre par `occurred_at`, idempotence par `event_id`). Un compte Free reste limité tant que le webhook n'est pas arrivé ; en cas d'écart, vérifier la livraison des notifications dans Paddle et « Actualiser mon offre » dans l'interface.
- À la suppression de compte, tout abonnement Paddle encore non résilié (offre payante active, ou statut `past_due`/`paused`/etc. même si l'offre locale est retombée en Free) est résilié immédiatement (`POST /subscriptions/{id}/cancel`, `effective_from: "immediately"`) ; en cas d'échec Paddle, aucune donnée n'est supprimée (`502 PAYMENT_UNAVAILABLE`).
- Les secrets Paddle (`PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`) restent dans `infra/docker/.env` (ou un gestionnaire de secrets), jamais dans les images, les journaux ou Git. Les identifiants de facturation (`ctm_...`, `sub_...`, `txn_...`) ne sont jamais exposés par l'API.
- Pour tester en développement sans compte Paddle, laisser les variables `PADDLE_*` vides : le paiement en ligne est désactivé, le catalogue expose `clientToken: null`, et le paywall/les limites restent appliqués.

### Essai sandbox local (tunnel HTTPS)

Paddle exige une URL publique `https://` pour le lien de paiement par défaut et pour la destination du webhook. La stack locale écoute sur `http://localhost:8080` (`SITE_ADDRESS=:8080`) : exposez-la avec un tunnel HTTPS temporaire (par exemple `cloudflared tunnel --url http://localhost:8080`), puis :

1. Renseigner `PADDLE_CLIENT_TOKEN` (`test_...`) dans `infra/docker/.env`.
2. Mettre `PUBLIC_URL=https://<hôte-du-tunnel>` dans `infra/docker/.env` (origine simple, sans `/` final) et lancer :
   ```bash
   node scripts/setup-paddle-sandbox-webhook.mjs
   ```
   Le script refuse une clé live, règle le lien de paiement par défaut (`PATCH /settings/checkout-url`), crée ou met à jour la destination `BugClear webhook (sandbox)` sur `https://<hôte-du-tunnel>/api/v1/billing/webhook` avec les 8 événements `subscription.*`, et écrit `PADDLE_WEBHOOK_SECRET` dans `infra/docker/.env` sans l'afficher.
3. Recréer l'API pour recharger `.env` : `cd infra/docker && docker compose up -d api` (le web n'a pas besoin d'être reconstruit).
4. Ouvrir `https://<hôte-du-tunnel>/` dans le navigateur, se connecter, puis « Passer à Pro » ou « Passer à Team » dans l'espace personnel (ou ouvrir le retour de checkout). L'overlay Paddle s'ouvre sur la même origine ; saisir par exemple `4242 4242 4242 4242`, une date future et un CVV quelconque (carte sandbox acceptée sans 3DS ; `4000 0038 0000 0446` pour tester 3DS, `4000 0000 0000 0002` pour un refus).
5. Vérifier dans `docker compose logs api` les `POST /api/v1/billing/webhook` en 200 (signature validée), puis `GET /api/v1/billing/me` : l'offre passe à `pro` ou `team` avec `subscription.status` actif ; le retour `https://<hôte-du-tunnel>/?billing=success` est nettoyé et un message de confirmation s'affiche. « Gérer mon abonnement » ouvre le portail client sandbox.
6. Après l'essai, arrêter la stack et le tunnel, puis remettre `PUBLIC_URL=http://localhost:8080`. Le lien de paiement et la destination webhook Paddle pointent encore vers l'ancien tunnel : relancer le tunnel et l'étape 2 à chaque nouvel essai local. Les URL `trycloudflare.com` étant éphémères, ne jamais les utiliser pour la production.

Les URLs `trycloudflare.com` sont publiques et temporaires ; ne jamais y configurer de clé live et ne pas laisser la stack exposée au-delà du test.

## Emails transactionnels (mot de passe oublié)

La réinitialisation de mot de passe est optionnelle. Sans configuration, l'interface masque le lien « Mot de passe oublié » et l'API répond `503 EMAIL_DISABLED`.

1. Créer un compte chez **Resend** ou **Brevo** et vérifier le domaine expéditeur (ajout des enregistrements DNS demandés par le fournisseur).
2. Créer une clé API dédiée à l'envoi, avec les droits minimaux → `EMAIL_API_KEY`.
3. Renseigner `infra/docker/.env` :
   ```dotenv
   EMAIL_PROVIDER=resend          # ou brevo
   EMAIL_API_KEY=re_...           # ou xkeysib-...
   EMAIL_FROM="BugClear <contact@exemple.fr>"
   ```
4. Recréer l'API : `docker compose up -d --build api`. Vérifier `GET /api/v1/auth/options` → `{"passwordResetEnabled":true,"googleEnabled":…}`.
5. Tester le parcours complet avec une adresse réelle : demande, réception du lien `https://<domaine>/?reset=...`, nouveau mot de passe, reconnexion, puis vérifier que l'ancien lien est refusé (usage unique).

Le lien de réinitialisation pointe vers la première origine de `CORS_ORIGIN`, c'est-à-dire `PUBLIC_URL` : le domaine doit donc être celui de l'application. Les jetons sont stockés uniquement sous forme de condensat SHA-256, expirent après 30 minutes et ne servent qu'une fois. Les échecs d'envoi sont journalisés sans secret et la réponse HTTP reste générique (`202`) pour ne pas révéler l'existence d'un compte.

### SPF, DKIM et DMARC

Pour que les emails arrivent en boîte de réception plutôt qu'en spam, publier les enregistrements DNS fournis par Resend ou Brevo sur le domaine expéditeur :

- **SPF** : enregistrement `TXT` autorisant le fournisseur, par exemple `v=spf1 include:_spf.resend.com ~all` (Resend) ou `v=spf1 include:spf.brevo.com ~all` (Brevo). Un seul enregistrement SPF par domaine : fusionner avec l'existant plutôt que d'en ajouter un second.
- **DKIM** : enregistrements `TXT`/`CNAME` fournis par le fournisseur (sélecteur dédié). Vérifier que la signature est valide dans son tableau de bord.
- **DMARC** : `TXT` sur `_dmarc.exemple.fr`, par exemple `v=DMARC1; p=none; rua=mailto:dmarc@exemple.fr` pour commencer, puis `p=quarantine` ou `p=reject` après analyse des rapports.
- Utiliser si possible un sous-domaine d'envoi dédié (ex. `mail.exemple.fr`) pour isoler la réputation.
- Vérifier avec un email réel vers Gmail/Outlook et les en-têtes `Authentication-Results` (`spf=pass`, `dkim=pass`, `dmarc=pass`).

## Connexion Google (optionnelle)

La connexion Google utilise OAuth 2.0 / OpenID Connect (flux code + PKCE S256), entièrement côté serveur pour l'échange du code. Sans configuration, l'interface masque le bouton « Continuer avec Google » et les routes `/api/v1/auth/google/*` ne sont pas enregistrées.

1. Dans **Google Cloud Console** (console.cloud.google.com), créer ou choisir un projet, puis ouvrir **APIs & Services → OAuth consent screen** (écran de consentement) : type « External », nom de l'application « BugClear », email de support, domaine autorisé `https://<domaine>`, et publier l'application (sinon seuls les comptes de test peuvent se connecter). Les scopes nécessaires sont `openid`, `email` et `profile`.
2. Créer un **identifiant client OAuth** de type « Application Web » (**APIs & Services → Credentials → Create credentials → OAuth client ID**). Dans **Authorized redirect URIs**, déclarer exactement :
   - production : `https://<domaine>/api/v1/auth/google/callback` ;
   - développement local (optionnel) : `http://localhost:5173/api/v1/auth/google/callback`.
   L'URI doit correspondre caractère pour caractère à `GOOGLE_REDIRECT_URI` (ou à la valeur par défaut `PUBLIC_URL/api/v1/auth/google/callback`).
3. Renseigner `infra/docker/.env` (jamais dans Git) :
   ```dotenv
   GOOGLE_CLIENT_ID=1234567890-....apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=GOCSPX-...
   # Optionnel : par défaut PUBLIC_URL/api/v1/auth/google/callback
   GOOGLE_REDIRECT_URI=
   ```
4. Recréer l'API : `docker compose up -d api`. Vérifier `GET /api/v1/auth/options` → `{"passwordResetEnabled":…,"googleEnabled":true}` et la présence du bouton « Continuer avec Google » dans le panneau « Espace personnel ».
5. Tester avec un compte Google : bouton, consentement, retour sur `https://<domaine>/?auth=google-success`, message de succès, URL nettoyée, session active (cookie `bugclear_session`). Tester aussi l'annulation (retour `?auth=google-cancelled`).

Comportement de sécurité :

- L'état OAuth et le vérificateur PKCE sont portés par un cookie signé `bugclear_oauth_state` (`HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth/google`, `Secure` en production, 10 minutes), supprimé au retour de Google. L'URL de retour (`code`, `state`) n'est jamais journalisée.
- Google doit renvoyer `email_verified: true`. Le compte est d'abord recherché par identifiant Google (`users.google_sub`, index unique partiel) ; sinon par adresse email vérifiée : un compte existant sans Google est rattaché, un compte déjà rattaché à un autre identifiant Google est refusé (`?auth=google-conflict`), sinon un compte est créé sans mot de passe utilisable.
- Aucun jeton Google n'est stocké. Un compte créé uniquement via Google (`hasPassword: false`) ne peut pas se connecter par mot de passe ; sa suppression demande la saisie de `SUPPRIMER` (au lieu du mot de passe).
- Changer `GOOGLE_CLIENT_SECRET` ou supprimer l'identifiant dans Google Cloud Console désactive immédiatement la connexion Google ; retirer les trois variables de `infra/docker/.env` et recréer l'API masque le bouton.

## Supervision, journaux et alertes

- **Sonde de santé** : `GET /health` vérifie la base (`SELECT 1`) et répond `200 {"status":"ok"}` ou `503 {"status":"error"}`. Le conteneur API possède un healthcheck Docker ; `web` attend `service_healthy`.
- **Supervision externe** : configurer un service d'uptime (UptimeRobot, Better Stack, Healthchecks.io, etc.) sur `https://<domaine>/health`, toutes les 1 à 5 minutes, avec alerte email/SMS. Surveiller aussi `https://<domaine>/` et, si possible, un parcours de connexion synthétique.
- **Journaux** : `docker compose logs -f api` / `docker compose logs -f web`. L'API journalise en JSON (Pino, `LOG_LEVEL`) et masque les en-têtes sensibles (`cookie`, `Authorization`, `X-CSRF-Token`, `Set-Cookie`). Ne jamais journaliser de jeton, mot de passe ou clé API ; conserver les journaux sur un support dédié avec rotation et rétention si nécessaire.
- **Alertes recommandées** : `/health` non-200 pendant 2 minutes, conteneur redémarré en boucle, taux d'erreurs 5xx, échecs de webhook Paddle (livraisons en échec dans le tableau de bord Paddle), échecs d'envoi d'emails, saturation du disque du volume `api_data`.
- **Métriques** : l'application n'expose pas de `/metrics` ; s'appuyer sur les journaux et la supervision externe. Une stack Prometheus/Grafana pourra être ajoutée plus tard sans modifier l'API.
- **Sauvegardes** : superviser aussi leur bonne exécution et tester une restauration régulièrement (voir section suivante).

## Données, sauvegardes et restauration

- La base SQLite vit dans le volume `api_data` (`/app/data/bugclear.db`, mode WAL). Elle convient à un déploiement **mono-instance** avec disque persistant ; ne pas lancer plusieurs réplicas API sur le même fichier.
- **Sauvegarde cohérente** (API arrêtée) :
  ```bash
  docker compose stop api
  docker run --rm -v bugclear_api_data:/data -v "$PWD:/backup" alpine \
    tar czf "/backup/bugclear-backup-$(date +%F-%H%M).tar.gz" -C /data .
  docker compose start api
  ```
  (Le volume s'appelle `bugclear_api_data` avec le `name: bugclear` du fichier Compose.)
- **Restauration** : arrêter `api`, extraire l'archive dans le volume, redémarrer `api`.
- Les sauvegardes contiennent des données personnelles (emails, hachages de mots de passe) et des secrets d'intégration chiffrés : les stocker hors du serveur, chiffrées, avec un accès restreint.
- Conserver précieusement `INTEGRATIONS_ENCRYPTION_KEY` : sans elle, les secrets d'intégration enregistrés sont illisibles (il faut les ressaisir).
- Changer `JWT_SECRET` invalide toutes les sessions en cours (les utilisateurs se reconnectent).
- Le passage à **PostgreSQL géré** (plusieurs instances, sauvegardes managées) reste une évolution ultérieure : les dépôts utilisent aujourd'hui l'API synchrone `node:sqlite`, à adapter vers un client asynchrone.

## Sécurité du déploiement

- Seul le conteneur `web` est exposé ; l'API n'écoute que sur le réseau Docker privé.
- L'API tourne en utilisateur non privilégié, système de fichiers en lecture seule, toutes capacités retirées, `no-new-privileges`. Les images ne contiennent ni `.env` ni base de données.
- `infra/docker/.env` n'est jamais committé (`.gitignore`) ; limiter ses permissions (`chmod 600`).
- Les variables `VITE_LEGAL_*` sont publiques (intégrées au build web) : n'y placer que des informations destinées à être publiées. `JWT_SECRET`, `INTEGRATIONS_ENCRYPTION_KEY`, `EMAIL_API_KEY`, `GOOGLE_CLIENT_SECRET`, `PADDLE_API_KEY` et `PADDLE_WEBHOOK_SECRET` restent uniquement dans `infra/docker/.env` ou un gestionnaire de secrets. Le jeton client Paddle.js (`PADDLE_CLIENT_TOKEN`) est public par conception mais reste configuré côté serveur pour n'être exposé qu'au travers du catalogue des offres.
- HTTPS obligatoire en production : cookies `Secure`, HSTS, CSP stricte côté interface (aucun script en ligne), Helmet côté API.
- Rate limiting en mémoire par instance : adapté à un déploiement mono-instance ; pour plusieurs instances, prévoir un stockage partagé (Redis).
- Mettre à jour régulièrement les images de base (`docker compose build --pull`) ; la CI rejoue tests, build, audit et construction des images.

## Dépannage

- **L'API redémarre en boucle** : `docker compose logs api` indique la variable refusée (`JWT_SECRET`, `CORS_ORIGIN`, `TRUST_PROXY`, variables Paddle, email, Google ou prix partielles ou invalides).
- **Facturation indisponible (503 `BILLING_DISABLED`)** : `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_PRICE_PRO` et `PADDLE_CLIENT_TOKEN` ne sont pas toutes définies ou valides, ou `PADDLE_ENVIRONMENT` est incohérent avec la clé/le jeton.
- **Paiement ouvert puis refermé sans confirmation** : vérifier que le lien de paiement par défaut (`PATCH /settings/checkout-url`) et le domaine approuvé dans Paddle correspondent à `https://<domaine>/` (l'API n'envoie pas `checkout.url`), que la CSP autorise `cdn.paddle.com` et `*.paddle.com` (dont `style-src`), et que la destination de notification livre bien `subscription.*` vers `https://<domaine>/api/v1/billing/webhook`.
- **Portail de facturation indisponible (409 `NO_CUSTOMER`)** : le compte n'a pas encore de client Paddle associé (aucun abonnement payé via Paddle) ; après un premier paiement, le webhook enregistre `billing_customer_id`.
- **Mot de passe oublié indisponible (503 `EMAIL_DISABLED`, lien masqué)** : `EMAIL_PROVIDER`, `EMAIL_API_KEY` et `EMAIL_FROM` ne sont pas tous définis, ou `EMAIL_PROVIDER` n'est pas `resend`/`brevo`.
- **Bouton « Continuer avec Google » absent** : `GOOGLE_CLIENT_ID` ou `GOOGLE_CLIENT_SECRET` manque dans `infra/docker/.env`, ou l'API n'a pas été recréée ; vérifier `GET /api/v1/auth/options` (`googleEnabled`).
- **Erreur Google `redirect_uri_mismatch`** : l'URI de redirection déclarée dans Google Cloud Console ne correspond pas exactement à `GOOGLE_REDIRECT_URI` (ou à `PUBLIC_URL/api/v1/auth/google/callback`) ; corriger l'un des deux puis relancer l'API si `PUBLIC_URL` a changé.
- **Connexion Google refusée avec `?auth=google-conflict`** : l'adresse email du compte Google est déjà rattachée à un autre identifiant Google ; utiliser le compte Google d'origine ou contacter l'éditeur.
- **Lien de réinitialisation vers un mauvais domaine** : le lien utilise la première origine de `CORS_ORIGIN` (donc `PUBLIC_URL`) ; corriger `PUBLIC_URL` puis recréer l'API.
- **`/health` répond 503** : la base SQLite est inaccessible (volume `api_data` non monté, droits, disque plein) ; inspecter `docker compose logs api` et `docker compose ps`.
- **403 `CSRF_INVALID`** : vérifier que l'interface et l'API sont bien servies sur la même origine et que le cookie `bugclear_csrf` est présent.
- **Certificat HTTPS** : vérifier le DNS, les ports 80/443 et `docker compose logs web`.

## Checklist de mise en ligne

- [ ] Domaine et DNS configurés, ports 80/443 ouverts.
- [ ] `infra/docker/.env` renseigné : `PUBLIC_URL` en HTTPS, `JWT_SECRET` et `INTEGRATIONS_ENCRYPTION_KEY` aléatoires, `SITE_ADDRESS`.
- [ ] Stack lancée avec `docker-compose.tls.yml` ; `https://<domaine>/health` répond `{"status":"ok"}`.
- [ ] Paddle Live configuré (compte validé, lien de paiement par défaut et domaine approuvé `https://<domaine>/`, jeton client Paddle.js, clé API aux permissions minimales, prix Pro/Team, destination de notification `subscription.*` et secret) ; `billingEnabled: true` et `teamPlanAvailable` attendu ; `PRICE_PRO_MONTHLY`/`PRICE_TEAM_MONTHLY` alignés sur les prix Paddle ; parcours de paiement et portail testés en sandbox puis en live.
- [ ] Identité légale renseignée (`VITE_LEGAL_*`), image web reconstruite, pages Mentions légales / CGU / Confidentialité / Cookies relues et validées (juriste) ; plus aucun « Non communiqué » visible.
- [ ] Emails configurés (`EMAIL_*`), SPF/DKIM/DMARC publiés, réinitialisation de mot de passe testée de bout en bout (`passwordResetEnabled: true`).
- [ ] Connexion Google configurée si souhaitée (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, URI de redirection `https://<domaine>/api/v1/auth/google/callback` déclarée dans Google Cloud Console, écran de consentement publié) ; parcours connexion/déconnexion testé (`googleEnabled: true`) ; sinon bouton masqué (`googleEnabled: false`).
- [ ] Supervision externe sur `https://<domaine>/health` avec alerte configurée ; journaux vérifiés (aucun secret).
- [ ] Sauvegarde initiale effectuée et restauration testée.
- [ ] Parcours vérifié en HTTPS : inscription, connexion (mot de passe et Google si activé), rapport, équipe, export, mot de passe oublié, export/suppression des données, déconnexion ; en-têtes de sécurité et cookies présents ; `robots.txt` et `og-image.png` servis.
