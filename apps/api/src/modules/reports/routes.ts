import type { FastifyInstance, FastifyReply } from "fastify";
import { getProjectForUser } from "../../common/access.js";
import { createAuthenticate, getAuthUser } from "../../common/auth.js";
import type { Database } from "../../database/db.js";
import { PLAN_LABELS, PLAN_LIMITS, sendPlanLimitReached } from "../billing/plans.js";
import { getUserPlan } from "../billing/repository.js";
import {
  countOwnedReports,
  createReport,
  deleteReport,
  getReportForViewer,
  listReports,
  updateReport
} from "./repository.js";
import type { ReportInput, ReportPatch, Severity } from "./repository.js";

type CreateReportBody = Omit<ReportInput, "projectId"> & { projectId?: string | null };

const reportProperties = {
  title: { type: "string", minLength: 1, maxLength: 160 },
  severity: {
    type: "string",
    enum: ["Bloquante", "Majeure", "Mineure", "Cosmétique"]
  },
  environment: { type: "string", minLength: 1, maxLength: 200 },
  version: { type: "string", maxLength: 120 },
  steps: { type: "string", minLength: 1, maxLength: 4000 },
  expected: { type: "string", minLength: 1, maxLength: 2000 },
  actual: { type: "string", minLength: 1, maxLength: 2000 },
  evidence: { type: "string", maxLength: 500 },
  impact: { type: "string", maxLength: 500 }
} as const;

// Le projet est optionnel à la création (null ou absent = rapport personnel).
const projectIdProperty = {
  anyOf: [
    { type: "string", minLength: 1, maxLength: 64 },
    { type: "null" }
  ]
} as const;

const createReportSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    required: ["title", "severity", "environment", "steps", "expected", "actual"],
    properties: {
      ...reportProperties,
      projectId: projectIdProperty
    }
  }
} as const;

const updateReportSchema = {
  params: {
    type: "object",
    additionalProperties: false,
    required: ["id"],
    properties: {
      id: { type: "string", minLength: 1, maxLength: 64 }
    }
  },
  body: {
    type: "object",
    additionalProperties: false,
    minProperties: 1,
    properties: reportProperties
  }
} as const;

const reportIdSchema = {
  params: {
    type: "object",
    additionalProperties: false,
    required: ["id"],
    properties: {
      id: { type: "string", minLength: 1, maxLength: 64 }
    }
  }
} as const;

const listReportsSchema = {
  querystring: {
    type: "object",
    additionalProperties: false,
    properties: {
      limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
      offset: { type: "integer", minimum: 0, maximum: 100000, default: 0 },
      projectId: { type: "string", minLength: 1, maxLength: 64 }
    }
  }
} as const;

function normalizeCreateInput(body: CreateReportBody): ReportInput {
  return {
    title: body.title,
    severity: body.severity as Severity,
    environment: body.environment,
    version: body.version ?? "",
    steps: body.steps,
    expected: body.expected,
    actual: body.actual,
    evidence: body.evidence ?? "",
    impact: body.impact ?? "",
    projectId: body.projectId ?? null
  };
}

function sendReportNotFound(reply: FastifyReply): void {
  reply.code(404).send({
    error: { code: "REPORT_NOT_FOUND", message: "Rapport introuvable." }
  });
}

function sendProjectNotFound(reply: FastifyReply): void {
  reply.code(404).send({
    error: { code: "PROJECT_NOT_FOUND", message: "Projet introuvable." }
  });
}

function sendOwnerOnly(reply: FastifyReply, action: string): void {
  reply.code(403).send({
    error: {
      code: "FORBIDDEN",
      message: `Seul le propriétaire peut ${action} ce rapport.`
    }
  });
}

// Avant la coercition Ajv (qui transforme "" en null), on refuse toute valeur
// de projectId qui n'est ni absente, ni null, ni une chaîne non vide.
async function preValidateProjectId(
  request: { body: unknown },
  reply: FastifyReply
): Promise<void> {
  const body = request.body;

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return;
  }

  const projectId = (body as Record<string, unknown>).projectId;

  if (projectId === undefined || projectId === null) {
    return;
  }

  if (typeof projectId !== "string" || projectId.trim().length === 0) {
    reply.code(400).send({
      error: { code: "VALIDATION_ERROR", message: "Requête invalide." }
    });
  }
}

export function registerReportRoutes(app: FastifyInstance, db: Database): void {
  const authenticate = createAuthenticate(db);

  app.post(
    "/api/v1/reports",
    {
      schema: createReportSchema,
      preValidation: preValidateProjectId,
      preHandler: authenticate
    },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const input = normalizeCreateInput(request.body as CreateReportBody);

      if (input.projectId !== null && getProjectForUser(db, userId, input.projectId) === null) {
        sendProjectNotFound(reply);
        return;
      }

      const plan = getUserPlan(db, userId);
      const reportLimit = PLAN_LIMITS[plan].reports;

      if (reportLimit !== null && countOwnedReports(db, userId) >= reportLimit) {
        sendPlanLimitReached(
          reply,
          `Limite de rapports atteinte pour l'offre ${PLAN_LABELS[plan]} (${reportLimit} maximum).`
        );
        return;
      }

      const report = createReport(db, userId, input);

      return reply.code(201).send({ report });
    }
  );

  app.get(
    "/api/v1/reports",
    { schema: listReportsSchema, preHandler: authenticate },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const query = request.query as { limit?: number; offset?: number; projectId?: string };
      const limit = query.limit ?? 20;
      const offset = query.offset ?? 0;
      const projectId = query.projectId ?? null;

      // Sans accès au projet, réponse identique à un projet inexistant (pas de fuite d'existence).
      if (projectId !== null && getProjectForUser(db, userId, projectId) === null) {
        sendProjectNotFound(reply);
        return;
      }

      const result = listReports(db, userId, limit, offset, projectId);

      return reply.send({
        reports: result.reports,
        total: result.total,
        limit,
        offset
      });
    }
  );

  app.get(
    "/api/v1/reports/:id",
    { schema: reportIdSchema, preHandler: authenticate },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const { id } = request.params as { id: string };
      // Propriétaire ou membre de l'équipe du projet auquel le rapport est rattaché.
      const report = getReportForViewer(db, userId, id);

      if (!report) {
        sendReportNotFound(reply);
        return;
      }

      return reply.send({ report });
    }
  );

  app.patch(
    "/api/v1/reports/:id",
    { schema: updateReportSchema, preHandler: authenticate },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const { id } = request.params as { id: string };
      const existing = getReportForViewer(db, userId, id);

      if (!existing) {
        sendReportNotFound(reply);
        return;
      }

      if (existing.userId !== userId) {
        sendOwnerOnly(reply, "modifier");
        return;
      }

      const patch = request.body as ReportPatch;
      const report = updateReport(db, userId, id, patch);

      if (!report) {
        sendReportNotFound(reply);
        return;
      }

      return reply.send({ report });
    }
  );

  app.delete(
    "/api/v1/reports/:id",
    { schema: reportIdSchema, preHandler: authenticate },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const { id } = request.params as { id: string };
      const existing = getReportForViewer(db, userId, id);

      if (!existing) {
        sendReportNotFound(reply);
        return;
      }

      if (existing.userId !== userId) {
        sendOwnerOnly(reply, "supprimer");
        return;
      }

      if (!deleteReport(db, userId, id)) {
        sendReportNotFound(reply);
        return;
      }

      return reply.code(204).send();
    }
  );
}
