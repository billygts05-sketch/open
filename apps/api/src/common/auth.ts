import { randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Database } from "../database/db.js";

export const SESSION_COOKIE = "bugclear_session";
export const CSRF_COOKIE = "bugclear_csrf";
export const CSRF_HEADER = "x-csrf-token";
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

const CSRF_TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface AuthUser {
  sub: string;
  email?: string;
}

export interface SessionCookieOptions {
  secure: boolean;
}

function sameCsrfToken(left: string, right: string): boolean {
  if (!CSRF_TOKEN_PATTERN.test(left) || !CSRF_TOKEN_PATTERN.test(right)) {
    return false;
  }

  const leftBytes = Buffer.from(left, "hex");
  const rightBytes = Buffer.from(right, "hex");

  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

export function setSessionCookies(
  reply: FastifyReply,
  token: string,
  options: SessionCookieOptions
): void {
  reply.setCookie(SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    secure: options.secure,
    sameSite: "strict",
    maxAge: SESSION_MAX_AGE_SECONDS
  });
  reply.setCookie(CSRF_COOKIE, randomBytes(32).toString("hex"), {
    path: "/",
    httpOnly: false,
    secure: options.secure,
    sameSite: "strict",
    maxAge: SESSION_MAX_AGE_SECONDS
  });
}

export function clearSessionCookies(
  reply: FastifyReply,
  options: SessionCookieOptions
): void {
  reply.clearCookie(SESSION_COOKIE, {
    path: "/",
    httpOnly: true,
    secure: options.secure,
    sameSite: "strict"
  });
  reply.clearCookie(CSRF_COOKIE, {
    path: "/",
    httpOnly: false,
    secure: options.secure,
    sameSite: "strict"
  });
}

function hasValidCsrfToken(request: FastifyRequest): boolean {
  const cookieToken = request.cookies[CSRF_COOKIE];
  const headerToken = request.headers[CSRF_HEADER];

  return (
    typeof cookieToken === "string" &&
    typeof headerToken === "string" &&
    sameCsrfToken(cookieToken, headerToken)
  );
}

function sendUnauthorized(reply: FastifyReply) {
  return reply.code(401).send({
    error: {
      code: "UNAUTHORIZED",
      message: "Authentification requise."
    }
  });
}

/**
 * Vérifie la session à chaque requête protégée :
 * - jeton JWT lu uniquement dans le cookie httpOnly (jamais dans un en-tête) ;
 * - compte toujours existant et version de session (`pwv`) identique à `users.token_version`,
 *   ce qui invalide immédiatement les sessions après réinitialisation du mot de passe
 *   ou suppression du compte ;
 * - jeton CSRF double-submit sur les méthodes non sûres.
 */
export function createAuthenticate(db: Database) {
  const selectUser = db.prepare("SELECT token_version FROM users WHERE id = ?");

  return async function authenticate(request: FastifyRequest, reply: FastifyReply) {
    try {
      await request.jwtVerify({ onlyCookie: true });
    } catch {
      return sendUnauthorized(reply);
    }

    const payload = request.user as { sub?: unknown; pwv?: unknown } | undefined;

    if (!payload || typeof payload.sub !== "string" || payload.sub.length === 0) {
      return sendUnauthorized(reply);
    }

    const user = selectUser.get(payload.sub) as { token_version: number } | undefined;
    const tokenVersion =
      typeof payload.pwv === "number" && Number.isInteger(payload.pwv) ? payload.pwv : 0;

    if (!user || user.token_version !== tokenVersion) {
      return sendUnauthorized(reply);
    }

    if (!SAFE_METHODS.has(request.method.toUpperCase()) && !hasValidCsrfToken(request)) {
      return reply.code(403).send({
        error: {
          code: "CSRF_INVALID",
          message: "Jeton de protection CSRF manquant ou invalide."
        }
      });
    }
  };
}

export function getAuthUser(request: FastifyRequest): AuthUser {
  const user = request.user as Partial<AuthUser> | undefined;

  if (!user || typeof user.sub !== "string" || user.sub.length === 0) {
    throw new Error("Contexte d'authentification invalide.");
  }

  return {
    sub: user.sub,
    email: typeof user.email === "string" ? user.email : undefined
  };
}
