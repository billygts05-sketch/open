# Projet : BugClear

## Contexte (point de vue ingénieur logiciel)

En tant qu'ingénieur logiciel, plusieurs problèmes reviennent au quotidien et font perdre du temps à l'équipe.

## Problèmes courants identifiés

### 1. Rapports de bugs incomplets (problème prioritaire)
- **Symptôme** : tickets vagues (« ça marche pas »), sans étapes de reproduction, sans contexte.
- **Impact** : allers-retours entre QA/dev/support, résolution plus lente, bugs non reproductibles.
- **Coût** : perte de temps, frustration, baisse de qualité.

### 2. Comptes rendus de réunion peu actionnables
- **Symptôme** : décisions et actions non tracées clairement.
- **Impact** : tâches oubliées, confusion sur les responsabilités.
- **Coût** : retard de livraison.

### 3. Documentation technique dispersée
- **Symptôme** : infos dans Slack, tickets, tête des gens.
- **Impact** : onboarding lent, dépendance à quelques personnes.
- **Coût** : risque opérationnel.

### 4. Tâches manuelles répétitives
- **Symptôme** : checks, rapports d'état, relances faits à la main.
- **Impact** : erreurs humaines, temps perdu.
- **Coût** : capacité d'ingénierie gaspillée.

## Solution mise en place (MVP)

**BugClear** : un outil web simple qui guide la rédaction d'un rapport de bug structuré et génère un ticket prêt à partager (Markdown).

### Pourquoi cette solution
- Répond à un problème fréquent et universel.
- Adoption facile (pas besoin d'installation lourde).
- Valeur immédiate : moins d'allers-retours, tickets exploitables.

### Fonctionnalités MVP
- Formulaire guidé (titre, environnement, étapes, attendu/observé, preuves, sévérité).
- Génération automatique d'un rapport Markdown propre.
- Copie en un clic.
- Modèles rapides (UI, API, performance).
- Sauvegarde locale dans le navigateur (brouillon).

## Modèle économique (comment ça peut rapporter)

### Offre Freemium
- **Gratuit** : générateur de rapport, modèles de base, export Markdown/copie.
- **Pro (9 €/mois/utilisateur)** : modèles personnalisés, export vers Jira/Linear/GitHub, historique, champs obligatoires.
- **Équipe (29 €/mois/utilisateur)** : espace partagé, templates d'équipe, analytics (bugs incomplets, temps de clarification), SSO.

### Canaux d'acquisition
- Publication en outil gratuit en ligne (SEO : "bug report template", "modèle rapport de bug").
- Extension navigateur / intégration Slack.
- Contenu blog sur les bonnes pratiques de bug reporting.

### Indicateurs de succès
- Nombre de rapports générés/semaine.
- Taux de conversion gratuit -> Pro.
- Réduction du temps moyen de qualification d'un bug (retour clients).

## Étapes suivantes
1. Ajouter l'export direct vers GitHub Issues/Jira.
2. Ajouter un score de qualité du rapport.
3. Proposer une version équipe avec comptes et modèles partagés.
