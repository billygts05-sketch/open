import type { ReactNode } from "react";
import { LEGAL_INFO } from "../features/legal/legal";

interface StatusCardProps {
  code: string;
  kicker: string;
  title: string;
  description: ReactNode;
  actions: ReactNode;
  help: ReactNode;
}

function StatusCard({ code, kicker, title, description, actions, help }: StatusCardProps) {
  return (
    <div className="public-page status-page">
      <section className="panel status-card" aria-labelledby="status-title">
        <p className="status-code" aria-hidden="true">
          {code}
        </p>
        <p className="kicker">{kicker}</p>
        <h1 id="status-title">{title}</h1>
        <p className="lede">{description}</p>
        <div className="actions status-actions">{actions}</div>
        <p className="status-help">{help}</p>
      </section>
    </div>
  );
}

function ContactHint() {
  if (LEGAL_INFO.contactMailto) {
    return (
      <>
        Un problème persistant ?{" "}
        <a href={`mailto:${LEGAL_INFO.contactMailto}`}>Écrivez-nous</a>.
      </>
    );
  }

  return (
    <>
      Besoin d'aide ? Consultez les <a href="/#/mentions-legales">mentions légales</a>.
    </>
  );
}

export function NotFoundPage() {
  return (
    <StatusCard
      code="404"
      kicker="Page introuvable"
      title="Cette page n'existe pas."
      description="L'adresse demandée est incorrecte ou la page a été déplacée. Vos brouillons locaux et votre session ne sont pas affectés."
      actions={
        <>
          <a className="btn btn-primary" href="/">
            Retour au générateur
          </a>
          <a className="btn" href="/#/tarifs">
            Voir les offres
          </a>
        </>
      }
      help={<ContactHint />}
    />
  );
}

interface ForbiddenPageProps {
  signedIn: boolean;
  onOpenAccount: () => void;
}

export function ForbiddenPage({ signedIn, onOpenAccount }: ForbiddenPageProps) {
  return (
    <StatusCard
      code="403"
      kicker="Autorisation requise"
      title="Accès refusé."
      description={
        signedIn
          ? "Le compte connecté ne dispose pas des autorisations nécessaires pour consulter cette page ou effectuer cette action. Si vous pensez qu'il s'agit d'une erreur, demandez à un administrateur de votre équipe de vérifier vos droits."
          : "Vous devez être connecté avec un compte disposant des autorisations nécessaires pour consulter cette page ou effectuer cette action. Connectez-vous, ou demandez à un administrateur de votre équipe de vérifier vos droits."
      }
      actions={
        signedIn ? (
          <>
            <a className="btn btn-primary" href="/">
              Retour à l'espace personnel
            </a>
            <a className="btn" href="/#/tarifs">
              Voir les offres
            </a>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-primary" onClick={onOpenAccount}>
              Se connecter
            </button>
            <a className="btn" href="/">
              Retour à l'accueil
            </a>
          </>
        )
      }
      help={
        <>
          Vous cherchez une autre page ? Retournez au <a href="/">générateur</a> ou consultez les{" "}
          <a href="/#/tarifs">tarifs</a>. <ContactHint />
        </>
      }
    />
  );
}
