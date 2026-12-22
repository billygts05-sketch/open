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
  /** Schema JSON strict du corps de PUT /api/v1/integrations/:provider. */
  bodySchema: Record<string, unknown>;
  /** Valide/normalise l'entrée et sépare la configuration publique du secret. */
  prepare(input: Record<string, unknown>): {
    config: Record<string, unknown>;
    secret: Record<string, unknown>;
  };
  send(context: ExportContext): Promise<ExportResult>;
}

/** Erreur de saisie côté client (message sûr à renvoyer en 400). */
export class IntegrationInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IntegrationInputError";
  }
}

/** Configuration stockée incohérente : il faut reconfigurer l'intégration. */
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
