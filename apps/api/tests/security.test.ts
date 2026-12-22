import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { after } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { FetchLike } from "../src/common/http.js";
import type { AppConfig, PaddleConfig } from "../src/config/env.js";
import { loadConfig } from "../src/config/env.js";
import {
  readSetCookieHeader,
  sessionFromResponse,
  TEST_PASSWORD,
  type TestSession
} from "./helpers.js";

const tempDir = mkdtempSync(join(tmpdir(), "bugclear-security-"));
after(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

const WEB_ORIGIN = "http://localhost:5173";
const JWT_SECRET = "test-secret-0123456789abcdef0123456789abcdef";
const ENCRYPTION_KEY = "0123456789abcdef".repeat(4);
const GITHUB_SECRET = "ghp_secret_token_1234567890";

function makeConfig(dbPath: string, overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    nodeEnv: "test",
    host: "127.0.0.1",
    port: 0,
    webOrigins: [WEB_ORIGIN],
    jwtSecret: JWT_SECRET,
    dbPath,
    logLevel: "silent",
    trustProxy: false,
    integrationsKey: null,
    paddle: null,
    pricing: { proCents: 900, teamCents: 2900 },
    email: null,
    ...overrides
  };
}

async function registerSession(
  target: FastifyInstance,
  email: string
): Promise<TestSession & { id: string }> {
  const response = await target.inject({
    method: "POST",
    url: "/api/v1/auth/register",
    payload: { email, password: TEST_PASSWORD }
  });

  assert.equal(response.statusCode, 201);
  const body = response.json() as { user: { id: string } };
  assert.equal("token" in body, false);

  return { ...sessionFromResponse(response), id: body.user.id };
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

test("sécurité : en-têtes HTTP, CORS, taille et validation générique", async () => {
  const app = await buildApp(makeConfig(":memory:"));

  try {
    const health = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: WEB_ORIGIN }
    });
    assert.equal(health.statusCode, 200);

    assert.equal(health.headers["x-content-type-options"], "nosniff");
    assert.equal(health.headers["x-frame-options"], "SAMEORIGIN");
    assert.equal(health.headers["referrer-policy"], "no-referrer");
    assert.equal(health.headers["cross-origin-opener-policy"], "same-origin");
    assert.match(String(health.headers["content-security-policy"]), /default-src 'self'/);
    assert.match(String(health.headers["strict-transport-security"]), /max-age=/);
    assert.equal(health.headers["x-powered-by"], undefined);

    assert.equal(health.headers["access-control-allow-origin"], WEB_ORIGIN);
    assert.equal(health.headers["access-control-allow-credentials"], "true");

    const disallowed = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "https://evil.example" }
    });
    assert.notEqual(disallowed.headers["access-control-allow-origin"], "https://evil.example");
    assert.equal(disallowed.headers["access-control-allow-origin"], undefined);

    const preflight = await app.inject({
      method: "OPTIONS",
      url: "/api/v1/reports",
      headers: {
        origin: WEB_ORIGIN,
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type,x-csrf-token"
      }
    });
    assert.equal(preflight.statusCode, 204);
    assert.equal(preflight.headers["access-control-allow-origin"], WEB_ORIGIN);
    assert.equal(preflight.headers["access-control-allow-credentials"], "true");
    assert.match(
      String(preflight.headers["access-control-allow-headers"]).toLowerCase(),
      /x-csrf-token/
    );

    const user = await registerSession(app, `validation-${Date.now()}@example.com`);

    const unknownProperty = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: user.headers,
      payload: reportPayload({ role: "admin" })
    });
    assert.equal(unknownProperty.statusCode, 400);
    assert.deepEqual(unknownProperty.json(), {
      error: { code: "VALIDATION_ERROR", message: "Requête invalide." }
    });

    const invalidJson = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: { ...user.headers, "content-type": "application/json" },
      payload: "{\"title\":"
    });
    assert.equal(invalidJson.statusCode, 400);
    assert.deepEqual(invalidJson.json(), {
      error: { code: "REQUEST_ERROR", message: "Requête invalide." }
    });

    const wrongType = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: { ...user.headers, "content-type": "application/xml" },
      payload: "<rapport />"
    });
    assert.equal(wrongType.statusCode, 415);
    assert.deepEqual(wrongType.json(), {
      error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "Type de contenu non pris en charge." }
    });

    const tooLarge = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: { ...user.headers, "content-type": "application/json" },
      payload: JSON.stringify(reportPayload({ evidence: "a".repeat(140 * 1024) }))
    });
    assert.equal(tooLarge.statusCode, 413);
    assert.deepEqual(tooLarge.json(), {
      error: { code: "PAYLOAD_TOO_LARGE", message: "Requête trop volumineuse." }
    });
    assert.equal(tooLarge.body.includes("stack"), false);

    const missing = await app.inject({ method: "GET", url: "/api/v1/route-inexistante" });
    assert.equal(missing.statusCode, 404);
    assert.deepEqual(missing.json(), {
      error: { code: "NOT_FOUND", message: "Ressource introuvable." }
    });
  } finally {
    await app.close();
  }
});

