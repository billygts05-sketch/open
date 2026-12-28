import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { setSessionCookies, type SessionCookieOptions } from "../../common/auth.js";
import {
  ExternalServiceError,
  externalRequest,
  parseJsonObject,
  type FetchLike
} from "../../common/http.js";
import type { GoogleAuthConfig } from "../../config/env.js";
import type { Database } from "../../database/db.js";
import { EXTERNAL_AUTH_PASSWORD } from "./password.js";

export const OAUTH_STATE_COOKIE = "bugclear_oauth_state";

const AUTHORIZE_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo";
const GOOGLE_SERVICE = "Google";
const STATE_TTL_SECONDS = 600;
const STATE_COOKIE_PATH = "/api/v1/auth/google";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STATE_PATTERN = /^[0-9a-f]{64}$/;

type GoogleAuthResult =
  | "google-success"
  | "google-cancelled"
  | "google-error"
  | "google-conflict"
  | "google-unavailable";

interface GoogleStatePayload {
  purpose: "google-oauth";
  state: string;
  verifier: string;
}

interface GoogleUserRow {
  id: string;
  email: string;
  password_hash: string;
  token_version: number;
  google_sub: string | null;
}

export interface GoogleAuthRouteOptions extends SessionCookieOptions {
  google: GoogleAuthConfig;
  webOrigin: string;
  fetchImpl: FetchLike;
  signSession: (user: { id: string; email: string; tokenVersion: number }) => string;
}

function isGoogleStatePayload(value: unknown): value is GoogleStatePayload {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    candidate.purpose === "google-oauth" &&
    typeof candidate.state === "string" &&
    STATE_PATTERN.test(candidate.state) &&
    typeof candidate.verifier === "string" &&
    candidate.verifier.length >= 43 &&
    candidate.verifier.length <= 128
  );
}

