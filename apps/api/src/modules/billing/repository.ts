import type { Database } from "../../database/db.js";

export type Plan = "free" | "pro" | "team";

export interface SubscriptionRecord {
  userId: string;
  plan: Plan;
  billingCustomerId: string | null;
  billingSubscriptionId: string | null;
  subscriptionStatus: string | null;
  currentPeriodEnd: string | null;
  lastEventAt: number;
  updatedAt: string;
}

interface SubscriptionRow {
  user_id: string;
  plan: string;
  billing_customer_id: string | null;
  billing_subscription_id: string | null;
  subscription_status: string | null;
  current_period_end: string | null;
  last_event_at: number;
  updated_at: string;
}

export interface SubscriptionUpsert {
  userId: string;
  plan: Plan;
  billingCustomerId: string | null;
  billingSubscriptionId: string | null;
  subscriptionStatus: string | null;
  currentPeriodEnd: string | null;
  eventOccurredAt: number;
}

function mapPlan(value: string): Plan {
  return value === "pro" || value === "team" ? value : "free";
}

function mapRow(row: SubscriptionRow): SubscriptionRecord {
  return {
    userId: row.user_id,
    plan: mapPlan(row.plan),
    billingCustomerId: row.billing_customer_id,
    billingSubscriptionId: row.billing_subscription_id,
    subscriptionStatus: row.subscription_status,
    currentPeriodEnd: row.current_period_end,
    lastEventAt: row.last_event_at,
    updatedAt: row.updated_at
  };
}

export function getSubscription(db: Database, userId: string): SubscriptionRecord | null {
  const row = db
    .prepare(
      `SELECT user_id, plan, billing_customer_id, billing_subscription_id,
              subscription_status, current_period_end, last_event_at, updated_at
       FROM subscriptions
       WHERE user_id = ?`
    )
    .get(userId) as unknown as SubscriptionRow | undefined;

  return row ? mapRow(row) : null;
}

export function getUserPlan(db: Database, userId: string): Plan {
  return getSubscription(db, userId)?.plan ?? "free";
}

export function findUserIdByBillingCustomer(db: Database, customerId: string): string | null {
  const row = db
    .prepare("SELECT user_id FROM subscriptions WHERE billing_customer_id = ?")
    .get(customerId) as { user_id: string } | undefined;

  return row?.user_id ?? null;
}

export function userExists(db: Database, userId: string): boolean {
  const row = db.prepare("SELECT id FROM users WHERE id = ?").get(userId) as
    | { id: string }
    | undefined;

  return row !== undefined;
}

export function hasBillingEvent(db: Database, eventId: string): boolean {
  const row = db
    .prepare("SELECT 1 AS found FROM billing_webhook_events WHERE event_id = ?")
    .get(eventId) as { found: number } | undefined;

  return row !== undefined;
}

export function recordBillingEvent(
  db: Database,
  eventId: string,
  eventType: string,
  processedAt: string
): void {
  db.prepare(
    "INSERT INTO billing_webhook_events (event_id, event_type, processed_at) VALUES (?, ?, ?)"
  ).run(eventId, eventType, processedAt);
}

export function pruneBillingEvents(db: Database, cutoffIso: string): void {
  db.prepare("DELETE FROM billing_webhook_events WHERE processed_at < ?").run(cutoffIso);
}

/**
 * Enregistre l'état d'abonnement issu d'un webhook Paddle vérifié. Les champs
 * absents de l'événement conservent leur valeur précédente (jamais écrasés par null).
 */
export function upsertSubscription(db: Database, input: SubscriptionUpsert): void {
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO subscriptions (
       user_id, plan, billing_customer_id, billing_subscription_id,
       subscription_status, current_period_end, last_event_at, updated_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       plan = excluded.plan,
       billing_customer_id = COALESCE(excluded.billing_customer_id, subscriptions.billing_customer_id),
       billing_subscription_id = COALESCE(excluded.billing_subscription_id, subscriptions.billing_subscription_id),
       subscription_status = COALESCE(excluded.subscription_status, subscriptions.subscription_status),
       current_period_end = COALESCE(excluded.current_period_end, subscriptions.current_period_end),
       last_event_at = excluded.last_event_at,
       updated_at = excluded.updated_at`
  ).run(
    input.userId,
    input.plan,
    input.billingCustomerId,
    input.billingSubscriptionId,
    input.subscriptionStatus,
    input.currentPeriodEnd,
    input.eventOccurredAt,
    now
  );
}
