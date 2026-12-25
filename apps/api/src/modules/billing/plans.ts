import type { FastifyReply } from "fastify";
import type { PlanPrices } from "../../config/env.js";
import type { Database } from "../../database/db.js";
import { getUserPlan, type Plan } from "./repository.js";

export interface PlanLimits {
  /** Nombre maximal de rapports possédés (null = illimité). */
  reports: number | null;
  /** Nombre maximal d'équipes administrées (null = illimité). */
  teams: number | null;
  /** Nombre maximal de membres par équipe (null = illimité). */
  teamMembers: number | null;
}

export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  free: { reports: 20, teams: 1, teamMembers: 3 },
  pro: { reports: 500, teams: 1, teamMembers: 5 },
  team: { reports: null, teams: null, teamMembers: 25 }
};

export const PLAN_LABELS: Record<Plan, string> = {
  free: "Free",
  pro: "Pro",
  team: "Team"
};

export interface PlanCatalogEntry {
  id: Plan;
  name: string;
  /** Prix mensuel forfaitaire par compte en centimes d'euro, hors taxes. */
  priceCents: number;
  limits: PlanLimits;
  /** Achat en ligne possible sur ce serveur (paiement configuré). */
  purchasable: boolean;
}

/** Catalogue public des offres : source unique pour le panneau « Offre » et la page tarifs. */
export function buildPlanCatalog(options: {
  pricing: PlanPrices;
  billingEnabled: boolean;
  teamPlanAvailable: boolean;
}): PlanCatalogEntry[] {
  return [
    {
      id: "free",
      name: PLAN_LABELS.free,
      priceCents: 0,
      limits: { ...PLAN_LIMITS.free },
      purchasable: false
    },
    {
      id: "pro",
      name: PLAN_LABELS.pro,
      priceCents: options.pricing.proCents,
      limits: { ...PLAN_LIMITS.pro },
      purchasable: options.billingEnabled
    },
    {
      id: "team",
      name: PLAN_LABELS.team,
      priceCents: options.pricing.teamCents,
      limits: { ...PLAN_LIMITS.team },
      purchasable: options.teamPlanAvailable
    }
  ];
}

export function hasExportAccess(plan: Plan): boolean {
  return plan === "pro" || plan === "team";
}

export function getPlanLimitsForUser(db: Database, userId: string): PlanLimits {
  return PLAN_LIMITS[getUserPlan(db, userId)];
}

export function sendPlanLimitReached(reply: FastifyReply, message: string): void {
  reply.code(403).send({
    error: {
      code: "PLAN_LIMIT_REACHED",
      message
    }
  });
}
