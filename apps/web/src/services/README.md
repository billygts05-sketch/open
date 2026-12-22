# services

Couche d'accès aux API (HTTP).

## Rôle
- Centraliser les appels vers `apps/api`.
- Gérer la sérialisation/desérialisation des requêtes.
- Exposer des fonctions simples aux features (ex. `reportsApi.create(...)`).