test("sécurité : session cookie httpOnly, CSRF et déconnexion", async () => {
  const app = await buildApp(makeConfig(":memory:"));

  try {
    const email = `cookies-${Date.now()}@example.com`;
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { email, password: TEST_PASSWORD }
    });
    assert.equal(created.statusCode, 201);
    assert.equal("token" in (created.json() as object), false);

    const sessionHeader = readSetCookieHeader(created, "bugclear_session");
    const csrfHeader = readSetCookieHeader(created, "bugclear_csrf");
    assert.ok(sessionHeader, "cookie de session attendu");
    assert.ok(csrfHeader, "cookie CSRF attendu");

    assert.match(sessionHeader, /HttpOnly/i);
    assert.match(sessionHeader, /SameSite=Strict/i);
    assert.match(sessionHeader, /Path=\//);
    assert.match(sessionHeader, /Max-Age=604800/i);
    assert.doesNotMatch(sessionHeader, /Secure/i);

    assert.doesNotMatch(csrfHeader, /HttpOnly/i);
    assert.match(csrfHeader, /SameSite=Strict/i);
    assert.match(csrfHeader, /Path=\//);
    assert.match(csrfHeader, /Max-Age=604800/i);

    const session = sessionFromResponse(created);
    assert.equal(created.body.includes(session.sessionCookie), false);

    const me = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: session.headers
    });
    assert.equal(me.statusCode, 200);
    assert.equal((me.json() as { user: { email: string } }).user.email.includes("cookies-"), true);

    const noSession = await app.inject({ method: "GET", url: "/api/v1/auth/me" });
    assert.equal(noSession.statusCode, 401);

    const bearerOnly = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${session.sessionCookie}` }
    });
    assert.equal(bearerOnly.statusCode, 401, "le jeton de session n'est pas accepté en en-tête");

    const cookieOnlyGet = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { cookie: `bugclear_session=${session.sessionCookie}` }
    });
    assert.equal(cookieOnlyGet.statusCode, 200);

    const payload = reportPayload();

    const withoutCsrfHeader = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: { cookie: `bugclear_session=${session.sessionCookie}; bugclear_csrf=${session.csrfToken}` },
      payload
    });
    assert.equal(withoutCsrfHeader.statusCode, 403);
    assert.equal(
      (withoutCsrfHeader.json() as { error: { code: string } }).error.code,
      "CSRF_INVALID"
    );

    const wrongCsrfHeader = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: {
        cookie: `bugclear_session=${session.sessionCookie}; bugclear_csrf=${session.csrfToken}`,
        "x-csrf-token": "f".repeat(64)
      },
      payload
    });
    assert.equal(wrongCsrfHeader.statusCode, 403);

    const withoutCsrfCookie = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: {
        cookie: `bugclear_session=${session.sessionCookie}`,
        "x-csrf-token": session.csrfToken
      },
      payload
    });
    assert.equal(withoutCsrfCookie.statusCode, 403);

    const tamperedSession = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: {
        cookie: `bugclear_session=${session.sessionCookie.slice(0, -2)}xx; bugclear_csrf=${session.csrfToken}`,
        "x-csrf-token": session.csrfToken
      },
      payload
    });
    assert.equal(tamperedSession.statusCode, 401);

    const createdReport = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: session.headers,
      payload
    });
    assert.equal(createdReport.statusCode, 201);
    const reportId = (createdReport.json() as { report: { id: string } }).report.id;

    const patchWithoutCsrf = await app.inject({
      method: "PATCH",
      url: `/api/v1/reports/${reportId}`,
      headers: { cookie: session.headers.cookie },
      payload: { title: "Détourné" }
    });
    assert.equal(patchWithoutCsrf.statusCode, 403);

    const deleteWithoutCsrf = await app.inject({
      method: "DELETE",
      url: `/api/v1/reports/${reportId}`,
      headers: { cookie: session.headers.cookie }
    });
    assert.equal(deleteWithoutCsrf.statusCode, 403);

    const untouched = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${reportId}`,
      headers: session.headers
    });
    assert.equal(untouched.statusCode, 200);
    assert.equal((untouched.json() as { report: { title: string } }).report.title, payload.title);

    const logoutWithoutCsrf = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { cookie: session.headers.cookie }
    });
    assert.equal(logoutWithoutCsrf.statusCode, 403);

    const logout = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: session.headers
    });
    assert.equal(logout.statusCode, 204);
    const clearedSession = readSetCookieHeader(logout, "bugclear_session");
    const clearedCsrf = readSetCookieHeader(logout, "bugclear_csrf");
    assert.ok(clearedSession);
    assert.ok(clearedCsrf);
    assert.match(clearedSession, /bugclear_session=;/);
    assert.match(clearedSession, /Max-Age=0|Expires=Thu, 01 Jan 1970/i);
    assert.match(clearedCsrf, /bugclear_csrf=;/);
    assert.match(clearedCsrf, /Max-Age=0|Expires=Thu, 01 Jan 1970/i);

    const badLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: "wrong-password-123" }
    });
    assert.equal(badLogin.statusCode, 401);
    assert.equal(readSetCookieHeader(badLogin, "bugclear_session"), null);
  } finally {
    await app.close();
  }

  const productionApp = await buildApp(makeConfig(":memory:", { nodeEnv: "production" }));

  try {
    const created = await productionApp.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { email: `prod-${Date.now()}@example.com`, password: TEST_PASSWORD }
    });
    assert.equal(created.statusCode, 201);
    const sessionHeader = readSetCookieHeader(created, "bugclear_session");
    const csrfHeader = readSetCookieHeader(created, "bugclear_csrf");
    assert.ok(sessionHeader);
    assert.ok(csrfHeader);
    assert.match(sessionHeader, /Secure/i);
    assert.match(csrfHeader, /Secure/i);
  } finally {
    await productionApp.close();
  }
});

