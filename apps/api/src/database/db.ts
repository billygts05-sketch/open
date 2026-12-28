import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Database = DatabaseSync;

function hasColumn(db: Database, table: string, column: string): boolean {
  const row = db
    .prepare("SELECT name FROM pragma_table_info(?) WHERE name = ?")
    .get(table, column) as { name: string } | undefined;

  return row !== undefined;
}

function migrate(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      severity TEXT NOT NULL,
      environment TEXT NOT NULL,
      version TEXT NOT NULL DEFAULT '',
      steps TEXT NOT NULL,
      expected TEXT NOT NULL,
      actual TEXT NOT NULL,
      evidence TEXT NOT NULL DEFAULT '',
      impact TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_reports_user_created
      ON reports(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS team_memberships (
      user_id TEXT NOT NULL,
      team_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'membre')),
      PRIMARY KEY (user_id, team_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_team_memberships_team
      ON team_memberships(team_id);

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_projects_team_created
      ON projects(team_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS integrations (
      user_id TEXT NOT NULL,
      provider TEXT NOT NULL CHECK (provider IN ('github', 'jira', 'linear', 'slack')),
      config_json TEXT NOT NULL,
      secret_ciphertext TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, provider),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user
      ON password_reset_tokens(user_id);
  `);

  // Migration douce : les bases existantes n'ont pas encore project_id.
  if (!hasColumn(db, "reports", "project_id")) {
    db.exec(
      "ALTER TABLE reports ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL"
    );
  }

  // Version de session : incrémentée à chaque réinitialisation de mot de passe
  // pour invalider immédiatement les sessions existantes.
  if (!hasColumn(db, "users", "token_version")) {
    db.exec("ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0");
  }

  // Identifiant immuable du compte Google associé (connexion sans mot de passe).
  if (!hasColumn(db, "users", "google_sub")) {
    db.exec("ALTER TABLE users ADD COLUMN google_sub TEXT");
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub
      ON users(google_sub) WHERE google_sub IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_reports_project_created
      ON reports(project_id, created_at DESC);
  `);

  migrateSubscriptions(db);
  migrateBillingEvents(db);
}

function subscriptionsTableSql(db: Database): string | undefined {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'subscriptions'")
    .get() as { sql: string } | undefined;

  return row?.sql;
}

/**
 * Met à niveau la table `subscriptions` :
 * - bases créées avant l'offre Team : `CHECK (plan IN ('free', 'pro'))` → `team` autorisé ;
 * - bases de l'ancien fournisseur (colonnes `stripe_*`) : renommage vers les colonnes
 *   génériques `billing_customer_id` / `billing_subscription_id`, données conservées.
 * SQLite ne permettant pas de modifier une contrainte CHECK ni de renommer une colonne
 * de façon portable, la table est reconstruite à l'identique en une transaction.
 */
function migrateSubscriptions(db: Database): void {
  const sql = subscriptionsTableSql(db);

  if (sql === undefined) {
    db.exec(`
      CREATE TABLE subscriptions (
        user_id TEXT PRIMARY KEY,
        plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'team')),
        billing_customer_id TEXT,
        billing_subscription_id TEXT,
        subscription_status TEXT,
        current_period_end TEXT,
        last_event_at INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    `);
  } else {
    const hasLegacyCustomer = hasColumn(db, "subscriptions", "stripe_customer_id");
    const hasLegacySubscription = hasColumn(db, "subscriptions", "stripe_subscription_id");
    const hasCustomer = hasColumn(db, "subscriptions", "billing_customer_id");
    const hasSubscription = hasColumn(db, "subscriptions", "billing_subscription_id");
    const needsRebuild =
      !sql.includes("'team'") ||
      !hasCustomer ||
      !hasSubscription ||
      hasLegacyCustomer ||
      hasLegacySubscription;

    if (needsRebuild) {
      const customerColumn = hasCustomer
        ? hasLegacyCustomer
          ? "COALESCE(billing_customer_id, stripe_customer_id)"
          : "billing_customer_id"
        : hasLegacyCustomer
          ? "stripe_customer_id"
          : "NULL";
      const subscriptionColumn = hasSubscription
        ? hasLegacySubscription
          ? "COALESCE(billing_subscription_id, stripe_subscription_id)"
          : "billing_subscription_id"
        : hasLegacySubscription
          ? "stripe_subscription_id"
          : "NULL";

      db.exec("PRAGMA foreign_keys = OFF;");

      try {
        db.exec(`
          BEGIN;
          CREATE TABLE subscriptions_new (
            user_id TEXT PRIMARY KEY,
            plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'team')),
            billing_customer_id TEXT,
            billing_subscription_id TEXT,
            subscription_status TEXT,
            current_period_end TEXT,
            last_event_at INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
          );
          INSERT INTO subscriptions_new (
            user_id, plan, billing_customer_id, billing_subscription_id,
            subscription_status, current_period_end, last_event_at, updated_at
          )
          SELECT
            user_id, plan, ${customerColumn}, ${subscriptionColumn},
            subscription_status, current_period_end, last_event_at, updated_at
          FROM subscriptions;
          DROP TABLE subscriptions;
          ALTER TABLE subscriptions_new RENAME TO subscriptions;
          COMMIT;
        `);
      } catch (error) {
        try {
          db.exec("ROLLBACK");
        } catch {
        }
        throw error;
      } finally {
        db.exec("PRAGMA foreign_keys = ON;");
      }
    }
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_customer
      ON subscriptions(billing_customer_id)
      WHERE billing_customer_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_subscriptions_billing_sub
      ON subscriptions(billing_subscription_id)
      WHERE billing_subscription_id IS NOT NULL;
  `);
}

/**
 * Table d'idempotence des webhooks de facturation. Les événements de l'ancien
 * fournisseur (`stripe_webhook_events`) sont recopiés puis l'ancienne table est supprimée.
 */
function migrateBillingEvents(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS billing_webhook_events (
      event_id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      processed_at TEXT NOT NULL
    );
  `);

  const legacy = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'stripe_webhook_events'")
    .get() as { name: string } | undefined;

  if (legacy) {
    db.exec(`
      INSERT OR IGNORE INTO billing_webhook_events (event_id, event_type, processed_at)
      SELECT event_id, event_type, processed_at FROM stripe_webhook_events;
      DROP TABLE stripe_webhook_events;
    `);
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_billing_webhook_events_processed
      ON billing_webhook_events(processed_at);
  `);
}

export function openDatabase(dbPath: string): Database {
  if (dbPath !== ":memory:") {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");

  if (dbPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }

  migrate(db);
  return db;
}
