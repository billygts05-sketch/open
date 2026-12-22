import type { FastifyInstance, FastifyReply } from "fastify";
import { createAuthenticate, getAuthUser } from "../../common/auth.js";
import type { Database } from "../../database/db.js";
import { PLAN_LABELS, PLAN_LIMITS, sendPlanLimitReached } from "../billing/plans.js";
import { getUserPlan } from "../billing/repository.js";
import {
  addTeamMember,
  countAdminTeams,
  countTeamMembers,
  createTeam,
  getTeamDetailForUser,
  isTeamNameTaken,
  listTeamMembers,
  listTeamsForUser,
  removeTeamMember,
  updateTeamMemberRole
} from "./repository.js";

const createTeamSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    required: ["name"],
    properties: {
      name: { type: "string", minLength: 2, maxLength: 80 }
    }
  }
} as const;

const teamIdParamSchema = {
  params: {
    type: "object",
    additionalProperties: false,
    required: ["id"],
    properties: {
      id: { type: "string", minLength: 1, maxLength: 64 }
    }
  }
} as const;

const addMemberSchema = {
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
    required: ["email"],
    properties: {
      email: { type: "string", minLength: 5, maxLength: 254 }
    }
  }
} as const;

const memberParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "userId"],
  properties: {
    id: { type: "string", minLength: 1, maxLength: 64 },
    userId: { type: "string", minLength: 1, maxLength: 64 }
  }
} as const;

const updateMemberRoleSchema = {
  params: memberParamsSchema,
  body: {
    type: "object",
    additionalProperties: false,
    required: ["role"],
    properties: {
      role: { type: "string", enum: ["admin", "membre"] }
    }
  }
} as const;

const removeMemberSchema = {
  params: memberParamsSchema
} as const;

function sendTeamNotFound(reply: FastifyReply): void {
  return void reply.code(404).send({
    error: { code: "TEAM_NOT_FOUND", message: "Équipe introuvable." }
  });
}

function sendMemberNotFound(reply: FastifyReply): void {
  return void reply.code(404).send({
    error: { code: "MEMBER_NOT_FOUND", message: "Membre introuvable dans cette équipe." }
  });
}

function sendLastAdmin(reply: FastifyReply): void {
  return void reply.code(409).send({
    error: { code: "LAST_ADMIN", message: "Une équipe doit conserver au moins un administrateur." }
  });
}

function sendForbidden(reply: FastifyReply): void {
  return void reply.code(403).send({
    error: { code: "FORBIDDEN", message: "Seul un administrateur peut gérer les membres." }
  });
}

export function registerTeamRoutes(app: FastifyInstance, db: Database): void {
  const authenticate = createAuthenticate(db);

  app.get("/api/v1/teams", { preHandler: authenticate }, async (request, reply) => {
    const userId = getAuthUser(request).sub;
    const teams = listTeamsForUser(db, userId);
    return reply.send({ teams });
  });

  app.post(
    "/api/v1/teams",
    { schema: createTeamSchema, preHandler: authenticate },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const body = request.body as { name: string };
      const name = body.name.trim();

      if (name.length < 2) {
        return reply.code(400).send({
          error: { code: "VALIDATION_ERROR", message: "Le nom de l'équipe doit contenir au moins 2 caractères." }
        });
      }

      if (isTeamNameTaken(db, name)) {
        return reply.code(409).send({
          error: { code: "TEAM_NAME_TAKEN", message: "Une équipe porte déjà ce nom." }
        });
      }

      const plan = getUserPlan(db, userId);
      const teamLimit = PLAN_LIMITS[plan].teams;

      if (teamLimit !== null && countAdminTeams(db, userId) >= teamLimit) {
        sendPlanLimitReached(
          reply,
          `Limite d'équipes administrées atteinte pour l'offre ${PLAN_LABELS[plan]} (${teamLimit} maximum).`
        );
        return;
      }

      const result = createTeam(db, userId, name);

      if (result.status === "conflict") {
        return reply.code(409).send({
          error: { code: "TEAM_NAME_TAKEN", message: "Une équipe porte déjà ce nom." }
        });
      }

      return reply.code(201).send({ team: result.team });
    }
  );

  app.get(
    "/api/v1/teams/:id",
    { schema: teamIdParamSchema, preHandler: authenticate },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const { id } = request.params as { id: string };
      const detail = getTeamDetailForUser(db, userId, id);

      if (!detail) {
        sendTeamNotFound(reply);
        return;
      }

      return reply.send({ team: detail });
    }
  );

  app.get(
    "/api/v1/teams/:id/members",
    { schema: teamIdParamSchema, preHandler: authenticate },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const { id } = request.params as { id: string };
      const members = listTeamMembers(db, userId, id);

      if (!members) {
        sendTeamNotFound(reply);
        return;
      }

      return reply.send({ members });
    }
  );

  app.post(
    "/api/v1/teams/:id/members",
    { schema: addMemberSchema, preHandler: authenticate },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const { id } = request.params as { id: string };
      const detail = getTeamDetailForUser(db, userId, id);

      if (!detail) {
        sendTeamNotFound(reply);
        return;
      }

      if (detail.role !== "admin") {
        sendForbidden(reply);
        return;
      }

      const plan = getUserPlan(db, userId);
      const memberLimit = PLAN_LIMITS[plan].teamMembers;

      if (memberLimit !== null && countTeamMembers(db, id) >= memberLimit) {
        sendPlanLimitReached(
          reply,
          `Limite de membres par équipe atteinte pour l'offre ${PLAN_LABELS[plan]} (${memberLimit} maximum).`
        );
        return;
      }

      const body = request.body as { email: string };
      const normalizedEmail = body.email.trim().toLowerCase();
      const result = addTeamMember(db, id, normalizedEmail);

      if (result.status === "not_found") {
        return reply.code(404).send({
          error: { code: "USER_NOT_FOUND", message: "Utilisateur introuvable." }
        });
      }

      if (result.status === "conflict") {
        return reply.code(409).send({
          error: { code: "ALREADY_MEMBER", message: "Cet utilisateur est déjà membre de l'équipe." }
        });
      }

      return reply.code(201).send({ member: result.member });
    }
  );

  app.patch(
    "/api/v1/teams/:id/members/:userId",
    { schema: updateMemberRoleSchema, preHandler: authenticate },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const { id, userId: memberId } = request.params as { id: string; userId: string };
      const detail = getTeamDetailForUser(db, userId, id);

      if (!detail) {
        sendTeamNotFound(reply);
        return;
      }

      if (detail.role !== "admin") {
        sendForbidden(reply);
        return;
      }

      const body = request.body as { role: "admin" | "membre" };
      const result = updateTeamMemberRole(db, id, memberId, body.role);

      if (result.status === "not_found") {
        sendMemberNotFound(reply);
        return;
      }

      if (result.status === "last_admin") {
        sendLastAdmin(reply);
        return;
      }

      return reply.send({ member: result.member });
    }
  );

  app.delete(
    "/api/v1/teams/:id/members/:userId",
    { schema: removeMemberSchema, preHandler: authenticate },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const { id, userId: memberId } = request.params as { id: string; userId: string };
      const detail = getTeamDetailForUser(db, userId, id);

      if (!detail) {
        sendTeamNotFound(reply);
        return;
      }

      if (detail.role !== "admin") {
        sendForbidden(reply);
        return;
      }

      const result = removeTeamMember(db, id, memberId);

      if (result.status === "not_found") {
        sendMemberNotFound(reply);
        return;
      }

      if (result.status === "last_admin") {
        sendLastAdmin(reply);
        return;
      }

      return reply.code(204).send();
    }
  );
}