test("sécurité : isolation entre comptes sur toutes les routes (IDOR)", async () => {
  const dbPath = join(tempDir, "idor.db");
  const app = await buildApp(makeConfig(dbPath, { integrationsKey: ENCRYPTION_KEY }));

  try {
    const stamp = Date.now();
    const emailA = `idor-a-${stamp}@example.com`;
    const emailB = `idor-b-${stamp}@example.com`;
    const emailC = `idor-c-${stamp}@example.com`;
    const userA = await registerSession(app, emailA);
    const userB = await registerSession(app, emailB);
    const userC = await registerSession(app, emailC);

    // B passe Pro directement en base pour vérifier que le contrôle de propriété
    // s'applique avant le paywall.
    const rawDb = new DatabaseSync(dbPath);
    try {
      rawDb
        .prepare(
          "INSERT INTO subscriptions (user_id, plan, updated_at) VALUES (?, 'pro', ?)"
        )
        .run(userB.id, new Date().toISOString());
    } finally {
      rawDb.close();
    }

    const teamResponse = await app.inject({
      method: "POST",
      url: "/api/v1/teams",
      headers: userA.headers,
      payload: { name: `Équipe sécurité ${stamp}` }
    });
    assert.equal(teamResponse.statusCode, 201);
    const teamId = (teamResponse.json() as { team: { id: string } }).team.id;

    const addedB = await app.inject({
      method: "POST",
      url: `/api/v1/teams/${teamId}/members`,
      headers: userA.headers,
      payload: { email: emailB }
    });
    assert.equal(addedB.statusCode, 201);
    const memberBId = (addedB.json() as { member: { userId: string } }).member.userId;
    assert.equal(memberBId, userB.id);

    const projectResponse = await app.inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: userA.headers,
      payload: { teamId, name: "Projet sécurité" }
    });
    assert.equal(projectResponse.statusCode, 201);
    const projectId = (projectResponse.json() as { project: { id: string } }).project.id;

    const personalResponse = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: userA.headers,
      payload: reportPayload({ title: "Rapport personnel de A" })
    });
    assert.equal(personalResponse.statusCode, 201);
    const personalReportId = (personalResponse.json() as { report: { id: string } }).report.id;

    const projectReportResponse = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: userA.headers,
      payload: reportPayload({ title: "Rapport partagé de A", projectId })
    });
    assert.equal(projectReportResponse.statusCode, 201);
    const projectReportId = (projectReportResponse.json() as { report: { id: string } }).report.id;

    const integrationResponse = await app.inject({
      method: "PUT",
      url: "/api/v1/integrations/github",
      headers: userA.headers,
      payload: { owner: "acme", repo: "app", token: GITHUB_SECRET }
    });
    assert.equal(integrationResponse.statusCode, 200);
    assert.equal(integrationResponse.body.includes(GITHUB_SECRET), false);

    // Non authentifié : toutes les routes protégées répondent 401.
    const protectedRoutes: Array<{ method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; url: string; payload?: unknown }> = [
      { method: "GET", url: "/api/v1/auth/me" },
      { method: "POST", url: "/api/v1/auth/logout" },
      { method: "POST", url: "/api/v1/reports", payload: reportPayload() },
      { method: "GET", url: "/api/v1/reports" },
      { method: "GET", url: `/api/v1/reports/${projectReportId}` },
      { method: "PATCH", url: `/api/v1/reports/${projectReportId}`, payload: { title: "x" } },
      { method: "DELETE", url: `/api/v1/reports/${projectReportId}` },
      { method: "POST", url: `/api/v1/reports/${projectReportId}/export/github` },
      { method: "GET", url: "/api/v1/teams" },
      { method: "POST", url: "/api/v1/teams", payload: { name: "Équipe inconnue" } },
      { method: "GET", url: `/api/v1/teams/${teamId}` },
      { method: "GET", url: `/api/v1/teams/${teamId}/members` },
      { method: "POST", url: `/api/v1/teams/${teamId}/members`, payload: { email: emailC } },
      {
        method: "PATCH",
        url: `/api/v1/teams/${teamId}/members/${userB.id}`,
        payload: { role: "admin" }
      },
      { method: "DELETE", url: `/api/v1/teams/${teamId}/members/${userB.id}` },
      { method: "GET", url: "/api/v1/projects" },
      { method: "POST", url: "/api/v1/projects", payload: { teamId, name: "Projet inconnu" } },
      { method: "GET", url: `/api/v1/projects/${projectId}` },
      { method: "PATCH", url: `/api/v1/projects/${projectId}`, payload: { name: "x" } },
      { method: "DELETE", url: `/api/v1/projects/${projectId}` },
      { method: "GET", url: "/api/v1/integrations" },
      {
        method: "PUT",
        url: "/api/v1/integrations/github",
        payload: { owner: "acme", repo: "app", token: GITHUB_SECRET }
      },
      { method: "DELETE", url: "/api/v1/integrations/github" },
      { method: "GET", url: "/api/v1/billing/me" },
      { method: "POST", url: "/api/v1/billing/checkout" },
      { method: "POST", url: "/api/v1/billing/portal" }
    ];

    for (const route of protectedRoutes) {
      const response = await app.inject({
        method: route.method,
        url: route.url,
        payload: route.payload as never
      });
      assert.equal(response.statusCode, 401, `${route.method} ${route.url} doit exiger une session`);
    }

    // Rapports : B (membre, Pro) lit le rapport partagé mais ne peut ni le modifier,
    // ni le supprimer, ni l'exporter ; il ne voit pas le rapport personnel de A.
    const bReadsShared = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${projectReportId}`,
      headers: userB.headers
    });
    assert.equal(bReadsShared.statusCode, 200);

    for (const [label, response, expected] of [
      ["B GET personnel A", await app.inject({ method: "GET", url: `/api/v1/reports/${personalReportId}`, headers: userB.headers }), 404],
      ["B PATCH partagé A", await app.inject({ method: "PATCH", url: `/api/v1/reports/${projectReportId}`, headers: userB.headers, payload: { title: "Détourné" } }), 403],
      ["B DELETE partagé A", await app.inject({ method: "DELETE", url: `/api/v1/reports/${projectReportId}`, headers: userB.headers }), 403],
      ["B PATCH personnel A", await app.inject({ method: "PATCH", url: `/api/v1/reports/${personalReportId}`, headers: userB.headers, payload: { title: "Détourné" } }), 404],
      ["B DELETE personnel A", await app.inject({ method: "DELETE", url: `/api/v1/reports/${personalReportId}`, headers: userB.headers }), 404],
      ["C GET partagé A", await app.inject({ method: "GET", url: `/api/v1/reports/${projectReportId}`, headers: userC.headers }), 404],
      ["C PATCH partagé A", await app.inject({ method: "PATCH", url: `/api/v1/reports/${projectReportId}`, headers: userC.headers, payload: { title: "Détourné" } }), 404],
      ["C DELETE partagé A", await app.inject({ method: "DELETE", url: `/api/v1/reports/${projectReportId}`, headers: userC.headers }), 404],
      ["B export partagé A", await app.inject({ method: "POST", url: `/api/v1/reports/${projectReportId}/export/github`, headers: userB.headers }), 403],
      ["C export partagé A", await app.inject({ method: "POST", url: `/api/v1/reports/${projectReportId}/export/github`, headers: userC.headers }), 404],
      ["C export personnel A", await app.inject({ method: "POST", url: `/api/v1/reports/${personalReportId}/export/github`, headers: userC.headers }), 404],
      ["A export (Free)", await app.inject({ method: "POST", url: `/api/v1/reports/${projectReportId}/export/github`, headers: userA.headers }), 403]
    ] as const) {
      assert.equal(response.statusCode, expected, label);
    }

    const bExportForbidden = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${projectReportId}/export/github`,
      headers: userB.headers
    });
    assert.equal(
      (bExportForbidden.json() as { error: { code: string } }).error.code,
      "FORBIDDEN"
    );

    const bPersonalList = await app.inject({
      method: "GET",
      url: "/api/v1/reports",
      headers: userB.headers
    });
    assert.equal(bPersonalList.statusCode, 200);
    assert.equal((bPersonalList.json() as { total: number }).total, 0);

    const bProjectList = await app.inject({
      method: "GET",
      url: `/api/v1/reports?projectId=${projectId}`,
      headers: userB.headers
    });
    assert.equal(bProjectList.statusCode, 200);
    const bProjectBody = bProjectList.json() as { reports: Array<{ id: string }>; total: number };
    assert.equal(bProjectBody.total, 1);
    assert.equal(bProjectBody.reports[0]?.id, projectReportId);

    const bPatchOwn = await app.inject({
      method: "PATCH",
      url: `/api/v1/reports/${projectReportId}`,
      headers: userB.headers,
      payload: { title: "Détourné par B" }
    });
    assert.equal(bPatchOwn.statusCode, 403);

    const aCheck = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${projectReportId}`,
      headers: userA.headers
    });
    assert.equal(aCheck.statusCode, 200);
    assert.equal(
      (aCheck.json() as { report: { title: string } }).report.title,
      "Rapport partagé de A"
    );

    // Projets et équipes : C (hors équipe) n'a aucun accès ; B (membre) ne gère pas les membres.
    const idorChecks: Array<[string, { method: "GET" | "POST" | "PATCH" | "DELETE"; url: string; headers: TestSession["headers"]; payload?: unknown }, number]> = [
      ["C GET project", { method: "GET", url: `/api/v1/projects/${projectId}`, headers: userC.headers }, 404],
      ["C PATCH project", { method: "PATCH", url: `/api/v1/projects/${projectId}`, headers: userC.headers, payload: { name: "x" } }, 404],
      ["C DELETE project", { method: "DELETE", url: `/api/v1/projects/${projectId}`, headers: userC.headers }, 404],
      ["C list project reports", { method: "GET", url: `/api/v1/reports?projectId=${projectId}`, headers: userC.headers }, 404],
      ["C list projects team", { method: "GET", url: `/api/v1/projects?teamId=${teamId}`, headers: userC.headers }, 200],
      ["C create report in project", { method: "POST", url: "/api/v1/reports", headers: userC.headers, payload: reportPayload({ projectId }) }, 404],
      ["C GET team", { method: "GET", url: `/api/v1/teams/${teamId}`, headers: userC.headers }, 404],
      ["C GET members", { method: "GET", url: `/api/v1/teams/${teamId}/members`, headers: userC.headers }, 404],
      ["C POST member", { method: "POST", url: `/api/v1/teams/${teamId}/members`, headers: userC.headers, payload: { email: emailC } }, 404],
      ["C PATCH member", { method: "PATCH", url: `/api/v1/teams/${teamId}/members/${userB.id}`, headers: userC.headers, payload: { role: "admin" } }, 404],
      ["C DELETE member", { method: "DELETE", url: `/api/v1/teams/${teamId}/members/${userB.id}`, headers: userC.headers }, 404],
      ["C create project", { method: "POST", url: "/api/v1/projects", headers: userC.headers, payload: { teamId, name: "Intrus" } }, 404],
      ["B POST member (membre)", { method: "POST", url: `/api/v1/teams/${teamId}/members`, headers: userB.headers, payload: { email: emailC } }, 403],
      ["B PATCH role (membre)", { method: "PATCH", url: `/api/v1/teams/${teamId}/members/${userB.id}`, headers: userB.headers, payload: { role: "admin" } }, 403],
      ["B DELETE member (membre)", { method: "DELETE", url: `/api/v1/teams/${teamId}/members/${userB.id}`, headers: userB.headers }, 403]
    ];

    for (const [label, request, expected] of idorChecks) {
      const response = await app.inject({
        method: request.method,
        url: request.url,
        headers: request.headers,
        payload: request.payload as never
      });
      assert.equal(response.statusCode, expected, label);
    }

    const cProjects = await app.inject({
      method: "GET",
      url: `/api/v1/projects?teamId=${teamId}`,
      headers: userC.headers
    });
    assert.equal(cProjects.statusCode, 200);
    assert.equal((cProjects.json() as { projects: unknown[] }).projects.length, 0);

    // Intégrations : chacun ne voit et ne supprime que les siennes.
    const bIntegrations = await app.inject({
      method: "GET",
      url: "/api/v1/integrations",
      headers: userB.headers
    });
    assert.equal(bIntegrations.statusCode, 200);
    const bIntegrationList = (bIntegrations.json() as {
      integrations: Array<{ configured: boolean }>;
    }).integrations;
    assert.equal(bIntegrationList.every((item) => item.configured === false), true);

    const bDeleteIntegration = await app.inject({
      method: "DELETE",
      url: "/api/v1/integrations/github",
      headers: userB.headers
    });
    assert.equal(bDeleteIntegration.statusCode, 204);

    const aIntegrations = await app.inject({
      method: "GET",
      url: "/api/v1/integrations",
      headers: userA.headers
    });
    assert.equal(aIntegrations.statusCode, 200);
    assert.equal(aIntegrations.body.includes(GITHUB_SECRET), false);
    const github = (aIntegrations.json() as {
      integrations: Array<{ provider: string; configured: boolean; config: unknown }>;
    }).integrations.find((item) => item.provider === "github");
    assert.equal(github?.configured, true);
    assert.deepEqual(github?.config, { owner: "acme", repo: "app" });

    // Facturation : l'offre de B ne fuit pas sur le compte de A.
    const aBilling = await app.inject({
      method: "GET",
      url: "/api/v1/billing/me",
      headers: userA.headers
    });
    assert.equal((aBilling.json() as { plan: string }).plan, "free");
    const bBilling = await app.inject({
      method: "GET",
      url: "/api/v1/billing/me",
      headers: userB.headers
    });
    assert.equal((bBilling.json() as { plan: string }).plan, "pro");
    assert.equal(bBilling.body.includes(userA.id), false);
  } finally {
    await app.close();
  }
});

test("sécurité : aucune fuite de secrets dans les réponses et les journaux", async () => {
  const PADDLE_API_KEY = `pdl_sdbx_apikey_${"a".repeat(26)}_${"B".repeat(22)}_abc`;
  const PADDLE_WEBHOOK_SECRET = "pdl_ntfset_leaktest_123456";
  const PADDLE_PRICE = "pri_leaktest_123456";
  const PADDLE_CLIENT_TOKEN = "test_leaktest_1234567890";
  const TXN_ID = "txn_01h2b0qpjc0xt8k5aw6nsdec4p";
  const SUBSCRIPTION_ID = "sub_leaktest12345678";
  const upstreamMarker = "UPSTREAM-PRIVATE-DETAIL-42";
  const webhookCustomer = "ctm_privatecustomer42";
  const logs: string[] = [];
  const paddle: PaddleConfig = {
    environment: "sandbox",
    apiKey: PADDLE_API_KEY,
    webhookSecret: PADDLE_WEBHOOK_SECRET,
    pricePro: PADDLE_PRICE,
    priceTeam: null,
    clientToken: PADDLE_CLIENT_TOKEN,
    webOrigin: WEB_ORIGIN
  };
  const fakeFetch: FetchLike = async (input) => {
    if (input.includes("api.github.com")) {
      return new Response(upstreamMarker, { status: 500 });
    }

    return new Response(
      JSON.stringify({
        data: {
          id: TXN_ID,
          status: "ready",
          checkout: { url: `${WEB_ORIGIN}/?_ptxn=${TXN_ID}` }
        }
      }),
      { status: 201, headers: { "content-type": "application/json" } }
    );
  };
  const app = await buildApp(
    makeConfig(":memory:", {
      logLevel: "info",
      integrationsKey: ENCRYPTION_KEY,
      paddle
    }),
    { fetchImpl: fakeFetch, logStream: { write: (message) => logs.push(message) } }
  );

  try {
    const email = `fuite-${Date.now()}@example.com`;
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { email, password: TEST_PASSWORD }
    });
    assert.equal(created.statusCode, 201);
    const session = sessionFromResponse(created);
    assert.equal(created.body.includes(TEST_PASSWORD), false);
    assert.equal(created.body.includes(session.sessionCookie), false);
    assert.equal(created.body.includes(session.csrfToken), false);

    const saved = await app.inject({
      method: "PUT",
      url: "/api/v1/integrations/github",
      headers: session.headers,
      payload: { owner: "acme", repo: "app", token: GITHUB_SECRET }
    });
    assert.equal(saved.statusCode, 200);
    assert.equal(saved.body.includes(GITHUB_SECRET), false);

    const report = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: session.headers,
      payload: reportPayload()
    });
    assert.equal(report.statusCode, 201);
    const reportId = (report.json() as { report: { id: string } }).report.id;

    // Le compte est Free : l'export est bloqué par le paywall, aucun appel externe.
    const blocked = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${reportId}/export/github`,
      headers: session.headers
    });
    assert.equal(blocked.statusCode, 403);
    assert.equal(blocked.body.includes(GITHUB_SECRET), false);

    const checkout = await app.inject({
      method: "POST",
      url: "/api/v1/billing/checkout",
      headers: session.headers
    });
    assert.equal(checkout.statusCode, 200);
    assert.equal(checkout.body.includes(PADDLE_API_KEY), false);
    assert.equal(checkout.body.includes(PADDLE_WEBHOOK_SECRET), false);

    // Webhook signé pour un utilisateur inconnu : tracé sans secret ni détail client.
    const eventBody = JSON.stringify({
      event_id: "evt_leaktest_1",
      event_type: "subscription.updated",
      occurred_at: new Date().toISOString(),
      notification_id: "ntf_leaktest_1",
      data: {
        id: SUBSCRIPTION_ID,
        customer_id: webhookCustomer,
        status: "active",
        custom_data: { userId: "utilisateur-inconnu", plan: "pro" }
      }
    });
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", PADDLE_WEBHOOK_SECRET)
      .update(`${timestamp}:`)
      .update(eventBody)
      .digest("hex");
    const webhook = await app.inject({
      method: "POST",
      url: "/api/v1/billing/webhook",
      headers: {
        "content-type": "application/json",
        "paddle-signature": `ts=${timestamp};h1=${signature}`
      },
      payload: eventBody
    });
    assert.equal(webhook.statusCode, 200);
    assert.equal(webhook.body.includes(webhookCustomer), false);

    const invalidWebhook = await app.inject({
      method: "POST",
      url: "/api/v1/billing/webhook",
      headers: {
        "content-type": "application/json",
        "paddle-signature": `ts=${timestamp};h1=${"0".repeat(64)}`
      },
      payload: eventBody
    });
    assert.equal(invalidWebhook.statusCode, 400);
    assert.equal(invalidWebhook.body.includes(PADDLE_WEBHOOK_SECRET), false);

    // Requête authentifiée supplémentaire pour journaliser les en-têtes cookies/CSRF.
    const me = await app.inject({
      method: "GET",
      url: "/api/v1/billing/me",
      headers: { ...session.headers, authorization: "Bearer en-tete-sensible-123" }
    });
    assert.equal(me.statusCode, 200);

    assert.ok(logs.length > 0, "les journaux doivent être capturés");
    const allLogs = logs.join("");

    for (const secret of [
      TEST_PASSWORD,
      session.sessionCookie,
      session.csrfToken,
      GITHUB_SECRET,
      PADDLE_API_KEY,
      PADDLE_WEBHOOK_SECRET,
      JWT_SECRET,
      upstreamMarker,
      webhookCustomer,
      SUBSCRIPTION_ID,
      "en-tete-sensible-123"
    ]) {
      assert.equal(allLogs.includes(secret), false, `secret présent dans les journaux : ${secret}`);
    }


  } finally {
    await app.close();
  }
});

