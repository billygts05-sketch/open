import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { buildApp } from "../src/app.js";
import type { FetchLike } from "../src/common/http.js";
import type { AppConfig, PaddleConfig } from "../src/config/env.js";
import { openDatabase } from "../src/database/db.js";
import { getSubscription, getUserPlan, upsertSubscription } from "../src/modules/billing/repository.js";
import { sessionFromResponse, TEST_PASSWORD, type TestSession } from "./helpers.js";
import { createPaddleUserBinding } from "../src/modules/billing/paddle.js";

const ENCRYPTION_KEY = "0123456789abcdef".repeat(4);
const PADDLE_API_KEY = `pdl_sdbx_apikey_${"a".repeat(26)}_${"B".repeat(22)}_abc`;
const PADDLE_WEBHOOK_SECRET = "pdl_ntfset_bugclearplans123";
const PADDLE_PRICE_PRO = "pri_probugclear123";
const PADDLE_PRICE_TEAM = "pri_teambugclear123";
const PADDLE_CLIENT_TOKEN = "test_bugclearplans1234567890";
const WEB_ORIGIN = "http://localhost:5173";
const TXN_ID = "txn_01h2b0qpjc0xt8k5aw6nsdec4p";
const CHECKOUT_URL = `${WEB_ORIGIN}/?_ptxn=${TXN_ID}`;
const CUSTOMER_ID = "ctm_01jcdaf4zgm2fxw3nc0e4fn137";
const TEAM_CUSTOMER_ID = "ctm_01jcdaf4zgm2fxw3nc0e4fn138";
const JWT_SECRET = "test-secret-0123456789abcdef0123456789abcdef";

function userBinding(userId: string): string {
  return createPaddleUserBinding(JWT_SECRET, userId);
}

const paddleConfig: PaddleConfig = {
  environment: "sandbox",
  apiKey: PADDLE_API_KEY,
  webhookSecret: PADDLE_WEBHOOK_SECRET,
  pricePro: PADDLE_PRICE_PRO,
  priceTeam: PADDLE_PRICE_TEAM,
  clientToken: PADDLE_CLIENT_TOKEN,
  webOrigin: WEB_ORIGIN
};

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    nodeEnv: "test",
    host: "127.0.0.1",
    port: 0,
    webOrigins: [WEB_ORIGIN],
    jwtSecret: JWT_SECRET,
    dbPath: ":memory:",
    logLevel: "silent",
    trustProxy: false,
    integrationsKey: ENCRYPTION_KEY,
    paddle: paddleConfig,
    pricing: { proCents: 900, teamCents: 2900 },
    email: null,
    ...overrides
  };
}

interface CapturedRequest {
  url: string;
  method: string;
  body: string;
}

interface FetchMock {
  fetchImpl: FetchLike;
  requests: CapturedRequest[];
  reset: (response?: () => Response) => void;
}

function createFetchMock(): FetchMock {
  const requests: CapturedRequest[] = [];
  let nextResponse: () => Response = () => new Response("{}", { status: 500 });

  return {
    fetchImpl: async (input, init) => {
      requests.push({
        url: input,
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? init.body : ""
      });

      return nextResponse();
    },
    requests,
    reset(response) {
      requests.length = 0;
      nextResponse = response ?? (() => new Response("{}", { status: 500 }));
    }
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" }
  });
}

type TestApp = Awaited<ReturnType<typeof buildApp>>;

async function register(
  target: TestApp,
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
    title: "Rapport de test des limites",
    severity: "Majeure",
    environment: "Chrome, Windows",
    version: "v1",
    steps: "Ouvrir l'application",
    expected: "Le rapport est enregistré.",
    actual: "Un message de limite s'affiche.",
    evidence: "",
    impact: "Suivi manuel",
    ...overrides
  };
}

function errorCode(response: { json: () => unknown }): string {
  return (response.json() as { error: { code: string } }).error.code;
}

function signPayload(payload: string, timestamp: number): string {
  const signature = createHmac("sha256", PADDLE_WEBHOOK_SECRET)
    .update(`${timestamp}:`)
    .update(payload)
    .digest("hex");

  return `ts=${timestamp};h1=${signature}`;
}

