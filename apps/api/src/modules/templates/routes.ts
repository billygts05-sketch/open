import type { FastifyInstance } from "fastify";

const TEMPLATES = {
  ui: {
    prefix: "[UI] ",
    environment: "Navigateur / système / page",
    version: "",
    steps:
      "Ouvrir la page concernée\nEffectuer l'action\nObserver le comportement de l'interface",
    expected: "L'interface devrait afficher ou effectuer l'action attendue.",
    actual: "L'interface affiche un état incorrect ou ne réagit pas.",
    evidence: "Capture d'écran ou enregistrement",
    impact: "Parcours ou utilisateurs concernés"
  },
  api: {
    prefix: "[API] ",
    environment: "Environnement, client, endpoint",
    version: "",
    steps: "Envoyer une requête vers l'endpoint\nUtiliser le payload concerné\nObserver la réponse",
    expected: "L'API devrait retourner le statut et le payload attendus.",
    actual: "L'API retourne une erreur ou un payload inattendu.",
    evidence: "Requête cURL, identifiant de trace ou logs",
    impact: "Service ou fonctionnalité impactée"
  },
  perf: {
    prefix: "[Perf] ",
    environment: "Appareil, réseau, page ou action",
    version: "",
    steps:
      "Ouvrir la page ou lancer l'action\nRépéter l'opération\nMesurer le temps de réponse",
    expected: "Le temps de réponse devrait rester sous le seuil défini.",
    actual: "Le temps observé dépasse le seuil attendu.",
    evidence: "Profil de performance, capture réseau ou métriques",
    impact: "Volume d'utilisateurs ou parcours impactés"
  }
} as const;

export function registerTemplateRoutes(app: FastifyInstance): void {
  app.get("/api/v1/templates", async () => ({ templates: TEMPLATES }));
}
