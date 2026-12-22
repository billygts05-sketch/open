import { ExternalServiceError, externalRequest, parseJsonObject } from "../../../common/http.js";
import { buildReportMarkdown, buildReportTitle } from "../../reports/markdown.js";
import {
  IntegrationConfigError,
  IntegrationInputError,
  requireInputString,
  requireStoredString
} from "../types.js";
import type { ExportContext, ExportResult, IntegrationProviderModule } from "../types.js";

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const REPO_PATTERN = /^[A-Za-z0-9._-]+$/;
const SERVICE = "GitHub";

const bodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["owner", "repo", "token"],
  properties: {
    owner: {
      type: "string",
      minLength: 1,
      maxLength: 39,
      pattern: "^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$"
    },
    repo: { type: "string", minLength: 1, maxLength: 100, pattern: "^[A-Za-z0-9._-]+$" },
    token: { type: "string", minLength: 10, maxLength: 500, pattern: "^\\S+$" }
  }
} as const;

function isValidRepo(repo: string): boolean {
  return REPO_PATTERN.test(repo) && repo !== "." && repo !== "..";
}

async function send({ report, config, secret, fetchImpl }: ExportContext): Promise<ExportResult> {
  const owner = requireStoredString(config, "owner");
  const repo = requireStoredString(config, "repo");
  const token = requireStoredString(secret, "token");

  if (!OWNER_PATTERN.test(owner) || !isValidRepo(repo) || token.length < 10 || /\s/.test(token)) {
    throw new IntegrationConfigError();
  }

  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`;

  const response = await externalRequest(fetchImpl, SERVICE, url, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "BugClear",
      "X-GitHub-Api-Version": "2022-11-28"
    },
    body: JSON.stringify({
      title: buildReportTitle(report).slice(0, 240),
      body: buildReportMarkdown(report)
    })
  });

  const payload = parseJsonObject(response.text, SERVICE);
  const htmlUrl = payload.html_url;

  if (typeof htmlUrl !== "string" || !htmlUrl.startsWith("https://github.com/")) {
    throw new ExternalServiceError(SERVICE);
  }

  const number =
    typeof payload.number === "number" && Number.isInteger(payload.number)
      ? String(payload.number)
      : undefined;

  return {
    provider: "github",
    summary: "Issue GitHub créée.",
    url: htmlUrl,
    externalId: number
  };
}

export const githubIntegration: IntegrationProviderModule = {
  provider: "github",
  bodySchema,

  prepare(input) {
    const owner = requireInputString(input, "owner");
    const repo = requireInputString(input, "repo");
    const token = requireInputString(input, "token");

    if (!OWNER_PATTERN.test(owner)) {
      throw new IntegrationInputError("Propriétaire GitHub invalide.");
    }

    if (!isValidRepo(repo)) {
      throw new IntegrationInputError("Nom de dépôt GitHub invalide.");
    }

    if (token.length < 10 || /\s/.test(token)) {
      throw new IntegrationInputError("Jeton GitHub invalide.");
    }

    return { config: { owner, repo }, secret: { token } };
  },

  send
};