async function sendWebhook(target: TestApp, raw: string): Promise<{ statusCode: number }> {
  return target.inject({
    method: "POST",
    url: "/api/v1/billing/webhook",
    headers: {
      "content-type": "application/json",
      "paddle-signature": signPayload(raw, Math.floor(Date.now() / 1000))
    },
    payload: Buffer.from(raw, "utf8")
  });
}

function paddleEvent(
  type: string,
  occurredAtMs: number,
  data: Record<string, unknown>
): string {
  const safeType = type.replace(/[^A-Za-z0-9_]/g, "_");
  return JSON.stringify({
    event_id: `evt_plans_${safeType}_${occurredAtMs}`,
    event_type: type,
    occurred_at: new Date(occurredAtMs).toISOString(),
    notification_id: `ntf_plans_${occurredAtMs}`,
    data
  });
}

function transactionResponse(transactionId: string): Response {
  return jsonResponse(
    {
      data: {
        id: transactionId,
        status: "ready",
        checkout: { url: `${WEB_ORIGIN}/?_ptxn=${transactionId}` }
      }
    },
    201
  );
}

async function createReport(
  target: TestApp,
  headers: TestSession["headers"],
  overrides: Record<string, unknown> = {}
): Promise<number> {
  const response = await target.inject({
    method: "POST",
    url: "/api/v1/reports",
    headers,
    payload: reportPayload(overrides)
  });

  return response.statusCode;
}

test("limites de l'offre Free : rapports, équipes administrées et membres", async () => {
  const app = await buildApp(makeConfig({ paddle: null }));
  const stamp = Date.now();

  try {
    const owner = await register(app, `free-owner-${stamp}@example.com`);
    const memberA = await register(app, `free-a-${stamp}@example.com`);
    const memberB = await register(app, `free-b-${stamp}@example.com`);
    const memberC = await register(app, `free-c-${stamp}@example.com`);

    for (let index = 0; index < 20; index += 1) {
      assert.equal(
        await createReport(app, owner.headers, { title: `Rapport ${index}` }),
        201
      );
    }

    const overLimit = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: owner.headers,
      payload: reportPayload({ title: "Rapport 21" })
    });
    assert.equal(overLimit.statusCode, 403);
    assert.equal(errorCode(overLimit), "PLAN_LIMIT_REACHED");
    assert.match((overLimit.json() as { error: { message: string } }).error.message, /20 maximum/);

    const list = await app.inject({ method: "GET", url: "/api/v1/reports", headers: owner.headers });
    const reports = (list.json() as { reports: Array<{ id: string }> }).reports;
    assert.equal(reports.length, 20);

    const removed = await app.inject({
      method: "DELETE",
      url: `/api/v1/reports/${reports[0].id}`,
      headers: owner.headers
    });
    assert.equal(removed.statusCode, 204);
    assert.equal(await createReport(app, owner.headers, { title: "Après suppression" }), 201);

    const team = await app.inject({
      method: "POST",
      url: "/api/v1/teams",
      headers: owner.headers,
      payload: { name: `Équipe Free ${stamp}` }
    });
    assert.equal(team.statusCode, 201);
    const teamId = (team.json() as { team: { id: string } }).team.id;

    const secondTeam = await app.inject({
      method: "POST",
      url: "/api/v1/teams",
      headers: owner.headers,
      payload: { name: `Équipe Free bis ${stamp}` }
    });
    assert.equal(secondTeam.statusCode, 403);
    assert.equal(errorCode(secondTeam), "PLAN_LIMIT_REACHED");
    assert.match(
      (secondTeam.json() as { error: { message: string } }).error.message,
      /1 maximum/
    );

    // Être simple membre d'une équipe ne consomme pas le quota d'équipes administrées.
    const memberTeam = await app.inject({
      method: "POST",
      url: "/api/v1/teams",
      headers: memberA.headers,
      payload: { name: `Équipe de A ${stamp}` }
    });
    assert.equal(memberTeam.statusCode, 201);

    for (const email of [`free-a-${stamp}@example.com`, `free-b-${stamp}@example.com`]) {
      const added = await app.inject({
        method: "POST",
        url: `/api/v1/teams/${teamId}/members`,
        headers: owner.headers,
        payload: { email }
      });
      assert.equal(added.statusCode, 201);
    }

    const overMemberLimit = await app.inject({
      method: "POST",
      url: `/api/v1/teams/${teamId}/members`,
      headers: owner.headers,
      payload: { email: `free-c-${stamp}@example.com` }
    });
    assert.equal(overMemberLimit.statusCode, 403);
    assert.equal(errorCode(overMemberLimit), "PLAN_LIMIT_REACHED");
    assert.match(
      (overMemberLimit.json() as { error: { message: string } }).error.message,
      /3 maximum/
    );

    const members = await app.inject({
      method: "GET",
      url: `/api/v1/teams/${teamId}/members`,
      headers: owner.headers
    });
    assert.equal((members.json() as { members: unknown[] }).members.length, 3);
  } finally {
    await app.close();
  }
});

