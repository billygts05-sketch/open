import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { buildApp } from "../src/app.js";
import type { FetchLike } from "../src/common/http.js";
import { loadConfig, type AppConfig, type PaddleConfig } from "../src/config/env.js";
import { createPaddleUserBinding } from "../src/modules/billing/paddle.js";
import { sessionFromResponse, TEST_PASSWORD, type TestSession } from "./helpers.js";

const tempDir = mkdtempSync(join(tmpdir(), "bugclear-billing-"));
const dbPath = join(tempDir, "test.db");
const ENCRYPTION_KEY = "0123456789abcdef".repeat(4);
const PADDLE_API_KEY = `pdl_sdbx_apikey_${"a".repeat(26)}_${"B".repeat(22)}_abc`;
const PADDLE_WEBHOOK_SECRET = "pdl_ntfset_bugclearbilling123";
const PADDLE_PRICE = "pri_probugclear123";
const PADDLE_PRICE_TEAM = "pri_teambugclear123";
const PADDLE_CLIENT_TOKEN = "test_bugclearbilling1234567890";
const PADDLE_LIVE_API_KEY = `pdl_live_apikey_${"a".repeat(26)}_${"B".repeat(22)}_abc`;
const PADDLE_LIVE_CLIENT_TOKEN = "live_bugclearbilling1234567890";
const WEB_ORIGIN = "http://localhost:5173";
const TXN_ID = "txn_01h2b0qpjc0xt8k5aw6nsdec4p";
const CUSTOMER_ID = "ctm_01jcdaf4zgm2fxw3nc0e4fn137";
const SUBSCRIPTION_ID = "sub_01htymmb3hj0q9fmckjbtrmd73";
const CHECKOUT_URL = `${WEB_ORIGIN}/?_ptxn=${TXN_ID}`;
const PORTAL_URL =
  "https://sandbox-customer-portal.paddle.com/cpl_01gsx07ferwf96qnjz1mrc6h0q?action=overview&token=pga_test";

const paddleConfig: PaddleConfig = {
  environment: "sandbox",
  apiKey: PADDLE_API_KEY,
  webhookSecret: PADDLE_WEBHOOK_SECRET,
  pricePro: PADDLE_PRICE,
  priceTeam: PADDLE_PRICE_TEAM,
  clientToken: PADDLE_CLIENT_TOKEN,
  webOrigin: WEB_ORIGIN
};

