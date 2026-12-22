import { randomUUID } from "node:crypto";
import type { Database } from "../../database/db.js";

export type Severity = "Bloquante" | "Majeure" | "Mineure" | "Cosmétique";

export interface ReportInput {
  title: string;
  severity: Severity;
  environment: string;
  version: string;
  steps: string;
  expected: string;
  actual: string;
  evidence: string;
  impact: string;
  projectId: string | null;
}

export interface Report extends ReportInput {
  id: string;
  userId: string;
  createdAt: string;
  updatedAt: string;
}

export type ReportPatch = Partial<Omit<ReportInput, "projectId">>;

interface ReportRow {
  id: string;
  user_id: string;
  title: string;
  severity: Severity;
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

const COLUMN_MAP: Record<keyof ReportPatch, string> = {
  title: "title",
  severity: "severity",
  environment: "environment",
  version: "version",
  steps: "steps",
  expected: "expected",
  actual: "actual",
  evidence: "evidence",
  impact: "impact"
};

function mapReport(row: ReportRow): Report {
  return {
    id: row.id,
    userId: row.user_id,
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
  };
}

export function countOwnedReports(db: Database, userId: string): number {
  const row = db
    .prepare("SELECT COUNT(*) AS count FROM reports WHERE user_id = ?")
    .get(userId) as { count: number } | undefined;

  return Number(row?.count ?? 0);
}

export function createReport(db: Database, userId: string, input: ReportInput): Report {
  const id = randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO reports (
      id, user_id, title, severity, environment, version, steps,
      expected, actual, evidence, impact, project_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    userId,
    input.title,
    input.severity,
    input.environment,
    input.version,
    input.steps,
    input.expected,
    input.actual,
    input.evidence,
    input.impact,
    input.projectId,
    now,
    now
  );

  const report = getReport(db, userId, id);
  if (!report) {
    throw new Error("Le rapport créé est introuvable.");
  }
  return report;
}

export function listReports(
  db: Database,
  userId: string,
  limit: number,
  offset: number,
  projectId?: string | null
): { reports: Report[]; total: number } {
  if (projectId) {
    // L'accès au projet est vérifié par l'appelant avant cette requête.
    const projectRows = db
      .prepare(
        `SELECT * FROM reports
         WHERE project_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT ? OFFSET ?`
      )
      .all(projectId, limit, offset) as unknown as ReportRow[];

    const projectCount = db
      .prepare("SELECT COUNT(*) AS count FROM reports WHERE project_id = ?")
      .get(projectId) as { count: number } | undefined;

    return {
      reports: projectRows.map(mapReport),
      total: Number(projectCount?.count ?? 0)
    };
  }

  const rows = db
    .prepare(
      `SELECT * FROM reports
       WHERE user_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT ? OFFSET ?`
    )
    .all(userId, limit, offset) as unknown as ReportRow[];

  const countRow = db
    .prepare("SELECT COUNT(*) AS count FROM reports WHERE user_id = ?")
    .get(userId) as { count: number } | undefined;

  return {
    reports: rows.map(mapReport),
    total: Number(countRow?.count ?? 0)
  };
}

export function getReport(db: Database, userId: string, id: string): Report | null {
  const row = db
    .prepare("SELECT * FROM reports WHERE id = ? AND user_id = ?")
    .get(id, userId) as unknown as ReportRow | undefined;

  return row ? mapReport(row) : null;
}

export function getReportForViewer(db: Database, userId: string, id: string): Report | null {
  const row = db
    .prepare(
      `SELECT r.* FROM reports r
       LEFT JOIN projects p ON p.id = r.project_id
       LEFT JOIN team_memberships m ON m.team_id = p.team_id AND m.user_id = ?
       WHERE r.id = ? AND (r.user_id = ? OR m.team_id IS NOT NULL)`
    )
    .get(userId, id, userId) as unknown as ReportRow | undefined;

  return row ? mapReport(row) : null;
}

export function updateReport(
  db: Database,
  userId: string,
  id: string,
  patch: ReportPatch
): Report | null {
  const keys = (Object.keys(patch) as Array<keyof ReportPatch>).filter(
    (key) =>
      Object.prototype.hasOwnProperty.call(COLUMN_MAP, key) && patch[key] !== undefined
  );

  if (keys.length === 0) {
    return getReport(db, userId, id);
  }

  const assignments = keys.map((key) => `${COLUMN_MAP[key]} = ?`).join(", ");
  const values = keys.map((key) => patch[key] as string);
  const now = new Date().toISOString();

  const result = db
    .prepare(
      `UPDATE reports
       SET ${assignments}, updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .run(...values, now, id, userId);

  if (Number(result.changes) === 0) {
    return null;
  }

  return getReport(db, userId, id);
}

export function deleteReport(db: Database, userId: string, id: string): boolean {
  const result = db
    .prepare("DELETE FROM reports WHERE id = ? AND user_id = ?")
    .run(id, userId);

  return Number(result.changes) > 0;
}
