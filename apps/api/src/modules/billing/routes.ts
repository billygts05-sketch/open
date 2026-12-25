import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { PaddleConfig, PlanPrices } from "../../config/env.js";
import { createAuthenticate, getAuthUser } from "../../common/auth.js";
import { ExternalServiceError, isRecord, type FetchLike } from "../../common/http.js";
import type { Database } from "../../database/db.js";
import { buildPlanCatalog } from "./plans.js";
import {
  findUserIdByBillingCustomer,
  getSubscription,
  hasBillingEvent,
  pruneBillingEvents,
  recordBillingEvent,
  upsertSubscription,
  userExists
} from "./repository.js";
import {
  createCheckoutSession,
  createPaddleUserBinding,
  createPortalSession,
  verifyPaddleSignature,
  verifyPaddleUserBinding
} from "./paddle.js";

const WEBHOOK_BODY_LIMIT = 256 * 1024;
const EVENT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const PADDLE_EVENT_ID_PATTERN = /^evt_[A-Za-z0-9_]{1,200}$/;
const PADDLE_EVENT_TYPE_PATTERN = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){0,3}$/;
const RFC3339_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const MIN_EVENT_DATE_MS = Date.UTC(2000, 0, 1);
const MAX_EVENT_DATE_MS = Date.UTC(2100, 0, 1);
const PAID_STATUSES = new Set(["active", "trialing"]);
const SUBSCRIPTION_ID_PATTERN = /^sub_[a-z0-9]{8,64}$/;
const CUSTOMER_ID_PATTERN = /^ctm_[a-z0-9]{8,64}$/;
const PADDLE_SUBSCRIPTION_EVENTS = new Set([
  "subscription.created",
  "subscription.activated",
  "subscription.updated",
  "subscription.canceled",
  "subscription.past_due",
  "subscription.paused",
  "subscription.resumed",
  "subscription.trialing"
]);
const MAX_PADDLE_ID_LENGTH = 255;
type PaidPlan = "pro" | "team";

const checkoutBodyKeys = new Set(["plan"]);

/**
 * Corps de `POST /api/v1/billing/checkout` : absent ou `{}` = offre Pro,
 * `{ "plan": "pro" | "team" }` sinon. Toute autre forme est refusée.
 */
function parseCheckoutBody(body: unknown): { valid: true; plan: PaidPlan } | { valid: false } {
  if (body === undefined || body === null) {
    return { valid: true, plan: "pro" };
  }

  if (!isRecord(body)) {
    return { valid: false };
  }

  if (Object.keys(body).some((key) => !checkoutBodyKeys.has(key))) {
    return { valid: false };
  }

  const plan = body.plan;

  if (plan === undefined) {
    return { valid: true, plan: "pro" };
  }

  return plan === "pro" || plan === "team" ? { valid: true, plan } : { valid: false };
}

interface RawBodyRequest {
  rawBody?: Buffer;
}

interface PaddleEvent {
  id: string;
  type: string;
  /** Horodatage de l'événement (`occurred_at`) en millisecondes, pour l'anti-désordre. */
  occurredAt: number;
  data: Record<string, unknown>;
}

function sendBillingDisabled(reply: FastifyReply): void {
  reply.code(503).send({
    error: {
      code: "BILLING_DISABLED",
      message: "La facturation en ligne n'est pas configurée sur ce serveur."
    }
  });
}

function sendPaymentUnavailable(reply: FastifyReply): void {
  reply.code(502).send({
    error: {
      code: "PAYMENT_UNAVAILABLE",
      message: "Le service de paiement est temporairement indisponible."
    }
  });
}

function sendInvalidSignature(reply: FastifyReply): void {
  reply.code(400).send({
    error: {
      code: "INVALID_SIGNATURE",
      message: "Signature de webhook invalide."
    }
  });
}

function parseRfc3339Ms(value: unknown): number | null {
  if (typeof value !== "string" || value.length > 40 || !RFC3339_PATTERN.test(value)) {
    return null;
  }

  const ms = Date.parse(value);

  if (!Number.isFinite(ms) || ms < MIN_EVENT_DATE_MS || ms > MAX_EVENT_DATE_MS) {
    return null;
  }

  return ms;
}