test("sécurité : rate limiting de l'authentification", async () => {
  const app = await buildApp(makeConfig(":memory:"));

  try {
    const email = `ratelimit-${Date.now()}@example.com`;
    const registered = await registerSession(app, email);

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { email, password: "wrong-password-123" }
      });
      assert.equal(response.statusCode, 401, `tentative ${attempt + 1}`);
    }

    const limited = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: TEST_PASSWORD }
    });
    assert.equal(limited.statusCode, 429);
    const body = limited.json() as { error: { code: string; message: string } };
    assert.equal(body.error.code, "RATE_LIMITED");
    assert.match(body.error.message, /Trop de requêtes/);
    assert.equal(readSetCookieHeader(limited, "bugclear_session"), null);
    assert.equal(limited.body.includes(email), false);
    assert.equal(registered.id.length > 0, true);
  } finally {
    await app.close();
  }
});

test("sécurité : rate limiting par IP réelle derrière un reverse proxy (TRUST_PROXY)", async () => {
  const app = await buildApp(makeConfig(":memory:", { trustProxy: "loopback" }));

  try {
    const email = `proxy-${Date.now()}@example.com`;
    await registerSession(app, email);

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { "x-forwarded-for": "198.51.100.7, 203.0.113.10" },
        payload: { email, password: "wrong-password-123" }
      });
      assert.equal(response.statusCode, 401, `tentative ${attempt + 1}`);
    }

    // Le proxy de confiance ajoute l'IP réelle à droite : la valeur usurpée à gauche est ignorée.
    const blocked = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-forwarded-for": "198.51.100.99, 203.0.113.10" },
      payload: { email, password: TEST_PASSWORD }
    });
    assert.equal(blocked.statusCode, 429);

    // Un autre client derrière le même proxy conserve son propre quota.
    const otherClient = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-forwarded-for": "203.0.113.20" },
      payload: { email, password: "wrong-password-123" }
    });
    assert.equal(otherClient.statusCode, 401);
  } finally {
    await app.close();
  }

  // Sans TRUST_PROXY, l'en-tête X-Forwarded-For n'est pas pris en compte.
  const directApp = await buildApp(makeConfig(":memory:"));

  try {
    const email = `direct-${Date.now()}@example.com`;
    await registerSession(directApp, email);

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await directApp.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { "x-forwarded-for": `203.0.113.${attempt + 1}` },
        payload: { email, password: "wrong-password-123" }
      });
      assert.equal(response.statusCode, 401);
    }

    const limited = await directApp.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-forwarded-for": "203.0.113.200" },
      payload: { email, password: TEST_PASSWORD }
    });
    assert.equal(limited.statusCode, 429);
  } finally {
    await directApp.close();
  }
});

