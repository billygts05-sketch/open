import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import {
  clearSessionCookies,
  createAuthenticate,
  getAuthUser,
  setSessionCookies,
  type SessionCookieOptions
} from "../../common/auth.js";
import type { EmailSender } from "../../common/email.js";
import { ExternalServiceError, type FetchLike } from "../../common/http.js";
import type { GoogleAuthConfig, PaddleConfig } from "../../config/env.js";
import type { Database } from "../../database/db.js";
import { getSubscription } from "../billing/repository.js";
import { cancelPaddleSubscription } from "../billing/paddle.js";
import { buildAccountExport, deleteAccountData } from "./account.js";
import { registerGoogleAuthRoutes } from "./google.js";
import { hashPassword, hasPasswordCredential, verifyPassword } from "./password.js";

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  created_at: string;
  token_version: number;
}

export interface AuthRouteOptions extends SessionCookieOptions {
  /** Origine publique de l'interface (lien de réinitialisation). */
  webOrigin: string;
  /** Envoi d'emails transactionnels ; null = mot de passe oublié désactivé. */
  emailSender: EmailSender | null;
  paddle: PaddleConfig | null;
  google: GoogleAuthConfig | null;
  fetchImpl: FetchLike;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DUMMY_HASH = `scrypt$${"00".repeat(16)}$${"00".repeat(64)}`;
const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

const credentialsBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["email", "password"],
  properties: {
    email: { type: "string", minLength: 5, maxLength: 254 },
    password: { type: "string", minLength: 12, maxLength: 128 }
  }
} as const;

const forgotPasswordBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["email"],
  properties: {
    email: { type: "string", minLength: 5, maxLength: 254 }
  }
} as const;

const resetPasswordBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["token", "password"],
  properties: {
    token: { type: "string", minLength: 64, maxLength: 64, pattern: "^[0-9a-f]{64}$" },
    password: { type: "string", minLength: 12, maxLength: 128 }
  }
} as const;

const deleteAccountBodySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    password: { type: "string", maxLength: 128 },
    confirmation: { type: "string", maxLength: 20 }
  }
} as const;

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function hashResetToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function registerAuthRoutes(
  app: FastifyInstance,
  db: Database,
  options: AuthRouteOptions
): void {
  const cookieOptions: SessionCookieOptions = { secure: options.secure };
  const authenticate = createAuthenticate(db);

  function signSession(user: { id: string; email: string; tokenVersion: number }): string {
    return app.jwt.sign({ sub: user.id, email: user.email, pwv: user.tokenVersion });
  }

  app.get("/api/v1/auth/options", async (_request, reply) => {
    return reply.send({
      passwordResetEnabled: options.emailSender !== null,
      googleEnabled: options.google !== null
    });
  });

  app.post(
    "/api/v1/auth/register",
    {
      schema: { body: credentialsBodySchema },
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } }
    },
    async (request, reply) => {
      const body = request.body as { email: string; password: string };
      const email = normalizeEmail(body.email);

      if (!EMAIL_PATTERN.test(email)) {
        return reply.code(400).send({
          error: {
            code: "INVALID_EMAIL",
            message: "Adresse email invalide."
          }
        });
      }

      const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email) as
        | { id: string }
        | undefined;

      if (existing) {
        return reply.code(409).send({
          error: {
            code: "EMAIL_TAKEN",
            message: "Un compte existe déjà avec cet email."
          }
        });
      }

      const passwordHash = await hashPassword(body.password);
      const id = randomUUID();
      const createdAt = new Date().toISOString();

      db.prepare(
        "INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)"
      ).run(id, email, passwordHash, createdAt);

      const token = signSession({ id, email, tokenVersion: 0 });
      setSessionCookies(reply, token, cookieOptions);

      return reply.code(201).send({
        user: { id, email, hasPassword: true }
      });
    }
  );

  app.post(
    "/api/v1/auth/login",
    {
      schema: { body: credentialsBodySchema },
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } }
    },
    async (request, reply) => {
      const body = request.body as { email: string; password: string };
      const email = normalizeEmail(body.email);

      const user = db
        .prepare(
          "SELECT id, email, password_hash, created_at, token_version FROM users WHERE email = ?"
        )
        .get(email) as UserRow | undefined;

      const passwordMatches = await verifyPassword(
        body.password,
        user && hasPasswordCredential(user.password_hash) ? user.password_hash : DUMMY_HASH
      );

      if (!user || !passwordMatches) {
        return reply.code(401).send({
          error: {
            code: "INVALID_CREDENTIALS",
            message: "Email ou mot de passe incorrect."
          }
        });
      }

      const token = signSession({
        id: user.id,
        email: user.email,
        tokenVersion: user.token_version
      });
      setSessionCookies(reply, token, cookieOptions);

      return reply.send({
        user: { id: user.id, email: user.email, hasPassword: true }
      });
    }
  );

  app.post(
    "/api/v1/auth/logout",
    { preHandler: authenticate },
    async (_request, reply) => {
      clearSessionCookies(reply, cookieOptions);
      return reply.code(204).send();
    }
  );

  app.get("/api/v1/auth/me", { preHandler: authenticate }, async (request, reply) => {
    const authUser = getAuthUser(request);
    const user = db
      .prepare("SELECT id, email, password_hash, created_at FROM users WHERE id = ?")
      .get(authUser.sub) as
      | { id: string; email: string; password_hash: string; created_at: string }
      | undefined;

    if (!user) {
      return reply.code(401).send({
        error: {
          code: "UNAUTHORIZED",
          message: "Authentification requise."
        }
      });
    }

    return reply.send({
      user: {
        id: user.id,
        email: user.email,
        createdAt: user.created_at,
        hasPassword: hasPasswordCredential(user.password_hash)
      }
    });
  });

  app.post(
    "/api/v1/auth/forgot-password",
    {
      schema: { body: forgotPasswordBodySchema },
      config: { rateLimit: { max: 5, timeWindow: "1 minute" } }
    },
    async (request, reply) => {
      const emailSender = options.emailSender;

      if (!emailSender) {
        return reply.code(503).send({
          error: {
            code: "EMAIL_DISABLED",
            message: "La réinitialisation par email est momentanément indisponible."
          }
        });
      }

      const body = request.body as { email: string };
      const email = normalizeEmail(body.email);

      if (!EMAIL_PATTERN.test(email)) {
        return reply.code(400).send({
          error: { code: "INVALID_EMAIL", message: "Adresse email invalide." }
        });
      }

      const user = db.prepare("SELECT id, email FROM users WHERE email = ?").get(email) as
        | { id: string; email: string }
        | undefined;

      if (user) {
        const token = randomBytes(32).toString("hex");
        const tokenHash = hashResetToken(token);
        const now = Date.now();
        const createdAt = new Date(now).toISOString();
        const expiresAt = new Date(now + RESET_TOKEN_TTL_MS).toISOString();

        db.exec("BEGIN IMMEDIATE");

        try {
          db.prepare("DELETE FROM password_reset_tokens WHERE user_id = ?").run(user.id);
          db.prepare("DELETE FROM password_reset_tokens WHERE expires_at < ?").run(createdAt);
          db.prepare(
            "INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)"
          ).run(tokenHash, user.id, expiresAt, createdAt);
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }

        const resetLink = `${options.webOrigin}/?reset=${token}`;

        try {
          await emailSender({
            to: user.email,
            subject: "Réinitialisation de votre mot de passe BugClear",
            text: [
              "Bonjour,",
              "",
              "Une réinitialisation de mot de passe a été demandée pour votre compte BugClear.",
              "Ouvrez ce lien dans les 30 minutes pour définir un nouveau mot de passe :",
              resetLink,
              "",
              "Si vous n'êtes pas à l'origine de cette demande, ignorez cet email : votre mot de passe reste inchangé.",
              "",
              "L'équipe BugClear"
            ].join("\n")
          });
        } catch (error) {
          request.log.warn(
            { service: error instanceof ExternalServiceError ? error.service : "Email" },
            "Échec de l'envoi de l'email de réinitialisation"
          );
        }
      }

      // Réponse identique que le compte existe ou non (pas d'énumération d'emails).
      return reply.code(202).send({
        message: "Si un compte existe avec cet email, un lien de réinitialisation a été envoyé."
      });
    }
  );

  app.post(
    "/api/v1/auth/reset-password",
    {
      schema: { body: resetPasswordBodySchema },
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } }
    },
    async (request, reply) => {
      const body = request.body as { token: string; password: string };
      const tokenHash = hashResetToken(body.token);
      const nowIso = new Date().toISOString();

      const existing = db
        .prepare(
          `SELECT t.user_id, t.expires_at
           FROM password_reset_tokens t
           JOIN users u ON u.id = t.user_id
           WHERE t.token_hash = ?`
        )
        .get(tokenHash) as { user_id: string; expires_at: string } | undefined;

      if (!existing || existing.expires_at <= nowIso) {
        if (existing) {
          db.prepare("DELETE FROM password_reset_tokens WHERE token_hash = ?").run(tokenHash);
        }

        return reply.code(400).send({
          error: {
            code: "INVALID_RESET_TOKEN",
            message: "Lien de réinitialisation invalide ou expiré."
          }
        });
      }

      const passwordHash = await hashPassword(body.password);
      const verifiedAt = new Date().toISOString();
      let updated = false;

      db.exec("BEGIN IMMEDIATE");

      try {
        // Revérification dans la transaction : le jeton est à usage unique.
        const current = db
          .prepare("SELECT user_id, expires_at FROM password_reset_tokens WHERE token_hash = ?")
          .get(tokenHash) as { user_id: string; expires_at: string } | undefined;

        if (current && current.expires_at > verifiedAt) {
          const result = db
            .prepare(
              "UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?"
            )
            .run(passwordHash, current.user_id);

          db.prepare("DELETE FROM password_reset_tokens WHERE user_id = ?").run(current.user_id);
          updated = Number(result.changes) > 0;
        }

        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }

      if (!updated) {
        return reply.code(400).send({
          error: {
            code: "INVALID_RESET_TOKEN",
            message: "Lien de réinitialisation invalide ou expiré."
          }
        });
      }

      // Toutes les sessions existantes sont invalidées (token_version incrémenté).
      clearSessionCookies(reply, cookieOptions);

      return reply.send({
        message: "Mot de passe mis à jour. Vous pouvez vous connecter."
      });
    }
  );

  app.get("/api/v1/auth/account/export", { preHandler: authenticate }, async (request, reply) => {
    const userId = getAuthUser(request).sub;
    const data = buildAccountExport(db, userId);

    if (!data) {
      return reply.code(401).send({
        error: { code: "UNAUTHORIZED", message: "Authentification requise." }
      });
    }

    reply.header("Cache-Control", "no-store");
    reply.header("Content-Disposition", 'attachment; filename="bugclear-export.json"');

    return reply.send(data);
  });

  app.delete(
    "/api/v1/auth/account",
    {
      schema: { body: deleteAccountBodySchema },
      preHandler: authenticate,
      config: { rateLimit: { max: 5, timeWindow: "1 minute" } }
    },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const body = (request.body ?? {}) as { password?: string; confirmation?: string };

      const user = db
        .prepare("SELECT id, password_hash FROM users WHERE id = ?")
        .get(userId) as { id: string; password_hash: string } | undefined;

      if (!user) {
        return reply.code(401).send({
          error: { code: "UNAUTHORIZED", message: "Authentification requise." }
        });
      }

      if (hasPasswordCredential(user.password_hash)) {
        const passwordMatches = await verifyPassword(
          body.password ?? "",
          user.password_hash
        );

        if (!passwordMatches) {
          return reply.code(403).send({
            error: { code: "INVALID_PASSWORD", message: "Mot de passe incorrect." }
          });
        }
      } else if (body.confirmation !== "SUPPRIMER") {
        return reply.code(400).send({
          error: {
            code: "CONFIRMATION_REQUIRED",
            message: "Saisissez SUPPRIMER pour confirmer la suppression."
          }
        });
      }

      const subscription = getSubscription(db, userId);

      // Résilier tout abonnement Paddle non résilié (past_due, paused, etc. inclus) avant suppression.
      const hasSubscriptionToCancel =
        subscription !== null &&
        subscription.subscriptionStatus !== "canceled" &&
        (subscription.plan !== "free" || subscription.billingSubscriptionId !== null);

      if (hasSubscriptionToCancel) {
        if (!options.paddle || !subscription.billingSubscriptionId) {
          return reply.code(409).send({
            error: {
              code: "SUBSCRIPTION_ACTIVE",
              message:
                "Un abonnement payant est actif sur ce compte. Résiliez-le avant de supprimer le compte."
            }
          });
        }

        try {
          await cancelPaddleSubscription(
            options.fetchImpl,
            options.paddle,
            subscription.billingSubscriptionId
          );
        } catch (error) {
          if (error instanceof ExternalServiceError) {
            request.log.warn(
              { service: error.service },
              "Échec de la résiliation Paddle lors de la suppression du compte"
            );
            return reply.code(502).send({
              error: {
                code: "PAYMENT_UNAVAILABLE",
                message:
                  "Le service de paiement est temporairement indisponible. Réessayez plus tard."
              }
            });
          }

          throw error;
        }
      }

      deleteAccountData(db, userId);
      clearSessionCookies(reply, cookieOptions);
      return reply.code(204).send();
    }
  );

  if (options.google) {
    registerGoogleAuthRoutes(app, db, {
      secure: options.secure,
      google: options.google,
      webOrigin: options.webOrigin,
      fetchImpl: options.fetchImpl,
      signSession
    });
  }
}
