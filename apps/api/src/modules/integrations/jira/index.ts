import { ExternalServiceError, externalRequest, parseJsonObject } from "../../../common/http.js";
import { buildReportMarkdown, buildReportTitle } from "../../reports/markdown.js";
import {
  IntegrationConfigError,
  IntegrationInputError,
  requireInputString,
  requireStoredString
} from "../types.js";
import type { ExportContext, ExportResult, IntegrationProviderModule } from "../types.js";

const SITE_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.atlassian\.net$/;
const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]{1,9}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,9}-[1-9][0-9]{0,9}$/;
const SERVICE = "Jira";

const bodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["site", "projectKey", "email", "apiToken"],
  properties: {
    site: {
      type: "string",
      minLength: 16,
      maxLength: 253,
      pattern: "^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.atlassian\\.net$"
    },
    projectKey: { type: "string", minLength: 2, maxLength: 10, pattern: "^[A-Za-z][A-Za-z0-9_]{1,9}$" },
    email: {
      type: "string",
      minLength: 5,
      maxLength: 254,
      pattern: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$"
    },
    apiToken: { type: "string", minLength: 8, maxLength: 500, pattern: "^\\S+$" }
  }
} as const;

async function send({ report, config, secret, fetchImpl }: ExportContext): Promise<ExportResult> {
  const site = requireStoredString(config, "site");
  const projectKey = requireStoredString(config, "projectKey");
  const email = requireStoredString(secret, "email");
  const apiToken = requireStoredString(secret, "apiToken");

  if (
    !SITE_PATTERN.test(site) ||
    !PROJECT_KEY_PATTERN.test(projectKey) ||
    !EMAIL_PATTERN.test(email) ||
    apiToken.length < 8 ||
    /\s/.test(apiToken)
  ) {
    throw new IntegrationConfigError();
  }

  const url = `https://${site}/rest/api/2/issue`;
  const authorization = Buffer.from(`${email}:${apiToken}`, "utf8").toString("base64");

  const response = await externalRequest(fetchImpl, SERVICE, url, {
    method: "POST",
    headers: {
      Accept: "application/json",
      Authorization: `Basic ${authorization}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      fields: {
        project: { key: projectKey },
        issuetype: { name: "Bug" },
        summary: buildReportTitle(report).slice(0, 255),
        description: buildReportMarkdown(report)
      }
    })
  });

  const payload = parseJsonObject(response.text, SERVICE);
  const key = payload.key;

  if (typeof key !== "string" || !ISSUE_KEY_PATTERN.test(key)) {
    throw new ExternalServiceError(SERVICE);
  }

  return {
    provider: "jira",
    summary: "Ticket Jira créé.",
    url: `https://${site}/browse/${encodeURIComponent(key)}`,
    externalId: key
  };
}

export const jiraIntegration: IntegrationProviderModule = {
  provider: "jira",
  bodySchema,

  prepare(input) {
    const site = requireInputString(input, "site").toLowerCase();
    const projectKey = requireInputString(input, "projectKey").toUpperCase();
    const email = requireInputString(input, "email").toLowerCase();
    const apiToken = requireInputString(input, "apiToken");

    if (!SITE_PATTERN.test(site)) {
      throw new IntegrationInputError("Site Jira invalide (format attendu : entreprise.atlassian.net).");
    }

    if (!PROJECT_KEY_PATTERN.test(projectKey)) {
      throw new IntegrationInputError("Clé de projet Jira invalide.");
    }

    if (!EMAIL_PATTERN.test(email)) {
      throw new IntegrationInputError("Adresse email Jira invalide.");
    }

    if (apiToken.length < 8 || /\s/.test(apiToken)) {
      throw new IntegrationInputError("Jeton API Jira invalide.");
    }

    return { config: { site, projectKey }, secret: { email, apiToken } };
  },

  send
};
