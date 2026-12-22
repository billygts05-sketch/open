import type { Database } from "../database/db.js";
import type { Project } from "../modules/projects/repository.js";
import type { Team } from "../modules/teams/repository.js";

export function getTeamForUser(db: Database, userId: string, teamId: string): Team | null {
  const row = db
    .prepare(
      `SELECT t.id, t.name, t.created_at
       FROM teams t
       JOIN team_memberships m ON m.team_id = t.id
       WHERE t.id = ? AND m.user_id = ?`
    )
    .get(teamId, userId) as { id: string; name: string; created_at: string } | undefined;

  return row
    ? { id: row.id, name: row.name, createdAt: row.created_at }
    : null;
}

export function getProjectForUser(db: Database, userId: string, projectId: string): Project | null {
  const row = db
    .prepare(
      `SELECT p.id, p.team_id, p.name, p.description, p.created_at, p.updated_at
       FROM projects p
       JOIN team_memberships m ON m.team_id = p.team_id
       WHERE p.id = ? AND m.user_id = ?`
    )
    .get(projectId, userId) as
      | { id: string; team_id: string; name: string; description: string; created_at: string; updated_at: string }
      | undefined;

  if (!row) {
    return null;
  }

  return {
    id: row.id,
    teamId: row.team_id,
    name: row.name,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

