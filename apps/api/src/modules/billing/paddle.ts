import { createHmac, timingSafeEqual } from "node:crypto";
import type { PaddleConfig } from "../../config/env.js";
import {
  ExternalServiceError,
  externalRequest,
  isRecord,
  parseJsonObject,
  type FetchLike
} from "../../common/http.js";

const SERVICE = "Paddle";
const SIGNATURE_TOLERANCE_SECONDS = 300;
const PORTAL_HOSTS = new Set([
  "customer-portal.paddle.com",
  "sandbox-customer-portal.paddle.com"
]);
const CUSTOMER_ID_PATTERN = /^ctm_[a-z0-9]{8,64}$/;
const SUBSCRIPTION_ID_PATTERN = /^sub_[a-z0-9]{8,64}$/;
const TRANSACTION_ID_PATTERN = /^txn_[a-z0-9]{8,64}$/;
const USER_BINDING_CONTEXT = "bugclear:paddle-user-binding:v1:";

/**
 * Lie un compte BugClear à une souscription Paddle via `custom_data`.
 * Le jeton client Paddle.js étant public, `custom_data` peut être choisi par le
 * payeur lors d'un checkout ouvert directement : cette signature HMAC empêche
 * d'associer un abonnement au compte d'un autre utilisateur. Le plan accordé ne
 * dépend jamais de `custom_data` mais uniquement des prix Paddle souscrits.
 */
export function createPaddleUserBinding(secret: string, userId: string): string {
  return createHmac("sha256", secret)
    .update(USER_BINDING_CONTEXT)
    .update(userId, "utf8")
    .digest("base64url");
}

export function verifyPaddleUserBinding(
  secret: string,
  userId: string,
  value: unknown
): boolean {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) {
    return false;
  }

  const expected = Buffer.from(createPaddleUserBinding(secret, userId), "utf8");
  const candidate = Buffer.from(value, "utf8");

  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

function apiBase(paddle: PaddleConfig): string {
  return paddle.environment === "sandbox"
    ? "https://sandbox-api.paddle.com"
    : "https://api.paddle.com";
}

function authHeaders(paddle: PaddleConfig): Record<string, string> {
  return {
    Accept: "application/json",
    Authorization: `Bearer ${paddle.apiKey}`,
    "Content-Type": "application/json",
    "Paddle-Version": "1"
  };
}

/**
 * Le lien de paiement renvoyé par Paddle doit pointer vers la page de notre
 * propre application (origine configurée) et porter le `_ptxn` de la transaction
 * créée. Tout autre hôte est refusé pour empêcher une redirection détournée.
 */
function parseCheckoutUrl(
  value: unknown,
  webOrigin: string,
  transactionId: string
): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) {
    return null;
  }

  try {
    const url = new URL(value);

    if (
      url.origin !== new URL(webOrigin).origin ||
      url.username !== "" ||
      url.password !== "" ||
      url.hash !== "" ||
      url.pathname !== "/"
    ) {
      return null;
    }

    const transactions = url.searchParams.getAll("_ptxn");

    if (transactions.length !== 1 || transactions[0] !== transactionId) {
      return null;
    }

    return url.toString();
  } catch {
    return null;
  }
}

function parsePortalUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) {
    return null;
  }

  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      !PORTAL_HOSTS.has(url.hostname) ||
      url.port !== "" ||
      url.username !== "" ||
      url.password !== ""
    ) {
      return null;
    }

    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Crée une transaction Paddle (paiement automatique) puis renvoie son lien de
 * paiement, hébergé sur la page de notre application qui charge Paddle.js.
 * Le lien par défaut est configuré côté Paddle (`PATCH /settings/checkout-url`) :
 * ne pas envoyer `checkout.url` ici, Paddle refuserait un domaine non approuvé.
 * `custom_data` est recopié sur l'abonnement créé et sert au webhook.
 */
export async function createCheckoutSession(
  fetchImpl: FetchLike,
  paddle: PaddleConfig,
  input: {
    userId: string;
    billingCustomerId: string | null;
    plan: "pro" | "team";
    priceId: string;
    userBinding: string;
  }
): Promise<string> {
  const body: Record<string, unknown> = {
    items: [{ price_id: input.priceId, quantity: 1 }],
    custom_data: { userId: input.userId, plan: input.plan, binding: input.userBinding }
  };

  if (input.billingCustomerId !== null) {
    if (!CUSTOMER_ID_PATTERN.test(input.billingCustomerId)) {
      throw new ExternalServiceError(SERVICE);
    }

    body.customer_id = input.billingCustomerId;
  }

  const response = await externalRequest(fetchImpl, SERVICE, `${apiBase(paddle)}/transactions`, {
    method: "POST",
    headers: authHeaders(paddle),
    body: JSON.stringify(body)
  });
  const payload = parseJsonObject(response.text, SERVICE);
  const data = isRecord(payload.data) ? payload.data : null;
  const transactionId =
    data &&
    typeof data.id === "string" &&
    TRANSACTION_ID_PATTERN.test(data.id)
      ? data.id
      : null;
  const checkout = data && isRecord(data.checkout) ? data.checkout.url : null;
  const url = transactionId ? parseCheckoutUrl(checkout, paddle.webOrigin, transactionId) : null;

  if (!url) {
    throw new ExternalServiceError(SERVICE);
  }

  return url;
}

