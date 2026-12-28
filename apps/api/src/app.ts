import Fastify, { LogController } from "fastify";
import type { FastifyError } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import jwt from "@fastify/jwt";
import rateLimit from "@fastify/rate-limit";
import { SESSION_COOKIE } from "./common/auth.js";
import type { AppConfig } from "./config/env.js";
import { createEmailSender } from "./common/email.js";
import type { FetchLike } from "./common/http.js";
import { openDatabase } from "./database/db.js";
import { registerAuthRoutes } from "./modules/auth/routes.js";
import { registerBillingRoutes } from "./modules/billing/routes.js";
import { registerIntegrationRoutes } from "./modules/integrations/routes.js";
import { registerProjectRoutes } from "./modules/projects/routes.js";
import { registerReportRoutes } from "./modules/reports/routes.js";
import { registerTeamRoutes } from "./modules/teams/routes.js";
import { registerTemplateRoutes } from "./modules/templates/routes.js";

export interface LogStream {
  write(message: string): void;
}

export interface AppDependencies {
  fetchImpl?: FetchLike;
  logStream?: LogStream;
}

export async function buildApp(config: AppConfig, deps: AppDependencies = {}) {
  const logger =
    config.logLevel === "silent"
      ? false
      : {
          level: config.logLevel,
          redact: [
            "req.headers.authorization",
            "req.headers.cookie",
            "req.headers['x-csrf-token']",
            "res.headers['set-cookie']"
          ],
          ...(deps.logStream ? { stream: deps.logStream } : {})
        };

  const app = Fastify({
    logger,
    // Derrière un reverse proxy, lire l'IP réelle du client (rate limiting, journaux).
    trustProxy: config.trustProxy ?? false,
    bodyLimit: 128 * 1024,
    // Ne jamais journaliser l'URL de retour OAuth Google : elle contient le code d'autorisation et l'état.
    logController: new LogController({
      disableRequestLogging: (request) =>
        request.url.startsWith("/api/v1/auth/google/callback")
    }),
    routerOptions: { ignoreTrailingSlash: true },
    // Rejette les propriétés inconnues au lieu de les retirer silencieusement.
    ajv: { customOptions: { removeAdditional: false } }
  });

  const db = openDatabase(config.dbPath);
  app.addHook("onClose", async () => {
    db.close();
  });

  await app.register(cookie);
  await app.register(helmet);
  await app.register(cors, {
    origin: config.webOrigins,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-CSRF-Token"],
    credentials: true
  });
  await app.register(rateLimit, {
    max: 120,
    timeWindow: "1 minute",
    errorResponseBuilder: (_request, context) => {
      const error = new Error("Trop de requêtes. Réessayez plus tard.") as FastifyError;
      error.statusCode = context.statusCode;
      error.code = "RATE_LIMITED";
      return error;
    }
  });
  await app.register(jwt, {
    secret: config.jwtSecret,
    sign: { expiresIn: "7d" },
    cookie: { cookieName: SESSION_COOKIE, signed: false }
  });

  app.setNotFoundHandler((_request, reply) => {
    return reply.code(404).send({
      error: {
        code: "NOT_FOUND",
        message: "Ressource introuvable."
      }
    });
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error.validation) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "Requête invalide."
        }
      });
    }

    const statusCode =
      typeof error.statusCode === "number" &&
      error.statusCode >= 400 &&
      error.statusCode < 500
        ? error.statusCode
        : 500;

    if (statusCode >= 500) {
      request.log.error({ err: error }, "Erreur interne");
      return reply.code(500).send({
        error: {
          code: "INTERNAL_ERROR",
          message: "Une erreur inattendue est survenue. Réessayez plus tard."
        }
      });
    }

    if (statusCode === 429) {
      return reply.code(429).send({
        error: {
          code: "RATE_LIMITED",
          message: "Trop de requêtes. Réessayez plus tard."
        }
      });
    }

    if (statusCode === 413) {
      return reply.code(413).send({
        error: {
          code: "PAYLOAD_TOO_LARGE",
          message: "Requête trop volumineuse."
        }
      });
    }

    if (statusCode === 415) {
      return reply.code(415).send({
        error: {
          code: "UNSUPPORTED_MEDIA_TYPE",
          message: "Type de contenu non pris en charge."
        }
      });
    }

    // Erreurs de framework : message générique, aucun détail interne exposé.
    return reply.code(statusCode).send({
      error: {
        code: "REQUEST_ERROR",
        message: "Requête invalide."
      }
    });
  });

  app.get("/health", async (request, reply) => {
    try {
      db.prepare("SELECT 1 AS ok").get();
      return reply.send({ status: "ok" });
    } catch (error) {
      request.log.error({ err: error }, "Sonde de santé : base de données indisponible");
      return reply.code(503).send({ status: "error" });
    }
  });

  const fetchImpl = deps.fetchImpl ?? ((input: string, init?: RequestInit) => globalThis.fetch(input, init));
  const emailSender = config.email ? createEmailSender(config.email, fetchImpl) : null;

  registerAuthRoutes(app, db, {
    secure: config.nodeEnv === "production",
    webOrigin: config.webOrigins[0],
    emailSender,
    paddle: config.paddle ?? null,
    google: config.google ?? null,
    fetchImpl
  });
  registerReportRoutes(app, db);
  registerTeamRoutes(app, db);
  registerProjectRoutes(app, db);
  registerTemplateRoutes(app);
  registerIntegrationRoutes(app, db, {
    encryptionKey: config.integrationsKey ?? null,
    fetchImpl
  });
  await registerBillingRoutes(app, db, {
    paddle: config.paddle ?? null,
    fetchImpl,
    pricing: config.pricing,
    bindingSecret: config.jwtSecret
  });

  return app;
}