test("offre Pro : rapports élargis, membres jusqu'à 5, une seule équipe", async () => {
  const mock = createFetchMock();
  const app = await buildApp(makeConfig(), { fetchImpl: mock.fetchImpl });
  const stamp = Date.now();

  try {
    const owner = await register(app, `pro-owner-${stamp}@example.com`);

    for (let index = 1; index <= 6; index += 1) {
      await register(app, `pro-m${index}-${stamp}@example.com`);
    }

    const nowMs = Date.now();
    const activation = paddleEvent("subscription.updated", nowMs, {
      id: "sub_pro0001",
      customer_id: CUSTOMER_ID,
      status: "active",
      custom_data: { userId: owner.id, plan: "pro", binding: userBinding(owner.id) },
      items: [{ price: { id: PADDLE_PRICE_PRO }, quantity: 1 }]
    });
    assert.equal((await sendWebhook(app, activation)).statusCode, 200);

    const me = await app.inject({ method: "GET", url: "/api/v1/billing/me", headers: owner.headers });
    assert.equal((me.json() as { plan: string }).plan, "pro");

    for (let index = 0; index < 21; index += 1) {
      assert.equal(
        await createReport(app, owner.headers, { title: `Rapport Pro ${index}` }),
        201
      );
    }

    const team = await app.inject({
      method: "POST",
      url: "/api/v1/teams",
      headers: owner.headers,
      payload: { name: `Équipe Pro ${stamp}` }
    });
    assert.equal(team.statusCode, 201);
    const teamId = (team.json() as { team: { id: string } }).team.id;

    const secondTeam = await app.inject({
      method: "POST",
      url: "/api/v1/teams",
      headers: owner.headers,
      payload: { name: `Équipe Pro bis ${stamp}` }
    });
    assert.equal(secondTeam.statusCode, 403);
    assert.equal(errorCode(secondTeam), "PLAN_LIMIT_REACHED");

    for (let index = 0; index < 4; index += 1) {
      const added = await app.inject({
        method: "POST",
        url: `/api/v1/teams/${teamId}/members`,
        headers: owner.headers,
        payload: { email: `pro-m${index + 1}-${stamp}@example.com` }
      });
      assert.equal(added.statusCode, 201);
    }

    const sixthMember = await app.inject({
      method: "POST",
      url: `/api/v1/teams/${teamId}/members`,
      headers: owner.headers,
      payload: { email: `pro-m5-${stamp}@example.com` }
    });
    assert.equal(sixthMember.statusCode, 403);
    assert.equal(errorCode(sixthMember), "PLAN_LIMIT_REACHED");
    assert.match(
      (sixthMember.json() as { error: { message: string } }).error.message,
      /5 maximum/
    );
  } finally {
    await app.close();
  }
});

