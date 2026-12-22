# Module: reports

Cœur métier : rapports de bugs.

## Responsabilités
- CRUD des rapports.
- Validation des données métier.
- Calcul/stockage des métadonnées (qualité, statut, source).
- Pièces jointes/logs (références).

## Règles
- Isolation par propriétaire ; lecture partagée aux membres de l'équipe du projet (écriture réservée au propriétaire).
- Limite de rapports possédés par offre (20 en Free, 500 en Pro, illimité en Team) : `403 PLAN_LIMIT_REACHED` au-delà.