# Module: billing

Facturation Paddle Billing, offres Free/Pro/Team, paywall de l'export et limites d'usage.

## Fichiers
- `routes.ts` : `GET /api/v1/billing/me`, `GET /api/v1/billing/plans`, `POST /api/v1/billing/checkout`, `POST /api/v1/billing/portal`, `POST /api/v1/billing/webhook` (parseur JSON brut local au webhook pour vérifier la signature avant tout parsing).
- `plans.ts` : quotas par offre (`PLAN_LIMITS`), catalogue public (`buildPlanCatalog`) et contrôle d'accès à l'export (`hasExportAccess`).
- `paddle.ts` : appels de l'API Paddle Billing (`Authorization: Bearer`, `Paddle-Version: 1`) via `fetch` injectable et `src/common/http.ts` (délai, redirections refusées, réponse plafonnée) : création de transaction (`POST /transactions`), annulation immédiate (`POST /subscriptions/{id}/cancel`), session du portail client (`POST /customers/{id}/portal-sessions`), validation stricte des URL, vérification HMAC-SHA256 de `Paddle-Signature`, signature HMAC du rattachement utilisateur (`binding`) placé dans `custom_data`.
- `repository.ts` : accès aux tables `subscriptions` (offre `free`/`pro`/`team`, identifiants de facturation génériques `billing_customer_id`/`billing_subscription_id`, statut, fin de période, dernier événement) et `billing_webhook_events` (identifiants d'événements traités pour l'idempotence).

Paddle agit en qualité de **Merchant of Record** (revendeur officiel) : il encaisse, établit les factures et collecte la TVA. Aucune donnée bancaire ne transite par BugClear.

## Offres et limites
| Offre | Rapports possédés | Équipes administrées | Membres par équipe | Export intégrations |
| --- | --- | --- | --- | --- |
| Free | 20 | 1 | 3 | Non |
| Pro | 500 | 1 | 5 | Oui |
| Team | Illimité | Illimité | 25 | Oui |

- Les limites sont contrôlées côté serveur avant toute création (`POST /api/v1/reports`, `POST /api/v1/teams`, `POST /api/v1/teams/:id/members`) et renvoient `403 PLAN_LIMIT_REACHED`.
- Le quota d'équipes compte les équipes administrées ; le quota de membres s'applique au total de l'équipe selon l'offre de l'administrateur qui ajoute.
- L'export vers les intégrations est refusé en Free (`403 PAYWALL_REQUIRED`) avant tout appel externe ; il est autorisé en Pro et Team (`hasExportAccess`).

