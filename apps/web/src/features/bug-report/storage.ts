import { SEVERITIES } from "./constants";
import type { BugReportData, Severity } from "./types";

const KEY = "bugclear.draft.v1";
const VERSION = 1;

function getStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toStringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isSeverity(value: unknown): value is Severity {
  return typeof value === "string" && SEVERITIES.includes(value as Severity);
}

function normalizeDraft(value: unknown): BugReportData | null {
  if (!isRecord(value)) {
    return null;
  }

  return {
    title: toStringValue(value.title),
    severity: isSeverity(value.severity) ? value.severity : "Majeure",
    environment: toStringValue(value.environment),
    version: toStringValue(value.version),
    steps: toStringValue(value.steps),
    expected: toStringValue(value.expected),
    actual: toStringValue(value.actual),
    evidence: toStringValue(value.evidence),
    impact: toStringValue(value.impact)
  };
}

export function saveDraft(data: BugReportData): boolean {
  const storage = getStorage();
  if (!storage) {
    return false;
  }

  try {
    storage.setItem(
      KEY,
      JSON.stringify({
        version: VERSION,
        savedAt: new Date().toISOString(),
        data
      })
    );
    return true;
  } catch {
    return false;
  }
}

export function loadDraft(): BugReportData | null {
  const storage = getStorage();
  if (!storage) {
    return null;
  }

  try {
    const raw = storage.getItem(KEY);
    if (!raw) {
      return null;
    }

    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== VERSION) {
      return null;
    }

    return normalizeDraft(parsed.data);
  } catch {
    return null;
  }
}

export function clearDraft(): void {
  const storage = getStorage();
  if (!storage) {
    return;
  }

  try {
    storage.removeItem(KEY);
  } catch {
    // Storage unavailable; nothing to clear.
  }
}
