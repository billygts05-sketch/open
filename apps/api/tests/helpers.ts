import assert from "node:assert/strict";

export const TEST_PASSWORD = "correct-horse-battery";

export interface SessionHeaders {
  cookie: string;
  "x-csrf-token": string;
}

export interface TestSession {
  sessionCookie: string;
  csrfToken: string;
  headers: SessionHeaders;
}

interface InjectableResponse {
  headers: Record<string, string | string[] | undefined>;
}

function readSetCookies(response: InjectableResponse): string[] {
  const raw = response.headers["set-cookie"];

  if (Array.isArray(raw)) {
    return raw;
  }

  return typeof raw === "string" ? [raw] : [];
}

/**
 * Extrait les cookies de session et CSRF d'une réponse d'inscription/connexion.
 * Le jeton de session n'est jamais renvoyé dans le corps JSON.
 */
export function sessionFromResponse(response: InjectableResponse): TestSession {
  let sessionCookie = "";
  let csrfToken = "";

  for (const entry of readSetCookies(response)) {
    const pair = entry.split(";")[0] ?? "";
    const separator = pair.indexOf("=");

    if (separator <= 0) {
      continue;
    }

    const name = pair.slice(0, separator).trim();
    const value = decodeURIComponent(pair.slice(separator + 1).trim());

    if (name === "bugclear_session") {
      sessionCookie = value;
    } else if (name === "bugclear_csrf") {
      csrfToken = value;
    }
  }

  assert.ok(sessionCookie.length > 0, "cookie de session absent de la réponse");
  assert.ok(csrfToken.length > 0, "cookie CSRF absent de la réponse");

  return {
    sessionCookie,
    csrfToken,
    headers: {
      cookie: `bugclear_session=${sessionCookie}; bugclear_csrf=${csrfToken}`,
      "x-csrf-token": csrfToken
    }
  };
}

export function readSetCookieHeader(
  response: InjectableResponse,
  cookieName: string
): string | null {
  for (const entry of readSetCookies(response)) {
    const pair = entry.split(";")[0] ?? "";
    const separator = pair.indexOf("=");

    if (separator > 0 && pair.slice(0, separator).trim() === cookieName) {
      return entry;
    }
  }

  return null;
}