## Règles de facturation
- Offre par défaut : `free`. Seuls les statuts d'abonnement `active` et `trialing` donnent une offre payante ; tout autre statut (`past_due`, `paused`, `canceled`, etc.) redonne `free`. L'offre payante (`pro` ou `team`) est déduite **uniquement des prix Paddle réellement souscrits** (`items[].price.id` comparés à `PADDLE_PRICE_PRO`/`PADDLE_PRICE_TEAM`) ; sans prix reconnu, l'offre payante existante est conservée pour les événements partiels, jamais surclassée. `custom_data.plan` est fourni par le checkout public Paddle.js (donc contrôlable par le payeur) et n'est **jamais** utilisé pour autoriser une offre.
- `GET /api/v1/billing/plans` (public) renvoie le catalogue, `billingEnabled`, `teamPlanAvailable` et `clientToken` (jeton client Paddle.js public `test_…`/`live_…`, jamais la clé API).
- `POST /api/v1/billing/checkout` accepte un corps optionnel `{ "plan": "pro" | "team" }` (Pro par défaut) et crée une transaction Paddle (`items: [{ price_id, quantity: 1 }]`, `custom_data: { userId, plan, binding }` — `binding` = HMAC-SHA256 du `userId` avec une clé dérivée du secret de session, `customer_id` si déjà connu) en s'appuyant sur le lien de paiement par défaut configuré côté Paddle (`PATCH /settings/checkout-url`), sans envoyer `checkout.url` (Paddle refuse un domaine non approuvé, même en sandbox). L'API renvoie `{ "url": "<origine>/?_ptxn=txn_…" }` après avoir vérifié que l'URL renvoyée par Paddle conserve exactement notre origine et le `_ptxn` de la transaction créée. Refusé en `409 PLAN_UNAVAILABLE` si l'offre Team n'a pas de prix Paddle configuré, et en `409 ALREADY_SUBSCRIBED` si une offre payante est active **ou** qu'un abonnement non résilié existe encore (`past_due`, `paused`, etc. : régularisation via le portail).
- `POST /api/v1/billing/portal` crée une session du portail client Paddle et renvoie l'URL temporaire `urls.general.overview` (hôtes `customer-portal.paddle.com` ou `sandbox-customer-portal.paddle.com` uniquement) ; `409 NO_CUSTOMER` sans identifiant client Paddle.
- Webhooks `subscription.created|activated|updated|canceled|past_due|paused|resumed|trialing` : événements `Paddle-Signature` (`ts=<unix>;h1=<hex>`, HMAC-SHA256 sur `${ts}:${corps brut}`, tolérance 300 s, plusieurs `h1` acceptés). Le compte est retrouvé par le `custom_data.userId` **uniquement si le `custom_data.binding` HMAC est valide** (le jeton client Paddle.js étant public, un payeur peut forger `custom_data`), sinon par `data.customer_id` déjà associé en base ; un client Paddle déjà rattaché à un autre compte, ou un changement de `customer_id` pour un compte déjà lié, est ignoré. `current_billing_period.ends_at` alimente `currentPeriodEnd` ; les événements plus anciens (`occurred_at`) que le dernier traité sont ignorés ; les événements inconnus (`transaction.*`, etc.) sont acquittés sans effet.
- **Idempotence** : chaque événement porte un `event_id` `evt_...` validé ; s'il a déjà été traité (`billing_webhook_events`), il est acquitté en 200 sans réapplication. L'enregistrement de l'événement et l'application de ses effets se font dans une même transaction SQLite (rollback si échec, Paddle peut réessayer) ; les identifiants de plus de 30 jours sont purgés.
- `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_PRICE_PRO` et `PADDLE_CLIENT_TOKEN` vont ensemble et doivent être valides (formats et cohérence de `PADDLE_ENVIRONMENT` vérifiés), sinon le serveur refuse de démarrer. Sans configuration Paddle, la facturation est désactivée : checkout, portail et webhook répondent 503 `BILLING_DISABLED`, tandis que le paywall et les limites restent appliqués. `PADDLE_PRICE_TEAM` est optionnelle : absente, l'offre Team n'est pas achetable en ligne mais reste reconnue si un abonnement Team est activé par webhook.
- À la suppression du compte, un abonnement payant est résilié immédiatement côté Paddle (`POST /subscriptions/{id}/cancel` avec `effective_from: "immediately"` ; un abonnement déjà annulé — 400 `subscription_is_canceled_action_invalid` — ou introuvable — 404 — est considéré comme résilié). En cas d'échec, aucune donnée n'est supprimée (`502 PAYMENT_UNAVAILABLE`).

## Côté interface
- Le checkout Paddle est un overlay chargé par Paddle.js (`https://cdn.paddle.com/paddle/v2/paddle.js`) uniquement au retour d'un paiement (`?_ptxn=txn_…`) : `Paddle.Environment.set("sandbox")` pour un jeton `test_…`, puis `Paddle.Initialize` avec `successUrl: <origine>/?billing=success`. Paddle.js ouvre automatiquement l'overlay de la transaction ; `_ptxn` est retiré de l'URL à la fermeture du checkout.
- Les URL de checkout (origine exacte, `_ptxn` unique) et de portail (hôtes Paddle) renvoyées par l'API sont revalidées côté navigateur avant redirection.
- La CSP de Caddy autorise Paddle.js (`script-src https://cdn.paddle.com`) ainsi que l'overlay et ses appels (`https://*.paddle.com` pour `connect-src`, `frame-src`, `img-src`, `font-src`).
