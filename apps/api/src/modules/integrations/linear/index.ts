import { ExternalServiceError, externalRequest, isRecord, parseJsonObject } from "../../../common/http.js";
import { buildReportMarkdown, buildReportTitle } from "../../reports/markdown.js";
import {
  IntegrationConfigError,
  IntegrationInputError,
  requireInputString,
  requireStoredString
} from "../types.js";
import type { ExportContext, ExportResult, IntegrationProviderModule } from "../types.js";

const TEAM_ID_PATTERN = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const SERVICE = "Linear";

const ISSUE_CREATE_MUTATION = `mutation IssueCreate($input: IssueCreateInput!) {
  issueCreate(input: $input) {
    success
    issue {
      id
      identifier
      url
    }
  }
}`;

const bodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["teamId", "apiKey"],
  properties: {
    teamId: {
      type: "string",
      pattern: "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    },
    apiKey: { type: "string", minLength: 10, maxLength: 500, pattern: "^\\S+$" }
  }
} as const;

async function send({ report, config, secret, fetchImpl }: ExportContext): Promise<ExportResult> {
  const teamId = requireStoredString(config, "teamId");
  const apiKey = requireStoredString(secret, "apiKey");

  if (!TEAM_ID_PATTERN.test(teamId) || apiKey.length < 10 || /\s/.test(apiKey)) {
    throw new IntegrationConfigError();
  }

  const response = await externalRequest(fetchImpl, SERVICE, "https://api.linear.app/graphql", {
    method: "POST",
    headers: {
      Accept: "application/json",
      Authorization: apiKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      query: ISSUE_CREATE_MUTATION,
      variables: {
        input: {
          teamId,
          title: buildReportTitle(report).slice(0, 255),
          description: buildReportMarkdown(report)
        }
      }
    })
  });

  const payload = parseJsonObject(response.text, SERVICE);
  const data = payload.data;

  if (!isRecord(data)) {
    throw new ExternalServiceError(SERVICE);
  }

  const issueCreate = data.issueCreate;

  if (!isRecord(issueCreate) || issueCreate.success !== true || !isRecord(issueCreate.issue)) {
    throw new ExternalServiceError(SERVICE);
  }

  const issueUrl = issueCreate.issue.url;

  if (typeof issueUrl !== "string" || !issueUrl.startsWith("https://linear.app/")) {
    throw new ExternalServiceError(SERVICE);
  }

  const identifier =
    typeof issueCreate.issue.identifier === "string" && issueCreate.issue.identifier.length > 0
      ? issueCreate.issue.identifier
      : undefined;

  return {
    provider: "linear",
    summary: "Issue Linear créée.",
    url: issueUrl,
    externalId: identifier
  };
}

export const linearIntegration: IntegrationProviderModule = {
  provider: "linear",
  bodySchema,

  prepare(input) {
    const teamId = requireInputString(input, "teamId").toLowerCase();
    const apiKey = requireInputString(input, "apiKey");

    if (!TEAM_ID_PATTERN.test(teamId)) {
      throw new IntegrationInputError("Identifiant d'équipe Linear invalide (UUID attendu).");
    }

    if (apiKey.length < 10 || /\s/.test(apiKey)) {
      throw new IntegrationInputError("Clé API Linear invalide.");
    }

    return { config: { teamId }, secret: { apiKey } };
  },

  send
};