const testConfig: AppConfig = {
  nodeEnv: "test",
  host: "127.0.0.1",
  port: 0,
  webOrigins: [WEB_ORIGIN],
  jwtSecret: "test-secret-0123456789abcdef0123456789abcdef",
  dbPath,
  logLevel: "silent",
  trustProxy: false,
  integrationsKey: ENCRYPTION_KEY,
  paddle: paddleConfig,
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

function transactionResponse(
  transactionId: string = TXN_ID,
  url: string = `${WEB_ORIGIN}/?_ptxn=${transactionId}`
): Response {
  return jsonResponse(
    { data: { id: transactionId, status: "ready", checkout: { url } }, meta: { request_id: "req_test" } },
    201
  );
}

function resetFetch(response: () => Response = () => new Response("{}", { status: 500 })): void {
  requests.length = 0;
  nextResponse = response;
}

function authHeaders(auth: TestSession): TestSession["headers"] {
  return auth.headers;
}

function userBinding(userId: string): string {
  return createPaddleUserBinding(testConfig.jwtSecret, userId);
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

function signPayload(
  payload: string,
  timestamp: number,
  secret: string = PADDLE_WEBHOOK_SECRET
): string {
  const signature = createHmac("sha256", secret)
    .update(`${timestamp}:`)
    .update(payload)
    .digest("hex");

  return `ts=${timestamp};h1=${signature}`;
}

async function sendWebhook(
  raw: string,
  header?: string
): Promise<{ statusCode: number; body: string; json: () => unknown }> {
  const headers: Record<string, string> = { "content-type": "application/json" };

  if (header !== undefined) {
    headers["paddle-signature"] = header;
  }

  return app.inject({
    method: "POST",
    url: "/api/v1/billing/webhook",
    headers,
    payload: Buffer.from(raw, "utf8")
  });
}

function paddleEvent(
  type: string,
  occurredAtMs: number,
  data: Record<string, unknown>,
  idOverride?: string
): string {
  const safeType = type.replace(/[^A-Za-z0-9_]/g, "_");
  return JSON.stringify({
    event_id: idOverride ?? `evt_test_${safeType}_${occurredAtMs}`,
    event_type: type,
    occurred_at: new Date(occurredAtMs).toISOString(),
    notification_id: `ntf_test_${occurredAtMs}`,
    data
  });
}

test("paywall Pro sur les exports et facturation Paddle", async (t) => {
  const stamp = Date.now();
  const emailA = `billing-a-${stamp}@example.com`;
  const emailB = `billing-b-${stamp}@example.com`;
  const userA = await register(app, emailA);
  const userB = await register(app, emailB);
  const headersA = authHeaders(userA);
  const headersB = authHeaders(userB);
  const nowMs = Date.now();

  let reportId = "";

  await t.test("GET /billing/me : gratuit par défaut, sans secret", async () => {
    const anonymous = await app.inject({ method: "GET", url: "/api/v1/billing/me" });
    assert.equal(anonymous.statusCode, 401);

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/billing/me",
      headers: headersA
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.includes(PADDLE_API_KEY), false);
    assert.equal(response.body.includes(PADDLE_WEBHOOK_SECRET), false);
    assert.deepEqual(response.json(), {
      billingEnabled: true,
      plan: "free",
      teamPlanAvailable: true,
      portalAvailable: false,
      subscription: null
    });

    const catalog = await app.inject({ method: "GET", url: "/api/v1/billing/plans" });
    assert.equal(catalog.statusCode, 200);
    const catalogBody = catalog.json() as { clientToken: string | null };
    assert.equal(catalogBody.clientToken, PADDLE_CLIENT_TOKEN);
    assert.equal(catalog.body.includes(PADDLE_API_KEY), false);
    assert.equal(catalog.body.includes(PADDLE_WEBHOOK_SECRET), false);
  });

  await t.test("paywall : configuration libre, export refusé aux comptes Free", async () => {
    const saved = await app.inject({
      method: "PUT",
      url: "/api/v1/integrations/github",
      headers: headersA,
      payload: { owner: "acme", repo: "app", token: "ghp_billing_token_1234567890" }
    });
    assert.equal(saved.statusCode, 200);

    const report = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: headersA,
      payload: {
        title: "Export bloqué en Free",
        severity: "Majeure",
        environment: "Chrome, Windows",
        version: "v1",
        steps: "Cliquer sur Exporter",
        expected: "Export Pro",
        actual: "Message de mise à niveau",
        evidence: "",
        impact: "Suivi manuel"
      }
    });
    assert.equal(report.statusCode, 201);
    reportId = (report.json() as { report: { id: string } }).report.id;

    resetFetch(() => jsonResponse({ html_url: "https://github.com/acme/app/issues/1", number: 1 }, 201));
    const blocked = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${reportId}/export/github`,
      headers: headersA
    });
    assert.equal(blocked.statusCode, 403);
    assert.equal((blocked.json() as { error: { code: string } }).error.code, "PAYWALL_REQUIRED");
    assert.match((blocked.json() as { error: { message: string } }).error.message, /Pro/);
    assert.equal(requests.length, 0, "aucun appel externe ne doit partir avant contrôle du plan");

    const notOwner = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${reportId}/export/github`,
      headers: headersB
    });
    assert.equal(notOwner.statusCode, 404);
    assert.equal((notOwner.json() as { error: { code: string } }).error.code, "REPORT_NOT_FOUND");
    assert.equal(requests.length, 0);
  });

  await t.test("checkout : transaction Paddle créée et redirection validée", async () => {
    const anonymous = await app.inject({ method: "POST", url: "/api/v1/billing/checkout" });
    assert.equal(anonymous.statusCode, 401);

    resetFetch(() => transactionResponse());
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/billing/checkout",
      headers: headersA
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { url: CHECKOUT_URL });
    assert.equal(response.body.includes(PADDLE_API_KEY), false);
    assert.equal(requests.length, 1);

    const call = requests[0];
    assert.equal(call.url, "https://sandbox-api.paddle.com/transactions");
    assert.equal(call.method, "POST");
    assert.equal(call.headers.authorization, `Bearer ${PADDLE_API_KEY}`);
    assert.equal(call.headers["paddle-version"], "1");
    assert.match(call.headers["content-type"] ?? "", /^application\/json/);

    const body = JSON.parse(call.body) as {
      items: Array<{ price_id: string; quantity: number }>;
      custom_data: { userId: string; plan: string; binding: string };
      checkout?: { url: string };
      customer_id?: string;
    };
    assert.deepEqual(body.items, [{ price_id: PADDLE_PRICE, quantity: 1 }]);
    assert.deepEqual(body.custom_data, {
      userId: userA.id,
      plan: "pro",
      binding: userBinding(userA.id)
    });
    // Le lien de paiement vient du défaut configuré côté Paddle (`/settings/checkout-url`) :
    // envoyer `checkout.url` échoue si le domaine de l'application n'est pas approuvé.
    assert.equal("checkout" in body, false);
    assert.equal("customer_id" in body, false);
    assert.equal(call.body.includes(PADDLE_WEBHOOK_SECRET), false);

    resetFetch(() =>
      transactionResponse(TXN_ID, `${WEB_ORIGIN}.evil.example/?_ptxn=${TXN_ID}`)
    );
    const untrustedRedirect = await app.inject({
      method: "POST",
      url: "/api/v1/billing/checkout",
      headers: headersA
    });
    assert.equal(untrustedRedirect.statusCode, 502);
    assert.equal(
      (untrustedRedirect.json() as { error: { code: string } }).error.code,
      "PAYMENT_UNAVAILABLE"
    );
    assert.equal(untrustedRedirect.body.includes("evil.example"), false);

    // Lien de paiement sans le `_ptxn` de la transaction créée : refusé.
    resetFetch(() => transactionResponse(TXN_ID, `${WEB_ORIGIN}/?_ptxn=txn_01h2b0qpjc0xt8k5aw6nsdec4q`));
    const wrongTransaction = await app.inject({
      method: "POST",
      url: "/api/v1/billing/checkout",
      headers: headersA
    });
    assert.equal(wrongTransaction.statusCode, 502);
    assert.equal(
      (wrongTransaction.json() as { error: { code: string } }).error.code,
      "PAYMENT_UNAVAILABLE"
    );

    resetFetch(() => jsonResponse({ error: { code: "invalid_token", detail: "Invalid API Key" } }, 401));
    const paddleFailure = await app.inject({
      method: "POST",
      url: "/api/v1/billing/checkout",
      headers: headersA
    });
    assert.equal(paddleFailure.statusCode, 502);
    assert.equal(paddleFailure.body.includes("Invalid API Key"), false);
    assert.equal(paddleFailure.body.includes(PADDLE_API_KEY), false);
    resetFetch();
  });

  await t.test("portail : refusé sans client Paddle", async () => {
    resetFetch();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/billing/portal",
      headers: headersA
    });
    assert.equal(response.statusCode, 409);
    assert.equal((response.json() as { error: { code: string } }).error.code, "NO_CUSTOMER");
    assert.equal(requests.length, 0);
  });

  await t.test("webhook : signature obligatoire, anti-rejeu et validation", async () => {
    const payload = paddleEvent("subscription.updated", nowMs, {
      id: SUBSCRIPTION_ID,
      customer_id: CUSTOMER_ID,
      status: "active",
      custom_data: { userId: userA.id, plan: "pro" }
    });
    const signatureNow = Math.floor(Date.now() / 1000);

    const missing = await sendWebhook(payload);
    assert.equal(missing.statusCode, 400);
    assert.equal((missing.json() as { error: { code: string } }).error.code, "INVALID_SIGNATURE");

    const wrongSecret = await sendWebhook(
      payload,
      signPayload(payload, signatureNow, "ntfset_wrongsecret123")
    );
    assert.equal(wrongSecret.statusCode, 400);

    const tamperedPayload = payload.replace('"active"', '"canceled"');
    const tampered = await sendWebhook(tamperedPayload, signPayload(payload, signatureNow));
    assert.equal(tampered.statusCode, 400);

    const expired = await sendWebhook(payload, signPayload(payload, signatureNow - 301));
    assert.equal(expired.statusCode, 400);

    const future = await sendWebhook(payload, signPayload(payload, signatureNow + 301));
    assert.equal(future.statusCode, 400);

    // Rotation de secret côté Paddle : plusieurs signatures `h1`, une seule valide suffit.
    const rotatedPayload = paddleEvent("transaction.completed", nowMs, { id: TXN_ID });
    const validSignature = createHmac("sha256", PADDLE_WEBHOOK_SECRET)
      .update(`${signatureNow}:`)
      .update(rotatedPayload)
      .digest("hex");
    const rotated = await sendWebhook(
      rotatedPayload,
      `ts=${signatureNow};h1=${"0".repeat(64)};h1=${validSignature}`
    );
    assert.equal(rotated.statusCode, 200);

    const malformed = "{";
    const invalidJson = await sendWebhook(malformed, signPayload(malformed, signatureNow));
    assert.equal(invalidJson.statusCode, 400);
    assert.equal((invalidJson.json() as { error: { code: string } }).error.code, "INVALID_EVENT");

    const notAnEvent = JSON.stringify({ hello: "world" });
    const invalidShape = await sendWebhook(
      notAnEvent,
      signPayload(notAnEvent, signatureNow)
    );
    assert.equal(invalidShape.statusCode, 400);
    assert.equal((invalidShape.json() as { error: { code: string } }).error.code, "INVALID_EVENT");

    for (const invalidEventId of [
      "",
      "chantier",
      "evt_avec-tiret",
      `evt_${"a".repeat(210)}`
    ]) {
      const invalidEvent = paddleEvent(
        "subscription.updated",
        nowMs + 1,
        {
          id: SUBSCRIPTION_ID,
          customer_id: CUSTOMER_ID,
          status: "canceled",
          custom_data: { userId: userA.id, plan: "pro" }
        },
        invalidEventId
      );
      const invalidResponse = await sendWebhook(
        invalidEvent,
        signPayload(invalidEvent, signatureNow)
      );
      assert.equal(invalidResponse.statusCode, 400);
      assert.equal(
        (invalidResponse.json() as { error: { code: string } }).error.code,
        "INVALID_EVENT"
      );
    }

    const me = await app.inject({ method: "GET", url: "/api/v1/billing/me", headers: headersA });
    assert.equal((me.json() as { plan: string }).plan, "free");
  });

  await t.test("webhook subscription.updated active Pro puis l'export passe", async () => {
    const periodEndMs = 1893456000 * 1000;
    const payload = paddleEvent("subscription.updated", nowMs, {
      id: SUBSCRIPTION_ID,
      customer_id: CUSTOMER_ID,
      status: "active",
      custom_data: { userId: userA.id, plan: "pro", binding: userBinding(userA.id) },
      items: [{ price: { id: PADDLE_PRICE }, quantity: 1 }],
      current_billing_period: {
        starts_at: new Date(nowMs).toISOString(),
        ends_at: new Date(periodEndMs).toISOString()
      }
    });
    const response = await sendWebhook(payload, signPayload(payload, Math.floor(Date.now() / 1000)));
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { received: true });

    const me = await app.inject({ method: "GET", url: "/api/v1/billing/me", headers: headersA });
    assert.equal(me.statusCode, 200);
    assert.deepEqual(me.json(), {
      billingEnabled: true,
      plan: "pro",
      teamPlanAvailable: true,
      portalAvailable: true,
      subscription: {
        status: "active",
        currentPeriodEnd: new Date(periodEndMs).toISOString()
      }
    });
    assert.equal(me.body.includes(CUSTOMER_ID), false);
    assert.equal(me.body.includes(SUBSCRIPTION_ID), false);

    const meB = await app.inject({ method: "GET", url: "/api/v1/billing/me", headers: headersB });
    assert.equal((meB.json() as { plan: string }).plan, "free");

    resetFetch(() =>
      jsonResponse({ html_url: "https://github.com/acme/app/issues/9", number: 9 }, 201)
    );
    const exported = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${reportId}/export/github`,
      headers: headersA
    });
    assert.equal(exported.statusCode, 200);
    assert.equal(
      (exported.json() as { export: { url: string } }).export.url,
      "https://github.com/acme/app/issues/9"
    );
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "https://api.github.com/repos/acme/app/issues");

    resetFetch();
    const duplicateCheckout = await app.inject({
      method: "POST",
      url: "/api/v1/billing/checkout",
      headers: headersA
    });
    assert.equal(duplicateCheckout.statusCode, 409);
    assert.equal(
      (duplicateCheckout.json() as { error: { code: string } }).error.code,
      "ALREADY_SUBSCRIBED"
    );
    assert.equal(requests.length, 0);
  });

  await t.test("portail Paddle : session créée après activation", async () => {
    resetFetch(() =>
      jsonResponse(
        {
          data: {
            id: "cpls_01jcgezdnnd1t0c7wdrdher9vv",
            customer_id: CUSTOMER_ID,
            urls: { general: { overview: PORTAL_URL } }
          }
        },
        201
      )
    );
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/billing/portal",
      headers: headersA
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { url: PORTAL_URL });
    assert.equal(requests.length, 1);

    const call = requests[0];
    assert.equal(
      call.url,
      `https://sandbox-api.paddle.com/customers/${CUSTOMER_ID}/portal-sessions`
    );
    assert.equal(call.method, "POST");
    assert.equal(call.headers.authorization, `Bearer ${PADDLE_API_KEY}`);
    assert.equal(call.headers["paddle-version"], "1");
    assert.equal(call.body, "{}");

    resetFetch(() =>
      jsonResponse(
        {
          data: {
            id: "cpls_01jcgezdnnd1t0c7wdrdher9vv",
            urls: {
              general: { overview: "https://sandbox-customer-portal.paddle.com.evil.example/cpl_x" }
            }
          }
        },
        201
      )
    );
    const untrusted = await app.inject({
      method: "POST",
      url: "/api/v1/billing/portal",
      headers: headersA
    });
    assert.equal(untrusted.statusCode, 502);
    assert.equal(untrusted.body.includes("evil.example"), false);
    resetFetch();
  });

  await t.test("webhook : idempotence par identifiant d'événement", async () => {
    const signatureNow = Math.floor(Date.now() / 1000);
    const eventId = "evt_idempotence_active_1";
    const first = paddleEvent(
      "subscription.updated",
      nowMs + 9000,
      {
        id: SUBSCRIPTION_ID,
        customer_id: CUSTOMER_ID,
        status: "active",
        custom_data: { userId: userA.id, plan: "pro" }
      },
      eventId
    );
    const firstResponse = await sendWebhook(first, signPayload(first, signatureNow));
    assert.equal(firstResponse.statusCode, 200);
    assert.deepEqual(firstResponse.json(), { received: true });

    // Même identifiant d'événement rejoué avec un contenu plus récent et contraire :
    // il doit être ignoré, sans rétrograder le compte.
    const replay = paddleEvent(
      "subscription.updated",
      nowMs + 100000,
      {
        id: SUBSCRIPTION_ID,
        customer_id: CUSTOMER_ID,
        status: "canceled",
        custom_data: { userId: userA.id, plan: "pro" }
      },
      eventId
    );
    const replayResponse = await sendWebhook(replay, signPayload(replay, signatureNow));
    assert.equal(replayResponse.statusCode, 200);
    assert.deepEqual(replayResponse.json(), { received: true });

    const me = await app.inject({ method: "GET", url: "/api/v1/billing/me", headers: headersA });
    assert.equal((me.json() as { plan: string }).plan, "pro");
    assert.equal(
      (me.json() as { subscription: { status: string } }).subscription.status,
      "active"
    );
  });

  await t.test("webhooks d'abonnement : statut, période, anti-désordre, suppression", async () => {
    const signatureNow = Math.floor(Date.now() / 1000);
    const periodEndMs = 1893456000 * 1000;
    const periodEndIso = new Date(periodEndMs).toISOString();
    const activePopup = paddleEvent("subscription.updated", nowMs + 10000, {
      id: SUBSCRIPTION_ID,
      customer_id: CUSTOMER_ID,
      status: "active",
      custom_data: { userId: userA.id, plan: "pro" },
      current_billing_period: { starts_at: null, ends_at: periodEndIso }
    });
    const activeResponse = await sendWebhook(activePopup, signPayload(activePopup, signatureNow));
    assert.equal(activeResponse.statusCode, 200);

    let me = await app.inject({ method: "GET", url: "/api/v1/billing/me", headers: headersA });
    assert.deepEqual(me.json(), {
      billingEnabled: true,
      plan: "pro",
      teamPlanAvailable: true,
      portalAvailable: true,
      subscription: { status: "active", currentPeriodEnd: periodEndIso }
    });

    const stale = paddleEvent("subscription.updated", nowMs + 5000, {
      id: SUBSCRIPTION_ID,
      customer_id: CUSTOMER_ID,
      status: "canceled",
      custom_data: { userId: userA.id, plan: "pro" }
    });
    const staleResponse = await sendWebhook(stale, signPayload(stale, signatureNow));
    assert.equal(staleResponse.statusCode, 200);
    me = await app.inject({ method: "GET", url: "/api/v1/billing/me", headers: headersA });
    assert.equal((me.json() as { plan: string }).plan, "pro");
    assert.equal(
      (me.json() as { subscription: { status: string } }).subscription.status,
      "active"
    );

    const pastDue = paddleEvent("subscription.past_due", nowMs + 20000, {
      id: SUBSCRIPTION_ID,
      customer_id: CUSTOMER_ID,
      status: "past_due",
      custom_data: { userId: userA.id, plan: "pro" },
      current_billing_period: null
    });
    const pastDueResponse = await sendWebhook(pastDue, signPayload(pastDue, signatureNow));
    assert.equal(pastDueResponse.statusCode, 200);
    me = await app.inject({ method: "GET", url: "/api/v1/billing/me", headers: headersA });
    assert.deepEqual(me.json(), {
      billingEnabled: true,
      plan: "free",
      teamPlanAvailable: true,
      portalAvailable: true,
      subscription: { status: "past_due", currentPeriodEnd: periodEndIso }
    });

    resetFetch(() => jsonResponse({ html_url: "https://github.com/acme/app/issues/10", number: 10 }, 201));
    const blockedAgain = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${reportId}/export/github`,
      headers: headersA
    });
    assert.equal(blockedAgain.statusCode, 403);
    assert.equal((blockedAgain.json() as { error: { code: string } }).error.code, "PAYWALL_REQUIRED");
    assert.equal(requests.length, 0);

    // Un abonnement past_due reste à régulariser via le portail : pas de second achat.
    resetFetch();
    const checkoutWhilePastDue = await app.inject({
      method: "POST",
      url: "/api/v1/billing/checkout",
      headers: headersA
    });
    assert.equal(checkoutWhilePastDue.statusCode, 409);
    assert.equal(
      (checkoutWhilePastDue.json() as { error: { code: string } }).error.code,
      "ALREADY_SUBSCRIBED"
    );
    assert.equal(requests.length, 0);

    const reactivatedEndMs = 1893542400 * 1000;
    // Réactivation sans custom_data : le compte est retrouvé par customer_id.
    const reactivated = paddleEvent("subscription.resumed", nowMs + 30000, {
      id: SUBSCRIPTION_ID,
      customer_id: CUSTOMER_ID,
      status: "active",
      items: [{ price: { id: PADDLE_PRICE }, quantity: 1 }],
      current_billing_period: {
        starts_at: null,
        ends_at: new Date(reactivatedEndMs).toISOString()
      }
    });
    const reactivatedResponse = await sendWebhook(reactivated, signPayload(reactivated, signatureNow));
    assert.equal(reactivatedResponse.statusCode, 200);
    me = await app.inject({ method: "GET", url: "/api/v1/billing/me", headers: headersA });
    assert.equal((me.json() as { plan: string }).plan, "pro");
    assert.equal(
      (me.json() as { subscription: { currentPeriodEnd: string } }).subscription.currentPeriodEnd,
      new Date(reactivatedEndMs).toISOString()
    );

    resetFetch(() => jsonResponse({ html_url: "https://github.com/acme/app/issues/11", number: 11 }, 201));
    const exported = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${reportId}/export/github`,
      headers: headersA
    });
    assert.equal(exported.statusCode, 200);

    const canceled = paddleEvent("subscription.canceled", nowMs + 40000, {
      id: SUBSCRIPTION_ID,
      customer_id: CUSTOMER_ID,
      status: "canceled",
      custom_data: { userId: userA.id, plan: "pro" },
      current_billing_period: null
    });
    const canceledResponse = await sendWebhook(canceled, signPayload(canceled, signatureNow));
    assert.equal(canceledResponse.statusCode, 200);
    me = await app.inject({ method: "GET", url: "/api/v1/billing/me", headers: headersA });
    assert.deepEqual(me.json(), {
      billingEnabled: true,
      plan: "free",
      teamPlanAvailable: true,
      portalAvailable: true,
      subscription: {
        status: "canceled",
        currentPeriodEnd: new Date(reactivatedEndMs).toISOString()
      }
    });

    resetFetch(() => jsonResponse({ html_url: "https://github.com/acme/app/issues/12", number: 12 }, 201));
    const blockedAfterCancel = await app.inject({
      method: "POST",
      url: `/api/v1/reports/${reportId}/export/github`,
      headers: headersA
    });
    assert.equal(blockedAfterCancel.statusCode, 403);
    assert.equal(requests.length, 0);

    const unknownUser = paddleEvent("subscription.updated", nowMs + 50000, {
      id: "sub_unknownuser0000000000001",
      customer_id: "ctm_unknowncustomer0000000001",
      status: "active",
      custom_data: { userId: "utilisateur-inexistant", plan: "pro" }
    });
    const unknownResponse = await sendWebhook(unknownUser, signPayload(unknownUser, signatureNow));
    assert.equal(unknownResponse.statusCode, 200);
    assert.deepEqual(unknownResponse.json(), { received: true });

    const unknownEvent = paddleEvent("transaction.completed", nowMs + 60000, { id: TXN_ID });
    const unknownEventResponse = await sendWebhook(
      unknownEvent,
      signPayload(unknownEvent, signatureNow)
    );
    assert.equal(unknownEventResponse.statusCode, 200);
    assert.deepEqual(unknownEventResponse.json(), { received: true });

    me = await app.inject({ method: "GET", url: "/api/v1/billing/me", headers: headersA });
    assert.equal((me.json() as { plan: string }).plan, "free");

    // Sécurité : custom_data.plan est choisi par le payeur (Paddle.js public) et
    // ne peut jamais surclasser le prix réellement souscrit (Pro → Pro, pas Team).
    const userC = await register(app, `billing-c-${stamp}@example.com`);
    const proPriceClaimingTeam = paddleEvent("subscription.updated", nowMs + 70000, {
      id: "sub_pricesecure01",
      customer_id: "ctm_proprice0101",
      status: "active",
      custom_data: { userId: userC.id, plan: "team", binding: userBinding(userC.id) },
      items: [{ price: { id: PADDLE_PRICE }, quantity: 1 }]
    });
    assert.equal(
      (await sendWebhook(proPriceClaimingTeam, signPayload(proPriceClaimingTeam, signatureNow)))
        .statusCode,
      200
    );
    me = await app.inject({ method: "GET", url: "/api/v1/billing/me", headers: userC.headers });
    assert.equal((me.json() as { plan: string }).plan, "pro");

    // Sans signature HMAC valide, impossible de rattacher un abonnement Paddle.js
    // forgé au compte d'un autre utilisateur ou à un nouveau compte.
    const userD = await register(app, `billing-d-${stamp}@example.com`);
    const forgedBinding = paddleEvent("subscription.updated", nowMs + 80000, {
      id: "sub_bindingforged1",
      customer_id: "ctm_forgedbinding01",
      status: "active",
      custom_data: { userId: userD.id, plan: "team", binding: "0".repeat(43) },
      items: [{ price: { id: PADDLE_PRICE_TEAM }, quantity: 1 }]
    });
    assert.equal(
      (await sendWebhook(forgedBinding, signPayload(forgedBinding, signatureNow))).statusCode,
      200
    );
    me = await app.inject({ method: "GET", url: "/api/v1/billing/me", headers: userD.headers });
    assert.equal((me.json() as { plan: string }).plan, "free");

    const hijackAttempt = paddleEvent("subscription.updated", nowMs + 90000, {
      id: "sub_othercustomer01",
      customer_id: "ctm_othercustomer0001",
      status: "active",
      custom_data: { userId: userC.id, plan: "team" },
      items: [{ price: { id: PADDLE_PRICE_TEAM }, quantity: 1 }]
    });
    assert.equal(
      (await sendWebhook(hijackAttempt, signPayload(hijackAttempt, signatureNow))).statusCode,
      200
    );
    const conflictingCustomer = paddleEvent("subscription.updated", nowMs + 100000, {
      id: "sub_secondcustomer01",
      customer_id: "ctm_secondcustomer001",
      status: "active",
      custom_data: { userId: userC.id, plan: "team", binding: userBinding(userC.id) },
      items: [{ price: { id: PADDLE_PRICE_TEAM }, quantity: 1 }]
    });
    assert.equal(
      (await sendWebhook(conflictingCustomer, signPayload(conflictingCustomer, signatureNow)))
        .statusCode,
      200
    );
    me = await app.inject({ method: "GET", url: "/api/v1/billing/me", headers: userC.headers });
    assert.equal((me.json() as { plan: string }).plan, "pro");
    resetFetch();
  });
});

