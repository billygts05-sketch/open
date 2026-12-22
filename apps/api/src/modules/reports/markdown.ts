import type { Report } from "./repository.js";

function valueOr(value: string, fallback: string): string {
  const text = value.trim();
  return text || fallback;
}

function normalizeSteps(value: string): string {
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return "- À compléter";
  }

  return lines
    .map((line, index) => {
      const content = line.replace(/^(\d+[.)]|[-*])\s+/, "").trim();
      return `${index + 1}. ${content}`;
    })
    .join("\n");
}

/**
 * Même structure Markdown que l'aperçu du web, générée côté serveur pour les
 * exports externes (le contenu ne vient jamais de HTML).
 */
export function buildReportMarkdown(report: Report): string {
  return [
    `## ${valueOr(report.title, "[Titre du bug]")}`,
    "",
    `- Sévérité : ${valueOr(report.severity, "Majeure")}`,
    `- Environnement : ${valueOr(report.environment, "[À compléter]")}`,
    `- Version / build : ${valueOr(report.version, "Non précisé")}`,
    `- Signalé le : ${report.createdAt}`,
    "",
    "### Étapes de reproduction",
    normalizeSteps(report.steps),
    "",
    "### Comportement attendu",
    valueOr(report.expected, "[À compléter]"),
    "",
    "### Comportement observé",
    valueOr(report.actual, "[À compléter]"),
    "",
    "### Preuves et logs",
    valueOr(report.evidence, "[À ajouter]"),
    "",
    "### Impact",
    valueOr(report.impact, "[À préciser]"),
    "",
    "### Notes",
    "- Rapport structuré avec BugClear."
  ].join("\n");
}

export function buildReportTitle(report: Report): string {
  return `[${report.severity}] ${report.title}`;
}
