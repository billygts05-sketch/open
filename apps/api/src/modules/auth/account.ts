import type { Database } from "../../database/db.js";
import { getSubscription } from "../billing/repository.js";

interface ExportReportRow {
  id: string;
  title: string;
  severity: string;
  environment: string;
  version: string;
  steps: string;
  expected: string;
  actual: string;
  evidence: string;
  impact: string;
  project_id: string | null;
  created_at: string;
  updated_at: string;
}

interface ExportTeamRow {
  id: string;
  name: string;
  created_at: string;
  role: string;
}

interface ExportProjectRow {
  id: string;
  team_id: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
}

interface ExportIntegrationRow {
  provider: string;
  created_at: string;
  updated_at: string;
}

export interface AccountExport {
  exportedAt: string;
  user: { id: string; email: string; createdAt: string };
  reports: Array<{
    id: string;
    title: string;
    severity: string;
    environment: string;
    version: string;
    steps: string;
    expected: string;
    actual: string;
    evidence: string;
    impact: string;
    projectId: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
  teams: Array<{ id: string; name: string; role: string; createdAt: string }>;
  projects: Array<{
    id: string;
    teamId: string;
    name: string;
    description: string;
    createdAt: string;
    updatedAt: string;
  }>;
  integrations: Array<{ provider: string; createdAt: string; updatedAt: string }>;
  subscription: {
    plan: string;
    status: string | null;
    currentPeriodEnd: string | null;
    updatedAt: string;
  } | null;
}

/**
 * Export des données personnelles (droit d'accès et à la portabilité, RGPD).
 * N'inclut jamais de secret : ni secrets d'intégration (même chiffrés), ni identifiants Paddle.
 */
export function buildAccountExport(db: Database, userId: string): AccountExport | null {
  const user = db
    .prepare("SELECT id, email, created_at FROM users WHERE id = ?")
    .get(userId) as { id: string; email: string; created_at: string } | undefined;

  if (!user) {
    return null;
  }

  const reports = db
    .prepare(
      `SELECT id, title, severity, environment, version, steps, expected, actual,
              evidence, impact, project_id, created_at, updated_at
       FROM reports
       WHERE user_id = ?
       ORDER BY created_at ASC, id ASC`
    )
    .all(userId) as unknown as ExportReportRow[];

  const teams = db
    .prepare(
      `SELECT t.id, t.name, t.created_at, m.role
       FROM teams t
       JOIN team_memberships m ON m.team_id = t.id
       WHERE m.user_id = ?
       ORDER BY t.name ASC`
    )
    .all(userId) as unknown as ExportTeamRow[];

  const projects = db
    .prepare(
      `SELECT DISTINCT p.id, p.team_id, p.name, p.description, p.created_at, p.updated_at
       FROM projects p
       JOIN team_memberships m ON m.team_id = p.team_id
       WHERE m.user_id = ?
       ORDER BY p.created_at ASC, p.id ASC`
    )
    .all(userId) as unknown as ExportProjectRow[];

  const integrations = db
    .prepare(
      `SELECT provider, created_at, updated_at
       FROM integrations
       WHERE user_id = ?
       ORDER BY provider ASC`
    )
    .all(userId) as unknown as ExportIntegrationRow[];

  const subscription = getSubscription(db, userId);

  return {
    exportedAt: new Date().toISOString(),
    user: { id: user.id, email: user.email, createdAt: user.created_at },
    reports: reports.map((row) => ({
      id: row.id,
      title: row.title,
      severity: row.severity,
      environment: row.environment,
      version: row.version,
      steps: row.steps,
      expected: row.expected,
      actual: row.actual,
      evidence: row.evidence,
      impact: row.impact,
      projectId: row.project_id ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    })),
    teams: teams.map((row) => ({
      id: row.id,
      name: row.name,
      role: row.role,
      createdAt: row.created_at
    })),
    projects: projects.map((row) => ({
      id: row.id,
      teamId: row.team_id,
      name: row.name,
      description: row.description,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    })),
    integrations: integrations.map((row) => ({
      provider: row.provider,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    })),
    subscription: subscription
      ? {
          plan: subscription.plan,
          status: subscription.subscriptionStatus,
          currentPeriodEnd: subscription.currentPeriodEnd,
          updatedAt: subscription.updatedAt
        }
      : null
  };
}

/**
 * Supprime définitivement un compte et ses données (RGPD) :
 * - pour chaque équipe dont l'utilisateur est administrateur : promotion d'un autre
 *   membre au rôle d'administrateur, ou suppression de l'équipe s'il est le dernier membre ;
 * - suppression de l'utilisateur : rapports, appartenances, intégrations, abonnement et
 *   jetons de réinitialisation sont supprimés en cascade (clés étrangères).
 */
export function deleteAccountData(db: Database, userId: string): boolean {
  db.exec("BEGIN IMMEDIATE");

  try {
    const user = db.prepare("SELECT id FROM users WHERE id = ?").get(userId);

    if (!user) {
      db.exec("COMMIT");
      return false;
    }

    const adminTeams = db
      .prepare("SELECT team_id FROM team_memberships WHERE user_id = ? AND role = 'admin'")
      .all(userId) as Array<{ team_id: string }>;

    for (const { team_id: teamId } of adminTeams) {
      const replacement = db
        .prepare(
          `SELECT user_id FROM team_memberships
           WHERE team_id = ? AND user_id != ?
           ORDER BY user_id ASC
           LIMIT 1`
        )
        .get(teamId, userId) as { user_id: string } | undefined;

      if (replacement) {
        db.prepare(
          "UPDATE team_memberships SET role = 'admin' WHERE team_id = ? AND user_id = ?"
        ).run(teamId, replacement.user_id);
      } else {
        db.prepare("DELETE FROM teams WHERE id = ?").run(teamId);
      }
    }

    db.prepare("DELETE FROM users WHERE id = ?").run(userId);
    db.exec("COMMIT");
    return true;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
