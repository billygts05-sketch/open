# pages

Pages et vues composées à partir des features (`src/features`).

- `routes.ts` : routeur par fragment d'URL (`readRoute`) — accueil (`#/`), pages publiques (`#/tarifs`, `#/mentions-legales`, `#/cgu`, `#/remboursement`, `#/confidentialite`, `#/cookies`), page 403 (`#/acces-refuse`), page 404 pour tout autre fragment ou chemin non racine.
- `PricingPage.tsx` : page publique « Tarifs » (offres, limites, FAQ).
- `LegalPages.tsx` : pages légales (Mentions légales, CGU/CGV, Politique de remboursement, Confidentialité, Cookies).
- `StatusPages.tsx` : pages d'erreur 403 (`ForbiddenPage`) et 404 (`NotFoundPage`) — carte commune, actions de connexion ou de retour, liens utiles.

Un chemin inconnu (`/exemple`) est couvert par la page statique `public/404.html`, servie avec le statut HTTP 404 par Caddy (ou détectée par le routeur React en développement).
