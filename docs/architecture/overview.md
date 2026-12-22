# Architecture (vue d'ensemble)

## Composants
- **Web (`apps/web`)** : interface utilisateur.
- **API (`apps/api`)** : logique métier, auth, persistance, intégrations.
- **Shared (`packages/shared`)** : types/validation/constantes communs.

## Flux principal (MVP cible)
1. L'utilisateur remplit un rapport dans le web.
2. Le web valide localement (shared validation).
3. L'API reçoit et valide à nouveau.
4. Le rapport est stocké en DB.
5. Export vers outil externe (GitHub/Jira/Linear) ou copie Markdown.

## Principes
- Séparation des responsabilités par domaine.
- Validation partagée.
- Intégrations isolées par connecteur.