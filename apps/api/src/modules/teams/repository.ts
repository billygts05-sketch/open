import { randomUUID } from "node:crypto";
import type { Database } from "../../database/db.js";
import { getTeamForUser } from "../../common/access.js";

export interface Team {
  id: string;
  name: string;
  createdAt: string;
}

export interface TeamSummary extends Team {
  role: "admin" | "membre";
}

export interface TeamMember {
  userId: string;
  email: string;
  role: "admin" | "membre";
}

export interface TeamDetail extends Team {
  role: "admin" | "membre";
  members: TeamMember[];
}

export type AddTeamMemberResult =
  | { status: "created"; member: TeamMember }
  | { status: "not_found" }
  | { status: "conflict" };

export type UpdateTeamMemberResult =
  | { status: "updated"; member: TeamMember }
  | { status: "not_found" }
  | { status: "last_admin" };

export type RemoveTeamMemberResult =
  | { status: "removed" }
  | { status: "not_found" }
  | { status: "last_admin" };

export type CreateTeamResult =
  | { status: "created"; team: Team }
  | { status: "conflict" };

export function listTeamsForUser(db: Database, userId: string): TeamSummary[] {
  const rows = db
    .prepare(
      `SELECT t.id, t.name, t.created_at, m.role
       FROM teams t
       JOIN team_memberships m ON m.team_id = t.id
       WHERE m.user_id = ?
       ORDER BY t.name ASC`
    )
    .all(userId) as Array<{ id: string; name: string; created_at: string; role: string }>;

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    role: row.role as "admin" | "membre"
  }));
}

export function getTeamDetailForUser(db: Database, userId: string, teamId: string): TeamDetail | null {
  const teamRow = db
    .prepare(
      `SELECT t.id, t.name, t.created_at, m.role
       FROM teams t
       JOIN team_memberships m ON m.team_id = t.id
       WHERE t.id = ? AND m.user_id = ?`
    )
    .get(teamId, userId) as
      | { id: string; name: string; created_at: string; role: string }
      | undefined;

  if (!teamRow) {
    return null;
  }

  const memberRows = db
    .prepare(
      `SELECT u.id, u.email, m.role
       FROM users u
       JOIN team_memberships m ON m.user_id = u.id
       WHERE m.team_id = ?
       ORDER BY u.email ASC`
    )
    .all(teamId) as Array<{ id: string; email: string; role: string }>;

  return {
    id: teamRow.id,
    name: teamRow.name,
    createdAt: teamRow.created_at,
    role: teamRow.role as "admin" | "membre",
    members: memberRows.map((row) => ({
      userId: row.id,
      email: row.email,
      role: row.role as "admin" | "membre"
    }))
  };
}

export function isTeamNameTaken(db: Database, name: string): boolean {
  return db.prepare("SELECT 1 FROM teams WHERE name = ?").get(name) !== undefined;
}

export function countAdminTeams(db: Database, userId: string): number {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS total FROM team_memberships WHERE user_id = ? AND role = 'admin'"
    )
    .get(userId) as { total: number };

  return Number(row?.total ?? 0);
}

export function countTeamMembers(db: Database, teamId: string): number {
  const row = db
    .prepare("SELECT COUNT(*) AS total FROM team_memberships WHERE team_id = ?")
    .get(teamId) as { total: number };

  return Number(row?.total ?? 0);
}

export function createTeam(db: Database, userId: string, name: string): CreateTeamResult {
  const existing = db.prepare("SELECT 1 FROM teams WHERE name = ?").get(name);

  if (existing) {
    return { status: "conflict" };
  }

  const id = randomUUID();
  const now = new Date().toISOString();

  db.prepare("INSERT INTO teams (id, name, created_at) VALUES (?, ?, ?)").run(id, name, now);
  db.prepare(
    "INSERT INTO team_memberships (user_id, team_id, role) VALUES (?, ?, 'admin')"
  ).run(userId, id);

  return { status: "created", team: { id, name, createdAt: now } };
}

export function addTeamMember(db: Database, teamId: string, email: string): AddTeamMemberResult {
  const user = db
    .prepare("SELECT id FROM users WHERE email = ?")
    .get(email) as { id: string } | undefined;

  if (!user) {
    return { status: "not_found" };
  }

  const existing = db
    .prepare("SELECT 1 FROM team_memberships WHERE user_id = ? AND team_id = ?")
    .get(user.id, teamId);

  if (existing) {
    return { status: "conflict" };
  }

  db.prepare(
    "INSERT INTO team_memberships (user_id, team_id, role) VALUES (?, ?, 'membre')"
  ).run(user.id, teamId);

  return { status: "created", member: { userId: user.id, email, role: "membre" } };
}

function countAdmins(db: Database, teamId: string): number {
  const row = db
    .prepare("SELECT COUNT(*) AS total FROM team_memberships WHERE team_id = ? AND role = 'admin'")
    .get(teamId) as { total: number };

  return row.total;
}

function getMembership(
  db: Database,
  teamId: string,
  userId: string
): { email: string; role: "admin" | "membre" } | undefined {
  const row = db
    .prepare(
      `SELECT u.email, m.role
       FROM team_memberships m
       JOIN users u ON u.id = m.user_id
       WHERE m.team_id = ? AND m.user_id = ?`
    )
    .get(teamId, userId) as { email: string; role: "admin" | "membre" } | undefined;

  return row;
}

export function updateTeamMemberRole(
  db: Database,
  teamId: string,
  userId: string,
  role: "admin" | "membre"
): UpdateTeamMemberResult {
  const membership = getMembership(db, teamId, userId);

  if (!membership) {
    return { status: "not_found" };
  }

  if (membership.role === "admin" && role === "membre" && countAdmins(db, teamId) <= 1) {
    return { status: "last_admin" };
  }

  db.prepare("UPDATE team_memberships SET role = ? WHERE team_id = ? AND user_id = ?").run(
    role,
    teamId,
    userId
  );

  return {
    status: "updated",
    member: { userId, email: membership.email, role }
  };
}

export function removeTeamMember(
  db: Database,
  teamId: string,
  userId: string
): RemoveTeamMemberResult {
  const membership = getMembership(db, teamId, userId);

  if (!membership) {
    return { status: "not_found" };
  }

  if (membership.role === "admin" && countAdmins(db, teamId) <= 1) {
    return { status: "last_admin" };
  }

  db.prepare("DELETE FROM team_memberships WHERE team_id = ? AND user_id = ?").run(teamId, userId);

  return { status: "removed" };
}

export function listTeamMembers(db: Database, userId: string, teamId: string): TeamMember[] | null {
  if (getTeamForUser(db, userId, teamId) === null) {
    return null;
  }

  const rows = db
    .prepare(
      `SELECT u.id, u.email, m.role
       FROM users u
       JOIN team_memberships m ON m.user_id = u.id
       WHERE m.team_id = ?
       ORDER BY u.email ASC`
    )
    .all(teamId) as Array<{ id: string; email: string; role: string }>;

  return rows.map((row) => ({
    userId: row.id,
    email: row.email,
    role: row.role as "admin" | "membre"
  }));
}
