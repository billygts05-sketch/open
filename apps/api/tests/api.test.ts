import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { buildApp } from "../src/app.js";
import type { AppConfig } from "../src/config/env.js";
import { sessionFromResponse, TEST_PASSWORD, type TestSession } from "./helpers.js";

const tempDir = mkdtempSync(join(tmpdir(), "bugclear-api-"));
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

test("API BugClear", async (t) => {
  const email = `user-${Date.now()}@example.com`;
  const password = TEST_PASSWORD;
  let auth: TestSession | null = null;
  let reportId = "";

  await t.test("GET /health répond 200", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: "ok" });
  });

  await t.test("inscription valide puis doublon refusé", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { email, password }
    });
    assert.equal(created.statusCode, 201);
    const body = created.json() as { user: { email: string } };
    assert.equal(body.user.email, email);
    assert.equal("token" in body, false);
    auth = sessionFromResponse(created);

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { email, password }
    });
    assert.equal(duplicate.statusCode, 409);
  });

  await t.test("connexion : mauvais mot de passe puis bon", async () => {
    const wrong = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: "wrong-password-123" }
    });
    assert.equal(wrong.statusCode, 401);

    const good = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password }
    });
    assert.equal(good.statusCode, 200);
    const body = good.json() as { user: { email: string } };
    assert.equal(body.user.email, email);
    assert.equal("token" in body, false);
    auth = sessionFromResponse(good);
  });

  await t.test("création de rapport sans jeton refusée", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      payload: {
        title: "Test",
        severity: "Majeure",
        environment: "Test",
        steps: "Etape 1\nEtape 2",
        expected: "Attendu",
        actual: "Observe"
      }
    });
    assert.equal(response.statusCode, 401);
  });

  await t.test("CRUD rapport avec propriétaire", async () => {
    assert.ok(auth);
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: auth.headers,
      payload: {
        title: "Le bouton Paiement ne répond pas sur mobile",
        severity: "Majeure",
        environment: "iOS 17, Safari, production",
        version: "v2.4.1",
        steps: "Ouvrir le panier\nAjouter un article\nTaper sur Payer",
        expected: "Le paiement démarre.",
        actual: "Aucune action.",
        evidence: "Capture vidéo",
        impact: "Checkout bloqué"
      }
    });
    assert.equal(created.statusCode, 201);
    const createdBody = created.json() as { report: { id: string; title: string } };
    reportId = createdBody.report.id;
    assert.equal(createdBody.report.title, "Le bouton Paiement ne répond pas sur mobile");

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/reports?limit=10&offset=0",
      headers: auth.headers
    });
    assert.equal(list.statusCode, 200);
    const listBody = list.json() as { reports: Array<{ id: string }>; total: number };
    assert.equal(listBody.total, 1);
    assert.equal(listBody.reports[0]?.id, reportId);

    const fetched = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${reportId}`,
      headers: auth.headers
    });
    assert.equal(fetched.statusCode, 200);

    const updated = await app.inject({
      method: "PATCH",
      url: `/api/v1/reports/${reportId}`,
      headers: auth.headers,
      payload: { title: "Titre mis à jour" }
    });
    assert.equal(updated.statusCode, 200);
    const updatedBody = updated.json() as { report: { title: string } };
    assert.equal(updatedBody.report.title, "Titre mis à jour");
  });

  await t.test("validation : sévérité invalide refusée", async () => {
    assert.ok(auth);
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: auth.headers,
      payload: {
        title: "Test",
        severity: "Inconnue",
        environment: "Test",
        steps: "Etape 1\nEtape 2",
        expected: "Attendu",
        actual: "Observe"
      }
    });
    assert.equal(response.statusCode, 400);
  });

  await t.test("isolation : un autre utilisateur ne voit pas le rapport", async () => {
    const otherEmail = `other-${Date.now()}@example.com`;
    const registered = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { email: otherEmail, password }
    });
    assert.equal(registered.statusCode, 201);
    const otherAuth = sessionFromResponse(registered);

    const response = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${reportId}`,
      headers: otherAuth.headers
    });
    assert.equal(response.statusCode, 404);
  });

  await t.test("suppression puis 404", async () => {
    assert.ok(auth);
    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/reports/${reportId}`,
      headers: auth.headers
    });
    assert.equal(deleted.statusCode, 204);

    const fetched = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${reportId}`,
      headers: auth.headers
    });
    assert.equal(fetched.statusCode, 404);
  });
});
