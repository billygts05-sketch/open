import { randomUUID } from "node:crypto";
import type { Database } from "../../database/db.js";
import { getTeamForUser } from "../../common/access.js";

export interface Project {
  id: string;
  teamId: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectInput {
  teamId: string;
  name: string;
  description?: string;
}

export interface ProjectPatch {
  name?: string;
  description?: string;
}

type ProjectRow = {
  id: string;
  team_id: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
};

function mapProject(row: ProjectRow): Project {
  return {
    id: row.id,
    teamId: row.team_id,
    name: row.name,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function getProjectById(db: Database, id: string): Project | null {
  const row = db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as ProjectRow | undefined;

  return row ? mapProject(row) : null;
}

export function listProjects(db: Database, userId: string, teamId?: string): Project[] {
  if (teamId !== undefined) {
    // Sans accès à l'équipe, la liste reste vide (pas de fuite d'existence).
    if (getTeamForUser(db, userId, teamId) === null) {
      return [];
    }

    const rows = db
      .prepare("SELECT * FROM projects WHERE team_id = ? ORDER BY created_at DESC, id DESC")
      .all(teamId) as ProjectRow[];

    return rows.map(mapProject);
  }

  const rows = db
    .prepare(
      `SELECT p.* FROM projects p
       JOIN team_memberships m ON m.team_id = p.team_id
       WHERE m.user_id = ?
       ORDER BY p.created_at DESC, p.id DESC`
    )
    .all(userId) as ProjectRow[];

  return rows.map(mapProject);
}

export function createProject(db: Database, input: ProjectInput): Project {
  const id = randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO projects (id, team_id, name, description, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, input.teamId, input.name, input.description ?? "", now, now);

  return getProjectById(db, id) ?? {
    id,
    teamId: input.teamId,
    name: input.name,
    description: input.description ?? "",
    createdAt: now,
    updatedAt: now
  };
}

export function getProject(db: Database, id: string): Project | null {
  return getProjectById(db, id);
}

export function updateProject(db: Database, id: string, patch: ProjectPatch): Project | null {
  const current = getProjectById(db, id);

  if (!current) {
    return null;
  }

  const keys = (Object.keys(patch) as Array<keyof ProjectPatch>).filter(
    (key) => patch[key] !== undefined
  );

  if (keys.length === 0) {
    return current;
  }

  const assignments = keys.map((key) => `${key} = ?`).join(", ");
  const values = keys.map((key) => patch[key] as string);

  db.prepare(`UPDATE projects SET ${assignments} WHERE id = ?`).run(...values, id);

  return getProjectById(db, id);
}

export function deleteProject(db: Database, id: string): boolean {
  const result = db.prepare("DELETE FROM projects WHERE id = ?").run(id);

  return Number(result.changes) > 0;
}
