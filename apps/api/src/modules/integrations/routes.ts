import type { FastifyInstance, FastifyReply } from "fastify";
import { createAuthenticate, getAuthUser } from "../../common/auth.js";
import { ExternalServiceError, type FetchLike } from "../../common/http.js";
import { decryptSecret, encryptSecret } from "../../common/secrets.js";
import type { Database } from "../../database/db.js";
import { hasExportAccess } from "../billing/plans.js";
import { getUserPlan } from "../billing/repository.js";
import { getReportForViewer } from "../reports/repository.js";
import { deleteIntegration, getIntegration, listIntegrations, upsertIntegration } from "./repository.js";
import { githubIntegration } from "./github/index.js";
import { jiraIntegration } from "./jira/index.js";
import { linearIntegration } from "./linear/index.js";
import { slackIntegration } from "./slack/index.js";
import {
  INTEGRATION_PROVIDERS,
  IntegrationConfigError,
  IntegrationInputError
} from "./types.js";
import type { IntegrationProviderModule } from "./types.js";

const PROVIDERS: readonly IntegrationProviderModule[] = [
  githubIntegration,
  jiraIntegration,
  linearIntegration,
  slackIntegration
];

const exportSchema = {
  params: {
    type: "object",
    additionalProperties: false,
    required: ["id", "provider"],
    properties: {
      id: { type: "string", minLength: 1, maxLength: 64 },
      provider: { type: "string", enum: [...INTEGRATION_PROVIDERS] }
    }
  }
} as const;

function sendDisabled(reply: FastifyReply): void {
  reply.code(503).send({
    error: {
      code: "INTEGRATIONS_DISABLED",
      message: "Les intégrations ne sont pas configurées sur ce serveur."
    }
  });
}

function sendIntegrationInvalid(reply: FastifyReply): void {
  reply.code(409).send({
    error: {
      code: "INTEGRATION_INVALID",
      message: "Configuration d'intégration invalide. Reconfigurez-la."
    }
  });
}

export function registerIntegrationRoutes(
  app: FastifyInstance,
  db: Database,
  options: { encryptionKey: string | null; fetchImpl: FetchLike }
): void {
  const encryptionKey = options.encryptionKey;
  const authenticate = createAuthenticate(db);

  app.get("/api/v1/integrations", { preHandler: authenticate }, async (request, reply) => {
    const userId = getAuthUser(request).sub;
    const stored = new Map(
      listIntegrations(db, userId).map((integration) => [integration.provider, integration])
    );

    const integrations = PROVIDERS.map((module) => {
      const record = encryptionKey ? stored.get(module.provider) : undefined;

      if (!record) {
        return {
          provider: module.provider,
          configured: false,
          config: null,
          updatedAt: null
        };
      }

      return {
        provider: module.provider,
        configured: true,
        config: record.config,
        updatedAt: record.updatedAt
      };
    });

    return reply.send({ enabled: encryptionKey !== null, integrations });
  });

  for (const module of PROVIDERS) {
    app.put(
      `/api/v1/integrations/${module.provider}`,
      {
        schema: { body: module.bodySchema },
        preHandler: authenticate,
        config: { rateLimit: { max: 20, timeWindow: "1 minute" } }
      },
      async (request, reply) => {
        if (!encryptionKey) {
          sendDisabled(reply);
          return;
        }

        const userId = getAuthUser(request).sub;
        let prepared: { config: Record<string, unknown>; secret: Record<string, unknown> };

        try {
          prepared = module.prepare(request.body as Record<string, unknown>);
        } catch (error) {
          if (error instanceof IntegrationInputError) {
            return reply.code(400).send({
              error: { code: "VALIDATION_ERROR", message: error.message }
            });
          }

          throw error;
        }

        const secretCiphertext = encryptSecret(
          encryptionKey,
          JSON.stringify(prepared.secret),
          `${userId}:${module.provider}`
        );
        const record = upsertIntegration(
          db,
          userId,
          module.provider,
          prepared.config,
          secretCiphertext
        );

        return reply.send({
          integration: {
            provider: module.provider,
            configured: true,
            config: record.config,
            updatedAt: record.updatedAt
          }
        });
      }
    );

    app.delete(
      `/api/v1/integrations/${module.provider}`,
      { preHandler: authenticate },
      async (request, reply) => {
        if (!encryptionKey) {
          sendDisabled(reply);
          return;
        }

        const userId = getAuthUser(request).sub;
        deleteIntegration(db, userId, module.provider);
        return reply.code(204).send();
      }
    );
  }

  app.post(
    "/api/v1/reports/:id/export/:provider",
    {
      schema: exportSchema,
      preHandler: authenticate,
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } }
    },
    async (request, reply) => {
      if (!encryptionKey) {
        sendDisabled(reply);
        return;
      }

      const userId = getAuthUser(request).sub;
      const { id, provider } = request.params as {
        id: string;
        provider: (typeof INTEGRATION_PROVIDERS)[number];
      };
      const report = getReportForViewer(db, userId, id);

      if (!report) {
        return reply.code(404).send({
          error: { code: "REPORT_NOT_FOUND", message: "Rapport introuvable." }
        });
      }

      if (report.userId !== userId) {
        return reply.code(403).send({
          error: {
            code: "FORBIDDEN",
            message: "Seul le propriétaire peut exporter ce rapport."
          }
        });
      }

      if (!hasExportAccess(getUserPlan(db, userId))) {
        return reply.code(403).send({
          error: {
            code: "PAYWALL_REQUIRED",
            message: "L'export vers les intégrations est réservé aux offres Pro et Team."
          }
        });
      }

      const module = PROVIDERS.find((candidate) => candidate.provider === provider);

      if (!module) {
        return reply.code(400).send({
          error: { code: "VALIDATION_ERROR", message: "Requête invalide." }
        });
      }

      const record = getIntegration(db, userId, provider);

      if (!record) {
        return reply.code(409).send({
          error: {
            code: "INTEGRATION_NOT_CONFIGURED",
            message: "Configurez d'abord cette intégration."
          }
        });
      }

      let secret: Record<string, unknown>;

      try {
        const decrypted = decryptSecret(
          encryptionKey,
          record.secretCiphertext,
          `${userId}:${provider}`
        );
        const parsed: unknown = JSON.parse(decrypted);

        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("Secret invalide.");
        }

        secret = parsed as Record<string, unknown>;
      } catch {
        request.log.error({ provider }, "Secret d'intégration illisible");
        sendIntegrationInvalid(reply);
        return;
      }

      try {
        const result = await module.send({
          report,
          config: record.config,
          secret,
          fetchImpl: options.fetchImpl
        });

        return reply.send({ export: result });
      } catch (error) {
        if (error instanceof IntegrationConfigError) {
          sendIntegrationInvalid(reply);
          return;
        }

        if (error instanceof ExternalServiceError) {
          request.log.warn(
            { provider, service: error.service },
            "Échec de l'export vers un service externe"
          );
          return reply.code(502).send({
            error: {
              code: "EXTERNAL_ERROR",
              message:
                "L'outil externe n'a pas accepté l'export. Vérifiez la configuration de l'intégration."
            }
          });
        }

        throw error;
      }
    }
  );
}
