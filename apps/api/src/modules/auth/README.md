# Module: auth

Authentification et gestion des sessions/utilisateurs.

## Responsabilités
- Inscription / connexion / déconnexion.
- Session JWT (7 jours) dans un cookie `httpOnly` (`SameSite=Strict`, `Path=/`, `Secure` en production), jamais renvoyée dans le corps JSON.
- Cookie CSRF non-`httpOnly` + en-tête `X-CSRF-Token` exigé sur les méthodes non sûres (voir `src/common/auth.ts`).
- Protection des routes (preHandler `authenticate`).
- OAuth (plus tard, selon besoins).
