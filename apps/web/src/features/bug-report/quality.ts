import type { BugReportData, QualityResult } from "./types";

function countSteps(value: string): number {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean).length;
}

export function computeQuality(data: BugReportData): QualityResult {
  const checks = [
    {
      label: "titre précis",
      ok: data.title.trim().length >= 8
    },
    {
      label: "environnement",
      ok: data.environment.trim().length >= 4
    },
    {
      label: "étapes de reproduction",
      ok: countSteps(data.steps) >= 2
    },
    {
      label: "comportement attendu",
      ok: data.expected.trim().length >= 10
    },
    {
      label: "comportement observé",
      ok: data.actual.trim().length >= 10
    },
    {
      label: "preuve ou log",
      ok: data.evidence.trim().length >= 4
    },
    {
      label: "impact",
      ok: data.impact.trim().length >= 4
    }
  ];

  const passed = checks.filter((check) => check.ok).length;
  const missing = checks.filter((check) => !check.ok).map((check) => check.label);
  const score = Math.round((passed / checks.length) * 100);

  let hint: string;
  if (score === 100) {
    hint = "Rapport complet : le ticket est prêt à être partagé.";
  } else if (score >= 60) {
    hint = "Presque complet. À préciser : " + missing.join(", ") + ".";
  } else {
    hint = "Rapport incomplet. À préciser : " + missing.join(", ") + ".";
  }

  return {
    score,
    hint,
    missing
  };
}
