import { useState } from "react";
import {
  ApiError,
  createCheckoutSession,
  createPortalSession
} from "../../services/api/client";
import type { BillingCatalog, BillingStatus, Plan } from "../../services/api/client";
import {
  isTrustedPaddleCheckoutUrl,
  isTrustedPaddlePortalUrl
} from "./paddle";
import { formatPlanPrice, PLAN_DESCRIPTIONS, planHighlights } from "./plans";

interface BillingPanelProps {
  billing: BillingStatus | null;
  catalog: BillingCatalog | null;
  onRefresh: () => Promise<void>;
  onSessionExpired: () => void;
}

type BillingAction = "checkout-pro" | "checkout-team" | "portal" | "refresh";

const PLAN_BADGES: Record<Plan, string> = {
  free: "Offre Free",
  pro: "Offre Pro",
  team: "Offre Team"
};

const PLAN_SUMMARIES: Record<Plan, string> = {
  free: "Votre offre Free est active : le générateur, les modèles, l'aperçu, le score de qualité et la copie Markdown sont inclus, avec les limites indiquées ci-dessous.",
  pro: "Votre abonnement Pro est actif : l'export vers GitHub, Jira, Linear et Slack est disponible dans « Rapports enregistrés ».",
  team: "Votre abonnement Team est actif : l'export vers vos intégrations est disponible dans « Rapports enregistrés », sans limite de rapports ni d'équipes (jusqu'à 25 membres par équipe)."
};

export function BillingPanel({
  billing,
  catalog,
  onRefresh,
  onSessionExpired
}: BillingPanelProps) {
  const [busy, setBusy] = useState<BillingAction | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function clearStatus() {
    setError("");
    setNotice("");
  }

  function handleApiError(caught: unknown, fallback: string) {
    if (caught instanceof ApiError && caught.status === 401) {
      onSessionExpired();
      return;
    }

    setNotice("");
    setError(caught instanceof ApiError ? caught.message : fallback);
  }

  async function handleRefresh() {
    if (busy !== null) {
      return;
    }

    clearStatus();
    setBusy("refresh");

    try {
      await onRefresh();
      setNotice("Offre mise à jour.");
    } catch (caught) {
      handleApiError(caught, "Impossible d'actualiser votre offre.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRedirect(action: "checkout-pro" | "checkout-team" | "portal") {
    if (busy !== null || !billing?.billingEnabled) {
      return;
    }

    clearStatus();
    setBusy(action);

    try {
      const result =
        action === "portal"
          ? await createPortalSession()
          : await createCheckoutSession(action === "checkout-team" ? "team" : "pro");
      const trusted =
        action === "portal"
          ? isTrustedPaddlePortalUrl(result.url)
          : isTrustedPaddleCheckoutUrl(result.url);

      if (!trusted) {
        setError("Réponse du service de paiement invalide.");
        return;
      }

      window.location.assign(result.url);
    } catch (caught) {
      handleApiError(caught, "Le service de paiement est temporairement indisponible.");
    } finally {
      setBusy(null);
    }
  }

  const plan = billing?.plan ?? "free";
  const isPaidPlan = plan === "pro" || plan === "team";
  const plans = catalog?.plans ?? [];
  const canPurchase = billing !== null && billing.plan === "free" && billing.billingEnabled;

  return (
    <section id="billing-panel" className="panel billing-panel" aria-labelledby="billing-title">
      <div className="panel-head">
        <div>
          <h2 id="billing-title">Offre</h2>
          <p className="hint account-intro">
            Le générateur, les modèles de base et l'export Markdown restent gratuits. L'export
            direct vers GitHub, Jira, Linear et Slack est inclus dans les offres Pro et Team ;
            l'offre Team retire les limites de rapports et d'équipes.
          </p>
        </div>
        <div className="panel-actions">
          <span className="badge">{PLAN_BADGES[plan]}</span>
          <a className="btn btn-small" href="#/tarifs">
            Voir les tarifs
          </a>
          <button
            type="button"
            id="billing-refresh"
            className="btn btn-small"
            disabled={busy !== null}
            onClick={() => void handleRefresh()}
          >
            {busy === "refresh" ? "Actualisation…" : "Actualiser mon offre"}
          </button>
        </div>
      </div>

      <p
        id="billing-status"
        className={error ? "status is-error team-status" : "status team-status"}
        role="status"
        aria-live="polite"
      >
        {error || notice}
      </p>

      {!billing ? (
        <p className="hint">Chargement de votre offre…</p>
      ) : (
        <div className="billing-summary">
          {!billing.billingEnabled ? (
            <p className="hint">
              La facturation en ligne n'est pas configurée sur ce serveur. L'export vers les
              intégrations reste réservé aux offres Pro et Team.
            </p>
          ) : null}

          <p className="billing-text">{PLAN_SUMMARIES[plan]}</p>

          {isPaidPlan && billing.portalAvailable ? (
            <div className="actions">
              <button
                type="button"
                id="billing-portal"
                className="btn btn-small"
                disabled={busy !== null}
                onClick={() => void handleRedirect("portal")}
              >
                {busy === "portal" ? "Ouverture…" : "Gérer mon abonnement"}
              </button>
            </div>
          ) : null}

          {plans.length === 0 ? (
            <p className="hint">Chargement du catalogue des offres…</p>
          ) : (
            <>
              <div className="plan-grid">
                {plans.map((entry) => {
                  const isCurrent = entry.id === plan;
                  const buttonId =
                    entry.id === "team" ? "billing-checkout-team" : "billing-checkout";
                  const action =
                    entry.id === "team" ? ("checkout-team" as const) : ("checkout-pro" as const);

                  return (
                    <article
                      key={entry.id}
                      className={isCurrent ? "plan-card is-current" : "plan-card"}
                    >
                      <div className="plan-head">
                        <h3>{entry.name}</h3>
                        {isCurrent ? <span className="badge">Offre actuelle</span> : null}
                      </div>
                      <p className="plan-price">
                        <strong>{formatPlanPrice(entry.priceCents)}</strong>
                        <span>
                          {entry.priceCents === 0 ? " / mois" : " / mois / utilisateur"}
                        </span>
                      </p>
                      <p className="plan-desc">{PLAN_DESCRIPTIONS[entry.id]}</p>
                      <ul className="plan-features">
                        {planHighlights(entry.id, entry.limits).map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                      {!isCurrent && entry.purchasable && canPurchase ? (
                        <button
                          type="button"
                          id={buttonId}
                          className={
                            entry.id === "pro"
                              ? "btn btn-primary btn-small"
                              : "btn btn-small"
                          }
                          disabled={busy !== null}
                          onClick={() => void handleRedirect(action)}
                        >
                          {busy === action ? "Redirection…" : `Passer à ${entry.name}`}
                        </button>
                      ) : null}
                    </article>
                  );
                })}
              </div>
              <p className="hint">
                Prix mensuels par utilisateur, hors taxes ; TVA applicable ajoutée au paiement.
                Paiement sécurisé par Paddle, notre revendeur officiel (Merchant of Record) ;
                résiliable à tout moment depuis « Gérer mon abonnement ».
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
