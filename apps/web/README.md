# apps/web — Frontend

Interface utilisateur de BugClear (formulaire, aperçu du ticket, qualité du rapport, exports).

## Rôle
- Collecter les informations du bug via un formulaire guidé.
- Afficher un aperçu Markdown du ticket.
- Calculer/afficher le score de qualité.
- Gérer les interactions utilisateur (templates, copie, brouillons, export).

## Structure
- `public/` : fichiers statiques publics (icônes, manifest, assets statiques).
- `src/pages/` : pages/vues (ex. accueil, rapport, paramètres).
- `src/components/` : composants UI réutilisables (boutons, champs, cartes).
- `src/features/` : fonctionnalités métier côté UI (par domaine).
- `src/services/` : clients API / appels réseau.
- `src/hooks/` : hooks/comportements réutilisables.
- `src/styles/` : styles globaux/thèmes.
- `src/utils/` : utilitaires UI.
- `src/types/` : types spécifiques frontend.

## Convention
- Mettre la logique métier UI dans `features/`, pas dans les composants génériques.
- Les appels HTTP passent par `services/`.

## Démarrage

Prérequis : Node.js compatible Vite 8 (`^20.19.0 || >=22.12.0`).

```bash
cd apps/web
npm install
npm run dev      # http://localhost:5173
npm run build    # vérification TypeScript + build production dans dist/
npm run preview  # prévisualiser le build
```

## État actuel
- Stack : React 19 + TypeScript 7 + Vite 8.
- Formulaire guidé de rapport de bug.
- Modèles Interface / API / Performance.
- Aperçu Markdown et copie.
- Score de qualité et champs manquants.
- Sauvegarde locale du brouillon.
- Compte optionnel, rapports en ligne, équipes et projets avec rapports partagés en lecture.
- Intégrations GitHub/Jira/Linear/Slack : configuration libre, export des rapports personnels réservé aux offres Pro et Team.
- Offres Free/Pro/Team : panneau « Offre » (badge Free/Pro/Team, catalogue chargé depuis l'API avec prix, limites et boutons « Passer à Pro » / « Passer à Team » si disponibles via Paddle Checkout, « Gérer mon abonnement » via le portail client Paddle), verrouillage de l'export en Free (« Exporter · Pro » désactivé et explication), limites Free/Pro/Team rappelées dans le panneau.
- Page publique « Tarifs » (`#/tarifs`) : trois offres avec prix formatés en euros, limites réelles, FAQ, mention si le paiement en ligne n'est pas configuré ; boutons d'achat désactivés tant que le serveur n'a pas activé Paddle. Paddle y est présenté comme revendeur officiel (Merchant of Record), responsable du paiement, des factures et de la TVA.
- Pages légales (`#/mentions-legales`, `#/cgu`, `#/remboursement`, `#/confidentialite`, `#/cookies`) : identité de l'éditeur et de l'hébergeur lue dans les variables `VITE_LEGAL_*` (repli « Non communiqué » en production, « À compléter » en développement), liens dans le pied de page. La politique de remboursement couvre le droit de rétractation de 14 jours, la résiliation et le traitement des demandes par Paddle.
- Pages d'erreur : 404 React (`#/inconnu`, vue « Page introuvable ») et 403 React (`#/acces-refuse`, vue « Accès refusé » avec action « Se connecter » ou retour à l'espace personnel selon la session), titres et `meta robots` `noindex, nofollow` dédiés ; chemin inconnu (`/exemple`) → page statique `public/404.html` servie en HTTP 404 par Caddy. L'API conserve ses réponses JSON 403/404.
- Mot de passe oublié : lien affiché dans le panneau de connexion uniquement si `GET /api/v1/auth/options` renvoie `passwordResetEnabled: true` ; formulaire d'envoi, puis formulaire de nouveau mot de passe ouvert par un lien `/?reset=<jeton>` (jeton retiré de l'URL après succès ou fermeture du panneau).
- Connexion Google : bouton « Continuer avec Google » affiché uniquement si `GET /api/v1/auth/options` renvoie `googleEnabled: true` (lien vers `/api/v1/auth/google/start`). Un champ mot de passe dispose d'un bouton « Afficher / Masquer » sur les formulaires de connexion, nouveau mot de passe et suppression de compte.
- Panneau « Données personnelles et compte » : export JSON téléchargeable (sans secret) et suppression définitive du compte avec mot de passe et confirmation (ou saisie de `SUPPRIMER` pour un compte créé via Google).
- Partage et référencement : balises Open Graph/Twitter/theme-color et image `/og-image.png` dans `index.html`, `robots.txt` (interface publique indexable, `/api/` exclu).
- Dépendances auditées : `npm audit` ne remonte aucune vulnérabilité.