function parseEvent(rawBody: Buffer): PaddleEvent | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(rawBody.toString("utf8"));
  } catch {
    return null;
  }

  if (!isRecord(parsed)) {
    return null;
  }

  const eventId = parsed.event_id;
  const eventType = parsed.event_type;
  const occurredAt = parseRfc3339Ms(parsed.occurred_at);

  if (
    typeof eventId !== "string" ||
    !PADDLE_EVENT_ID_PATTERN.test(eventId) ||
    typeof eventType !== "string" ||
    eventType.length === 0 ||
    eventType.length > 100 ||
    !PADDLE_EVENT_TYPE_PATTERN.test(eventType) ||
    occurredAt === null ||
    !isRecord(parsed.data)
  ) {
    return null;
  }

  return {
    id: eventId,
    type: eventType,
    occurredAt,
    data: parsed.data
  };
}

function readBillingId(value: unknown, pattern: RegExp): string | null {
  return typeof value === "string" &&
    value.length <= MAX_PADDLE_ID_LENGTH &&
    pattern.test(value)
    ? value
    : null;
}

function readCustomData(data: Record<string, unknown>): Record<string, unknown> | null {
  return isRecord(data.custom_data) ? data.custom_data : null;
}

function readCustomDataUserId(data: Record<string, unknown>): string | null {
  const customData = readCustomData(data);
  const value = customData?.userId;

  return typeof value === "string" && value.length > 0 && value.length <= 64 ? value : null;
}

function readCustomDataBinding(data: Record<string, unknown>): unknown {
  return readCustomData(data)?.binding;
}

function readItemsPlan(
  data: Record<string, unknown>,
  prices: { pricePro: string; priceTeam: string | null }
): PaidPlan | null {
  if (!Array.isArray(data.items)) {
    return null;
  }

  let plan: PaidPlan | null = null;

  for (const item of data.items) {
    if (!isRecord(item) || !isRecord(item.price) || typeof item.price.id !== "string") {
      continue;
    }

    if (prices.priceTeam !== null && item.price.id === prices.priceTeam) {
      return "team";
    }

    if (item.price.id === prices.pricePro) {
      plan = "pro";
    }
  }

  return plan;
}

function readStatus(value: unknown): string | null {
  return typeof value === "string" && /^[a-z_]{1,40}$/.test(value) ? value : null;
}

function readPeriodEnd(value: unknown): string | null {
  if (!isRecord(value)) {
    return null;
  }

  const ms = parseRfc3339Ms(value.ends_at);

  return ms === null ? null : new Date(ms).toISOString();
}

function resolveEventUserId(
  db: Database,
  data: Record<string, unknown>,
  bindingSecret: string
): string | null {
  const customerId = readBillingId(data.customer_id, CUSTOMER_ID_PATTERN);
  const mappedUserId = customerId ? findUserIdByBillingCustomer(db, customerId) : null;
  const claimedUserId = readCustomDataUserId(data);

  // `custom_data` transite par le checkout public Paddle.js : n'accepter
  // l'identifiant annoncé que s'il porte la signature HMAC émise par l'API.
  if (
    claimedUserId &&
    verifyPaddleUserBinding(bindingSecret, claimedUserId, readCustomDataBinding(data))
  ) {
    if (!userExists(db, claimedUserId)) {
      return null;
    }

    const existing = getSubscription(db, claimedUserId);

    // Un même compte ne peut pas être rattaché à deux clients Paddle différents.
    if (
      existing?.billingCustomerId &&
      customerId &&
      existing.billingCustomerId !== customerId
    ) {
      return null;
    }

    if (mappedUserId && mappedUserId !== claimedUserId) {
      return null;
    }

    return claimedUserId;
  }

  // Renouvellements et cycles suivants : le client Paddle déjà enregistré fait foi.
  return mappedUserId;
}

