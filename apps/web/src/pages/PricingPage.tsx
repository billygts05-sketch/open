import {
  formatPlanPrice,
  PLAN_DESCRIPTIONS,
  planButtonLabel,
  planHighlights
} from "../features/account/plans";
import { LEGAL_INFO } from "../features/legal/legal";
import type { BillingCatalog, Plan } from "../services/api/client";

interface PricingPageProps {
  catalog: BillingCatalog | null;
  catalogError: string;
  onSelectPlan: (plan: Plan) => void;
  onRetryCatalog: () => void;
}

export function PricingPage({
  catalog,
  catalogError,
  onSelectPlan,
  onRetryCatalog
}: PricingPageProps) {
  return (
    <div className="public-page">
      <section className="intro">
        <p className="kicker">Offres et tarifs</p>
        <h1>Un prix clair, sans engagement.</h1>
        <p className="lede">
          Le générateur de rapports de bugs reste gratuit. Passez à Pro pour exporter directement
          vers GitHub, Jira, Linear et Slack, ou à Team pour travailler sans limite de rapports et
          d'équipes.
        </p>
      </section>

      {catalogError ? (
        <div className="panel public-panel">
          <p className="status is-error" role="status">
            {catalogError}
          </p>
          <div className="actions">
            <button type="button" className="btn btn-small" onClick={onRetryCatalog}>
              Réessayer
            </button>
          </div>
        </div>
      ) : !catalog ? (
        <p className="hint">Chargement des offres…</p>
      ) : (
        <>
          {!catalog.billingEnabled ? (
            <p className="hint pricing-note">
              Le paiement en ligne n'est pas encore activé sur ce serveur : les offres payantes ne
              peuvent pas être souscrites pour le moment.
            </p>
          ) : null}

          <div className="plan-grid plan-grid-public">
            {catalog.plans.map((entry) => {
              const purchasable =
                entry.id === "free" || (entry.purchasable && catalog.billingEnabled);
              const buttonLabel = purchasable
                ? planButtonLabel(entry.id)
                : "Indisponible pour le moment";

              return (
                <article key={entry.id} className="plan-card">
                  <div className="plan-head">
                    <h2>{entry.name}</h2>
                  </div>
                  <p className="plan-price">
                    <strong>{formatPlanPrice(entry.priceCents)}</strong>
                    <span> / mois, par compte</span>
                  </p>
                  <p className="plan-desc">{PLAN_DESCRIPTIONS[entry.id]}</p>
                  <ul className="plan-features">
                    {planHighlights(entry.id, entry.limits).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    className={entry.id === "pro" ? "btn btn-primary" : "btn"}
                    disabled={!purchasable}
                    onClick={() => onSelectPlan(entry.id)}
                  >
                    {buttonLabel}
                  </button>
                </article>
              );
            })}
          </div>

          <p className="hint pricing-note">
            Prix mensuels forfaitaires par compte, hors taxes ; TVA applicable ajoutée au
            paiement. Sans engagement, résiliable à tout moment depuis l'espace personnel.
          </p>
        </>
      )}

      <div className="public-info-grid">
        <section className="panel public-panel">
          <h2>Paiement et facturation</h2>
          <p>
            Les abonnements sont mensuels, facturés au forfait par compte et sans engagement.
            Les paiements sont traités par Paddle, notre revendeur officiel (Merchant of Record),
            dans une fenêtre de paiement sécurisée : Paddle établit les factures, collecte la TVA
            applicable et aucune donnée bancaire n'est reçue ni conservée par BugClear. La
            résiliation s'effectue à tout moment depuis « Gérer mon abonnement » ; l'offre
            payante reste active jusqu'à la fin de la période déjà réglée, puis le compte
            repasse en Free.
          </p>
          <p>
            Les conditions de remboursement sont détaillées dans la{" "}
            <a href="#/remboursement">politique de remboursement</a>.
          </p>
          <p>
            La suppression définitive du compte résilie immédiatement l'abonnement payant actif
            auprès de Paddle avant d'effacer vos données.
          </p>
        </section>

        <section className="panel public-panel">
          <h2>Questions fréquentes</h2>
          <dl className="faq-list">
            <div>
              <dt>Puis-je utiliser BugClear sans compte ?</dt>
              <dd>
                Oui. Le générateur, les modèles, l'aperçu, le score de qualité, la copie Markdown
                et le brouillon local fonctionnent sans inscription.
              </dd>
            </div>
            <div>
              <dt>Que se passe-t-il si j'atteins la limite de mon offre ?</dt>
              <dd>
                Les rapports existants restent consultables. La création de nouveaux rapports ou
                équipes est bloquée jusqu'à passer à une offre supérieure.
              </dd>
            </div>
            <div>
              <dt>Comment exporter mes données ou supprimer mon compte ?</dt>
              <dd>
                Depuis la section « Données personnelles et compte » de votre espace personnel :
                export JSON immédiat et suppression définitive après confirmation du mot de passe.
              </dd>
            </div>
          </dl>
        </section>
      </div>

      <p className="public-back">
        <a href="#/">Retour au générateur</a>
        <span aria-hidden="true"> · </span>
        {LEGAL_INFO.contactMailto ? (
          <a href={`mailto:${LEGAL_INFO.contactMailto}`}>Nous contacter</a>
        ) : (
          <a href="#/mentions-legales">Contact et mentions légales</a>
        )}
      </p>
    </div>
  );
}
