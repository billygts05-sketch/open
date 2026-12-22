import type { EmailConfig } from "../config/env.js";
import { externalRequest, type FetchLike } from "./http.js";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export type EmailSender = (message: EmailMessage) => Promise<void>;

const SERVICE = "Email";
const RESEND_ENDPOINT = "https://api.resend.com/emails";
const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";

interface ParsedFrom {
  email: string;
  name: string | null;
}

function parseFrom(from: string): ParsedFrom {
  const named = /^(?:([^<>@]{1,80})\s+)?<([^<>\s]+@[^<>\s]+\.[^<>\s]+)>$/.exec(from);

  if (named) {
    return { email: named[2], name: named[1]?.trim() || null };
  }

  return { email: from, name: null };
}

/**
 * Envoi d'email transactionnel via l'API HTTP du fournisseur configuré
 * (Resend ou Brevo) : cibles fixes HTTPS, redirections refusées, délai 10 s,
 * clé API uniquement dans l'en-tête (jamais journalisée).
 */
export function createEmailSender(config: EmailConfig, fetchImpl: FetchLike): EmailSender {
  const from = parseFrom(config.from);

  return async (message: EmailMessage): Promise<void> => {
    if (config.provider === "resend") {
      await externalRequest(fetchImpl, SERVICE, RESEND_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify({
          from: config.from,
          to: [message.to],
          subject: message.subject,
          text: message.text
        })
      });
      return;
    }

    await externalRequest(fetchImpl, SERVICE, BREVO_ENDPOINT, {
      method: "POST",
      headers: {
        "api-key": config.apiKey,
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify({
        sender: from.name ? { email: from.email, name: from.name } : { email: from.email },
        to: [{ email: message.to }],
        subject: message.subject,
        textContent: message.text
      })
    });
  };
}