function applySubscriptionEvent(
  db: Database,
  event: PaddleEvent,
  prices: { pricePro: string; priceTeam: string | null },
  bindingSecret: string,
  log: FastifyBaseLogger
): void {
  const data = event.data;
  const userId = resolveEventUserId(db, data, bindingSecret);

  if (!userId) {
    log.warn({ eventType: event.type }, "Webhook Paddle ignoré : compte introuvable");
    return;
  }

  const existing = getSubscription(db, userId);

  // Protection contre les événements livrés dans le désordre (occurred_at croissant).
  if (existing && event.occurredAt < existing.lastEventAt) {
    return;
  }

  const status =
    readStatus(data.status) ?? (event.type === "subscription.canceled" ? "canceled" : null);
  // L'offre payante vient uniquement des prix Paddle réellement souscrits
  // (`items[].price.id`). `custom_data.plan` est choisi côté checkout public et
  // n'est jamais une source d'autorisation. Sans prix reconnu, on conserve
  // l'offre payante existante (événements partiels) sans jamais surclasser.
  const pricedPlan = readItemsPlan(data, prices);
  const paidPlan =
    pricedPlan ?? (existing && existing.plan !== "free" ? existing.plan : null);
  const plan = status !== null && PAID_STATUSES.has(status) && paidPlan !== null ? paidPlan : "free";
  const customerId =
    readBillingId(data.customer_id, CUSTOMER_ID_PATTERN) ?? existing?.billingCustomerId ?? null;
  const subscriptionId =
    readBillingId(data.id, SUBSCRIPTION_ID_PATTERN) ?? existing?.billingSubscriptionId ?? null;
  const currentPeriodEnd =
    readPeriodEnd(data.current_billing_period) ?? existing?.currentPeriodEnd ?? null;

  upsertSubscription(db, {
    userId,
    plan,
    billingCustomerId: customerId,
    billingSubscriptionId: subscriptionId,
    subscriptionStatus: status,
    currentPeriodEnd,
    eventOccurredAt: event.occurredAt
  });
}

function applyPaddleEvent(
  db: Database,
  event: PaddleEvent,
  prices: { pricePro: string; priceTeam: string | null },
  bindingSecret: string,
  log: FastifyBaseLogger
): void {
  if (PADDLE_SUBSCRIPTION_EVENTS.has(event.type)) {
    applySubscriptionEvent(db, event, prices, bindingSecret, log);
  }
  // Événement non géré (transaction.*, etc.) : accusé de réception sans traitement.
}

/**
 * Traite un événement Paddle une seule fois (idempotence par `event_id`) dans
 * une transaction : si le traitement échoue, l'identifiant n'est pas enregistré
 * et Paddle pourra réessayer.
 */
