import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { after } from "node:test";
import { buildApp } from "../src/app.js";
import type { FetchLike } from "../src/common/http.js";
import type { AppConfig } from "../src/config/env.js";
import { sessionFromResponse, TEST_PASSWORD, type TestSession } from "./helpers.js";

const tempDir = mkdtempSync(join(tmpdir(), "bugclear-integrations-"));
const dbPath = join(tempDir, "test.db");
const ENCRYPTION_KEY = "0123456789abcdef".repeat(4);

const testConfig: AppConfig = {
  nodeEnv: "test",
  host: "127.0.0.1",
  port: 0,
  webOrigins: ["http://localhost:5173"],
  jwtSecret: "test-secret-0123456789abcdef0123456789abcdef",
  dbPath,
  logLevel: "silent",
  trustProxy: false,
  integrationsKey: ENCRYPTION_KEY,
  pricing: { proCents: 900, teamCents: 2900 },
  email: null
};

interface CapturedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

const requests: CapturedRequest[] = [];
let nextResponse: () => Response = () => new Response("{}", { status: 500 });

const fakeFetch: FetchLike = async (input, init) => {
  const headers = new Headers(init?.headers);
  const headerRecord: Record<string, string> = {};
  headers.forEach((value, key) => {
    headerRecord[key.toLowerCase()] = value;
  });

  requests.push({
    url: input,
    method: init?.method ?? "GET",
    headers: headerRecord,
    body: typeof init?.body === "string" ? init.body : ""
  });

  return nextResponse();
};

const app = await buildApp(testConfig, { fetchImpl: fakeFetch });

after(async () => {
  await app.close();
  rmSync(tempDir, { recursive: true, force: true });
});

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function authHeaders(auth: TestSession): TestSession["headers"] {
  return auth.headers;
}

function grantProPlan(userId: string): void {
  const rawDb = new DatabaseSync(dbPath);
  try {
    rawDb
      .prepare(
        `INSERT INTO subscriptions (user_id, plan, updated_at)
         VALUES (?, 'pro', ?)
         ON CONFLICT(user_id) DO UPDATE SET plan = 'pro', updated_at = excluded.updated_at`
      )
      .run(userId, new Date().toISOString());
  } finally {
    rawDb.close();
  }
}

