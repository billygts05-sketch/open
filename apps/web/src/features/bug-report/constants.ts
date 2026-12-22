import type { BugReportData, ReportField, Severity, TemplateDefinition, TemplateKey } from "./types";

export const SEVERITIES: Severity[] = ["Bloquante", "Majeure", "Mineure", "Cosmétique"];

export const EMPTY_REPORT: BugReportData = {
  title: "",
  severity: "Majeure",
  environment: "",
  version: "",
  steps: "",
  expected: "",
  actual: "",
  evidence: "",
  impact: ""
};

export const REQUIRED_FIELDS: ReportField[] = [
  "title",
  "environment",
  "steps",
  "expected",
  "actual"
];

export const TEMPLATE_TEXT_FIELDS: Array<Exclude<keyof TemplateDefinition, "prefix">> = [
  "environment",
  "version",
  "steps",
  "expected",
  "actual",
  "evidence",
  "impact"
];

export const CUSTOM_TEMPLATE_KEY: TemplateKey = "custom";
