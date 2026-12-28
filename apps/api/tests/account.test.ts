import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { FetchLike } from "../src/common/http.js";
import {
  loadConfig,
  type AppConfig,
  type EmailConfig,
  type PaddleConfig
} from "../src/config/env.js";
import {
  readSetCookieHeader,
  sessionFromResponse,
  TEST_PASSWORD,
  type TestSession
} from "./helpers.js";

const WEB_ORIGIN = "http://localhost:5173";
const JWT_SECRET = "test-secret-0123456789abcdef0123456789abcdef";
const NEW_PASSWORD = "brand-new-passphrase-42";

const emailConfig: EmailConfig = {
  provider: "resend",
  apiKey: "re_test_0123456789abcdef",
  from: "BugClear <contact@example.com>"
};

const paddleConfig: PaddleConfig = {
  environment: "sandbox",
  apiKey: `pdl_sdbx_apikey_${"a".repeat(26)}_${"B".repeat(22)}_abc`,
  webhookSecret: "pdl_ntfset_bugclearaccount123",
  pricePro: "pri_probugclear123",
  priceTeam: "pri_teambugclear123",
  clientToken: "test_bugclearaccount1234567890",
  webOrigin: WEB_ORIGIN
};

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
    integrationsKey: "0123456789abcdef".repeat(4),
    paddle: null,
    pricing: { proCents: 900, teamCents: 2900 },
    email: null,
    ...overrides
  };
}

interface CapturedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

function createFetchMock() {
  const requests: CapturedRequest[] = [];
  let nextResponse: () => Response = () =>
    new Response("{}", { status: 200, headers: { "content-type": "application/json" } });

  const fetchImpl: FetchLike = async (input, init) => {
    const headers: Record<string, string> = {};

    if (init?.headers) {
      for (const [key, value] of Object.entries(init.headers as Record<string, string>)) {
        headers[key.toLowerCase()] = value;
      }
    }

    requests.push({
      url: input,
      method: (init?.method ?? "GET").toUpperCase(),
      headers,
      body: typeof init?.body === "string" ? init.body : ""
    });

    return nextResponse();
  };

  return {
    fetchImpl,
    requests,
    reset(response?: () => Response) {
      requests.length = 0;
      nextResponse =
        response ??
        (() =>
          new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
    }
  };
}

async function register(
  app: FastifyInstance,
  email: string,
  password: string = TEST_PASSWORD
): Promise<TestSession & { id: string }> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/register",
    payload: { email, password }
  });

  assert.equal(response.statusCode, 201);
  const body = response.json() as { user: { id: string } };
  return { ...sessionFromResponse(response), id: body.user.id };
}

function withDb<T>(dbPath: string, fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(dbPath);

  try {
    return fn(db);
  } finally {
    db.close();
  }
}

test("santé, catalogue public des offres et options d'authentification", async () => {
  const app = await buildApp(
    makeConfig(":memory:", { pricing: { proCents: 1250, teamCents: 3900 }, paddle: null })
  );

  try {
    const health = await app.inject({ method: "GET", url: "/health" });
    assert.equal(health.statusCode, 200);
    assert.deepEqual(health.json(), { status: "ok" });

    const plans = await app.inject({ method: "GET", url: "/api/v1/billing/plans" });
    assert.equal(plans.statusCode, 200);
    const body = plans.json() as {
      billingEnabled: boolean;
      teamPlanAvailable: boolean;
      plans: Array<{
        id: string;
        name: string;
        priceCents: number;
        purchasable: boolean;
        limits: { reports: number | null; teams: number | null; teamMembers: number | null };
      }>;
    };
    assert.equal(body.billingEnabled, false);
    assert.equal(body.teamPlanAvailable, false);
    assert.deepEqual(
      body.plans.map((plan) => [plan.id, plan.name, plan.priceCents, plan.purchasable]),
      [
        ["free", "Free", 0, false],
        ["pro", "Pro", 1250, false],
        ["team", "Team", 3900, false]
      ]
    );
    assert.deepEqual(body.plans[0]?.limits, { reports: 20, teams: 1, teamMembers: 3 });
    assert.deepEqual(body.plans[1]?.limits, { reports: 500, teams: 1, teamMembers: 5 });
    assert.deepEqual(body.plans[2]?.limits, { reports: null, teams: null, teamMembers: 25 });

    const options = await app.inject({ method: "GET", url: "/api/v1/auth/options" });
    assert.equal(options.statusCode, 200);
    assert.deepEqual(options.json(), { passwordResetEnabled: false, googleEnabled: false });

    const forgot = await app.inject({
      method: "POST",
      url: "/api/v1/auth/forgot-password",
      payload: { email: "inconnu@example.com" }
    });
    assert.equal(forgot.statusCode, 503);
    assert.equal((forgot.json() as { error: { code: string } }).error.code, "EMAIL_DISABLED");
  } finally {
    await app.close();
  }

  const billingApp = await buildApp(
    makeConfig(":memory:", {
      pricing: { proCents: 900, teamCents: 2900 },
      paddle: paddleConfig
    })
  );

  try {
    const plans = await billingApp.inject({ method: "GET", url: "/api/v1/billing/plans" });
    const body = plans.json() as {
      billingEnabled: boolean;
      teamPlanAvailable: boolean;
      plans: Array<{ id: string; purchasable: boolean }>;
    };
    assert.equal(body.billingEnabled, true);
    assert.equal(body.teamPlanAvailable, true);
    assert.deepEqual(
      body.plans.map((plan) => plan.purchasable),
      [false, true, true]
    );
  } finally {
    await billingApp.close();
  }

  const proOnlyApp = await buildApp(
    makeConfig(":memory:", { paddle: { ...paddleConfig, priceTeam: null } })
  );

  try {
    const plans = await proOnlyApp.inject({ method: "GET", url: "/api/v1/billing/plans" });
    const body = plans.json() as {
      billingEnabled: boolean;
      teamPlanAvailable: boolean;
      plans: Array<{ id: string; purchasable: boolean }>;
    };
    assert.equal(body.billingEnabled, true);
    assert.equal(body.teamPlanAvailable, false);
    assert.deepEqual(
      body.plans.map((plan) => plan.purchasable),
      [false, true, false]
    );
  } finally {
    await proOnlyApp.close();
  }
});