test("offre Team : achat, activation, export débloqué et limites retirées", async () => {
  const mock = createFetchMock();
  const requests = mock.requests;
  const app = await buildApp(makeConfig(), { fetchImpl: mock.fetchImpl });
  const stamp = Date.now();
  const nowMs = Date.now();

  try {
    const owner = await register(app, `team-owner-${stamp}@example.com`);

    for (let index = 1; index <= 6; index += 1) {
      await register(app, `team-m${index}-${stamp}@example.com`);
    }

    mock.reset(() => transactionResponse(TXN_ID));
    const checkout = await app.inject({
      method: "POST",
      url: "/api/v1/billing/checkout",
      headers: owner.headers,
      payload: { plan: "team" }
    });
    assert.equal(checkout.statusCode, 200);
    assert.deepEqual(checkout.json(), { url: CHECKOUT_URL });
    assert.equal(requests.length, 1);
    const body = JSON.parse(requests[0].body) as {
      items: Array<{ price_id: string; quantity: number }>;
      custom_data: { userId: string; plan: string; binding: string };
    };
    assert.deepEqual(body.items, [{ price_id: PADDLE_PRICE_TEAM, quantity: 1 }]);
    assert.deepEqual(body.custom_data, {
      userId: owner.id,
      plan: "team",
      binding: userBinding(owner.id)
    });
    assert.equal(requests[0].body.includes(PADDLE_API_KEY), false);

    for (const invalidBody of [{ plan: "enterprise" }, { plan: "team", extra: true }]) {
      const invalid = await app.inject({
        method: "POST",
        url: "/api/v1/billing/checkout",
        headers: owner.headers,
        payload: invalidBody
      });
      assert.equal(invalid.statusCode, 400);
      assert.equal(errorCode(invalid), "VALIDATION_ERROR");
    }

    // Offre Team déduite du prix Paddle souscrit, même sans `custom_data.plan`.
    const activation = paddleEvent("subscription.created", nowMs + 1, {
      id: "sub_team0001",
      customer_id: TEAM_CUSTOMER_ID,
      status: "active",
      custom_data: { userId: owner.id, binding: userBinding(owner.id) },
      items: [{ price: { id: PADDLE_PRICE_TEAM }, quantity: 1 }],
      current_billing_period: {
        starts_at: new Date(nowMs).toISOString(),
        ends_at: new Date(1893456000 * 1000).toISOString()
      }
    });
    assert.equal((await sendWebhook(app, activation)).statusCode, 200);

    const me = await app.inject({ method: "GET", url: "/api/v1/billing/me", headers: owner.headers });
    assert.equal((me.json() as { plan: string }).plan, "team");
    assert.equal((me.json() as { teamPlanAvailable: boolean }).teamPlanAvailable, true);

    mock.reset();
    for (const plan of ["pro", "team"]) {
      const duplicate = await app.inject({
        method: "POST",
        url: "/api/v1/billing/checkout",
        headers: owner.headers,
        payload: { plan }
      });
      assert.equal(duplicate.statusCode, 409);
      assert.equal(errorCode(duplicate), "ALREADY_SUBSCRIBED");
    }
    assert.equal(requests.length, 0);

    const saved = await app.inject({
      method: "PUT",
      url: "/api/v1/integrations/github",
      headers: owner.headers,
      payload: { owner: "acme", repo: "app", token: "ghp_team_token_1234567890" }
    });
    assert.equal(saved.statusCode, 200);

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: owner.headers,
      payload: reportPayload({ title: "Rapport Team" })
    });
    assert.equal(created.statusCode, 201);
    const reportId = (created.json() as { report: { id: string } }).report.id;

    mock.reset(() =>
      jsonResponse({ html_url: "https://github.com/acme/app/issues/21", number: 21 }, 201)
    );
    const exported = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${reportId}/export/github`,
      headers: owner.headers
    });
    assert.equal(exported.statusCode, 200);
    assert.equal(requests.length, 1);

    for (let index = 1; index <= 20; index += 1) {
      assert.equal(
        await createReport(app, owner.headers, { title: `Rapport Team ${index}` }),
        201
      );
    }

    let firstTeamId = "";
    for (let index = 0; index < 2; index += 1) {
      const team = await app.inject({
        method: "POST",
        url: "/api/v1/teams",
        headers: owner.headers,
        payload: { name: `Équipe Team ${index} ${stamp}` }
      });
      assert.equal(team.statusCode, 201);

      if (index === 0) {
        firstTeamId = (team.json() as { team: { id: string } }).team.id;
      }
    }

    for (let index = 1; index <= 6; index += 1) {
      const added = await app.inject({
        method: "POST",
        url: `/api/v1/teams/${firstTeamId}/members`,
        headers: owner.headers,
        payload: { email: `team-m${index}-${stamp}@example.com` }
      });
      assert.equal(added.statusCode, 201);
    }

    const canceled = paddleEvent("subscription.canceled", nowMs + 2, {
      id: "sub_team0001",
      customer_id: TEAM_CUSTOMER_ID,
      status: "canceled",
      custom_data: { userId: owner.id, plan: "team" },
      current_billing_period: null
    });
    assert.equal((await sendWebhook(app, canceled)).statusCode, 200);

    const meAfter = await app.inject({
      method: "GET",
      url: "/api/v1/billing/me",
      headers: owner.headers
    });
    assert.equal((meAfter.json() as { plan: string }).plan, "free");

    mock.reset(() => jsonResponse({ html_url: "https://github.com/acme/app/issues/22", number: 22 }, 201));
    const blockedExport = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${reportId}/export/github`,
      headers: owner.headers
    });
    assert.equal(blockedExport.statusCode, 403);
    assert.equal(errorCode(blockedExport), "PAYWALL_REQUIRED");
    assert.equal(requests.length, 0);

    const blockedTeam = await app.inject({
      method: "POST",
      url: "/api/v1/teams",
      headers: owner.headers,
      payload: { name: `Équipe après résiliation ${stamp}` }
    });
    assert.equal(blockedTeam.statusCode, 403);
    assert.equal(errorCode(blockedTeam), "PLAN_LIMIT_REACHED");

    const blockedMember = await app.inject({
      method: "POST",
      url: `/api/v1/teams/${firstTeamId}/members`,
      headers: owner.headers,
      payload: { email: `team-m1-${stamp}@example.com` }
    });
    assert.equal(blockedMember.statusCode, 403);
    assert.equal(errorCode(blockedMember), "PLAN_LIMIT_REACHED");
  } finally {
    await app.close();
  }
});

