import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { buildApp } from "../src/app.js";
import type { AppConfig } from "../src/config/env.js";
import { sessionFromResponse, type TestSession } from "./helpers.js";

const tempDir = mkdtempSync(join(tmpdir(), "bugclear-reports-projects-"));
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

const PASSWORD = "correct-horse-battery";

async function register(email: string): Promise<{ headers: TestSession["headers"]; id: string }> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/register",
    payload: { email, password: PASSWORD }
  });

  assert.equal(response.statusCode, 201);
  const body = response.json() as { user: { id: string } };
  return { headers: sessionFromResponse(response).headers, id: body.user.id };
}

function authHeaders(user: { headers: TestSession["headers"] }): TestSession["headers"] {
  return user.headers;
}

function reportPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: "Le bouton Paiement ne répond pas sur mobile",
    severity: "Majeure",
    environment: "iOS 17, Safari, production",
    version: "v2.4.1",
    steps: "Ouvrir le panier\nAjouter un article\nTaper sur Payer",
    expected: "Le paiement démarre.",
    actual: "Aucune action.",
    evidence: "Capture vidéo",
    impact: "Checkout bloqué",
    ...overrides
  };
}

test("rapports rattachés à un projet d'équipe", async (t) => {
  const stamp = Date.now();
  const emailA = `owner-${stamp}@example.com`;
  const emailB = `member-${stamp}@example.com`;
  const emailC = `outsider-${stamp}@example.com`;

  const userA = await register(emailA);
  const userB = await register(emailB);
  const userC = await register(emailC);

  let teamId = "";
  let projectId = "";
  let projectReportId = "";
  let personalReportId = "";
  let memberReportId = "";

  await t.test("A crée une équipe, un projet et ajoute B", async () => {
    const team = await app.inject({
      method: "POST",
      url: "/api/v1/teams",
      headers: authHeaders(userA),
      payload: { name: `Équipe produits ${stamp}` }
    });
    assert.equal(team.statusCode, 201);
    teamId = (team.json() as { team: { id: string } }).team.id;

    const project = await app.inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: authHeaders(userA),
      payload: { teamId, name: "Application mobile" }
    });
    assert.equal(project.statusCode, 201);
    projectId = (project.json() as { project: { id: string } }).project.id;

    const added = await app.inject({
      method: "POST",
      url: `/api/v1/teams/${teamId}/members`,
      headers: authHeaders(userA),
      payload: { email: emailB }
    });
    assert.equal(added.statusCode, 201);
  });

  await t.test("A crée un rapport rattaché au projet et un rapport personnel", async () => {
    const projectReport = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: authHeaders(userA),
      payload: reportPayload({ projectId })
    });
    assert.equal(projectReport.statusCode, 201);
    const projectBody = projectReport.json() as { report: { id: string; projectId: string | null } };
    projectReportId = projectBody.report.id;
    assert.equal(projectBody.report.projectId, projectId);

    const personalReport = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: authHeaders(userA),
      payload: reportPayload({ title: "Rapport personnel de A" })
    });
    assert.equal(personalReport.statusCode, 201);
    const personalBody = personalReport.json() as { report: { id: string; projectId: string | null } };
    personalReportId = personalBody.report.id;
    assert.equal(personalBody.report.projectId, null);
  });

  await t.test("liste personnelle et liste de projet sont distinctes", async () => {
    const personalList = await app.inject({
      method: "GET",
      url: "/api/v1/reports",
      headers: authHeaders(userA)
    });
    assert.equal(personalList.statusCode, 200);
    const personalBody = personalList.json() as { reports: Array<{ id: string }>; total: number };
    assert.equal(personalBody.total, 2);
    assert.deepEqual(
      new Set(personalBody.reports.map((report) => report.id)),
      new Set([projectReportId, personalReportId])
    );

    const projectList = await app.inject({
      method: "GET",
      url: `/api/v1/reports?projectId=${projectId}`,
      headers: authHeaders(userA)
    });
    assert.equal(projectList.statusCode, 200);
    const projectBody = projectList.json() as { reports: Array<{ id: string }>; total: number };
    assert.equal(projectBody.total, 1);
    assert.equal(projectBody.reports[0]?.id, projectReportId);
  });

  await t.test("B (membre) lit le rapport partagé mais pas le rapport personnel de A", async () => {
    const shared = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${projectReportId}`,
      headers: authHeaders(userB)
    });
    assert.equal(shared.statusCode, 200);

    const projectList = await app.inject({
      method: "GET",
      url: `/api/v1/reports?projectId=${projectId}`,
      headers: authHeaders(userB)
    });
    assert.equal(projectList.statusCode, 200);
    assert.equal((projectList.json() as { total: number }).total, 1);

    // La liste personnelle de B ne contient pas les rapports de A.
    const ownList = await app.inject({
      method: "GET",
      url: "/api/v1/reports",
      headers: authHeaders(userB)
    });
    assert.equal(ownList.statusCode, 200);
    assert.equal((ownList.json() as { total: number }).total, 0);

    const personal = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${personalReportId}`,
      headers: authHeaders(userB)
    });
    assert.equal(personal.statusCode, 404);
  });

  await t.test("B ne peut ni modifier ni supprimer le rapport de A", async () => {
    const patch = await app.inject({
      method: "PATCH",
      url: `/api/v1/reports/${projectReportId}`,
      headers: authHeaders(userB),
      payload: { title: "Titre détourné" }
    });
    assert.equal(patch.statusCode, 403);

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/reports/${projectReportId}`,
      headers: authHeaders(userB)
    });
    assert.equal(deleted.statusCode, 403);

    const check = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${projectReportId}`,
      headers: authHeaders(userA)
    });
    assert.equal(check.statusCode, 200);
    assert.equal(
      (check.json() as { report: { title: string } }).report.title,
      "Le bouton Paiement ne répond pas sur mobile"
    );
  });

  await t.test("B crée son propre rapport dans le projet, A le voit sans pouvoir le modifier", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: authHeaders(userB),
      payload: reportPayload({ title: "Rapport de B", projectId })
    });
    assert.equal(created.statusCode, 201);
    memberReportId = (created.json() as { report: { id: string } }).report.id;

    const projectList = await app.inject({
      method: "GET",
      url: `/api/v1/reports?projectId=${projectId}`,
      headers: authHeaders(userA)
    });
    assert.equal(projectList.statusCode, 200);
    const body = projectList.json() as { reports: Array<{ id: string }>; total: number };
    assert.equal(body.total, 2);
    assert.ok(body.reports.some((report) => report.id === memberReportId));

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/reports/${memberReportId}`,
      headers: authHeaders(userA)
    });
    assert.equal(deleted.statusCode, 403);
  });

  await t.test("C (hors équipe) n'accède ni au projet ni aux rapports partagés", async () => {
    const projectList = await app.inject({
      method: "GET",
      url: `/api/v1/reports?projectId=${projectId}`,
      headers: authHeaders(userC)
    });
    assert.equal(projectList.statusCode, 404);

    const attach = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: authHeaders(userC),
      payload: reportPayload({ projectId })
    });
    assert.equal(attach.statusCode, 404);

    const direct = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${projectReportId}`,
      headers: authHeaders(userC)
    });
    assert.equal(direct.statusCode, 404);

    const patch = await app.inject({
      method: "PATCH",
      url: `/api/v1/reports/${projectReportId}`,
      headers: authHeaders(userC),
      payload: { title: "Titre" }
    });
    assert.equal(patch.statusCode, 404);
  });

  await t.test("validation : projet inexistant ou projectId invalide refusés", async () => {
    const missing = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: authHeaders(userA),
      payload: reportPayload({ projectId: "projet-inexistant" })
    });
    assert.equal(missing.statusCode, 404);

    const empty = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: authHeaders(userA),
      payload: reportPayload({ projectId: "" })
    });
    assert.equal(empty.statusCode, 400);

    // Le rattachement à un projet n'est pas modifiable via PATCH.
    const forbidden = await app.inject({
      method: "PATCH",
      url: `/api/v1/reports/${projectReportId}`,
      headers: authHeaders(userA),
      payload: { projectId: null }
    });
    assert.equal(forbidden.statusCode, 400);
  });

  await t.test("le propriétaire peut modifier et supprimer son rapport partagé", async () => {
    const patch = await app.inject({
      method: "PATCH",
      url: `/api/v1/reports/${projectReportId}`,
      headers: authHeaders(userA),
      payload: { title: "Titre mis à jour" }
    });
    assert.equal(patch.statusCode, 200);
    assert.equal(
      (patch.json() as { report: { title: string } }).report.title,
      "Titre mis à jour"
    );

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/reports/${projectReportId}`,
      headers: authHeaders(userA)
    });
    assert.equal(deleted.statusCode, 204);

    const afterDelete = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${projectReportId}`,
      headers: authHeaders(userB)
    });
    assert.equal(afterDelete.statusCode, 404);
  });

  await t.test("supprimer le projet détache le rapport sans le supprimer", async () => {
    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/projects/${projectId}`,
      headers: authHeaders(userA)
    });
    assert.equal(deleted.statusCode, 204);

    // Le rapport de B existe toujours, détaché du projet, et redevient privé.
    const owned = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${memberReportId}`,
      headers: authHeaders(userB)
    });
    assert.equal(owned.statusCode, 200);
    assert.equal((owned.json() as { report: { projectId: string | null } }).report.projectId, null);

    const byOther = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${memberReportId}`,
      headers: authHeaders(userA)
    });
    assert.equal(byOther.statusCode, 404);
  });
});