function processPaddleEvent(
  db: Database,
  event: PaddleEvent,
  prices: { pricePro: string; priceTeam: string | null },
  bindingSecret: string,
  log: FastifyBaseLogger
): void {
  db.exec("BEGIN IMMEDIATE");

  try {
    if (hasBillingEvent(db, event.id)) {
      db.exec("COMMIT");
      return;
    }

    const now = new Date();
    recordBillingEvent(db, event.id, event.type, now.toISOString());
    applyPaddleEvent(db, event, prices, bindingSecret, log);
    pruneBillingEvents(db, new Date(now.getTime() - EVENT_RETENTION_MS).toISOString());
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export async function registerBillingRoutes(
  app: FastifyInstance,
  db: Database,
  options: {
    paddle: PaddleConfig | null;
    fetchImpl: FetchLike;
    pricing: PlanPrices;
    /** Clé de signature des rattachements utilisateur Paddle (dérivée du secret de session). */
    bindingSecret: string;
  }
): Promise<void> {
  const paddle = options.paddle;
  const bindingSecret = options.bindingSecret;
  const authenticate = createAuthenticate(db);
  const billingEnabled = paddle !== null;
  const teamPlanAvailable = paddle !== null && paddle.priceTeam !== null;
  const prices = paddle
    ? { pricePro: paddle.pricePro, priceTeam: paddle.priceTeam }
    : { pricePro: "", priceTeam: null };

  app.get("/api/v1/billing/plans", async (_request, reply) => {
    return reply.send({
      billingEnabled,
      teamPlanAvailable,
      // Jeton client Paddle.js : public par conception (test_…/live_…), jamais la clé API.
      clientToken: paddle?.clientToken ?? null,
      plans: buildPlanCatalog({ pricing: options.pricing, billingEnabled, teamPlanAvailable })
    });
  });

  app.get("/api/v1/billing/me", { preHandler: authenticate }, async (request, reply) => {
    const userId = getAuthUser(request).sub;
    const record = getSubscription(db, userId);

    return reply.send({
      billingEnabled: paddle !== null,
      plan: record?.plan ?? "free",
      teamPlanAvailable: paddle !== null && paddle.priceTeam !== null,
      portalAvailable:
        paddle !== null &&
        record?.billingCustomerId !== null &&
        record?.billingCustomerId !== undefined,
      subscription:
        record?.subscriptionStatus != null
          ? {
              status: record.subscriptionStatus,
              currentPeriodEnd: record.currentPeriodEnd
            }
          : null
    });
  });

  app.post(
    "/api/v1/billing/checkout",
    {
      preHandler: authenticate,
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } }
    },
    async (request, reply) => {
      const parsedBody = parseCheckoutBody(request.body);

      if (!parsedBody.valid) {
        return reply.code(400).send({
          error: { code: "VALIDATION_ERROR", message: "Requête invalide." }
        });
      }

      if (!paddle) {
        sendBillingDisabled(reply);
        return;
      }

      const requestedPlan: PaidPlan = parsedBody.plan;
      const priceId: string | null =
        requestedPlan === "team" ? paddle.priceTeam : paddle.pricePro;

      if (!priceId) {
        return reply.code(409).send({
          error: {
            code: "PLAN_UNAVAILABLE",
            message: "L'offre Team n'est pas disponible à l'achat sur ce serveur."
          }
        });
      }

      const userId = getAuthUser(request).sub;
      const record = getSubscription(db, userId);

      if (
        record?.plan === "pro" ||
        record?.plan === "team" ||
        (record?.subscriptionStatus != null && record.subscriptionStatus !== "canceled")
      ) {
        return reply.code(409).send({
          error: {
            code: "ALREADY_SUBSCRIBED",
            message:
              "Un abonnement est déjà en cours sur ce compte. Gérez-le depuis le portail."
          }
        });
      }

      try {
        const url = await createCheckoutSession(options.fetchImpl, paddle, {
          userId,
          billingCustomerId: record?.billingCustomerId ?? null,
          plan: requestedPlan,
          priceId,
          userBinding: createPaddleUserBinding(bindingSecret, userId)
        });

        return reply.send({ url });
      } catch (error) {
        if (error instanceof ExternalServiceError) {
          request.log.warn({ service: error.service }, "Échec de la création de la transaction Paddle");
          sendPaymentUnavailable(reply);
          return;
        }

        throw error;
      }
    }
  );

  app.post(
    "/api/v1/billing/portal",
    {
      preHandler: authenticate,
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } }
    },
    async (request, reply) => {
      if (!paddle) {
        sendBillingDisabled(reply);
        return;
      }

      const userId = getAuthUser(request).sub;
      const record = getSubscription(db, userId);
      const customerId = record?.billingCustomerId ?? null;

      if (!customerId) {
        return reply.code(409).send({
          error: {
            code: "NO_CUSTOMER",
            message: "Aucun abonnement à gérer pour ce compte."
          }
        });
      }

      try {
        const url = await createPortalSession(options.fetchImpl, paddle, customerId);
        return reply.send({ url });
      } catch (error) {
        if (error instanceof ExternalServiceError) {
          request.log.warn({ service: error.service }, "Échec de la création du portail Paddle");
          sendPaymentUnavailable(reply);
          return;
        }

        throw error;
      }
    }
  );

  await app.register(async (webhookApp) => {
    webhookApp.removeContentTypeParser("application/json");
    webhookApp.addContentTypeParser(
      "application/json",
      { parseAs: "buffer", bodyLimit: WEBHOOK_BODY_LIMIT },
      (request, body, done) => {
        (request as FastifyRequest & RawBodyRequest).rawBody = body as Buffer;
        done(null, undefined);
      }
    );

    webhookApp.post(
      "/api/v1/billing/webhook",
      {
        config: {
          rateLimit: { max: 60, timeWindow: "1 minute" },
          bodyLimit: WEBHOOK_BODY_LIMIT
        }
      },
      async (request, reply) => {
        if (!paddle) {
          sendBillingDisabled(reply);
          return;
        }

        const signatureHeader = request.headers["paddle-signature"];

        if (typeof signatureHeader !== "string") {
          sendInvalidSignature(reply);
          return;
        }

        const rawBody = (request as FastifyRequest & RawBodyRequest).rawBody;

        if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
          sendInvalidSignature(reply);
          return;
        }

        if (!verifyPaddleSignature(rawBody, signatureHeader, paddle.webhookSecret)) {
          request.log.warn("Signature de webhook Paddle refusée");
          sendInvalidSignature(reply);
          return;
        }

        const event = parseEvent(rawBody);

        if (!event) {
          return reply.code(400).send({
            error: { code: "INVALID_EVENT", message: "Événement de facturation invalide." }
          });
        }

        processPaddleEvent(db, event, prices, bindingSecret, request.log);
        return reply.send({ received: true });
      }
    );
  });
}
