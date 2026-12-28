import type { FetchLike } from "../../common/http.js";
import type { Report } from "../reports/repository.js";

export const INTEGRATION_PROVIDERS = ["github", "jira", "linear", "slack"] as const;

export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];

export interface ExportResult {
  provider: IntegrationProvider;
  summary: string;
  url?: string;
  externalId?: string;
}

export interface ExportContext {
  report: Report;
  config: Record<string, unknown>;
  secret: Record<string, unknown>;
  fetchImpl: FetchLike;
}

export interface IntegrationProviderModule {
  provider: IntegrationProvider;
  bodySchema: Record<string, unknown>;
  prepare(input: Record<string, unknown>): {
    config: Record<string, unknown>;
    secret: Record<string, unknown>;
  };
  send(context: ExportContext): Promise<ExportResult>;
}

export class IntegrationInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IntegrationInputError";
  }
}

export class IntegrationConfigError extends Error {
  constructor() {
    super("Configuration d'intégration invalide.");
    this.name = "IntegrationConfigError";
  }
}

export function requireInputString(input: Record<string, unknown>, key: string): string {
  const value = input[key];

  if (typeof value !== "string") {
    throw new IntegrationInputError("Requête invalide.");
  }

  return value.trim();
}

export function requireStoredString(source: Record<string, unknown>, key: string): string {
  const value = source[key];

  if (typeof value !== "string" || value.length === 0) {
    throw new IntegrationConfigError();
  }

  return value;
}