test("facturation désactivée sans configuration Paddle", async () => {
  const disabledApp = await buildApp(
    { ...testConfig, dbPath: ":memory:", paddle: null },
    { fetchImpl: fakeFetch }
  );

  try {
    const user = await register(disabledApp, `billing-disabled-${Date.now()}@example.com`);
    const headers = authHeaders(user);

    const catalog = await disabledApp.inject({ method: "GET", url: "/api/v1/billing/plans" });
    assert.equal(catalog.statusCode, 200);
    assert.equal((catalog.json() as { clientToken: string | null }).clientToken, null);
    assert.equal((catalog.json() as { billingEnabled: boolean }).billingEnabled, false);

    const me = await disabledApp.inject({
      method: "GET",
      url: "/api/v1/billing/me",
      headers
    });
    assert.equal(me.statusCode, 200);
    assert.deepEqual(me.json(), {
      billingEnabled: false,
      plan: "free",
      teamPlanAvailable: false,
      portalAvailable: false,
      subscription: null
    });

    const checkout = await disabledApp.inject({
      method: "POST",
      url: "/api/v1/billing/checkout",
      headers
    });
    assert.equal(checkout.statusCode, 503);
    assert.equal((checkout.json() as { error: { code: string } }).error.code, "BILLING_DISABLED");

    const portal = await disabledApp.inject({
      method: "POST",
      url: "/api/v1/billing/portal",
      headers
    });
    assert.equal(portal.statusCode, 503);

    const webhook = await disabledApp.inject({
      method: "POST",
      url: "/api/v1/billing/webhook",
      headers: { "content-type": "application/json" },
      payload: Buffer.from(
        JSON.stringify({
          event_id: "evt_disabled_1",
          event_type: "subscription.updated",
          occurred_at: new Date().toISOString(),
          data: {}
        })
      )
    });
    assert.equal(webhook.statusCode, 503);
    assert.equal((webhook.json() as { error: { code: string } }).error.code, "BILLING_DISABLED");
  } finally {
    await disabledApp.close();
  }
});

