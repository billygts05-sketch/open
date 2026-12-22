import type { Plan, PlanLimits } from "../../services/api/client";

/** Formate un prix mensuel en centimes d'euro au format français (« 9 € », « 9,90 € »). */
export function formatPlanPrice(priceCents: number): string {
  const euros = priceCents / 100;
  const amount = Number.isInteger(euros) ? String(euros) : euros.toFixed(2).replace(".", ",");

  return `${amount} €`;
}

export const PLAN_DESCRIPTIONS: Record<Plan, string> = {
  free: "Pour découvrir BugClear et rédiger des rapports de bugs clairs.",
  pro: "Pour les utilisateurs réguliers qui exportent vers leur outil de suivi.",
  team: "Pour les équipes qui centralisent leurs rapports sans limite."
};

/** Points clés d'une offre, dérivés des limites réelles renvoyées par l'API. */
export function planHighlights(plan: Plan, limits: PlanLimits): string[] {
  if (plan === "free") {
    return [
      `${limits.reports ?? 0} rapports enregistrés`,
      `${limits.teams ?? 0} équipe administrée, ${limits.teamMembers ?? 0} membres par équipe`,
      "Générateur, modèles, aperçu, score de qualité et copie Markdown",
      "Brouillon local dans le navigateur"
    ];
  }

  if (plan === "pro") {
    return [
      "Export direct vers GitHub, Jira, Linear et Slack",
      `Jusqu'à ${limits.reports ?? 0} rapports enregistrés`,
      `${limits.teams ?? 0} équipe administrée, ${limits.teamMembers ?? 0} membres par équipe`,
      "Tout ce que comprend l'offre Free"
    ];
  }

  return [
    "Export direct vers GitHub, Jira, Linear et Slack",
    "Rapports et équipes sans limite",
    `Jusqu'à ${limits.teamMembers ?? 0} membres par équipe`,
    "Tout ce que comprend l'offre Pro"
  ];
}

export function planButtonLabel(plan: Plan): string {
  if (plan === "pro") {
    return "Choisir Pro";
  }

  if (plan === "team") {
    return "Choisir Team";
  }

  return "Commencer gratuitement";
}