test("offre Team non configurée : achat refusé, offre Pro toujours disponible", async () => {
  const mock = createFetchMock();
  const requests = mock.requests;
  const app = await buildApp(makeConfig({ paddle: { ...paddleConfig, priceTeam: null } }), {
    fetchImpl: mock.fetchImpl
  });
  const stamp = Date.now();

  try {
    const user = await register(app, `team-disabled-${stamp}@example.com`);
    const me = await app.inject({ method: "GET", url: "/api/v1/billing/me", headers: user.headers });
    assert.equal(me.statusCode, 200);
    assert.equal((me.json() as { teamPlanAvailable: boolean }).teamPlanAvailable, false);

    mock.reset();
    const teamCheckout = await app.inject({
      method: "POST",
      url: "/api/v1/billing/checkout",
      headers: user.headers,
      payload: { plan: "team" }
    });
    assert.equal(teamCheckout.statusCode, 409);
    assert.equal(errorCode(teamCheckout), "PLAN_UNAVAILABLE");
    assert.equal(requests.length, 0);

    mock.reset(() => transactionResponse(TXN_ID));
    const proCheckout = await app.inject({
      method: "POST",
      url: "/api/v1/billing/checkout",
      headers: user.headers
    });
    assert.equal(proCheckout.statusCode, 200);
    assert.equal(requests.length, 1);
    const body = JSON.parse(requests[0].body) as {
      items: Array<{ price_id: string; quantity: number }>;
      custom_data: { userId: string; plan: string; binding: string };
    };
    assert.deepEqual(body.items, [{ price_id: PADDLE_PRICE_PRO, quantity: 1 }]);
    assert.deepEqual(body.custom_data, {
      userId: user.id,
      plan: "pro",
      binding: userBinding(user.id)
    });
    mock.reset();
  } finally {
    await app.close();
  }
});