async function register(
  target: typeof app,
  email: string
): Promise<TestSession & { id: string }> {
  const response = await target.inject({
    method: "POST",
    url: "/api/v1/auth/register",
    payload: { email, password: TEST_PASSWORD }
  });

  assert.equal(response.statusCode, 201);
  const body = response.json() as { user: { id: string } };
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

test("intégrations GitHub, Jira, Linear et Slack", async (t) => {
  const stamp = Date.now();
  const emailA = `owner-${stamp}@example.com`;
  const emailB = `member-${stamp}@example.com`;
  const userA = await register(app, emailA);
  const userB = await register(app, emailB);
  grantProPlan(userA.id);
  grantProPlan(userB.id);
  const headersA = authHeaders(userA);
  const headersB = authHeaders(userB);

  const GITHUB_TOKEN = "ghp_secret_token_1234567890";
  const JIRA_TOKEN = "jira_api_token_12345";
  const LINEAR_KEY = "lin_api_secret_12345";
  const SLACK_WEBHOOK = "https://hooks.slack.com/services/T00000000/B00000000/abcdefghijklmnop";

  let sharedReportId = "";
  let personalReportId = "";

  await t.test("A crée un rapport personnel et un rapport partagé à son équipe", async () => {
    const team = await app.inject({
      method: "POST",
      url: "/api/v1/teams",
      headers: headersA,
      payload: { name: `Équipe Intégrations ${stamp}` }
    });
    assert.equal(team.statusCode, 201);
    const teamId = (team.json() as { team: { id: string } }).team.id;

    const project = await app.inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: headersA,
      payload: { teamId, name: "Projet partagé" }
    });
    assert.equal(project.statusCode, 201);
    const projectId = (project.json() as { project: { id: string } }).project.id;

    const member = await app.inject({
      method: "POST",
      url: `/api/v1/teams/${teamId}/members`,
      headers: headersA,
      payload: { email: emailB }
    });
    assert.equal(member.statusCode, 201);

    const personal = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: headersA,
      payload: reportPayload()
    });
    assert.equal(personal.statusCode, 201);
    personalReportId = (personal.json() as { report: { id: string } }).report.id;

    const shared = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: headersA,
      payload: reportPayload({ title: "Erreur 500 sur le paiement", projectId })
    });
    assert.equal(shared.statusCode, 201);
    sharedReportId = (shared.json() as { report: { id: string } }).report.id;
  });

  await t.test("liste initiale : authentification requise, aucun secret", async () => {
    const anonymous = await app.inject({ method: "GET", url: "/api/v1/integrations" });
    assert.equal(anonymous.statusCode, 401);

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/integrations",
      headers: headersA
    });
    assert.equal(response.statusCode, 200);
    const body = response.json() as {
      enabled: boolean;
      integrations: Array<{
        provider: string;
        configured: boolean;
        config: unknown;
        updatedAt: string | null;
      }>;
    };

    assert.equal(body.enabled, true);
    assert.deepEqual(
      body.integrations.map((integration) => integration.provider),
      ["github", "jira", "linear", "slack"]
    );

    for (const integration of body.integrations) {
      assert.equal(integration.configured, false);
      assert.equal(integration.config, null);
      assert.equal(integration.updatedAt, null);
    }
  });

  await t.test("validation stricte des configurations", async () => {
    const cases: Array<{ provider: string; payload: Record<string, unknown> }> = [
      { provider: "github", payload: { owner: "acme", repo: "app", token: GITHUB_TOKEN, extra: true } },
      { provider: "github", payload: { owner: "-acme", repo: "app", token: GITHUB_TOKEN } },
      { provider: "github", payload: { owner: "acme", repo: "..", token: GITHUB_TOKEN } },
      { provider: "github", payload: { owner: "acme", repo: "app", token: "court" } },
      {
        provider: "jira",
        payload: { site: "evil.example.com", projectKey: "BUG", email: emailA, apiToken: JIRA_TOKEN }
      },
      {
        provider: "jira",
        payload: {
          site: "acme.atlassian.net.evil.com",
          projectKey: "BUG",
          email: emailA,
          apiToken: JIRA_TOKEN
        }
      },
      { provider: "linear", payload: { teamId: "pas-un-uuid", apiKey: LINEAR_KEY } },
      { provider: "slack", payload: { webhookUrl: "https://evil.example/services/T1/B2/abc" } },
      { provider: "slack", payload: { webhookUrl: "http://hooks.slack.com/services/T1/B2/abc" } },
      {
        provider: "slack",
        payload: { webhookUrl: "https://hooks.slack.com/services/T1/B2/abc/extra?x=1" }
      }
    ];

    for (const testCase of cases) {
      const response = await app.inject({
        method: "PUT",
        url: `/api/v1/integrations/${testCase.provider}`,
        headers: headersA,
        payload: testCase.payload
      });

      assert.equal(
        response.statusCode,
        400,
        `${testCase.provider} aurait dû refuser ${JSON.stringify(testCase.payload)}`
      );
    }

    const unauthenticated = await app.inject({
      method: "PUT",
      url: "/api/v1/integrations/github",
      payload: { owner: "acme", repo: "app", token: GITHUB_TOKEN }
    });
    assert.equal(unauthenticated.statusCode, 401);
  });

  await t.test("GitHub : secret chiffré en base et jamais renvoyé", async () => {
    const saved = await app.inject({
      method: "PUT",
      url: "/api/v1/integrations/github",
      headers: headersA,
      payload: { owner: "acme", repo: "app", token: GITHUB_TOKEN }
    });

    assert.equal(saved.statusCode, 200);
    const savedText = saved.body;
    assert.equal(savedText.includes(GITHUB_TOKEN), false);
    const integration = (
      saved.json() as {
        integration: { provider: string; configured: boolean; config: Record<string, unknown> };
      }
    ).integration;
    assert.equal(integration.provider, "github");
    assert.equal(integration.configured, true);
    assert.deepEqual(integration.config, { owner: "acme", repo: "app" });

    const listedA = await app.inject({
      method: "GET",
      url: "/api/v1/integrations",
      headers: headersA
    });
    assert.equal(listedA.body.includes(GITHUB_TOKEN), false);

    const listB = await app.inject({
      method: "GET",
      url: "/api/v1/integrations",
      headers: headersB
    });
    const bodyB = listB.json() as {
      integrations: Array<{ provider: string; configured: boolean }>;
    };
    assert.equal(
      bodyB.integrations.every((item) => item.configured === false),
      true,
      "les intégrations d'un utilisateur ne doivent pas apparaître chez un autre"
    );

    const rawDb = new DatabaseSync(dbPath);
    try {
      const row = rawDb
        .prepare("SELECT secret_ciphertext FROM integrations WHERE user_id = ? AND provider = 'github'")
        .get(userA.id) as { secret_ciphertext: string } | undefined;

      assert.ok(row);
      assert.equal(row.secret_ciphertext.includes(GITHUB_TOKEN), false);
      assert.equal(row.secret_ciphertext.startsWith("v1."), true);
      assert.equal(row.secret_ciphertext.split(".").length, 4);
    } finally {
      rawDb.close();
    }
  });

  await t.test("GitHub : export d'une issue avec le bon mapping", async () => {
    requests.length = 0;
    nextResponse = () =>
      jsonResponse(
        { html_url: "https://github.com/acme/app/issues/42", number: 42 },
        201
      );

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${sharedReportId}/export/github`,
      headers: headersA
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.includes(GITHUB_TOKEN), false);
    const body = response.json() as {
      export: { provider: string; summary: string; url: string; externalId: string };
    };
    assert.equal(body.export.provider, "github");
    assert.equal(body.export.url, "https://github.com/acme/app/issues/42");
    assert.equal(body.export.externalId, "42");

    assert.equal(requests.length, 1);
    const request = requests[0];
    assert.equal(request.url, "https://api.github.com/repos/acme/app/issues");
    assert.equal(request.method, "POST");
    assert.equal(request.headers.authorization, `Bearer ${GITHUB_TOKEN}`);
    assert.equal(request.headers["user-agent"], "BugClear");
    assert.equal(request.headers["x-github-api-version"], "2022-11-28");

    const payload = JSON.parse(request.body) as { title: string; body: string };
    assert.equal(payload.title, "[Majeure] Erreur 500 sur le paiement");
    assert.match(payload.body, /### Étapes de reproduction/);
    assert.match(payload.body, /1\. Ouvrir le panier/);
  });

  await t.test("export : refus du non-propriétaire, intégration absente et panne externe", async () => {
    requests.length = 0;
    nextResponse = () => jsonResponse({ message: "Bad credentials", documentation_url: "x" }, 500);

    const notOwner = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${sharedReportId}/export/github`,
      headers: headersB
    });
    assert.equal(notOwner.statusCode, 403);
    assert.equal(requests.length, 0);

    const ownReportB = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: headersB,
      payload: reportPayload({ title: "Rapport de B" })
    });
    assert.equal(ownReportB.statusCode, 201);
    const reportBId = (ownReportB.json() as { report: { id: string } }).report.id;

    const notConfigured = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${reportBId}/export/github`,
      headers: headersB
    });
    assert.equal(notConfigured.statusCode, 409);
    assert.equal(
      (notConfigured.json() as { error: { code: string } }).error.code,
      "INTEGRATION_NOT_CONFIGURED"
    );

    const externalFailure = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${sharedReportId}/export/github`,
      headers: headersA
    });
    assert.equal(externalFailure.statusCode, 502);
    assert.equal(
      (externalFailure.json() as { error: { code: string } }).error.code,
      "EXTERNAL_ERROR"
    );
    assert.equal(externalFailure.body.includes("Bad credentials"), false);
    assert.equal(externalFailure.body.includes(GITHUB_TOKEN), false);

    nextResponse = () => jsonResponse({ unexpected: true }, 201);
    const unexpectedPayload = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${personalReportId}/export/github`,
      headers: headersA
    });
    assert.equal(unexpectedPayload.statusCode, 502);

    const unknownProvider = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${personalReportId}/export/bitbucket`,
      headers: headersA
    });
    assert.equal(unknownProvider.statusCode, 400);
  });

  await t.test("Jira : configuration normalisée et création de ticket", async () => {
    requests.length = 0;
    nextResponse = () => jsonResponse({ key: "BUG-7" }, 201);

    const saved = await app.inject({
      method: "PUT",
      url: "/api/v1/integrations/jira",
      headers: headersA,
      payload: {
        site: "Acme.atlassian.net",
        projectKey: "bug",
        email: "Dev@Example.com",
        apiToken: JIRA_TOKEN
      }
    });

    assert.equal(saved.statusCode, 200);
    assert.equal(saved.body.includes(JIRA_TOKEN), false);
    assert.equal(saved.body.includes("dev@example.com"), false);
    const integration = (
      saved.json() as { integration: { config: Record<string, unknown> } }
    ).integration;
    assert.deepEqual(integration.config, { site: "acme.atlassian.net", projectKey: "BUG" });

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${sharedReportId}/export/jira`,
      headers: headersA
    });

    assert.equal(response.statusCode, 200);
    const body = response.json() as { export: { provider: string; url: string; externalId: string } };
    assert.equal(body.export.provider, "jira");
    assert.equal(body.export.url, "https://acme.atlassian.net/browse/BUG-7");
    assert.equal(body.export.externalId, "BUG-7");

    assert.equal(requests.length, 1);
    const request = requests[0];
    assert.equal(request.url, "https://acme.atlassian.net/rest/api/2/issue");
    assert.equal(
      request.headers.authorization,
      `Basic ${Buffer.from(`dev@example.com:${JIRA_TOKEN}`, "utf8").toString("base64")}`
    );
    assert.equal(request.body.includes(JIRA_TOKEN), false);
    const payload = JSON.parse(request.body) as {
      fields: {
        project: { key: string };
        issuetype: { name: string };
        summary: string;
        description: string;
      };
    };
    assert.equal(payload.fields.project.key, "BUG");
    assert.equal(payload.fields.issuetype.name, "Bug");
    assert.equal(payload.fields.summary, "[Majeure] Erreur 500 sur le paiement");
    assert.match(payload.fields.description, /### Comportement observé/);
  });

  await t.test("Linear : configuration et création d'issue", async () => {
    requests.length = 0;
    nextResponse = () =>
      jsonResponse({
        data: {
          issueCreate: {
            success: true,
            issue: {
              id: "issue-id",
              identifier: "ENG-12",
              url: "https://linear.app/acme/issue/ENG-12"
            }
          }
        }
      });

    const teamId = "123E4567-E89B-12D3-A456-426614174000";
    const saved = await app.inject({
      method: "PUT",
      url: "/api/v1/integrations/linear",
      headers: headersA,
      payload: { teamId, apiKey: LINEAR_KEY }
    });

    assert.equal(saved.statusCode, 200);
    assert.equal(saved.body.includes(LINEAR_KEY), false);
    assert.deepEqual(
      (saved.json() as { integration: { config: Record<string, unknown> } }).integration.config,
      { teamId: teamId.toLowerCase() }
    );

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${sharedReportId}/export/linear`,
      headers: headersA
    });

    assert.equal(response.statusCode, 200);
    const body = response.json() as { export: { provider: string; url: string; externalId: string } };
    assert.equal(body.export.provider, "linear");
    assert.equal(body.export.url, "https://linear.app/acme/issue/ENG-12");
    assert.equal(body.export.externalId, "ENG-12");

    assert.equal(requests.length, 1);
    const request = requests[0];
    assert.equal(request.url, "https://api.linear.app/graphql");
    assert.equal(request.headers.authorization, LINEAR_KEY);
    const payload = JSON.parse(request.body) as {
      query: string;
      variables: { input: { teamId: string; title: string; description: string } };
    };
    assert.match(payload.query, /issueCreate/);
    assert.equal(payload.variables.input.teamId, teamId.toLowerCase());
    assert.equal(payload.variables.input.title, "[Majeure] Erreur 500 sur le paiement");
    assert.match(payload.variables.input.description, /### Impact/);

    nextResponse = () => jsonResponse({ errors: [{ message: "Team not found" }] });
    const failed = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${sharedReportId}/export/linear`,
      headers: headersA
    });
    assert.equal(failed.statusCode, 502);
    assert.equal(failed.body.includes("Team not found"), false);
  });

  await t.test("Slack : configuration et notification", async () => {
    requests.length = 0;
    nextResponse = () => new Response("ok", { status: 200 });

    const saved = await app.inject({
      method: "PUT",
      url: "/api/v1/integrations/slack",
      headers: headersA,
      payload: { webhookUrl: SLACK_WEBHOOK }
    });

    assert.equal(saved.statusCode, 200);
    assert.equal(saved.body.includes(SLACK_WEBHOOK), false);
    assert.deepEqual(
      (saved.json() as { integration: { config: Record<string, unknown> } }).integration.config,
      {}
    );

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${sharedReportId}/export/slack`,
      headers: headersA
    });

    assert.equal(response.statusCode, 200);
    const body = response.json() as { export: { provider: string; summary: string; url?: string } };
    assert.equal(body.export.provider, "slack");
    assert.equal(body.export.url, undefined);

    assert.equal(requests.length, 1);
    const request = requests[0];
    assert.equal(request.url, SLACK_WEBHOOK);
    assert.equal(request.method, "POST");
    const payload = JSON.parse(request.body) as { text: string };
    assert.match(payload.text, /\[Majeure\] Erreur 500 sur le paiement/);
    assert.match(payload.text, /Environnement : iOS 17/);

    nextResponse = () => new Response("invalid_payload", { status: 200 });
    const failed = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${sharedReportId}/export/slack`,
      headers: headersA
    });
    assert.equal(failed.statusCode, 502);
  });

  await t.test("suppression d'une intégration", async () => {
    const removed = await app.inject({
      method: "DELETE",
      url: "/api/v1/integrations/github",
      headers: headersA
    });
    assert.equal(removed.statusCode, 204);

    const listed = await app.inject({
      method: "GET",
      url: "/api/v1/integrations",
      headers: headersA
    });
    const body = listed.json() as {
      integrations: Array<{ provider: string; configured: boolean; config: unknown }>;
    };
    const github = body.integrations.find((item) => item.provider === "github");
    assert.equal(github?.configured, false);
    assert.equal(github?.config, null);

    const exportAfterRemoval = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${sharedReportId}/export/github`,
      headers: headersA
    });
    assert.equal(exportAfterRemoval.statusCode, 409);

    const removedAgain = await app.inject({
      method: "DELETE",
      url: "/api/v1/integrations/github",
      headers: headersA
    });
    assert.equal(removedAgain.statusCode, 204);

    const foreignDelete = await app.inject({
      method: "DELETE",
      url: "/api/v1/integrations/jira",
      headers: headersB
    });
    assert.equal(foreignDelete.statusCode, 204);

    const jiraStillConfigured = await app.inject({
      method: "GET",
      url: "/api/v1/integrations",
      headers: headersA
    });
    const jira = (
      jiraStillConfigured.json() as {
        integrations: Array<{ provider: string; configured: boolean }>;
      }
    ).integrations.find((item) => item.provider === "jira");
    assert.equal(jira?.configured, true);
  });
});

