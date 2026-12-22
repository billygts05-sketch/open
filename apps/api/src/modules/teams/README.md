# Module: teams

Gestion des équipes et des membres.

## Responsabilités
- Espaces d'équipe.
- Ajout de membres par email.
- Rôles `admin` / `membre`.

## Règles
- L'auteur d'une équipe devient administrateur.
- Seul un administrateur peut ajouter, retirer ou changer le rôle d'un membre.
- Une équipe doit toujours conserver au moins un administrateur : rétrograder ou retirer le dernier administrateur renvoie `409 LAST_ADMIN`.
- Un administrateur peut se retirer lui-même (quitter l'équipe) si un autre administrateur reste présent.
- Un utilisateur voit uniquement les équipes dont il est membre.
- Limites par offre à la création d'une équipe (équipes administrées : 1 en Free et Pro, illimité en Team) et à l'ajout d'un membre (total de l'équipe : 3 en Free, 5 en Pro, 25 en Team selon l'offre de l'administrateur) ; dépassement refusé en `403 PLAN_LIMIT_REACHED`.
- Le retrait d'un membre ne supprime ni ses rapports ni les projets de l'équipe ; il perd l'accès aux projets et rapports partagés de l'équipe.