/**
 * Résilie immédiatement un abonnement Paddle (utilisé à la suppression de compte).
 * Un abonnement déjà annulé (400 `subscription_is_canceled_action_invalid`) ou
 * introuvable (404) est considéré comme résilié.
 */
export async function cancelPaddleSubscription(
  fetchImpl: FetchLike,
  paddle: PaddleConfig,
  subscriptionId: string
): Promise<void> {
  if (!SUBSCRIPTION_ID_PATTERN.test(subscriptionId)) {
    throw new ExternalServiceError(SERVICE);
  }

  const response = await externalRequest(
    fetchImpl,
    SERVICE,
    `${apiBase(paddle)}/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`,
    {
      method: "POST",
      headers: authHeaders(paddle),
      body: JSON.stringify({ effective_from: "immediately" })
    },
    [400, 404]
  );

  if (response.status === 404) {
    return;
  }

  if (response.status === 400) {
    let parsed: unknown;

    try {
      parsed = JSON.parse(response.text);
    } catch {
      throw new ExternalServiceError(SERVICE);
    }

    const code =
      isRecord(parsed) && isRecord(parsed.error) && typeof parsed.error.code === "string"
        ? parsed.error.code
        : null;

    if (code === "subscription_is_canceled_action_invalid") {
      return;
    }

    throw new ExternalServiceError(SERVICE);
  }

  const payload = parseJsonObject(response.text, SERVICE);
  const data = isRecord(payload.data) ? payload.data : null;

  if (!data || data.status !== "canceled") {
    throw new ExternalServiceError(SERVICE);
  }
}

/** Crée une session du portail client Paddle et renvoie son URL temporaire. */
export async function createPortalSession(
  fetchImpl: FetchLike,
  paddle: PaddleConfig,
  billingCustomerId: string
): Promise<string> {
  if (!CUSTOMER_ID_PATTERN.test(billingCustomerId)) {
    throw new ExternalServiceError(SERVICE);
  }

  const response = await externalRequest(
    fetchImpl,
    SERVICE,
    `${apiBase(paddle)}/customers/${encodeURIComponent(billingCustomerId)}/portal-sessions`,
    {
      method: "POST",
      headers: authHeaders(paddle),
      body: "{}"
    }
  );
  const payload = parseJsonObject(response.text, SERVICE);
  const data = isRecord(payload.data) ? payload.data : null;
  const urls = data && isRecord(data.urls) ? data.urls : null;
  const general = urls && isRecord(urls.general) ? urls.general : null;
  const url = parsePortalUrl(general ? general.overview : null);

  if (!url) {
    throw new ExternalServiceError(SERVICE);
  }

  return url;
}

/**
 * Vérifie l'en-tête `Paddle-Signature` (`ts=<unix>;h1=<hex>[;h1=...]`) :
 * HMAC-SHA256 sur `${ts}:${corps brut}`, horodatage récent (anti-rejeu),
 * comparaison à temps constant. Plusieurs signatures `h1` sont acceptées
 * (rotation de secret côté Paddle).
 */
export function verifyPaddleSignature(
  payload: Buffer,
  header: string | undefined,
  webhookSecret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): boolean {
  if (!header || header.length > 8192) {
    return false;
  }

  let timestamp: number | null = null;
  const signatures: string[] = [];

  for (const part of header.split(";")) {
    const separator = part.indexOf("=");

    if (separator <= 0) {
      continue;
    }

    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();

    if (key === "ts") {
      if (timestamp !== null || !/^[0-9]{1,12}$/.test(value)) {
        return false;
      }

      timestamp = Number(value);
    } else if (key === "h1") {
      if (signatures.length >= 8) {
        return false;
      }

      signatures.push(value);
    }
  }

  if (
    timestamp === null ||
    !Number.isSafeInteger(timestamp) ||
    signatures.length === 0 ||
    Math.abs(nowSeconds - timestamp) > SIGNATURE_TOLERANCE_SECONDS
  ) {
    return false;
  }

  const expected = createHmac("sha256", webhookSecret)
    .update(`${timestamp}:`)
    .update(payload)
    .digest();
  let matched = false;

  for (const signature of signatures) {
    if (!/^[0-9a-fA-F]{64}$/.test(signature)) {
      continue;
    }

    const candidate = Buffer.from(signature, "hex");

    if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) {
      matched = true;
    }
  }

  return matched;
}