test("intégrations désactivées sans clé de chiffrement", async () => {
  const disabledApp = await buildApp({
    ...testConfig,
    dbPath: ":memory:",
    integrationsKey: null
  });

  try {
    const user = await register(disabledApp, `disabled-${Date.now()}@example.com`);
    const headers = authHeaders(user);

    const listed = await disabledApp.inject({
      method: "GET",
      url: "/api/v1/integrations",
      headers
    });
    assert.equal(listed.statusCode, 200);
    const body = listed.json() as {
      enabled: boolean;
      integrations: Array<{ configured: boolean }>;
    };
    assert.equal(body.enabled, false);
    assert.equal(body.integrations.every((item) => item.configured === false), true);

    const save = await disabledApp.inject({
      method: "PUT",
      url: "/api/v1/integrations/github",
      headers,
      payload: { owner: "acme", repo: "app", token: "ghp_secret_token_1234567890" }
    });
    assert.equal(save.statusCode, 503);
    assert.equal((save.json() as { error: { code: string } }).error.code, "INTEGRATIONS_DISABLED");

    const exportAttempt = await disabledApp.inject({
      method: "POST",
      url: "/api/v1/reports/rapport-inexistant/export/github",
      headers
    });
    assert.equal(exportAttempt.statusCode, 503);
  } finally {
    await disabledApp.close();
  }
});
