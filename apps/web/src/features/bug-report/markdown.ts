import type { BugReportData } from "./types";

export function normalizeSteps(value: string): string {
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
      return index + 1 + ". " + content;
    })
    .join("\n");
}

function valueOr(value: string, fallback: string): string {
  const text = value.trim();
  return text || fallback;
}

export function buildMarkdown(data: BugReportData): string {
  const createdAt = new Date().toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });

  return [
    "## " + valueOr(data.title, "[Titre du bug]"),
    "",
    "- Sévérité : " + valueOr(data.severity, "Majeure"),
    "- Environnement : " + valueOr(data.environment, "[À compléter]"),
    "- Version / build : " + valueOr(data.version, "Non précisé"),
    "- Signalé le : " + createdAt,
    "",
    "### Étapes de reproduction",
    normalizeSteps(data.steps),
    "",
    "### Comportement attendu",
    valueOr(data.expected, "[À compléter]"),
    "",
    "### Comportement observé",
    valueOr(data.actual, "[À compléter]"),
    "",
    "### Preuves et logs",
    valueOr(data.evidence, "[À ajouter]"),
    "",
    "### Impact",
    valueOr(data.impact, "[À préciser]"),
    "",
    "### Notes",
    "- Rapport structuré avec BugClear."
  ].join("\n");
}
