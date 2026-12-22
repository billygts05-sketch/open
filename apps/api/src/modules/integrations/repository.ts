import type { Database } from "../../database/db.js";
import type { IntegrationProvider } from "./types.js";

export interface StoredIntegration {
  provider: IntegrationProvider;
  config: Record<string, unknown>;
  secretCiphertext: string;
  createdAt: string;
  updatedAt: string;
}

interface IntegrationRow {
  provider: string;
  config_json: string;
  secret_ciphertext: string;
  created_at: string;
  updated_at: string;
}

function parseConfig(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);

    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Configuration illisible : traitée comme absente.
  }

  return null;
}

function mapRow(row: IntegrationRow): StoredIntegration | null {
  const config = parseConfig(row.config_json);

  if (!config) {
    return null;
  }

  return {
    provider: row.provider as IntegrationProvider,
    config,
    secretCiphertext: row.secret_ciphertext,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function listIntegrations(db: Database, userId: string): StoredIntegration[] {
  const rows = db
    .prepare(
      `SELECT provider, config_json, secret_ciphertext, created_at, updated_at
       FROM integrations
       WHERE user_id = ?
       ORDER BY provider ASC`
    )
    .all(userId) as unknown as IntegrationRow[];

  return rows.map(mapRow).filter((row): row is StoredIntegration => row !== null);
}

export function getIntegration(
  db: Database,
  userId: string,
  provider: IntegrationProvider
): StoredIntegration | null {
  const row = db
    .prepare(
      `SELECT provider, config_json, secret_ciphertext, created_at, updated_at
       FROM integrations
       WHERE user_id = ? AND provider = ?`
    )
    .get(userId, provider) as unknown as IntegrationRow | undefined;

  return row ? mapRow(row) : null;
}

export function upsertIntegration(
  db: Database,
  userId: string,
  provider: IntegrationProvider,
  config: Record<string, unknown>,
  secretCiphertext: string
): StoredIntegration {
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO integrations (user_id, provider, config_json, secret_ciphertext, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, provider) DO UPDATE SET
       config_json = excluded.config_json,
       secret_ciphertext = excluded.secret_ciphertext,
       updated_at = excluded.updated_at`
  ).run(userId, provider, JSON.stringify(config), secretCiphertext, now, now);

  const saved = getIntegration(db, userId, provider);

  if (!saved) {
    throw new Error("L'intégration enregistrée est introuvable.");
  }

  return saved;
}

export function deleteIntegration(
  db: Database,
  userId: string,
  provider: IntegrationProvider
): boolean {
  const result = db
    .prepare("DELETE FROM integrations WHERE user_id = ? AND provider = ?")
    .run(userId, provider);

  return Number(result.changes) > 0;
}
