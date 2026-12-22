import { ExternalServiceError, externalRequest } from "../../../common/http.js";
import { buildReportMarkdown, buildReportTitle } from "../../reports/markdown.js";
import {
  IntegrationConfigError,
  IntegrationInputError,
  requireInputString,
  requireStoredString
} from "../types.js";
import type { ExportContext, ExportResult, IntegrationProviderModule } from "../types.js";

const WEBHOOK_PATTERN = /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_/-]+$/;
const SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/;
const MAX_MESSAGE_LENGTH = 3500;
const SERVICE = "Slack";

const bodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["webhookUrl"],
  properties: {
    webhookUrl: {
      type: "string",
      minLength: 35,
      maxLength: 300,
      pattern: "^https://hooks\\.slack\\.com/services/[A-Za-z0-9_/-]+$"
    }
  }
} as const;

function normalizeWebhookUrl(raw: string): string {
  if (!WEBHOOK_PATTERN.test(raw)) {
    throw new IntegrationInputError("URL de webhook Slack invalide.");
  }

  let parsed: URL;

  try {
    parsed = new URL(raw);
  } catch {
    throw new IntegrationInputError("URL de webhook Slack invalide.");
  }

  const segments = parsed.pathname.split("/").filter(Boolean);

  if (
    parsed.protocol !== "https:" ||
    parsed.hostname !== "hooks.slack.com" ||
    parsed.port !== "" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    segments.length !== 4 ||
    segments[0] !== "services" ||
    !segments.slice(1).every((segment) => SEGMENT_PATTERN.test(segment))
  ) {
    throw new IntegrationInputError("URL de webhook Slack invalide.");
  }

  return `https://hooks.slack.com/services/${segments.slice(1).join("/")}`;
}

async function send({ report, secret, fetchImpl }: ExportContext): Promise<ExportResult> {
  const webhookUrl = requireStoredString(secret, "webhookUrl");
  let normalized: string;

  try {
    normalized = normalizeWebhookUrl(webhookUrl);
  } catch {
    throw new IntegrationConfigError();
  }

  const text = `${buildReportTitle(report)}\nEnvironnement : ${report.environment}\n\n${buildReportMarkdown(report)}`.slice(
    0,
    MAX_MESSAGE_LENGTH
  );

  const response = await externalRequest(fetchImpl, SERVICE, normalized, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text })
  });

  if (response.text.trim() !== "ok") {
    throw new ExternalServiceError(SERVICE);
  }

  return {
    provider: "slack",
    summary: "Notification Slack envoyée."
  };
}

export const slackIntegration: IntegrationProviderModule = {
  provider: "slack",
  bodySchema,

  prepare(input) {
    const webhookUrl = normalizeWebhookUrl(requireInputString(input, "webhookUrl"));
    return { config: {}, secret: { webhookUrl } };
  },

  send
};
