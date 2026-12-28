import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { FetchLike } from "../src/common/http.js";
import type { AppConfig, GoogleAuthConfig } from "../src/config/env.js";
import {
  readSetCookieHeader,
  sessionFromResponse,
  TEST_PASSWORD,
  type TestSession
} from "./helpers.js";

const WEB_ORIGIN = "http://localhost:5173";
const JWT_SECRET = "test-secret-0123456789abcdef0123456789abcdef";
const googleConfig: GoogleAuthConfig = {
  clientId: "1234567890-abc.apps.googleusercontent.com",
  clientSecret: "GOCSPX-test-secret-123",
  redirectUri: `${WEB_ORIGIN}/api/v1/auth/google/callback`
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
    paddle: null,
    email: null,
    google: googleConfig,
    pricing: { proCents: 900, teamCents: 2900 },
    ...overrides
  };
}

interface GoogleMockUser {
  sub: string;
  email: string;
  email_verified: boolean;
}

interface CapturedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

function createGoogleFetchMock() {
  const calls: CapturedCall[] = [];
  let tokenStatus = 200;
  let user: GoogleMockUser = {
    sub: "google-sub-1",
    email: "google.user@example.com",
    email_verified: true
  };

  const fetchImpl: FetchLike = async (input, init) => {
    const headers: Record<string, string> = {};

    if (init?.headers) {
      const entries =
        init.headers instanceof Headers
          ? [...init.headers.entries()]
          : Array.isArray(init.headers)
            ? init.headers
            : Object.entries(init.headers as Record<string, string>);

      for (const [key, value] of entries) {
        headers[key.toLowerCase()] = value;
      }
    }

    calls.push({
      url: input,
      method: (init?.method ?? "GET").toUpperCase(),
      headers,
      body: typeof init?.body === "string" ? init.body : ""
    });

    if (input === "https://oauth2.googleapis.com/token") {
      if (tokenStatus !== 200) {
        return new Response(JSON.stringify({ error: "invalid_grant" }), {
          status: tokenStatus,
          headers: { "content-type": "application/json" }
        });
      }

      return new Response(
        JSON.stringify({ access_token: "google-access-token-123", token_type: "Bearer" }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }

    if (input === "https://openidconnect.googleapis.com/v1/userinfo") {
      return new Response(JSON.stringify(user), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }

    throw new Error(`appel inattendu : ${input}`);
  };

  return {
    fetchImpl,
    calls,
    setUser(next: GoogleMockUser) {
      user = next;
    },
    setTokenStatus(status: number) {
      tokenStatus = status;
    },
    reset() {
      calls.length = 0;
      tokenStatus = 200;
    }
  };
}

function cookieValue(setCookie: string): string {
  const pair = setCookie.split(";")[0] ?? "";
  return decodeURIComponent(pair.slice(pair.indexOf("=") + 1).trim());
}

async function startGoogle(app: FastifyInstance) {
  const start = await app.inject({ method: "GET", url: "/api/v1/auth/google/start" });
  assert.equal(start.statusCode, 302);
  const location = new URL(String(start.headers.location));
  const setCookie = readSetCookieHeader(start, "bugclear_oauth_state");
  assert.ok(setCookie, "cookie d'état OAuth absent");

  return {
    location,
    state: location.searchParams.get("state") ?? "",
    stateCookie: cookieValue(setCookie),
    rawStateCookie: setCookie
  };
}

async function googleCallback(
  app: FastifyInstance,
  state: string,
  code: string,
  stateCookie?: string
) {
  return app.inject({
    method: "GET",
    url: `/api/v1/auth/google/callback?state=${encodeURIComponent(state)}&code=${encodeURIComponent(code)}`,
    headers: stateCookie !== undefined ? { cookie: `bugclear_oauth_state=${stateCookie}` } : {}
  });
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

test("connexion Google : bouton masqué sans configuration", async () => {
  const app = await buildApp(makeConfig(":memory:", { google: null }));

  try {
    const options = await app.inject({ method: "GET", url: "/api/v1/auth/options" });
    assert.deepEqual(options.json(), { passwordResetEnabled: false, googleEnabled: false });

    const start = await app.inject({ method: "GET", url: "/api/v1/auth/google/start" });
    assert.equal(start.statusCode, 404);
  } finally {
    await app.close();
  }
});

test("connexion Google : flux code + PKCE, création de compte et suppression", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "bugclear-google-"));
  const dbPath = join(tempDir, "test.db");
  const mock = createGoogleFetchMock();
  const logs: string[] = [];
  const app = await buildApp(
    makeConfig(dbPath, { logLevel: "info" }),
    { fetchImpl: mock.fetchImpl, logStream: { write: (message) => logs.push(message) } }
  );

  try {
    const options = await app.inject({ method: "GET", url: "/api/v1/auth/options" });
    assert.deepEqual(options.json(), { passwordResetEnabled: false, googleEnabled: true });

    const { location, state, stateCookie, rawStateCookie } = await startGoogle(app);
    assert.equal(location.origin + location.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
    assert.equal(location.searchParams.get("client_id"), googleConfig.clientId);
    assert.equal(location.searchParams.get("redirect_uri"), googleConfig.redirectUri);
    assert.equal(location.searchParams.get("response_type"), "code");
    assert.equal(location.searchParams.get("scope"), "openid email profile");
    assert.equal(location.searchParams.get("code_challenge_method"), "S256");
    assert.equal((location.searchParams.get("code_challenge") ?? "").length, 43);
    assert.match(state, /^[0-9a-f]{64}$/);
    assert.match(rawStateCookie, /HttpOnly/i);
    assert.match(rawStateCookie, /SameSite=Lax/i);
    assert.match(rawStateCookie, /Path=\/api\/v1\/auth\/google/i);
    assert.match(rawStateCookie, /Max-Age=600/i);

    // État absent ou erroné : refus avant tout appel à Google.
    const noCookie = await googleCallback(app, state, "code-123");
    assert.equal(noCookie.statusCode, 302);
    assert.equal(noCookie.headers.location, `${WEB_ORIGIN}/?auth=google-error`);
    assert.equal(readSetCookieHeader(noCookie, "bugclear_session"), null);
    assert.equal(mock.calls.length, 0);

    const tampered = await googleCallback(app, `${state.slice(0, 62)}ff`, "code-123", stateCookie);
    assert.equal(tampered.headers.location, `${WEB_ORIGIN}/?auth=google-error`);
    assert.equal(mock.calls.length, 0);

    const callback = await googleCallback(app, state, "code-123", stateCookie);
    assert.equal(callback.statusCode, 302);
    assert.equal(callback.headers.location, `${WEB_ORIGIN}/?auth=google-success`);
    assert.match(
      String(readSetCookieHeader(callback, "bugclear_oauth_state")),
      /Expires=Thu, 01 Jan 1970/i
    );
    const session = sessionFromResponse(callback);

    const tokenCall = mock.calls.find((call) => call.url === "https://oauth2.googleapis.com/token");
    assert.ok(tokenCall);
    assert.equal(tokenCall.method, "POST");
    assert.match(tokenCall.headers["content-type"] ?? "", /application\/x-www-form-urlencoded/);
    const tokenForm = new URLSearchParams(tokenCall.body);
    assert.equal(tokenForm.get("code"), "code-123");
    assert.equal(tokenForm.get("client_id"), googleConfig.clientId);
    assert.equal(tokenForm.get("client_secret"), googleConfig.clientSecret);
    assert.equal(tokenForm.get("redirect_uri"), googleConfig.redirectUri);
    assert.equal(tokenForm.get("grant_type"), "authorization_code");
    assert.equal((tokenForm.get("code_verifier") ?? "").length, 43);
    assert.equal(logs.includes("code-123"), false, "le code OAuth ne doit pas être journalisé");
    assert.equal(logs.includes(state), false, "l'état OAuth ne doit pas être journalisé");

    const userInfoCall = mock.calls.find(
      (call) => call.url === "https://openidconnect.googleapis.com/v1/userinfo"
    );
    assert.ok(userInfoCall);
    assert.equal(userInfoCall.headers.authorization, "Bearer google-access-token-123");

    const me = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: session.headers
    });
    assert.equal(me.statusCode, 200);
    const meBody = me.json() as { user: { id: string; email: string; hasPassword: boolean } };
    assert.equal(meBody.user.email, "google.user@example.com");
    assert.equal(meBody.user.hasPassword, false);

    // Aucun mot de passe utilisable pour un compte créé via Google.
    const passwordLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "google.user@example.com", password: TEST_PASSWORD }
    });
    assert.equal(passwordLogin.statusCode, 401);

    // Suppression : confirmation explicite obligatoire sans mot de passe.
    const deleteWithoutConfirmation = await app.inject({
      method: "DELETE",
      url: "/api/v1/auth/account",
      headers: session.headers,
      payload: {}
    });
    assert.equal(deleteWithoutConfirmation.statusCode, 400);
    assert.equal(
      (deleteWithoutConfirmation.json() as { error: { code: string } }).error.code,
      "CONFIRMATION_REQUIRED"
    );

    const deleteWrongConfirmation = await app.inject({
      method: "DELETE",
      url: "/api/v1/auth/account",
      headers: session.headers,
      payload: { confirmation: "supprimer" }
    });
    assert.equal(deleteWrongConfirmation.statusCode, 400);

    const deleted = await app.inject({
      method: "DELETE",
      url: "/api/v1/auth/account",
      headers: session.headers,
      payload: { confirmation: "SUPPRIMER" }
    });
    assert.equal(deleted.statusCode, 204);

    const afterDelete = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: session.headers
    });
    assert.equal(afterDelete.statusCode, 401);
  } finally {
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("connexion Google : rattachement par email vérifié, conflit et erreurs", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "bugclear-google-link-"));
  const dbPath = join(tempDir, "test.db");
  const mock = createGoogleFetchMock();
  const app = await buildApp(makeConfig(dbPath), { fetchImpl: mock.fetchImpl });

  try {
    const existing = await register(app, "link@example.com");
    mock.setUser({ sub: "google-sub-link", email: "Link@Example.com", email_verified: true });
    const started = await startGoogle(app);
    const callback = await googleCallback(app, started.state, "code-link", started.stateCookie);
    assert.equal(callback.headers.location, `${WEB_ORIGIN}/?auth=google-success`);
    const session = sessionFromResponse(callback);

    const me = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: session.headers
    });
    assert.equal(me.statusCode, 200);
    const body = me.json() as { user: { id: string; email: string; hasPassword: boolean } };
    assert.equal(body.user.id, existing.id);
    assert.equal(body.user.hasPassword, true);

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "link@example.com", password: TEST_PASSWORD }
    });
    assert.equal(login.statusCode, 200);

    // Compte déjà rattaché à un autre identifiant Google : conflit refusé.
    const db = new DatabaseSync(dbPath);
    db.prepare("UPDATE users SET google_sub = 'autre-google-sub' WHERE id = ?").run(existing.id);
    db.close();

    mock.setUser({ sub: "google-sub-autre", email: "link@example.com", email_verified: true });
    const conflictStart = await startGoogle(app);
    const conflict = await googleCallback(
      app,
      conflictStart.state,
      "code-conflict",
      conflictStart.stateCookie
    );
    assert.equal(conflict.headers.location, `${WEB_ORIGIN}/?auth=google-conflict`);
    assert.equal(readSetCookieHeader(conflict, "bugclear_session"), null);

    // Email non vérifié : aucun compte créé ni session.
    mock.setUser({ sub: "google-sub-unverified", email: "neuf@example.com", email_verified: false });
    const unverifiedStart = await startGoogle(app);
    const unverified = await googleCallback(
      app,
      unverifiedStart.state,
      "code-unverified",
      unverifiedStart.stateCookie
    );
    assert.equal(unverified.headers.location, `${WEB_ORIGIN}/?auth=google-error`);
    assert.equal(readSetCookieHeader(unverified, "bugclear_session"), null);

    // Refus côté Google (bouton annuler).
    const cancelled = await app.inject({
      method: "GET",
      url: "/api/v1/auth/google/callback?error=access_denied",
      headers: { cookie: `bugclear_oauth_state=${conflictStart.stateCookie}` }
    });
    assert.equal(cancelled.statusCode, 302);
    assert.equal(cancelled.headers.location, `${WEB_ORIGIN}/?auth=google-cancelled`);
    assert.equal(readSetCookieHeader(cancelled, "bugclear_session"), null);

    // Échec du service Google : message générique, aucune session.
    mock.setTokenStatus(503);
    const unavailableStart = await startGoogle(app);
    const unavailable = await googleCallback(
      app,
      unavailableStart.state,
      "code-unavailable",
      unavailableStart.stateCookie
    );
    assert.equal(unavailable.statusCode, 302);
    assert.equal(unavailable.headers.location, `${WEB_ORIGIN}/?auth=google-unavailable`);
    assert.equal(readSetCookieHeader(unavailable, "bugclear_session"), null);
  } finally {
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