test("migration SQLite : colonnes génériques, offre Team et événements d'une base existante", () => {
  const tempDir = mkdtempSync(join(tmpdir(), "bugclear-team-migration-"));
  const dbPath = join(tempDir, "old.db");

  try {
    const oldDb = new DatabaseSync(dbPath);
    oldDb.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY);
      CREATE TABLE subscriptions (
        user_id TEXT PRIMARY KEY,
        plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro')),
        stripe_customer_id TEXT,
        stripe_subscription_id TEXT,
        subscription_status TEXT,
        current_period_end TEXT,
        last_event_at INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE UNIQUE INDEX idx_subscriptions_customer
        ON subscriptions(stripe_customer_id) WHERE stripe_customer_id IS NOT NULL;
      CREATE TABLE stripe_webhook_events (
        event_id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        processed_at TEXT NOT NULL
      );
      INSERT INTO users (id) VALUES ('u1'), ('u2');
      INSERT INTO subscriptions (
        user_id, plan, stripe_customer_id, stripe_subscription_id,
        subscription_status, current_period_end, last_event_at, updated_at
      ) VALUES (
        'u1', 'pro', 'ctm_legacycustomer0001', 'sub_legacysub0001',
        'active', '2027-01-01T00:00:00.000Z', 100, '2026-01-01T00:00:00.000Z'
      );
      INSERT INTO subscriptions (user_id, plan, updated_at)
        VALUES ('u2', 'free', '2026-01-01T00:00:00.000Z');
      INSERT INTO stripe_webhook_events (event_id, event_type, processed_at)
        VALUES ('evt_legacy_1', 'customer.subscription.updated', '2026-01-01T00:00:00.000Z');
    `);
    oldDb.close();

    const db = openDatabase(dbPath);
    try {
      const migrated = getSubscription(db, "u1");
      assert.equal(migrated?.plan, "pro");
      assert.equal(migrated?.billingCustomerId, "ctm_legacycustomer0001");
      assert.equal(migrated?.billingSubscriptionId, "sub_legacysub0001");
      assert.equal(migrated?.subscriptionStatus, "active");
      assert.equal(migrated?.currentPeriodEnd, "2027-01-01T00:00:00.000Z");
      assert.equal(migrated?.lastEventAt, 100);
      assert.equal(getUserPlan(db, "u2"), "free");

      const columns = db
        .prepare("SELECT name FROM pragma_table_info('subscriptions')")
        .all() as Array<{ name: string }>;
      const columnNames = columns.map((column) => column.name);
      assert.equal(columnNames.includes("billing_customer_id"), true);
      assert.equal(columnNames.includes("billing_subscription_id"), true);
      assert.equal(columnNames.includes("stripe_customer_id"), false);
      assert.equal(columnNames.includes("stripe_subscription_id"), false);

      const legacyEvents = db
        .prepare("SELECT event_id FROM billing_webhook_events WHERE event_id = 'evt_legacy_1'")
        .get() as { event_id: string } | undefined;
      assert.equal(legacyEvents?.event_id, "evt_legacy_1");
      const legacyTable = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'stripe_webhook_events'")
        .get();
      assert.equal(legacyTable, undefined);

      upsertSubscription(db, {
        userId: "u1",
        plan: "team",
        billingCustomerId: "ctm_migrated0001",
        billingSubscriptionId: "sub_migrated0001",
        subscriptionStatus: "active",
        currentPeriodEnd: null,
        eventOccurredAt: 123
      });
      assert.equal(getUserPlan(db, "u1"), "team");
      const updated = getSubscription(db, "u1");
      assert.equal(updated?.billingCustomerId, "ctm_migrated0001");
      assert.equal(updated?.billingSubscriptionId, "sub_migrated0001");
      assert.equal(updated?.lastEventAt, 123);
      assert.throws(() => {
        db.prepare("UPDATE subscriptions SET plan = 'enterprise' WHERE user_id = 'u1'").run();
      });
    } finally {
      db.close();
    }

    // Une seconde ouverture reste idempotente.
    const reopened = openDatabase(dbPath);
    try {
      assert.equal(getUserPlan(reopened, "u1"), "team");
      assert.equal(getSubscription(reopened, "u2")?.plan, "free");
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
