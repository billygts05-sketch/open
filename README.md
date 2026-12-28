# BugClear

BugClear est un outil qui aide les équipes produit/ingénierie à transformer des signalements flous en rapports de bugs clairs, exploitables et prêts à être envoyés dans les outils de suivi.

## Objectif

- Réduire les allers-retours causés par des tickets incomplets.
- Standardiser la qualité des rapports de bug.
- Gagner du temps du signalement jusqu'à la prise en charge.

## Fonctionnalités de base (MVP)

- Formulaire guidé de rapport de bug (contexte, repro, attendu/observé, preuves, impact).
- Modèles rapides (UI, API, performance).
- Génération d'un ticket Markdown prêt à partager.
- Score de qualité du rapport.
- Brouillon sauvegardé localement (sans compte).
- Compte optionnel pour enregistrer ses rapports en ligne, les recharger ou les supprimer.
- Équipes et projets : rattacher un rapport à un projet d'équipe ; les membres le lisent, seul le propriétaire le modifie ou le supprime.
- Mot de passe oublié par email (optionnel, activé quand un fournisseur Resend ou Brevo est configuré) et sessions invalidées après réinitialisation.
- Connexion avec Google (optionnelle, activée quand `GOOGLE_CLIENT_ID` et `GOOGLE_CLIENT_SECRET` sont configurés) et bouton « Afficher / Masquer » sur les champs de mot de passe.
- Données personnelles : export JSON du compte et suppression définitive (mot de passe ou confirmation explicite pour un compte Google, abonnement payant résilié au préalable).
- Pages publiques : tarifs, mentions légales, CGU/CGV, confidentialité, cookies.
- Pages d'erreur dédiées : 403 (accès refusé) et 404 (page introuvable), y compris pour les chemins inconnus (statut HTTP 404).

## Offres et fonctionnalités rentables

- **Free** : générateur, 20 rapports, 1 équipe (3 membres), sans export vers les intégrations.
- **Pro** (9 € HT/mois par compte, forfait) : 500 rapports, 1 équipe (5 membres), export vers GitHub / Jira / Linear / Slack.
- **Team** (29 € HT/mois par compte, forfait) : rapports et équipes illimités, 25 membres par équipe, export.
- Paiement et gestion de l'abonnement via Paddle Billing (Paddle agit comme revendeur officiel / Merchant of Record : encaissement, factures et TVA) : checkout par overlay Paddle.js et portail client (optionnels : sans configuration Paddle, la facturation en ligne est désactivée mais le paywall et les limites restent appliqués). Les prix affichés se règlent avec `PRICE_PRO_MONTHLY` / `PRICE_TEAM_MONTHLY`.
- Évolution : templates personnalisés par équipe, analytics qualité, SSO, permissions fines, audit.

## Démarrage rapide

Prérequis : Node.js compatible (`^20.19.0 || >=22.12.0`). Un seul terminal par application.

### 1. API (`apps/api`)

```bash
cd apps/api
npm install
cp .env.example .env
# Renseigner JWT_SECRET dans .env (64 caractères hex recommandés) :
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
npm run dev      # http://127.0.0.1:4000
```

### 2. Web (`apps/web`)

```bash
cd apps/web
npm install
npm run dev      # http://localhost:5173
```

Puis ouvrir `http://localhost:5173`. Le générateur fonctionne sans compte ; « Espace personnel » permet de créer un compte, d'enregistrer ses rapports en ligne et de gérer ses équipes et projets.

Vérifications : `npm run build` dans chaque application, `npm test` dans `apps/api`.

Déploiement : images Docker de production et reverse proxy même origine dans `infra/docker/` (`docker compose up -d --build` après avoir créé `infra/docker/.env` à partir de `.env.example`). Guide complet (HTTPS, configuration Paddle et webhook, sauvegardes, checklist) : `infra/docker/README.md`.

Le stockage de développement et de production mono-instance utilise SQLite intégré à Node.js (`apps/api/data/bugclear.db` en local, volume persistant en production, ignoré par Git) en attendant PostgreSQL géré. Voir `apps/api/README.md` et `docs/memoire.md`.

Contrat d'API (routes, payloads, erreurs, limites) : `docs/api/README.md`. Identité légale, emails et prix se configurent par variables d'environnement (voir `apps/web/.env.example`, `apps/api/.env.example`, `infra/docker/.env.example`) ; les pages légales sont des modèles à faire valider avant publication.

Le dossier `projet-ingenieur/` contient le prototype initial et reste conservé comme référence.

## Structure du projet

```text
.
├── apps/
│   ├── web/                 # Application frontend (interface utilisateur)
│   └── api/                 # Backend API (métier, données, intégrations)
├── packages/
│   └── shared/              # Code partagé (types, validation, constantes)
├── docs/                    # Documentation produit, architecture, API
├── infra/                   # Déploiement : Docker, reverse proxy Caddy, CI
├── scripts/                 # Scripts utilitaires (dev, maintenance, seed)
├── .github/
│   └── workflows/           # CI (Node 24)
├── .env.example             # Variables d'environnement (modèle)
└── README.md
```

## Principes de structure

- **Séparation claire** : frontend (`apps/web`), backend (`apps/api`), partagé (`packages/shared`).
- **Par domaine/fonctionnalité** : chaque module a son dossier (auth, reports, billing, etc.).
- **Évolutif** : structure prête pour ajouter du code progressivement sans mélanger les responsabilités.
- **Documenté** : chaque dossier important contient un README décrivant son rôle.