test("sécurité : configuration de production, origines CORS et TRUST_PROXY validés", () => {
  const base = {
    NODE_ENV: "production",
    JWT_SECRET: "0123456789abcdef".repeat(4),
    CORS_ORIGIN: "https://app.bugclear.example",
    DATABASE_PATH: "./data/prod.db"
  };

  const production = loadConfig(base);
  assert.equal(production.nodeEnv, "production");
  assert.deepEqual(production.webOrigins, ["https://app.bugclear.example"]);
  assert.equal(production.trustProxy, false);

  assert.equal(loadConfig({ ...base, TRUST_PROXY: "loopback" }).trustProxy, "loopback");
  assert.equal(
    loadConfig({ ...base, TRUST_PROXY: "uniquelocal" }).trustProxy,
    "uniquelocal"
  );
  assert.equal(
    loadConfig({ ...base, TRUST_PROXY: "10.0.0.0/8, 192.168.1.10, loopback" }).trustProxy,
    "10.0.0.0/8,192.168.1.10,loopback"
  );
  assert.equal(
    loadConfig({ ...base, TRUST_PROXY: "FD00::/8, 2001:DB8::1" }).trustProxy,
    "fd00::/8,2001:db8::1"
  );
  assert.equal(loadConfig({ ...base, TRUST_PROXY: "false" }).trustProxy, false);
  assert.throws(() => loadConfig({ ...base, TRUST_PROXY: "true" }), /TRUST_PROXY/);
  assert.throws(() => loadConfig({ ...base, TRUST_PROXY: "1" }), /TRUST_PROXY/);
  assert.throws(() => loadConfig({ ...base, TRUST_PROXY: "api" }), /TRUST_PROXY/);
  assert.throws(() => loadConfig({ ...base, TRUST_PROXY: "10.0.0.0/33" }), /TRUST_PROXY/);
  assert.throws(() => loadConfig({ ...base, TRUST_PROXY: "999.1.1.1" }), /TRUST_PROXY/);
  assert.throws(() => loadConfig({ ...base, TRUST_PROXY: "FD00::/129" }), /TRUST_PROXY/);

  // HTTPS obligatoire en production, sauf hôte local de développement.
  assert.throws(
    () => loadConfig({ ...base, CORS_ORIGIN: "http://app.bugclear.example" }),
    /HTTPS/
  );
  assert.deepEqual(
    loadConfig({ ...base, CORS_ORIGIN: "http://localhost:8080" }).webOrigins,
    ["http://localhost:8080"]
  );

  // Les origines doivent être des origines strictes (sans chemin ni identifiants).
  assert.throws(
    () =>
      loadConfig({
        ...base,
        NODE_ENV: "test",
        CORS_ORIGIN: "https://app.bugclear.example/chemin"
      }),
    /origines/
  );
  assert.throws(
    () => loadConfig({ ...base, NODE_ENV: "test", CORS_ORIGIN: "pas-une-url" }),
    /URL valides/
  );
  assert.throws(
    () => loadConfig({ ...base, NODE_ENV: "test", CORS_ORIGIN: "ftp://app.bugclear.example" }),
    /http ou https/
  );
  assert.deepEqual(
    loadConfig({
      ...base,
      NODE_ENV: "test",
      CORS_ORIGIN: "https://app.bugclear.example, https://app.bugclear.example/"
    }).webOrigins,
    ["https://app.bugclear.example"]
  );

  // Secret de session : valeur d'exemple ou clé triviale refusées en production.
  assert.doesNotThrow(() =>
    loadConfig({
      ...base,
      NODE_ENV: "development",
      JWT_SECRET: "remplacer-par-une-cle-aleatoire-de-64-caracteres-hex"
    })
  );
  assert.throws(
    () =>
      loadConfig({
        ...base,
        JWT_SECRET: "remplacer-par-une-cle-aleatoire-de-64-caracteres-hex"
      }),
    /JWT_SECRET/
  );
  assert.throws(() => loadConfig({ ...base, JWT_SECRET: "a".repeat(64) }), /JWT_SECRET/);

  // Pas de base en mémoire en production (perte de données au redémarrage).
  assert.throws(() => loadConfig({ ...base, DATABASE_PATH: ":memory:" }), /DATABASE_PATH/);
});