function sameState(left: string, right: string): boolean {
  if (!STATE_PATTERN.test(left) || !STATE_PATTERN.test(right)) {
    return false;
  }

  const leftBytes = Buffer.from(left, "hex");
  const rightBytes = Buffer.from(right, "hex");

  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function redirectToApp(reply: FastifyReply, webOrigin: string, result: GoogleAuthResult) {
  return reply.redirect(`${webOrigin}/?auth=${result}`, 302);
}

function clearStateCookie(reply: FastifyReply, options: SessionCookieOptions): void {
  reply.clearCookie(OAUTH_STATE_COOKIE, {
    path: STATE_COOKIE_PATH,
    httpOnly: true,
    secure: options.secure,
    sameSite: "lax"
  });
}

export function registerGoogleAuthRoutes(
  app: FastifyInstance,
  db: Database,
  options: GoogleAuthRouteOptions
): void {
  const { google } = options;

  app.get(
    "/api/v1/auth/google/start",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (_request, reply) => {
      const state = randomBytes(32).toString("hex");
      const verifier = randomBytes(32).toString("base64url");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const signedState = app.jwt.sign(
        { purpose: "google-oauth", state, verifier } satisfies GoogleStatePayload,
        { expiresIn: STATE_TTL_SECONDS }
      );

      reply.setCookie(OAUTH_STATE_COOKIE, signedState, {
        path: STATE_COOKIE_PATH,
        httpOnly: true,
        secure: options.secure,
        sameSite: "lax",
        maxAge: STATE_TTL_SECONDS
      });

      const authorizeUrl = new URL(AUTHORIZE_ENDPOINT);
      authorizeUrl.searchParams.set("client_id", google.clientId);
      authorizeUrl.searchParams.set("redirect_uri", google.redirectUri);
      authorizeUrl.searchParams.set("response_type", "code");
      authorizeUrl.searchParams.set("scope", "openid email profile");
      authorizeUrl.searchParams.set("state", state);
      authorizeUrl.searchParams.set("code_challenge", challenge);
      authorizeUrl.searchParams.set("code_challenge_method", "S256");
      authorizeUrl.searchParams.set("prompt", "select_account");

      return reply.redirect(authorizeUrl.toString(), 302);
    }
  );

  app.get(
    "/api/v1/auth/google/callback",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const query = request.query as Record<string, unknown>;
      const returnedState = typeof query.state === "string" ? query.state : "";
      const code = typeof query.code === "string" ? query.code : "";
      const googleError = typeof query.error === "string" ? query.error : "";
      const stateCookie = request.cookies[OAUTH_STATE_COOKIE] ?? "";
      clearStateCookie(reply, options);

      if (googleError.length > 0) {
        return redirectToApp(reply, options.webOrigin, "google-cancelled");
      }

      if (
        !STATE_PATTERN.test(returnedState) ||
        code.length === 0 ||
        code.length > 2048 ||
        stateCookie.length === 0
      ) {
        return redirectToApp(reply, options.webOrigin, "google-error");
      }

      let statePayload: unknown;

      try {
        statePayload = app.jwt.verify(stateCookie);
      } catch {
        return redirectToApp(reply, options.webOrigin, "google-error");
      }

      if (
        !isGoogleStatePayload(statePayload) ||
        !sameState(statePayload.state, returnedState)
      ) {
        return redirectToApp(reply, options.webOrigin, "google-error");
      }

      try {
        const tokenResponse = await externalRequest(
          options.fetchImpl,
          GOOGLE_SERVICE,
          TOKEN_ENDPOINT,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              Accept: "application/json"
            },
            body: new URLSearchParams({
              code,
              client_id: google.clientId,
              client_secret: google.clientSecret,
              redirect_uri: google.redirectUri,
              grant_type: "authorization_code",
              code_verifier: statePayload.verifier
            }).toString()
          }
        );
        const tokenPayload = parseJsonObject(tokenResponse.text, GOOGLE_SERVICE);
        const accessToken =
          typeof tokenPayload.access_token === "string" ? tokenPayload.access_token : "";

        if (accessToken.length === 0 || accessToken.length > 4096) {
          throw new ExternalServiceError(GOOGLE_SERVICE);
        }

        const userInfoResponse = await externalRequest(
          options.fetchImpl,
          GOOGLE_SERVICE,
          USERINFO_ENDPOINT,
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              Accept: "application/json"
            }
          }
        );
        const userInfo = parseJsonObject(userInfoResponse.text, GOOGLE_SERVICE);
        const googleSub = typeof userInfo.sub === "string" ? userInfo.sub.trim() : "";
        const googleEmail =
          typeof userInfo.email === "string" ? userInfo.email.trim().toLowerCase() : "";

        if (
          googleSub.length === 0 ||
          googleSub.length > 255 ||
          /[\s\u0000-\u001f\u007f]/.test(googleSub) ||
          googleEmail.length > 254 ||
          !EMAIL_PATTERN.test(googleEmail) ||
          userInfo.email_verified !== true
        ) {
          return redirectToApp(reply, options.webOrigin, "google-error");
        }

        let user: GoogleUserRow | undefined;
        let conflict = false;

        db.exec("BEGIN IMMEDIATE");

        try {
          user = db
            .prepare(
              "SELECT id, email, password_hash, token_version, google_sub FROM users WHERE google_sub = ?"
            )
            .get(googleSub) as GoogleUserRow | undefined;

          if (!user) {
            const byEmail = db
              .prepare(
                "SELECT id, email, password_hash, token_version, google_sub FROM users WHERE email = ?"
              )
              .get(googleEmail) as GoogleUserRow | undefined;

            if (byEmail && byEmail.google_sub !== null && byEmail.google_sub !== googleSub) {
              conflict = true;
            } else if (byEmail) {
              db.prepare("UPDATE users SET google_sub = ? WHERE id = ?").run(
                googleSub,
                byEmail.id
              );
              user = { ...byEmail, google_sub: googleSub };
            } else {
              const id = randomUUID();
              const createdAt = new Date().toISOString();

              db.prepare(
                "INSERT INTO users (id, email, password_hash, created_at, google_sub) VALUES (?, ?, ?, ?, ?)"
              ).run(id, googleEmail, EXTERNAL_AUTH_PASSWORD, createdAt, googleSub);
              user = {
                id,
                email: googleEmail,
                password_hash: EXTERNAL_AUTH_PASSWORD,
                token_version: 0,
                google_sub: googleSub
              };
            }
          }

          if (conflict) {
            db.exec("ROLLBACK");
          } else {
            db.exec("COMMIT");
          }
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }

        if (conflict || !user) {
          return redirectToApp(reply, options.webOrigin, "google-conflict");
        }

        const sessionToken = options.signSession({
          id: user.id,
          email: user.email,
          tokenVersion: user.token_version
        });
        setSessionCookies(reply, sessionToken, { secure: options.secure });

        return redirectToApp(reply, options.webOrigin, "google-success");
      } catch (error) {
        if (error instanceof ExternalServiceError) {
          request.log.warn(
            { service: error.service },
            "Échec de la connexion Google"
          );
          return redirectToApp(reply, options.webOrigin, "google-unavailable");
        }

        throw error;
      }
    }
  );
}