test("configuration Paddle : partielle, invalide ou incohérente refusée", () => {
  const base: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    JWT_SECRET: "0123456789abcdef0123456789abcdef",
    CORS_ORIGIN: WEB_ORIGIN
  };

  const withoutPaddle = loadConfig(base);
  assert.equal(withoutPaddle.paddle, null);

  const valid = loadConfig({
    ...base,
    CORS_ORIGIN: "https://app.bugclear.example/",
    PADDLE_API_KEY,
    PADDLE_WEBHOOK_SECRET,
    PADDLE_PRICE_PRO: PADDLE_PRICE,
    PADDLE_CLIENT_TOKEN,
    PADDLE_ENVIRONMENT: "sandbox"
  });
  assert.deepEqual(valid.paddle, {
    environment: "sandbox",
    apiKey: PADDLE_API_KEY,
    webhookSecret: PADDLE_WEBHOOK_SECRET,
    pricePro: PADDLE_PRICE,
    priceTeam: null,
    clientToken: PADDLE_CLIENT_TOKEN,
    webOrigin: "https://app.bugclear.example"
  });

  const withTeamPrice = loadConfig({
    ...base,
    PADDLE_API_KEY,
    PADDLE_WEBHOOK_SECRET,
    PADDLE_PRICE_PRO: PADDLE_PRICE,
    PADDLE_PRICE_TEAM,
    PADDLE_CLIENT_TOKEN
  });
  assert.equal(withTeamPrice.paddle?.priceTeam, PADDLE_PRICE_TEAM);
  assert.equal(withTeamPrice.paddle?.pricePro, PADDLE_PRICE);
  assert.equal(withTeamPrice.paddle?.environment, "sandbox");

  const live = loadConfig({
    ...base,
    PADDLE_API_KEY: PADDLE_LIVE_API_KEY,
    PADDLE_WEBHOOK_SECRET: "ntfset_livebugclear123456",
    PADDLE_PRICE_PRO: PADDLE_PRICE,
    PADDLE_CLIENT_TOKEN: PADDLE_LIVE_CLIENT_TOKEN,
    PADDLE_ENVIRONMENT: "live"
  });
  assert.equal(live.paddle?.environment, "live");
  assert.equal(live.paddle?.clientToken, PADDLE_LIVE_CLIENT_TOKEN);

  const partialBase = {
    ...base,
    PADDLE_API_KEY,
    PADDLE_WEBHOOK_SECRET,
    PADDLE_PRICE_PRO: PADDLE_PRICE,
    PADDLE_CLIENT_TOKEN
  };

  assert.throws(
    () => loadConfig({ ...base, PADDLE_PRICE_TEAM }),
    /ensemble/
  );

  assert.throws(
    () => loadConfig({ ...base, PADDLE_API_KEY }),
    /ensemble/
  );

  assert.throws(
    () => loadConfig({ ...partialBase, PADDLE_CLIENT_TOKEN: "" }),
    /ensemble/
  );

  assert.throws(
    () => loadConfig({ ...partialBase, PADDLE_PRICE_TEAM: "prod_team" }),
    /PADDLE_PRICE_TEAM/
  );

  assert.throws(
    () => loadConfig({ ...partialBase, PADDLE_API_KEY: "pk_test_public" }),
    /PADDLE_API_KEY/
  );

  assert.throws(
    () => loadConfig({ ...partialBase, PADDLE_API_KEY: PADDLE_LIVE_API_KEY }),
    /PADDLE_CLIENT_TOKEN/
  );

  assert.throws(
    () => loadConfig({ ...partialBase, PADDLE_ENVIRONMENT: "live" }),
    /PADDLE_ENVIRONMENT/
  );

  assert.throws(
    () => loadConfig({ ...partialBase, PADDLE_ENVIRONMENT: "production" }),
    /PADDLE_ENVIRONMENT/
  );

  assert.throws(
    () =>
      loadConfig({
        ...partialBase,
        PADDLE_WEBHOOK_SECRET: "mauvais"
      }),
    /PADDLE_WEBHOOK_SECRET/
  );

  assert.throws(
    () => loadConfig({ ...partialBase, PADDLE_PRICE_PRO: "prod_123" }),
    /PADDLE_PRICE_PRO/
  );

  assert.throws(
    () => loadConfig({ ...partialBase, PADDLE_CLIENT_TOKEN: "live_jetonlive12345" }),
    /PADDLE_CLIENT_TOKEN/
  );

  assert.throws(
    () => loadConfig({ ...partialBase, PADDLE_CLIENT_TOKEN: "public" }),
    /PADDLE_CLIENT_TOKEN/
  );
});