## Connexion à l'API
- `src/services/api/client.ts` centralise tous les appels HTTP vers `apps/api`.
- URL de l'API : par défaut même origine (`/api/...`) pour que le cookie de session `SameSite=Strict` soit envoyé ; le serveur de développement Vite proxifie `/api` vers `http://127.0.0.1:4000` (`vite.config.ts`). En production, servir le frontend et l'API derrière la même origine (reverse proxy) ; `VITE_API_URL` (voir `.env.example`) reste disponible pour une API servie sur une autre origine de même site.
- Aucun secret dans le frontend : une variable `VITE_*` est toujours visible dans le navigateur.
- **Session** : le jeton JWT reste dans un cookie `httpOnly` (invisible de JavaScript, `SameSite=Strict`, `Secure` en production), jamais dans `sessionStorage`/`localStorage`. Un cookie `bugclear_csrf` lisible par l'interface est renvoyé en en-tête `X-CSRF-Token` sur les requêtes `POST`/`PUT`/`PATCH`/`DELETE` ; toutes les requêtes utilisent `credentials: "include"`. La déconnexion appelle `POST /api/v1/auth/logout` puis nettoie l'état local.
- Espace personnel (optionnel) : inscription, connexion (email ou Google si configuré), déconnexion, mot de passe oublié et réinitialisation. Le panneau de connexion s'ouvre automatiquement à l'ouverture du site si aucune session valide n'est trouvée (et après expiration de session) ; il peut être masqué ou fermé. Un lien de réinitialisation `/?reset=<jeton 64 hexadécimal>` ouvre directement le formulaire « Nouveau mot de passe » ; le paramètre est retiré de l'URL après succès, fermeture du panneau ou s'il est invalide. Le retour Google (`/?auth=google-success|google-cancelled|google-error|google-conflict|google-unavailable`) est nettoyé de l'URL et affiché comme message.
- Panneau « Données personnelles et compte » (`src/features/account/AccountDataPanel.tsx`) : bouton « Exporter mes données (JSON) » (téléchargement d'un blob généré depuis `GET /api/v1/auth/account/export`), formulaire de suppression « Supprimer définitivement mon compte » (mot de passe actuel ou saisie de `SUPPRIMER` pour un compte Google + case de confirmation, messages d'erreur de l'API : 403 mot de passe incorrect, 409 abonnement actif, 502 paiement indisponible) ; en cas de session expirée (401), le panneau de connexion se rouvre.
- Pages publiques par routage `hash` (`src/pages/routes.ts`) : `#/tarifs`, `#/mentions-legales`, `#/cgu`, `#/remboursement`, `#/confidentialite`, `#/cookies`. Sur ces pages, le panneau de connexion reste masqué (sauf lien de réinitialisation) ; le bouton « Espace personnel » de l'en-tête ramène au générateur et ouvre le panneau. Pied de page : liens Tarifs, pages légales et Contact (`mailto:` si `VITE_LEGAL_CONTACT_EMAIL` est renseigné, sinon lien vers les mentions légales). `readRoute` (`src/pages/routes.ts`) gère aussi la page 403 (`#/acces-refuse`) et renvoie une vue 404 pour tout autre fragment ou chemin non racine ; le titre du document et `meta robots` suivent la route (erreurs en `noindex, nofollow`, indexation rétablie sur l'accueil et les pages publiques).
- Bouton « Enregistrer en ligne » : envoie le rapport à l'API (compte requis), dans l'espace personnel ou dans un projet d'équipe (« Enregistrer dans »).
- Panneau « Offre » (`src/features/account/BillingPanel.tsx`, `src/features/account/paddle.ts`) : badge Free/Pro/Team, catalogue des offres chargé via `GET /api/v1/billing/plans` (prix formatés « 9 € / mois, par compte », limites, badge « Offre actuelle », jeton client Paddle.js public `clientToken`), boutons « Passer à Pro » / « Passer à Team » affichés seulement pour une offre achetable lorsque la facturation est activée (redirection vers `<origine>/?_ptxn=txn_…` uniquement après validation stricte : origine exacte de l'application, `_ptxn` unique au format `txn_…`, aucun autre paramètre), bouton « Gérer mon abonnement » (portail client Paddle, hôtes `customer-portal.paddle.com` ou `sandbox-customer-portal.paddle.com` en HTTPS uniquement), lien vers la page Tarifs, actualisation de l'offre ; mention si la facturation en ligne est désactivée sur le serveur. Les montants affichés proviennent de `PRICE_PRO_MONTHLY` / `PRICE_TEAM_MONTHLY` côté API : ils doivent correspondre aux prix réels configurés dans Paddle.
- Panneau « Rapports enregistrés » : filtre « Mes rapports » / « Projet · nom », chargement dans le formulaire, suppression (bouton Supprimer visible uniquement pour ses propres rapports ; les rapports des collègues portent le badge « Partagé · lecture seule »). En Free, le sélecteur « Exporter vers » et le bouton « Exporter · Pro » sont désactivés avec un message renvoyant vers la section Offre ; en Pro et Team, « Exporter » envoie le rapport à l'outil choisi et affiche le lien externe.
- Panneau « Équipes et projets » : équipes de l'utilisateur, création d'équipe, membres et rôles, ajout d'un membre par email (administrateur), changement de rôle et retrait d'un membre par un administrateur avec confirmation (« Quitter » pour partir soi-même), contrôles désactivés pour le dernier administrateur, projets de l'équipe et création de projet.
- Panneau « Intégrations » (`src/features/account/IntegrationsPanel.tsx`) : configurer, modifier ou supprimer GitHub, Jira, Linear et Slack ; les champs secrets sont masqués et jamais réaffichés après enregistrement ; mention si le serveur désactive les intégrations.
- Export des rapports personnels : sélecteur « Exporter vers » (intégrations configurées) et bouton d'export verrouillés hors offres Pro/Team (le serveur applique de toute façon le paywall).
- Retour de Paddle : au chargement avec `?_ptxn=txn_…`, Paddle.js est chargé à la demande depuis `https://cdn.paddle.com/paddle/v2/paddle.js`, l'environnement sandbox est sélectionné pour un jeton `test_…`, puis `Paddle.Initialize` (overlay, thème clair, locale `fr`, `successUrl: <origine>/?billing=success`) laisse Paddle ouvrir le checkout de la transaction. `_ptxn` est retiré de l'URL par `history.replaceState` à la fermeture du checkout (ou en cas d'erreur/lien invalide), ce qui affiche un message de statut fixe ; le panneau de connexion n'est pas ouvert automatiquement pendant un paiement. Le retour `?billing=success` est nettoyé de l'URL et traduit en message de statut fixe, avec actualisation de l'offre.
- Au chargement, la session est vérifiée via `GET /api/v1/auth/me` (un 401 signifie « non connecté ») et l'offre via `GET /api/v1/billing/me` ; une session expirée est effacée proprement.

## Sécurité
- React échappe le contenu par défaut ; aucun `dangerouslySetInnerHTML`.
- Validation des champs obligatoires côté interface, doublée côté API (schémas stricts).
- Stockage local encapsulé et tolérant aux erreurs (mode privé, stockage indisponible) ; le brouillon local ne contient aucune donnée de session.
- Messages d'erreur API tronqués et affichés comme texte uniquement.
- Requêtes `fetch` avec `credentials: "include"` et en-tête `X-CSRF-Token` sur les méthodes non sûres (protection CSRF double-submit), délai maximal de 10 secondes.
- Aucun jeton de session accessible en JavaScript ; aucune donnée utilisateur interprétée comme du HTML.
- Les secrets restent côté `apps/api`.
- Jeton de réinitialisation : lu depuis `?reset=` uniquement s'il respecte le format `^[0-9a-f]{64}$`, jamais journalisé ni stocké ; retiré de l'URL par `history.replaceState` après succès ou fermeture.
- Export des données : téléchargement d'un `Blob` JSON généré à partir de la réponse authentifiée de l'API (jamais de lien non authentifié), URL d'objet révoquée après le clic.
- Variables `VITE_LEGAL_*` : publiques par nature (intégrées au build), affichées comme texte React échappé ; une URL de médiateur n'est transformée en lien que si elle commence par `https://`, l'email de contact seulement s'il respecte un format d'adresse valide.

## Informations légales
Les pages Mentions légales, CGU/CGV, Confidentialité et Cookies sont des **modèles** à faire valider par un juriste avant publication. L'identité de l'éditeur et de l'hébergeur provient de variables de build publiques (voir `.env.example`) :

| Variable | Usage |
| --- | --- |
| `VITE_LEGAL_PUBLISHER_NAME`, `_FORM`, `_CAPITAL`, `_ADDRESS`, `VITE_LEGAL_REGISTRATION`, `VITE_LEGAL_VAT`, `VITE_LEGAL_DIRECTOR` | Identité et immatriculation de l'éditeur |
| `VITE_LEGAL_CONTACT_EMAIL` | Email de contact (lien `mailto:` dans les pages et le pied de page) |
| `VITE_LEGAL_HOST_NAME`, `VITE_LEGAL_HOST_ADDRESS`, `VITE_LEGAL_HOST_PHONE` | Hébergeur |
| `VITE_LEGAL_MEDIATOR`, `VITE_LEGAL_MEDIATOR_URL` | Médiateur de la consommation (le lien n'est créé que pour une URL `https://`) |

Une variable vide affiche « Non communiqué » en production (et « À compléter » / « À compléter si applicable » en développement local). En Docker, ces variables sont transmises comme build args (`infra/docker/web.Dockerfile`, `docker-compose.yml`, `infra/docker/.env.example`) : reconstruire l'image web après modification.

## Déploiement
- Le build de production (`npm run build` → `dist/`) est servi par Caddy via l'image `infra/docker/web.Dockerfile` ; le même conteneur relaie `/api/*` et `/health` vers l'API (même origine, reverse proxy décrit dans `infra/docker/README.md`).
- En production, `VITE_API_URL` reste vide (même origine) : la CSP générée par Caddy autorise `connect-src 'self'` ; pour une API sur une autre origine, adapter aussi cette directive dans `infra/docker/Caddyfile`. Aucun secret ne doit être placé dans une variable `VITE_*`.
- Caddy ajoute les en-têtes de sécurité des documents et ressources statiques : CSP stricte (`default-src 'self'`, scripts depuis l'origine et `https://cdn.paddle.com` uniquement, `'unsafe-inline'` limité aux attributs `style` de la barre de qualité, `style-src`/`frame-src`/`connect-src`/`img-src`/`font-src` limités à `https://*.paddle.com` pour l'overlay de paiement), HSTS, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` (sans blocage de `payment`, nécessaire à certains moyens de paiement Paddle) ; cache long et immuable pour `/assets/*` (fichiers versionnés), `no-cache` pour `index.html`.
- Les pages publiques utilisent le fragment d'URL (`#/tarifs`, `#/mentions-legales`, …) : aucune règle de réécriture serveur n'est nécessaire et le comportement est identique en développement (`vite`) et derrière Caddy. Un chemin inconnu (`/exemple`) n'est pas redirigé vers l'application : Caddy sert `public/404.html` avec le statut HTTP 404 et les en-têtes de sécurité ; en développement Vite, le routeur React affiche la vue 404.
- `public/robots.txt` autorise l'indexation de l'interface publique et exclut `/api/`. `index.html` déclare Open Graph, Twitter Card, `theme-color` et l'image `/og-image.png` (1200×630, à remplacer si l'identité visuelle évolue). Pour un partage optimal, `og:image` doit être une URL absolue : adapter les balises dans `index.html` avec le domaine définitif si nécessaire.

## Suite
Évolutions prévues : SSO d'entreprise, analytics, audit logs (voir `docs/memoire.md`).
