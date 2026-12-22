import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { buildApp } from "../src/app.js";
import type { AppConfig } from "../src/config/env.js";
import { sessionFromResponse, TEST_PASSWORD, type TestSession } from "./helpers.js";

const tempDir = mkdtempSync(join(tmpdir(), "bugclear-teams-"));

const testConfig: AppConfig = {
  nodeEnv: "test",
  host: "127.0.0.1",
  port: 0,
  webOrigins: ["http://localhost:5173"],
  jwtSecret: "test-secret-0123456789abcdef0123456789abcdef",
  dbPath: join(tempDir, "test.db"),
  logLevel: "silent",
  trustProxy: false,
  pricing: { proCents: 900, teamCents: 2900 },
  email: null
};

const app = await buildApp(testConfig);

after(async () => {
  await app.close();
  rmSync(tempDir, { recursive: true, force: true });
});

async function register(email: string): Promise<TestSession> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/register",
    payload: { email, password: TEST_PASSWORD }
  });

  assert.equal(response.statusCode, 201);

  return sessionFromResponse(response);
}

function authHeaders(auth: TestSession): TestSession["headers"] {
  return auth.headers;
}

test("équipe et projets", async (t) => {
  const emailA = `a-${Date.now()}@example.com`;
  const emailB = `b-${Date.now()}@example.com`;
  const emailC = `c-${Date.now()}@example.com`;

  const sessionA = await register(emailA);
  const sessionB = await register(emailB);
  const sessionC = await register(emailC);

  const headersA = authHeaders(sessionA);
  const headersB = authHeaders(sessionB);
  const headersC = authHeaders(sessionC);

  await t.test("A crée une équipe et un projet", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/teams",
      headers: headersA,
      payload: { name: "Équipe Mobile" }
    });

    assert.equal(created.statusCode, 201);
    const team = (created.json() as { team: { id: string; name: string } }).team;
    assert.equal(team.name, "Équipe Mobile");

    const project = await app.inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: headersA,
      payload: { teamId: team.id, name: "Filtre bugué" }
    });

    assert.equal(project.statusCode, 201);

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/projects",
      headers: headersA
    });

    assert.equal(list.statusCode, 200);
    const listBody = list.json() as { projects: Array<{ name: string }> };
    assert.equal(listBody.projects.length, 1);

    const teamDetail = await app.inject({
      method: "GET",
      url: `/api/v1/teams/${team.id}`,
      headers: headersA
    });

    assert.equal(teamDetail.statusCode, 200);
  });

  await t.test("nom d'équipe en double ou vide refusé", async () => {
    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/teams",
      headers: headersA,
      payload: { name: "Équipe Mobile" }
    });

    assert.equal(duplicate.statusCode, 409);

    const blank = await app.inject({
      method: "POST",
      url: "/api/v1/teams",
      headers: headersA,
      payload: { name: "  " }
    });

    assert.equal(blank.statusCode, 400);
  });

  await t.test("A ajoute B comme membre", async () => {
    const teamList = await app.inject({
      method: "GET",
      url: "/api/v1/teams",
      headers: headersA
    });

    const teams = (teamList.json() as { teams: Array<{ id: string }> }).teams;
    const teamId = teams[0].id;

    const added = await app.inject({
      method: "POST",
      url: `/api/v1/teams/${teamId}/members`,
      headers: headersA,
      payload: { email: emailB }
    });

    assert.equal(added.statusCode, 201);
    const addedBody = added.json() as { member: { email: string; role: string } };
    assert.equal(addedBody.member.email, emailB);
    assert.equal(addedBody.member.role, "membre");
  });

  await t.test("B voit l'équipe et peut créer un projet", async () => {
    const teamList = await app.inject({
      method: "GET",
      url: "/api/v1/teams",
      headers: headersB
    });

    assert.equal(teamList.statusCode, 200);
    const teams = (teamList.json() as { teams: Array<{ id: string }> }).teams;
    assert.equal(teams.length, 1);

    const project = await app.inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: headersB,
      payload: { teamId: teams[0].id, name: "Projet de B" }
    });

    assert.equal(project.statusCode, 201);

    const members = await app.inject({
      method: "GET",
      url: `/api/v1/teams/${teams[0].id}/members`,
      headers: headersB
    });

    assert.equal(members.statusCode, 200);
  });

  await t.test("B (membre) ne peut pas ajouter de membre", async () => {
    const teamList = await app.inject({
      method: "GET",
      url: "/api/v1/teams",
      headers: headersB
    });

    const teams = (teamList.json() as { teams: Array<{ id: string }> }).teams;

    const added = await app.inject({
      method: "POST",
      url: `/api/v1/teams/${teams[0].id}/members`,
      headers: headersB,
      payload: { email: emailC }
    });

    assert.equal(added.statusCode, 403);
  });

  await t.test("C ne voit ni équipe ni projet", async () => {
    const teamList = await app.inject({
      method: "GET",
      url: "/api/v1/teams",
      headers: headersC
    });

    assert.equal(teamList.statusCode, 200);
    const teams = (teamList.json() as { teams: unknown[] }).teams;
    assert.equal(teams.length, 0);

    const projectList = await app.inject({
      method: "GET",
      url: "/api/v1/projects",
      headers: headersC
    });

    assert.equal(projectList.statusCode, 200);
    const projects = (projectList.json() as { projects: unknown[] }).projects;
    assert.equal(projects.length, 0);
  });

  const teamId = await getTeamId(sessionA);

  async function getMemberIdByEmail(auth: TestSession, email: string): Promise<string> {
    const response = await app.inject({
      method: "GET",
      url: `/api/v1/teams/${teamId}`,
      headers: authHeaders(auth)
    });

    assert.equal(response.statusCode, 200);
    const detail = (response.json() as { team: { members: Array<{ userId: string; email: string }> } })
      .team;
    const member = detail.members.find((candidate) => candidate.email === email);
    assert.ok(member, `membre ${email} introuvable`);
    return member.userId;
  }

  async function getTeamId(auth: TestSession): Promise<string> {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/teams",
      headers: authHeaders(auth)
    });

    assert.equal(response.statusCode, 200);
    const teams = (response.json() as { teams: Array<{ id: string }> }).teams;
    assert.ok(teams.length > 0, "aucune équipe pour cet utilisateur");
    return teams[0].id;
  }

  await t.test("un membre ne peut ni changer les rôles ni retirer un membre", async () => {
    const memberBId = await getMemberIdByEmail(sessionA, emailB);

    const patch = await app.inject({
      method: "PATCH",
      url: `/api/v1/teams/${teamId}/members/${memberBId}`,
      headers: headersB,
      payload: { role: "admin" }
    });
    assert.equal(patch.statusCode, 403);

    const removal = await app.inject({
      method: "DELETE",
      url: `/api/v1/teams/${teamId}/members/${memberBId}`,
      headers: headersB
    });
    assert.equal(removal.statusCode, 403);
  });

  await t.test("le dernier administrateur ne peut être rétrogradé ni retiré", async () => {
    const memberAId = await getMemberIdByEmail(sessionA, emailA);

    const demote = await app.inject({
      method: "PATCH",
      url: `/api/v1/teams/${teamId}/members/${memberAId}`,
      headers: headersA,
      payload: { role: "membre" }
    });
    assert.equal(demote.statusCode, 409);
    assert.equal((demote.json() as { error: { code: string } }).error.code, "LAST_ADMIN");

    const removal = await app.inject({
      method: "DELETE",
      url: `/api/v1/teams/${teamId}/members/${memberAId}`,
      headers: headersA
    });
    assert.equal(removal.statusCode, 409);
    assert.equal((removal.json() as { error: { code: string } }).error.code, "LAST_ADMIN");
  });

  await t.test("promotion, rétrogradation et retrait d'un administrateur", async () => {
    const memberAId = await getMemberIdByEmail(sessionA, emailA);
    const memberBId = await getMemberIdByEmail(sessionA, emailB);

    const promote = await app.inject({
      method: "PATCH",
      url: `/api/v1/teams/${teamId}/members/${memberBId}`,
      headers: headersA,
      payload: { role: "admin" }
    });
    assert.equal(promote.statusCode, 200);
    assert.equal((promote.json() as { member: { role: string } }).member.role, "admin");

    const demoteSelf = await app.inject({
      method: "PATCH",
      url: `/api/v1/teams/${teamId}/members/${memberAId}`,
      headers: headersA,
      payload: { role: "membre" }
    });
    assert.equal(demoteSelf.statusCode, 200);
    assert.equal((demoteSelf.json() as { member: { role: string } }).member.role, "membre");

    const demotedCannotManage = await app.inject({
      method: "PATCH",
      url: `/api/v1/teams/${teamId}/members/${memberBId}`,
      headers: headersA,
      payload: { role: "membre" }
    });
    assert.equal(demotedCannotManage.statusCode, 403);

    const soleAdminProtected = await app.inject({
      method: "DELETE",
      url: `/api/v1/teams/${teamId}/members/${memberBId}`,
      headers: headersB
    });
    assert.equal(soleAdminProtected.statusCode, 409);

    const repromote = await app.inject({
      method: "PATCH",
      url: `/api/v1/teams/${teamId}/members/${memberAId}`,
      headers: headersB,
      payload: { role: "admin" }
    });
    assert.equal(repromote.statusCode, 200);

    const removeAdmin = await app.inject({
      method: "DELETE",
      url: `/api/v1/teams/${teamId}/members/${memberAId}`,
      headers: headersB
    });
    assert.equal(removeAdmin.statusCode, 204);

    const formerAdminTeams = await app.inject({
      method: "GET",
      url: "/api/v1/teams",
      headers: headersA
    });
    assert.equal(formerAdminTeams.statusCode, 200);
    assert.equal((formerAdminTeams.json() as { teams: unknown[] }).teams.length, 0);

    const formerAdminDetail = await app.inject({
      method: "GET",
      url: `/api/v1/teams/${teamId}`,
      headers: headersA
    });
    assert.equal(formerAdminDetail.statusCode, 404);
  });

  await t.test("retrait d'un membre simple et validations", async () => {
    const addedC = await app.inject({
      method: "POST",
      url: `/api/v1/teams/${teamId}/members`,
      headers: headersB,
      payload: { email: emailC }
    });
    assert.equal(addedC.statusCode, 201);

    const memberCId = (addedC.json() as { member: { userId: string } }).member.userId;

    const memberCannotRemove = await app.inject({
      method: "DELETE",
      url: `/api/v1/teams/${teamId}/members/${memberCId}`,
      headers: headersC
    });
    assert.equal(memberCannotRemove.statusCode, 403);

    const invalidRole = await app.inject({
      method: "PATCH",
      url: `/api/v1/teams/${teamId}/members/${memberCId}`,
      headers: headersB,
      payload: { role: "proprietaire" }
    });
    assert.equal(invalidRole.statusCode, 400);

    const unknownMember = await app.inject({
      method: "PATCH",
      url: `/api/v1/teams/${teamId}/members/inconnu`,
      headers: headersB,
      payload: { role: "admin" }
    });
    assert.equal(unknownMember.statusCode, 404);

    const removal = await app.inject({
      method: "DELETE",
      url: `/api/v1/teams/${teamId}/members/${memberCId}`,
      headers: headersB
    });
    assert.equal(removal.statusCode, 204);

    const members = await app.inject({
      method: "GET",
      url: `/api/v1/teams/${teamId}/members`,
      headers: headersB
    });
    assert.equal(members.statusCode, 200);
    const memberList = (members.json() as { members: Array<{ email: string }> }).members;
    assert.equal(memberList.some((member) => member.email === emailC), false);

    const cTeams = await app.inject({
      method: "GET",
      url: "/api/v1/teams",
      headers: headersC
    });
    assert.equal((cTeams.json() as { teams: unknown[] }).teams.length, 0);

    const removalAgain = await app.inject({
      method: "DELETE",
      url: `/api/v1/teams/${teamId}/members/${memberCId}`,
      headers: headersB
    });
    assert.equal(removalAgain.statusCode, 404);

    const outsiderAfter = await app.inject({
      method: "DELETE",
      url: `/api/v1/teams/${teamId}/members/${memberCId}`,
      headers: headersC
    });
    assert.equal(outsiderAfter.statusCode, 404);
  });
});
