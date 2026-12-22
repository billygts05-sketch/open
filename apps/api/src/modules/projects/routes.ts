import type { FastifyInstance, FastifyReply } from "fastify";
import { createAuthenticate, getAuthUser } from "../../common/auth.js";
import { getProjectForUser, getTeamForUser } from "../../common/access.js";
import type { Database } from "../../database/db.js";
import { createProject, deleteProject, listProjects, updateProject } from "./repository.js";
import type { ProjectPatch } from "./repository.js";

const createProjectSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    required: ["teamId", "name"],
    properties: {
      teamId: { type: "string", minLength: 1, maxLength: 64 },
      name: { type: "string", minLength: 1, maxLength: 120 },
      description: { type: "string", maxLength: 500 }
    }
  }
} as const;

const listProjectsQuerySchema = {
  querystring: {
    type: "object",
    additionalProperties: false,
    properties: {
      teamId: { type: "string", maxLength: 64 }
    }
  }
} as const;

const projectIdParamSchema = {
  params: {
    type: "object",
    additionalProperties: false,
    required: ["id"],
    properties: {
      id: { type: "string", minLength: 1, maxLength: 64 }
    }
  }
} as const;

const updateProjectSchema = {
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
    properties: {
      name: { type: "string", minLength: 1, maxLength: 120 },
      description: { type: "string", maxLength: 500 }
    }
  }
} as const;

function sendProjectNotFound(reply: FastifyReply): void {
  return void reply.code(404).send({
    error: { code: "PROJECT_NOT_FOUND", message: "Projet introuvable." }
  });
}

function sendTeamNotFound(reply: FastifyReply): void {
  return void reply.code(404).send({
    error: { code: "TEAM_NOT_FOUND", message: "Équipe introuvable." }
  });
}

export function registerProjectRoutes(app: FastifyInstance, db: Database): void {
  const authenticate = createAuthenticate(db);

  app.get(
    "/api/v1/projects",
    { schema: listProjectsQuerySchema, preHandler: authenticate },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const query = request.query as { teamId?: string };
      const projects = listProjects(db, userId, query.teamId);
      return reply.send({ projects });
    }
  );

  app.post(
    "/api/v1/projects",
    { schema: createProjectSchema, preHandler: authenticate },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const body = request.body as { teamId: string; name: string; description?: string };
      const name = body.name.trim();

      if (name.length === 0) {
        return reply.code(400).send({
          error: { code: "VALIDATION_ERROR", message: "Le nom du projet est obligatoire." }
        });
      }

      if (getTeamForUser(db, userId, body.teamId) === null) {
        sendTeamNotFound(reply);
        return;
      }

      const project = createProject(db, {
        teamId: body.teamId,
        name,
        description: body.description?.trim()
      });

      return reply.code(201).send({ project });
    }
  );

  app.get(
    "/api/v1/projects/:id",
    { schema: projectIdParamSchema, preHandler: authenticate },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const { id } = request.params as { id: string };
      const project = getProjectForUser(db, userId, id);

      if (!project) {
        sendProjectNotFound(reply);
        return;
      }

      return reply.send({ project });
    }
  );

  app.patch(
    "/api/v1/projects/:id",
    { schema: updateProjectSchema, preHandler: authenticate },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const { id } = request.params as { id: string };
      const accessible = getProjectForUser(db, userId, id);

      if (!accessible) {
        sendProjectNotFound(reply);
        return;
      }

      const body = request.body as Partial<{ name: string; description: string }>;
      const patch: ProjectPatch = {};

      if (body.name !== undefined) {
        const name = body.name.trim();

        if (name.length === 0) {
          return reply.code(400).send({
            error: { code: "VALIDATION_ERROR", message: "Le nom du projet est obligatoire." }
          });
        }

        patch.name = name;
      }

      if (body.description !== undefined) {
        patch.description = body.description.trim();
      }

      const project = updateProject(db, id, patch);

      if (!project) {
        sendProjectNotFound(reply);
        return;
      }

      return reply.send({ project });
    }
  );

  app.delete(
    "/api/v1/projects/:id",
    { schema: projectIdParamSchema, preHandler: authenticate },
    async (request, reply) => {
      const userId = getAuthUser(request).sub;
      const { id } = request.params as { id: string };
      const accessible = getProjectForUser(db, userId, id);

      if (!accessible) {
        sendProjectNotFound(reply);
        return;
      }

      if (!deleteProject(db, id)) {
        sendProjectNotFound(reply);
        return;
      }

      return reply.code(204).send();
    }
  );
}