test("mot de passe oublié : email générique, jeton unique, sessions invalidées", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "bugclear-account-reset-"));
  const dbPath = join(tempDir, "test.db");
  const mock = createFetchMock();
  const app = await buildApp(
    makeConfig(dbPath, { email: emailConfig }),
    { fetchImpl: mock.fetchImpl }
  );

  try {
    const options = await app.inject({ method: "GET", url: "/api/v1/auth/options" });
    assert.deepEqual(options.json(), { passwordResetEnabled: true, googleEnabled: false });

    const email = "alice-reset@example.com";
    const session = await register(app, email);

    // Email inconnu : même réponse 202, aucun email envoyé (pas d'énumération).
    const unknown = await app.inject({
      method: "POST",
      url: "/api/v1/auth/forgot-password",
      payload: { email: "personne@example.com" }
    });
    assert.equal(unknown.statusCode, 202);
    assert.equal(mock.requests.length, 0);

    const first = await app.inject({
      method: "POST",
      url: "/api/v1/auth/forgot-password",
      payload: { email: "  Alice-Reset@Example.com " }
    });
    assert.equal(first.statusCode, 202);
    assert.deepEqual(first.json(), unknown.json());
    assert.equal(mock.requests.length, 1);

    const firstRequest = mock.requests[0];
    assert.ok(firstRequest);
    assert.equal(firstRequest.method, "POST");
    assert.equal(firstRequest.url, "https://api.resend.com/emails");
    assert.equal(firstRequest.headers.authorization, `Bearer ${emailConfig.apiKey}`);
    assert.equal(firstRequest.headers["content-type"], "application/json");

    const firstPayload = JSON.parse(firstRequest.body) as {
      from: string;
      to: string[];
      subject: string;
      text: string;
    };
    assert.equal(firstPayload.from, emailConfig.from);
    assert.deepEqual(firstPayload.to, [email]);
    assert.match(firstPayload.subject, /Réinitialisation/i);

    const firstTokenMatch = /reset=([0-9a-f]{64})/.exec(firstPayload.text);
    assert.ok(firstTokenMatch);
    const firstToken = firstTokenMatch[1] ?? "";
    assert.ok(firstPayload.text.includes(`${WEB_ORIGIN}/?reset=${firstToken}`));

    // Le jeton n'est jamais stocké en clair.
    withDb(dbPath, (db) => {
      const rows = db
        .prepare("SELECT token_hash FROM password_reset_tokens WHERE user_id = ?")
        .all(session.id) as Array<{ token_hash: string }>;
      assert.equal(rows.length, 1);
      assert.notEqual(rows[0]?.token_hash, firstToken);
      assert.equal(rows[0]?.token_hash.length, 64);
    });

    mock.reset();
    const second = await app.inject({
      method: "POST",
      url: "/api/v1/auth/forgot-password",
      payload: { email }
    });
    assert.equal(second.statusCode, 202);
    assert.equal(mock.requests.length, 1);
    const secondPayload = JSON.parse(mock.requests[0]?.body ?? "{}") as { text: string };
    const secondToken = /reset=([0-9a-f]{64})/.exec(secondPayload.text)?.[1] ?? "";
    assert.ok(secondToken.length === 64);
    assert.notEqual(secondToken, firstToken);

    const staleReset = await app.inject({
      method: "POST",
      url: "/api/v1/auth/reset-password",
      payload: { token: firstToken, password: NEW_PASSWORD }
    });
    assert.equal(staleReset.statusCode, 400);
    assert.equal(
      (staleReset.json() as { error: { code: string } }).error.code,
      "INVALID_RESET_TOKEN"
    );

    const invalidFormat = await app.inject({
      method: "POST",
      url: "/api/v1/auth/reset-password",
      payload: { token: "pas-un-jeton", password: NEW_PASSWORD }
    });
    assert.equal(invalidFormat.statusCode, 400);
    assert.equal(
      (invalidFormat.json() as { error: { code: string } }).error.code,
      "VALIDATION_ERROR"
    );

    const weakPassword = await app.inject({
      method: "POST",
      url: "/api/v1/auth/reset-password",
      payload: { token: secondToken, password: "court" }
    });
    assert.equal(weakPassword.statusCode, 400);

    const reset = await app.inject({
      method: "POST",
      url: "/api/v1/auth/reset-password",
      payload: { token: secondToken, password: NEW_PASSWORD }
    });
    assert.equal(reset.statusCode, 200);
    assert.match(
      (reset.json() as { message: string }).message,
      /Mot de passe mis à jour/
    );
    assert.ok(readSetCookieHeader(reset, "bugclear_session"));
    assert.match(String(readSetCookieHeader(reset, "bugclear_session")), /Expires=Thu, 01 Jan 1970/i);

    // L'ancienne session est immédiatement invalidée (token_version incrémenté).
    const oldSession = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: session.headers
    });
    assert.equal(oldSession.statusCode, 401);

    // Jeton à usage unique.
    const reuse = await app.inject({
      method: "POST",
      url: "/api/v1/auth/reset-password",
      payload: { token: secondToken, password: "encore-un-autre-mot-de-passe" }
    });
    assert.equal(reuse.statusCode, 400);

    const oldLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: TEST_PASSWORD }
    });
    assert.equal(oldLogin.statusCode, 401);

    const newLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: NEW_PASSWORD }
    });
    assert.equal(newLogin.statusCode, 200);
    const freshSession = sessionFromResponse(newLogin);
    const me = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: freshSession.headers
    });
    assert.equal(me.statusCode, 200);

    // Jeton expiré refusé (4e demande de réinitialisation).
    mock.reset();
    const third = await app.inject({
      method: "POST",
      url: "/api/v1/auth/forgot-password",
      payload: { email }
    });
    assert.equal(third.statusCode, 202);
    const thirdPayload = JSON.parse(mock.requests[0]?.body ?? "{}") as { text: string };
    const thirdToken = /reset=([0-9a-f]{64})/.exec(thirdPayload.text)?.[1] ?? "";
    assert.ok(thirdToken.length === 64);

    withDb(dbPath, (db) => {
      db.prepare("UPDATE password_reset_tokens SET expires_at = ? WHERE user_id = ?").run(
        "2000-01-01T00:00:00.000Z",
        session.id
      );
    });

    const expired = await app.inject({
      method: "POST",
      url: "/api/v1/auth/reset-password",
      payload: { token: thirdToken, password: "mot-de-passe-apres-expiration" }
    });
    assert.equal(expired.statusCode, 400);
    assert.equal(
      (expired.json() as { error: { code: string } }).error.code,
      "INVALID_RESET_TOKEN"
    );

    // Échec du fournisseur d'email : réponse toujours générique (5e demande).
    mock.reset(() => new Response("{}", { status: 500 }));
    const failing = await app.inject({
      method: "POST",
      url: "/api/v1/auth/forgot-password",
      payload: { email }
    });
    assert.equal(failing.statusCode, 202);
    assert.equal(mock.requests.length, 1);
  } finally {
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("mot de passe oublié avec Brevo : requête conforme", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "bugclear-account-brevo-"));
  const mock = createFetchMock();
  const app = await buildApp(
    makeConfig(join(tempDir, "test.db"), {
      email: { provider: "brevo", apiKey: "xkeysib-test-0123456789", from: "contact@example.com" }
    }),
    { fetchImpl: mock.fetchImpl }
  );

  try {
    await register(app, "brevo-user@example.com");
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/forgot-password",
      payload: { email: "brevo-user@example.com" }
    });
    assert.equal(response.statusCode, 202);
    assert.equal(mock.requests.length, 1);
    const request = mock.requests[0];
    assert.equal(request?.url, "https://api.brevo.com/v3/smtp/email");
    assert.equal(request?.headers["api-key"], "xkeysib-test-0123456789");
    const payload = JSON.parse(request?.body ?? "{}") as {
      sender: { email: string };
      to: Array<{ email: string }>;
      textContent: string;
    };
    assert.equal(payload.sender.email, "contact@example.com");
    assert.deepEqual(payload.to, [{ email: "brevo-user@example.com" }]);
    assert.match(payload.textContent, /reset=[0-9a-f]{64}/);

    mock.reset();
    const invalidEmail = await app.inject({
      method: "POST",
      url: "/api/v1/auth/forgot-password",
      payload: { email: "pas-un-email" }
    });
    assert.equal(invalidEmail.statusCode, 400);
    assert.equal(
      (invalidEmail.json() as { error: { code: string } }).error.code,
      "INVALID_EMAIL"
    );
    assert.equal(mock.requests.length, 0);
  } finally {
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("export des données et suppression du compte (RGPD)", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "bugclear-account-delete-"));
  const dbPath = join(tempDir, "test.db");
  const mock = createFetchMock();
  const app = await buildApp(
    makeConfig(dbPath, { paddle: paddleConfig, integrationsKey: null }),
    { fetchImpl: mock.fetchImpl }
  );

  try {
    const alice = await register(app, "alice-account@example.com");
    const bob = await register(app, "bob-account@example.com");
    const carol = await register(app, "carol-account@example.com");

    // Offre Team (équipes illimitées) + abonnement Paddle à résilier à la suppression.
    withDb(dbPath, (db) => {
      const now = new Date().toISOString();
      db.prepare(
        "INSERT INTO subscriptions (user_id, plan, billing_customer_id, billing_subscription_id, subscription_status, updated_at) VALUES (?, 'team', 'ctm_nedoitpasfuiter01', 'sub_accountalice01', 'active', ?)"
      ).run(alice.id, now);
      db.prepare(
        "INSERT INTO integrations (user_id, provider, config_json, secret_ciphertext, created_at, updated_at) VALUES (?, 'github', ?, ?, ?, ?)"
      ).run(alice.id, '{"repository":"org/repo"}', "secret-ciphertext-ne-doit-pas-fuiter", now, now);
    });

    // Alice crée une équipe partagée avec Bob, et une équipe solo.
    const sharedTeam = await app.inject({
      method: "POST",
      url: "/api/v1/teams",
      headers: alice.headers,
      payload: { name: "Équipe partagée" }
    });
    assert.equal(sharedTeam.statusCode, 201);
    const sharedTeamId = (sharedTeam.json() as { team: { id: string } }).team.id;

    const soloTeam = await app.inject({
      method: "POST",
      url: "/api/v1/teams",
      headers: alice.headers,
      payload: { name: "Équipe solo" }
    });
    assert.equal(soloTeam.statusCode, 201);
    const soloTeamId = (soloTeam.json() as { team: { id: string } }).team.id;

    const addBob = await app.inject({
      method: "POST",
      url: `/api/v1/teams/${sharedTeamId}/members`,
      headers: alice.headers,
      payload: { email: "bob-account@example.com" }
    });
    assert.equal(addBob.statusCode, 201);

    const sharedProject = await app.inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: alice.headers,
      payload: { teamId: sharedTeamId, name: "Projet partagé" }
    });
    assert.equal(sharedProject.statusCode, 201);
    const sharedProjectId = (sharedProject.json() as { project: { id: string } }).project.id;

    const soloProject = await app.inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: alice.headers,
      payload: { teamId: soloTeamId, name: "Projet solo" }
    });
    assert.equal(soloProject.statusCode, 201);

    const projectReport = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: alice.headers,
      payload: {
        title: "Rapport partagé",
        severity: "Majeure",
        environment: "Web",
        steps: "Étape",
        expected: "Attendu",
        actual: "Obtenu",
        projectId: sharedProjectId
      }
    });
    assert.equal(projectReport.statusCode, 201);

    const personalReport = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: alice.headers,
      payload: {
        title: "Rapport personnel",
        severity: "Mineure",
        environment: "API",
        steps: "Étape",
        expected: "Attendu",
        actual: "Obtenu"
      }
    });
    assert.equal(personalReport.statusCode, 201);

    const anonymousExport = await app.inject({
      method: "GET",
      url: "/api/v1/auth/account/export"
    });
    assert.equal(anonymousExport.statusCode, 401);

    const exported = await app.inject({
      method: "GET",
      url: "/api/v1/auth/account/export",
      headers: alice.headers
    });
    assert.equal(exported.statusCode, 200);
    assert.equal(exported.headers["cache-control"], "no-store");
    assert.match(
      String(exported.headers["content-disposition"]),
      /^attachment; filename="bugclear-export\.json"$/
    );

    const rawExport = exported.body;
    assert.equal(rawExport.includes("secret-ciphertext-ne-doit-pas-fuiter"), false);
    assert.equal(rawExport.includes("ctm_nedoitpasfuiter01"), false);
    assert.equal(rawExport.includes("sub_accountalice01"), false);
    assert.equal(rawExport.includes("password_hash"), false);
    assert.equal(rawExport.includes("scrypt$"), false);
    assert.equal(rawExport.includes(alice.sessionCookie), false);

    const data = exported.json() as {
      exportedAt: string;
      user: { id: string; email: string; createdAt: string };
      reports: Array<{ title: string; projectId: string | null }>;
      teams: Array<{ id: string; name: string; role: string }>;
      projects: Array<{ id: string; teamId: string; name: string }>;
      integrations: Array<{ provider: string }>;
      subscription: { plan: string; status: string | null } | null;
    };
    assert.equal(data.user.id, alice.id);
    assert.equal(data.user.email, "alice-account@example.com");
    assert.ok(!Number.isNaN(Date.parse(data.exportedAt)));
    assert.deepEqual(data.reports.map((report) => report.title).sort(), [
      "Rapport partagé",
      "Rapport personnel"
    ]);
    assert.equal(
      data.reports.find((report) => report.title === "Rapport partagé")?.projectId,
      sharedProjectId
    );
    assert.deepEqual(data.teams.map((team) => [team.name, team.role]).sort(), [
      ["Équipe partagée", "admin"],
      ["Équipe solo", "admin"]
    ]);
    assert.deepEqual(data.projects.map((project) => project.name).sort(), [
      "Projet partagé",
      "Projet solo"
    ]);
    assert.deepEqual(Object.keys(data.integrations[0] ?? {}).sort(), [
      "createdAt",
      "provider",
      "updatedAt"
    ]);
    assert.equal(data.integrations[0]?.provider, "github");
    assert.equal(data.subscription?.plan, "team");
    assert.equal(data.subscription?.status, "active");
    assert.equal("billingCustomerId" in (data.subscription ?? {}), false);
    assert.equal("billingSubscriptionId" in (data.subscription ?? {}), false);

    // Suppression : CSRF exigé sur DELETE.
    const noCsrf = await app.inject({
      method: "DELETE",
      url: "/api/v1/auth/account",
      headers: { cookie: alice.headers.cookie },
      payload: { password: TEST_PASSWORD }
    });
    assert.equal(noCsrf.statusCode, 403);
    assert.equal((noCsrf.json() as { error: { code: string } }).error.code, "CSRF_INVALID");

    const wrongPassword = await app.inject({
      method: "DELETE",
      url: "/api/v1/auth/account",
      headers: alice.headers,
      payload: { password: "mauvais-mot-de-passe" }
    });
    assert.equal(wrongPassword.statusCode, 403);
    assert.equal(
      (wrongPassword.json() as { error: { code: string } }).error.code,
      "INVALID_PASSWORD"
    );

    const stillThere = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: alice.headers
    });
    assert.equal(stillThere.statusCode, 200);

    mock.reset(
      () =>
        new Response(JSON.stringify({ data: { id: "sub_accountalice01", status: "canceled" } }), {
          status: 200,
          headers: { "content-type": "application/json" }
        })
    );
    const deleted = await app.inject({
      method: "DELETE",
      url: "/api/v1/auth/account",
      headers: alice.headers,
      payload: { password: TEST_PASSWORD }
    });
    assert.equal(deleted.statusCode, 204);
    assert.match(String(readSetCookieHeader(deleted, "bugclear_session")), /Expires=Thu, 01 Jan 1970/i);
    assert.equal(mock.requests.length, 1);
    assert.equal(mock.requests[0]?.method, "POST");
    assert.equal(
      mock.requests[0]?.url,
      "https://sandbox-api.paddle.com/subscriptions/sub_accountalice01/cancel"
    );
    assert.equal(mock.requests[0]?.body, JSON.stringify({ effective_from: "immediately" }));

    const afterDelete = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: alice.headers
    });
    assert.equal(afterDelete.statusCode, 401);

    const loginAfterDelete = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "alice-account@example.com", password: TEST_PASSWORD }
    });
    assert.equal(loginAfterDelete.statusCode, 401);

    // Vérifications en base : cascades, promotion de Bob, suppression de l'équipe solo.
    withDb(dbPath, (db) => {
      assert.equal(db.prepare("SELECT 1 FROM users WHERE id = ?").get(alice.id), undefined);
      assert.equal(
        db.prepare("SELECT COUNT(*) AS total FROM reports WHERE user_id = ?").get(alice.id)
          ?.total,
        0
      );
      assert.equal(
        db.prepare("SELECT COUNT(*) AS total FROM integrations WHERE user_id = ?").get(alice.id)
          ?.total,
        0
      );
      assert.equal(
        db.prepare("SELECT COUNT(*) AS total FROM subscriptions WHERE user_id = ?").get(alice.id)
          ?.total,
        0
      );
      assert.equal(
        db.prepare("SELECT 1 FROM teams WHERE id = ?").get(soloTeamId),
        undefined
      );
      assert.equal(
        db
          .prepare("SELECT COUNT(*) AS total FROM projects WHERE team_id = ?")
          .get(soloTeamId)?.total,
        0
      );
      const bobMembership = db
        .prepare("SELECT role FROM team_memberships WHERE team_id = ? AND user_id = ?")
        .get(sharedTeamId, bob.id) as { role: string } | undefined;
      assert.equal(bobMembership?.role, "admin");
      assert.ok(db.prepare("SELECT 1 FROM projects WHERE id = ?").get(sharedProjectId));
      assert.equal(
        db.prepare("SELECT COUNT(*) AS total FROM reports WHERE project_id = ?").get(sharedProjectId)
          ?.total,
        0
      );
    });

    // Bob, promu administrateur, peut gérer l'équipe partagée.
    const bobAddsCarol = await app.inject({
      method: "POST",
      url: `/api/v1/teams/${sharedTeamId}/members`,
      headers: bob.headers,
      payload: { email: "carol-account@example.com" }
    });
    assert.equal(bobAddsCarol.statusCode, 201);

    const carolTeams = await app.inject({
      method: "GET",
      url: "/api/v1/teams",
      headers: carol.headers
    });
    assert.equal(carolTeams.statusCode, 200);
    assert.equal((carolTeams.json() as { teams: unknown[] }).teams.length, 1);
  } finally {
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("suppression d'un compte avec abonnement payant : résiliation Paddle obligatoire", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "bugclear-account-paid-"));
  const dbPath = join(tempDir, "test.db");
  const mock = createFetchMock();

  // Sans configuration Paddle : la suppression est refusée tant que l'abonnement est actif.
  const noPaddleApp = await buildApp(makeConfig(dbPath));

  try {
    const user = await register(noPaddleApp, "paid-nopaddle@example.com");
    const now = new Date().toISOString();
    withDb(dbPath, (db) => {
      db.prepare(
        "INSERT INTO subscriptions (user_id, plan, billing_customer_id, billing_subscription_id, subscription_status, updated_at) VALUES (?, 'pro', 'ctm_paidnopaddle01', 'sub_paidnopaddle01', 'active', ?)"
      ).run(user.id, now);
    });

    const refused = await noPaddleApp.inject({
      method: "DELETE",
      url: "/api/v1/auth/account",
      headers: user.headers,
      payload: { password: TEST_PASSWORD }
    });
    assert.equal(refused.statusCode, 409);
    assert.equal(
      (refused.json() as { error: { code: string } }).error.code,
      "SUBSCRIPTION_ACTIVE"
    );

    const stillThere = await noPaddleApp.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: user.headers
    });
    assert.equal(stillThere.statusCode, 200);
  } finally {
    await noPaddleApp.close();
  }

  // Avec Paddle configuré : échec Paddle = refus, succès ou déjà annulé = suppression + résiliation.
  const dbPath2 = join(tempDir, "test2.db");
  mock.reset();
  const paddleApp = await buildApp(
    makeConfig(dbPath2, { paddle: paddleConfig }),
    { fetchImpl: mock.fetchImpl }
  );

  try {
    const first = await register(paddleApp, "paid-first@example.com");
    const second = await register(paddleApp, "paid-second@example.com");
    const now = new Date().toISOString();
    withDb(dbPath2, (db) => {
      const insert = db.prepare(
        "INSERT INTO subscriptions (user_id, plan, billing_customer_id, billing_subscription_id, subscription_status, updated_at) VALUES (?, 'team', ?, ?, 'active', ?)"
      );
      insert.run(first.id, "ctm_paidfirst0001", "sub_paidfirstactive01", now);
      insert.run(second.id, "ctm_paidsecond0001", "sub_paidsecondgone01", now);
    });

    mock.reset(() => new Response("{}", { status: 500 }));
    const unavailable = await paddleApp.inject({
      method: "DELETE",
      url: "/api/v1/auth/account",
      headers: first.headers,
      payload: { password: TEST_PASSWORD }
    });
    assert.equal(unavailable.statusCode, 502);
    assert.equal(
      (unavailable.json() as { error: { code: string } }).error.code,
      "PAYMENT_UNAVAILABLE"
    );
    assert.equal(mock.requests.length, 1);
    assert.equal(mock.requests[0]?.method, "POST");
    assert.equal(
      mock.requests[0]?.url,
      "https://sandbox-api.paddle.com/subscriptions/sub_paidfirstactive01/cancel"
    );
    assert.equal(mock.requests[0]?.headers.authorization, `Bearer ${paddleConfig.apiKey}`);
    assert.equal(mock.requests[0]?.headers["paddle-version"], "1");
    assert.equal(mock.requests[0]?.body, JSON.stringify({ effective_from: "immediately" }));

    // Le compte n'a pas été supprimé après l'échec Paddle.
    const stillThere = await paddleApp.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: first.headers
    });
    assert.equal(stillThere.statusCode, 200);

    mock.reset(
      () =>
        new Response(
          JSON.stringify({ data: { id: "sub_paidfirstactive01", status: "canceled" } }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
    );
    const deletedFirst = await paddleApp.inject({
      method: "DELETE",
      url: "/api/v1/auth/account",
      headers: first.headers,
      payload: { password: TEST_PASSWORD }
    });
    assert.equal(deletedFirst.statusCode, 204);
    assert.equal(mock.requests.length, 1);
    assert.equal(mock.requests[0]?.method, "POST");

    // Abonnement déjà annulé côté Paddle (400 subscription_is_canceled_action_invalid) :
    // considéré comme résilié.
    mock.reset(
      () =>
        new Response(
          JSON.stringify({
            error: {
              code: "subscription_is_canceled_action_invalid",
              detail: "Subscription is already canceled."
            }
          }),
          { status: 400, headers: { "content-type": "application/json" } }
        )
    );
    const deletedSecond = await paddleApp.inject({
      method: "DELETE",
      url: "/api/v1/auth/account",
      headers: second.headers,
      payload: { password: TEST_PASSWORD }
    });
    assert.equal(deletedSecond.statusCode, 204);
    assert.equal(mock.requests.length, 1);

    // Un abonnement Paddle encore non résilié (past_due, offre locale Free) est
    // également résilié avant la suppression, pour éviter tout prélèvement ultérieur.
    const third = await register(paddleApp, "paid-third@example.com");
    withDb(dbPath2, (db) => {
      db.prepare(
        "INSERT INTO subscriptions (user_id, plan, billing_customer_id, billing_subscription_id, subscription_status, updated_at) VALUES (?, 'free', 'ctm_paidthird00001', 'sub_paidthirdpastdue1', 'past_due', ?)"
      ).run(third.id, now);
    });
    mock.reset(
      () =>
        new Response(
          JSON.stringify({ data: { id: "sub_paidthirdpastdue1", status: "canceled" } }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
    );
    const deletedThird = await paddleApp.inject({
      method: "DELETE",
      url: "/api/v1/auth/account",
      headers: third.headers,
      payload: { password: TEST_PASSWORD }
    });
    assert.equal(deletedThird.statusCode, 204);
    assert.equal(mock.requests.length, 1);
    assert.equal(
      mock.requests[0]?.url,
      "https://sandbox-api.paddle.com/subscriptions/sub_paidthirdpastdue1/cancel"
    );

    withDb(dbPath2, (db) => {
      const remaining = db.prepare("SELECT COUNT(*) AS total FROM users").get() as {
        total: number;
      };
      assert.equal(remaining.total, 0);
    });
  } finally {
    await paddleApp.close();
  }

  rmSync(tempDir, { recursive: true, force: true });
});

test("configuration : prix des offres et fournisseur d'email validés", () => {
  const base: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    JWT_SECRET: JWT_SECRET
  };

  const defaults = loadConfig(base);
  assert.deepEqual(defaults.pricing, { proCents: 900, teamCents: 2900 });
  assert.equal(defaults.email, null);

  const custom = loadConfig({
    ...base,
    PRICE_PRO_MONTHLY: "12,50",
    PRICE_TEAM_MONTHLY: "39.90"
  });
  assert.deepEqual(custom.pricing, { proCents: 1250, teamCents: 3990 });

  assert.throws(() => loadConfig({ ...base, PRICE_PRO_MONTHLY: "abc" }), /PRICE_PRO_MONTHLY/);
  assert.throws(() => loadConfig({ ...base, PRICE_TEAM_MONTHLY: "-5" }), /PRICE_TEAM_MONTHLY/);
  assert.throws(() => loadConfig({ ...base, PRICE_PRO_MONTHLY: "10001" }), /PRICE_PRO_MONTHLY/);

  const email = loadConfig({
    ...base,
    EMAIL_PROVIDER: "Brevo",
    EMAIL_API_KEY: "xkeysib-test-0123456789",
    EMAIL_FROM: "BugClear <contact@example.com>"
  });
  assert.deepEqual(email.email, {
    provider: "brevo",
    apiKey: "xkeysib-test-0123456789",
    from: "BugClear <contact@example.com>"
  });

  assert.throws(() => loadConfig({ ...base, EMAIL_PROVIDER: "resend" }), /EMAIL_API_KEY/);
  assert.throws(
    () =>
      loadConfig({
        ...base,
        EMAIL_PROVIDER: "smtp-inconnu",
        EMAIL_API_KEY: "re_test_0123456789",
        EMAIL_FROM: "contact@example.com"
      }),
    /EMAIL_PROVIDER/
  );
  assert.throws(
    () =>
      loadConfig({
        ...base,
        EMAIL_PROVIDER: "resend",
        EMAIL_API_KEY: "re_test_0123456789",
        EMAIL_FROM: "contact@example.com\r\nBcc: pirate@example.com"
      }),
    /EMAIL_FROM/
  );
  assert.throws(
    () =>
      loadConfig({
        ...base,
        EMAIL_PROVIDER: "resend",
        EMAIL_API_KEY: "re_test_0123456789",
        EMAIL_FROM: "Pas un email"
      }),
    /EMAIL_FROM/
  );

  assert.equal(loadConfig(base).google, null);

  const google = loadConfig({
    ...base,
    GOOGLE_CLIENT_ID: "1234567890-abc.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "GOCSPX-test-secret-123"
  });
  assert.deepEqual(google.google, {
    clientId: "1234567890-abc.apps.googleusercontent.com",
    clientSecret: "GOCSPX-test-secret-123",
    redirectUri: "http://localhost:5173/api/v1/auth/google/callback"
  });

  assert.throws(() => loadConfig({ ...base, GOOGLE_CLIENT_ID: "123.apps.googleusercontent.com" }), /GOOGLE_CLIENT_SECRET/);
  assert.throws(
    () =>
      loadConfig({
        ...base,
        GOOGLE_CLIENT_ID: "pas-un-client-id",
        GOOGLE_CLIENT_SECRET: "GOCSPX-test-secret-123"
      }),
    /GOOGLE_CLIENT_ID/
  );
  assert.throws(
    () =>
      loadConfig({
        ...base,
        GOOGLE_CLIENT_ID: "1234567890-abc.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET: "court"
      }),
    /GOOGLE_CLIENT_SECRET/
  );
  assert.throws(
    () =>
      loadConfig({
        ...base,
        GOOGLE_CLIENT_ID: "1234567890-abc.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET: "GOCSPX-test-secret-123",
        GOOGLE_REDIRECT_URI: "https://evil.example/api/v1/auth/google/callback"
      }),
    /GOOGLE_REDIRECT_URI/
  );
  assert.throws(
    () =>
      loadConfig({
        ...base,
        GOOGLE_CLIENT_ID: "1234567890-abc.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET: "GOCSPX-test-secret-123",
        GOOGLE_REDIRECT_URI: "http://localhost:5173/autre-chemin"
      }),
    /GOOGLE_REDIRECT_URI/
  );
  const production = loadConfig({
    ...base,
    NODE_ENV: "production",
    JWT_SECRET: "0123456789abcdef".repeat(4),
    DATABASE_PATH: "./data/prod.db",
    CORS_ORIGIN: "https://app.exemple.fr",
    GOOGLE_CLIENT_ID: "1234567890-abc.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "GOCSPX-test-secret-123"
  });
  assert.equal(
    production.google?.redirectUri,
    "https://app.exemple.fr/api/v1/auth/google/callback"
  );
});
