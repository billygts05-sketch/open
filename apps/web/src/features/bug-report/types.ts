export type Severity = "Bloquante" | "Majeure" | "Mineure" | "Cosmétique";

export interface BugReportData {
  title: string;
  severity: Severity;
  environment: string;
  version: string;
  steps: string;
  expected: string;
  actual: string;
  evidence: string;
  impact: string;
}

export type TemplateKey = "custom" | "ui" | "api" | "perf";

export interface TemplateDefinition {
  prefix: string;
  environment: string;
  version: string;
  steps: string;
  expected: string;
  actual: string;
  evidence: string;
  impact: string;
}

export interface QualityResult {
  score: number;
  hint: string;
  missing: string[];
}

export interface StatusMessage {
  message: string;
  isError: boolean;
}

export type ReportField = keyof BugReportData;
