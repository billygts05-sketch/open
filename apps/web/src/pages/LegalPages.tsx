import {
  isLegalPlaceholder,
  LEGAL_INFO,
  LEGAL_LAST_UPDATED
} from "../features/legal/legal";
import type { PublicRoute } from "./routes";

type LegalRoute = Exclude<PublicRoute, "tarifs">;

interface LegalPageProps {
  page: LegalRoute;
}

const PAGE_TITLES: Record<LegalRoute, string> = {
  "mentions-legales": "Mentions légales",
  cgu: "Conditions générales d'utilisation et de vente",
  remboursement: "Politique de remboursement",
  confidentialite: "Politique de confidentialité",
  cookies: "Gestion des cookies"
};

function LegalValue({ value }: { value: string }) {
  if (isLegalPlaceholder(value)) {
    return <span className="legal-placeholder">{value}</span>;
  }

  return <>{value}</>;
}

function ContactValue() {
  if (LEGAL_INFO.contactMailto) {
    return <a href={`mailto:${LEGAL_INFO.contactMailto}`}>{LEGAL_INFO.contactMailto}</a>;
  }

  return <span className="legal-placeholder">{LEGAL_INFO.contactEmail}</span>;
}

function MediatorValue() {
  if (LEGAL_INFO.mediatorHref) {
    return (
      <a href={LEGAL_INFO.mediatorHref} target="_blank" rel="noopener noreferrer">
        {LEGAL_INFO.mediatorHref}
      </a>
    );
  }

  return <LegalValue value={LEGAL_INFO.mediatorName} />;
}

function LegalNav({ page }: { page: LegalRoute }) {
  const links: Array<{ route: LegalRoute; label: string }> = [
    { route: "mentions-legales", label: "Mentions légales" },
    { route: "cgu", label: "CGU / CGV" },
    { route: "remboursement", label: "Remboursement" },
    { route: "confidentialite", label: "Confidentialité" },
    { route: "cookies", label: "Cookies" }
  ];

  return (
    <nav className="legal-nav" aria-label="Pages légales">
      {links.map((link) =>
        link.route === page ? (
          <span key={link.route} className="legal-nav-current" aria-current="page">
            {link.label}
          </span>
        ) : (
          <a key={link.route} href={`#/${link.route}`}>
            {link.label}
          </a>
        )
      )}
    </nav>
  );
}

function MentionsLegales() {
  return (
    <>
      <h2>1. Éditeur du site</h2>
      <dl className="legal-list">
        <div>
          <dt>Dénomination</dt>
          <dd>
            <LegalValue value={LEGAL_INFO.publisherName} />
          </dd>
        </div>
        <div>
          <dt>Forme juridique</dt>
          <dd>
            <LegalValue value={LEGAL_INFO.publisherForm} />
          </dd>
        </div>
        <div>
          <dt>Capital social</dt>
          <dd>
            <LegalValue value={LEGAL_INFO.publisherCapital} />
          </dd>
        </div>
        <div>
          <dt>Siège social</dt>
          <dd>
            <LegalValue value={LEGAL_INFO.publisherAddress} />
          </dd>
        </div>
        <div>
          <dt>Immatriculation</dt>
          <dd>
            <LegalValue value={LEGAL_INFO.registrationNumber} />
          </dd>
        </div>
        <div>
          <dt>Numéro de TVA intracommunautaire</dt>
          <dd>
            <LegalValue value={LEGAL_INFO.vatNumber} />
          </dd>
        </div>
        <div>
          <dt>Directeur de la publication</dt>
          <dd>
            <LegalValue value={LEGAL_INFO.publicationDirector} />
          </dd>
        </div>
        <div>
          <dt>Contact</dt>
          <dd>
            <ContactValue />
          </dd>
        </div>
      </dl>

      <h2>2. Hébergement</h2>
      <dl className="legal-list">
        <div>
          <dt>Hébergeur</dt>
          <dd>
            <LegalValue value={LEGAL_INFO.hostName} />
          </dd>
        </div>
        <div>
          <dt>Adresse</dt>
          <dd>
            <LegalValue value={LEGAL_INFO.hostAddress} />
          </dd>
        </div>
        <div>
          <dt>Téléphone</dt>
          <dd>
            <LegalValue value={LEGAL_INFO.hostPhone} />
          </dd>
        </div>
      </dl>

      <h2>3. Propriété intellectuelle</h2>
      <p>
        L'ensemble des éléments du service BugClear (structure, textes de l'interface, modèles de
        rapports, éléments graphiques, code logiciel) est protégé par le droit de la propriété
        intellectuelle. Toute reproduction, représentation, adaptation ou exploitation non
        autorisée, en tout ou partie, est interdite. Les rapports rédigés par les utilisateurs
        restent leur propriété.
      </p>

      <h2>4. Données personnelles</h2>
      <p>
        Les traitements de données personnelles mis en œuvre dans le cadre de BugClear sont
        décrits dans la <a href="#/confidentialite">politique de confidentialité</a> et dans la
        page relative aux <a href="#/cookies">cookies</a>.
      </p>

      <h2>5. Liens hypertextes</h2>
      <p>
        La mise en place de liens vers le service est libre sous réserve de ne pas porter atteinte
        à l'image de BugClear ni de suggérer une affiliation inexistante. BugClear ne peut être
        tenu responsable du contenu des sites tiers accessibles depuis le service.
      </p>

      <h2>6. Médiation de la consommation</h2>
      <p>
        Conformément aux articles L612-1 et suivants du Code de la consommation, tout
        consommateur peut recourir gratuitement à un médiateur de la consommation en vue de la
        résolution amiable d'un litige l'opposant à l'éditeur. Médiateur désigné :{" "}
        <MediatorValue />.
      </p>

      <h2>7. Droit applicable</h2>
      <p>
        Le présent site et ses conditions d'utilisation sont soumis au droit français. En cas de
        difficulté, l'utilisateur est invité à contacter l'éditeur avant toute action judiciaire.
        Les règles de compétence juridictionnelle applicables aux consommateurs demeurent
        inchangées.
      </p>
    </>
  );
}

function ConditionsGenerales() {
  return (
    <>
      <h2>1. Objet et acceptation</h2>
      <p>
        Les présentes conditions générales d'utilisation et de vente (« CGU/CGV ») encadrent
        l'accès et l'utilisation du service BugClear, ainsi que la souscription aux offres
        payantes. Utiliser le service vaut acceptation de ces conditions. Pour les offres
        payantes, la souscription implique une acceptation renforcée lors du parcours de paiement.
      </p>

      <h2>2. Description du service</h2>
      <p>
        BugClear est un outil en ligne qui aide à structurer un signalement de bug en rapport
        clair : formulaire guidé, modèles, aperçu Markdown, indicateur de complétude, brouillon
        local, copie du rapport, enregistrement dans un compte optionnel, équipes, projets et
        export vers des outils tiers (GitHub, Jira, Linear, Slack).
      </p>
      <p>
        Le générateur et le brouillon local sont accessibles sans compte. La création d'un compte
        est facultative et nécessaire pour enregistrer des rapports en ligne, utiliser les équipes
        ou souscrire une offre payante.
      </p>

      <h2>3. Compte et sécurité</h2>
      <p>
        L'utilisateur s'engage à fournir une adresse email exacte et à choisir un mot de passe
        robuste (12 caractères minimum) qu'il conserve confidentiellement. Il est responsable des
        actions effectuées depuis son compte. En cas de compromission suspectée, il doit modifier
        son mot de passe (fonction « Mot de passe oublié ») ou contacter le support.
      </p>
      <p>
        L'utilisateur peut à tout moment exporter ses données ou supprimer définitivement son
        compte depuis la section « Données personnelles et compte » de son espace personnel.
      </p>

      <h2>4. Utilisation acceptable</h2>
      <p>L'utilisateur s'interdit notamment :</p>
      <ul>
        <li>de porter atteinte aux droits de tiers ou de diffuser des contenus illicites ;</li>
        <li>
          de tenter d'accéder sans autorisation aux comptes, équipes ou données d'autres
          utilisateurs, ou de contourner les mesures de sécurité et les limites d'offre ;
        </li>
        <li>
          de perturber le fonctionnement du service (surcharge, requêtes automatisées abusives,
          injection, ingénierie sociale) ;
        </li>
        <li>
          d'utiliser les intégrations tierces d'une manière contraire aux conditions de ces
          services.
        </li>
      </ul>

      <h2>5. Offres, prix et paiement</h2>
      <p>
        Le service propose une offre gratuite (« Free ») et des offres payantes (« Pro » et
        « Team »). Les prix en vigueur, exprimés en euros hors taxes par mois et par compte
        (forfait), sont affichés sur la page <a href="#/tarifs">Tarifs</a>. La TVA applicable
        est ajoutée au moment du paiement. Les limites de chaque offre (nombre de rapports,
        d'équipes et de membres) sont celles affichées sur cette page et rappelées dans
        l'espace personnel.
      </p>
      <p>
        Les paiements sont traités par Paddle (Paddle.com Market Ltd, ou l'entité Paddle
        compétente selon le pays de l'utilisateur), qui agit en qualité de revendeur officiel
        (Merchant of Record) : Paddle conclut la vente avec l'utilisateur, établit les factures,
        collecte les taxes applicables et gère les paiements via une fenêtre de paiement
        sécurisée. BugClear ne reçoit ni ne conserve de données bancaires. Sauf mention
        contraire, l'abonnement est conclu pour une durée d'un mois et se renouvelle tacitement
        par périodes mensuelles successives.
      </p>
      <p>
        L'utilisateur peut résilier son abonnement à tout moment depuis le portail de
        facturation Paddle accessible dans son espace personnel. La résiliation prend effet à la
        fin de la période en cours, sans remboursement au prorata. La suppression du compte
        résilie immédiatement l'abonnement payant actif auprès de Paddle avant effacement des
        données.
      </p>
      <p>
        Les consommateurs disposent d'un droit de rétractation de quatorze (14) jours à compter
        de la conclusion du contrat. En souscrivant et en demandant l'accès immédiat au service,
        ils reconnaissent que l'exécution commence avant l'expiration de ce délai et que le droit
        de rétractation ne pourra plus être exercé pour la période déjà exécutée, conformément à
        l'article L221-28 du Code de la consommation. Les modalités de remboursement sont
        précisées dans la <a href="#/remboursement">politique de remboursement</a>.
      </p>

      <h2>6. Disponibilité et évolutions</h2>
      <p>
        BugClear est fourni en l'état et s'efforce d'être disponible et fonctionnel. Le service
        peut être interrompu temporairement pour maintenance, mise à jour ou en cas d'incident
        technique ou de force majeure. Les fonctionnalités et les limites des offres peuvent
        évoluer ; les évolutions défavorables aux utilisateurs payants sont portées à leur
        connaissance avec un préavis raisonnable.
      </p>

      <h2>7. Responsabilité</h2>
      <p>
        L'utilisateur demeure responsable du contenu des rapports qu'il rédige et de l'usage
        qu'il fait des informations exportées vers des outils tiers. BugClear ne garantit pas
        l'exhaustivité ni l'absence d'erreur des rapports générés, qui constituent une aide à la
        rédaction. La responsabilité de l'éditeur est engagée dans les conditions de droit commun,
        à l'exclusion des dommages indirects et des pertes de données résultant d'un usage non
        conforme aux présentes conditions.
      </p>

      <h2>8. Propriété intellectuelle et contenus utilisateurs</h2>
      <p>
        Le service, son interface et ses éléments restent la propriété exclusive de l'éditeur.
        L'utilisateur conserve la propriété des rapports, descriptions de projets et autres
        contenus qu'il crée. Il accorde à l'éditeur une licence limitée, non exclusive et
        gratuite pour héberger, afficher et transmettre ces contenus dans la seule mesure
        nécessaire au fonctionnement du service (y compris leur partage avec les membres de ses
        équipes et l'export demandé vers une intégration).
      </p>

      <h2>9. Données personnelles</h2>
      <p>
        Les traitements de données personnelles sont détaillés dans la{" "}
        <a href="#/confidentialite">politique de confidentialité</a>.
      </p>

      <h2>10. Modification des conditions</h2>
      <p>
        L'éditeur peut modifier les présentes conditions pour tenir compte d'évolutions
        techniques, légales ou de service. La version applicable est celle en vigueur au moment
        de l'utilisation ou de la souscription. Les utilisateurs sont informés des modifications
        substantielles par un moyen approprié.
      </p>

      <h2>11. Droit applicable et litiges</h2>
      <p>
        Les présentes conditions sont soumises au droit français. En cas de litige, les parties
        s'efforcent d'abord de trouver une solution amiable. Les consommateurs peuvent recourir
        gratuitement au médiateur de la consommation désigné dans les{" "}
        <a href="#/mentions-legales">mentions légales</a>. À défaut d'accord, les règles légales
        de compétence juridictionnelle s'appliquent.
      </p>

      <h2>12. Contact</h2>
      <p>
        Pour toute question relative au service ou aux présentes conditions : <ContactValue />.
      </p>
    </>
  );
}

function Confidentialite() {
  return (
    <>
      <h2>1. Responsable du traitement</h2>
      <p>
        Le responsable du traitement des données personnelles collectées via BugClear est
        l'éditeur du service, dont les coordonnées figurent dans les{" "}
        <a href="#/mentions-legales">mentions légales</a>. Contact pour toute question relative à
        la protection des données : <ContactValue />.
      </p>

      <h2>2. Données traitées</h2>
      <ul>
        <li>
          <strong>Compte :</strong> adresse email, mot de passe conservé sous forme sécurisée et
          irréversible (le cas échéant), date de création du compte et informations nécessaires à
          la gestion des sessions.
        </li>
        <li>
          <strong>Connexion avec Google (si vous choisissez ce moyen) :</strong> identifiant de
          compte Google et adresse email vérifiée par Google, pour créer votre compte ou vous
          reconnecter.
        </li>
        <li>
          <strong>Contenus :</strong> rapports de bugs enregistrés (titre, gravité, environnement,
          étapes, résultats attendu et obtenu, preuves, impact), équipes, rôles et projets.
        </li>
        <li>
          <strong>Intégrations :</strong> fournisseur, configuration nécessaire au fonctionnement
          et date de mise à jour. Les identifiants d'intégration sont conservés sous forme
          chiffrée et ne sont jamais réaffichés en clair.
        </li>
        <li>
          <strong>Abonnement :</strong> offre active, statut, fin de période en cours et
          identifiants de facturation Paddle (client et abonnement).
        </li>
        <li>
          <strong>Réinitialisation du mot de passe :</strong> empreinte du lien de
          réinitialisation et date d'expiration (30 minutes) ; le lien en clair n'est pas
          conservé.
        </li>
        <li>
          <strong>Journaux de fonctionnement :</strong> adresse IP, date, méthode et adresse des
          requêtes, code de réponse et erreurs, à des fins de sécurité et de bon fonctionnement.
          Les mots de passe, cookies et identifiants confidentiels sont exclus des journaux.
        </li>
      </ul>

      <h2>3. Finalités et bases légales</h2>
      <ul>
        <li>
          Fournir le service (compte, rapports, équipes, projets, intégrations) : exécution du
          contrat.
        </li>
        <li>
          Envoyer les emails transactionnels de réinitialisation de mot de passe : exécution du
          contrat et sécurité du compte.
        </li>
        <li>
          Gérer les abonnements et la facturation : exécution du contrat et obligations légales
          (comptabilité).
        </li>
        <li>
          Assurer la sécurité, prévenir les abus et limiter la charge (limitation de débit,
          journaux) : intérêt légitime de l'éditeur.
        </li>
        <li>Répondre aux demandes de support et d'exercice des droits : obligations légales.</li>
      </ul>

      <h2>4. Durées de conservation</h2>
      <ul>
        <li>
          Données de compte, rapports, équipes, projets et intégrations : jusqu'à la suppression
          du compte par l'utilisateur (effacement immédiat, sous réserve des obligations légales).
        </li>
        <li>Jetons de réinitialisation de mot de passe : 30 minutes, puis suppression.</li>
        <li>
          Notifications de paiement envoyées par Paddle (identifiant, type, date) : 30 jours,
          pour éviter les doublons de traitement.
        </li>
        <li>
          Journaux de fonctionnement : durée strictement nécessaire à la sécurité et au
          diagnostic, puis rotation ou effacement.
        </li>
        <li>
          Documents comptables et de facturation : conservés par Paddle et l'éditeur pendant la
          durée légale applicable (généralement 10 ans).
        </li>
      </ul>

      <h2>5. Destinataires et sous-traitants</h2>
      <p>Les données sont accessibles aux seules personnes habilitées et aux sous-traitants suivants :</p>
      <ul>
        <li>l'hébergeur infrastructurel qui exécute le service pour le compte de l'éditeur ;</li>
        <li>
          Paddle, revendeur officiel (Merchant of Record), pour le traitement des paiements, la
          facturation et la gestion des abonnements ;
        </li>
        <li>
          le fournisseur d'emails transactionnels retenu par l'éditeur, pour l'envoi des liens de
          réinitialisation de mot de passe ;
        </li>
        <li>
          Google Ireland Limited, uniquement lorsque vous choisissez de vous connecter avec
          Google, pour vérifier votre identité et votre adresse email ;
        </li>
        <li>
          les fournisseurs d'intégration (GitHub, Jira, Linear, Slack), uniquement lorsque
          l'utilisateur configure l'intégration et demande un export.
        </li>
      </ul>
      <p>
        Les rapports rattachés à un projet d'équipe sont visibles par les membres de cette équipe,
        conformément au fonctionnement du service. Aucune donnée n'est vendue ni utilisée à des
        fins publicitaires.
      </p>

      <h2>6. Transferts hors de l'Union européenne</h2>
      <p>
        Certains prestataires (notamment Paddle, Google ou le fournisseur d'emails) peuvent
        traiter des données en dehors de l'Union européenne. Ces transferts sont encadrés par les
        garanties prévues par le RGPD (clauses contractuelles types de la Commission européenne ou
        mécanisme équivalent).
      </p>

      <h2>7. Vos droits</h2>
      <p>
        Vous disposez d'un droit d'accès, de rectification, d'effacement, de limitation,
        d'opposition et de portabilité de vos données. Vous pouvez exercer immédiatement :
      </p>
      <ul>
        <li>
          votre droit d'accès et de portabilité avec le bouton « Exporter mes données (JSON) »
          dans la section « Données personnelles et compte » de votre espace personnel ;
        </li>
        <li>
          votre droit d'effacement avec le bouton « Supprimer définitivement mon compte » de la
          même section.
        </li>
      </ul>
      <p>
        Pour toute autre demande, contactez <ContactValue />. Vous pouvez également introduire une
        réclamation auprès de la Commission nationale de l'informatique et des libertés (CNIL),{" "}
        <a href="https://www.cnil.fr" target="_blank" rel="noopener noreferrer">
          www.cnil.fr
        </a>
        .
      </p>

      <h2>8. Sécurité</h2>
      <p>
        BugClear met en œuvre des mesures techniques et organisationnelles adaptées : protection
        des mots de passe par hachage, cookies de session sécurisés, protection contre les
        requêtes frauduleuses, chiffrement des identifiants d'intégration, HTTPS, limitation de
        débit, validation systématique des données et journalisation sans données sensibles.
      </p>

      <h2>9. Cookies</h2>
      <p>
        L'utilisation des cookies et du stockage local est décrite dans la page{" "}
        <a href="#/cookies">Cookies</a>.
      </p>

      <h2>10. Modifications</h2>
      <p>
        Cette politique peut être mise à jour pour refléter des évolutions du service ou de la
        réglementation. La date de dernière mise à jour figure en tête de page.
      </p>
    </>
  );
}

function Cookies() {
  return (
    <>
      <h2>1. Principe</h2>
      <p>
        BugClear n'utilise aucun cookie publicitaire, aucun traceur de réseaux sociaux et aucun
        outil de mesure d'audience. Seuls des cookies strictement nécessaires au fonctionnement
        du service connecté et un stockage local facultatif du brouillon sont utilisés ; ils ne
        requièrent pas de consentement préalable, mais vous en êtes informé ici.
      </p>

      <h2>2. Cookies strictement nécessaires</h2>
      <div className="table-wrap">
        <table className="legal-table">
          <thead>
            <tr>
              <th scope="col">Nom</th>
              <th scope="col">Finalité</th>
              <th scope="col">Durée</th>
              <th scope="col">Caractéristiques</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td data-label="Nom">
                <code>bugclear_session</code>
              </td>
              <td data-label="Finalité">
                Maintenir la session après connexion et authentifier les requêtes.
              </td>
              <td data-label="Durée">7 jours</td>
              <td data-label="Caractéristiques">
                Cookie sécurisé, inaccessible aux scripts de la page, transmis uniquement via
                HTTPS.
              </td>
            </tr>
            <tr>
              <td data-label="Nom">
                <code>bugclear_csrf</code>
              </td>
              <td data-label="Finalité">
                Protéger les actions sensibles (enregistrement, suppression, paiement) contre les
                requêtes frauduleuses.
              </td>
              <td data-label="Durée">7 jours</td>
              <td data-label="Caractéristiques">
                Cookie sécurisé, transmis uniquement via HTTPS, vérifié à chaque action sensible.
              </td>
            </tr>
            <tr>
              <td data-label="Nom">
                <code>bugclear_oauth_state</code>
              </td>
              <td data-label="Finalité">
                Sécuriser la connexion avec Google pendant le retour depuis Google et empêcher
                les requêtes falsifiées.
              </td>
              <td data-label="Durée">10 minutes</td>
              <td data-label="Caractéristiques">
                Cookie sécurisé, inaccessible aux scripts de la page, supprimé dès la fin de la
                connexion.
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>
        Ces cookies sont posés uniquement lors de la création de compte, de la connexion, de la
        connexion avec Google ou de la réinitialisation du mot de passe. La déconnexion supprime
        les cookies de session.
      </p>

      <h2>3. Stockage local du navigateur</h2>
      <p>
        Le stockage local de votre navigateur conserve votre brouillon de rapport, uniquement si
        vous cliquez sur « Sauvegarder le brouillon ». Cette donnée reste sur votre appareil et
        n'est pas transmise à BugClear. Vous pouvez l'effacer avec le bouton « Effacer » du
        formulaire ou en vidant les données du site dans votre navigateur.
      </p>

      <h2>4. Gérer ou supprimer les cookies</h2>
      <p>
        Vous pouvez configurer votre navigateur pour refuser tout ou partie des cookies. Le
        refus des cookies strictement nécessaires empêche la connexion à l'espace personnel et
        l'utilisation des offres enregistrées, mais le générateur de rapports et le brouillon
        local restent utilisables.
      </p>
    </>
  );
}

function Remboursement() {
  return (
    <>
      <p>
        Les abonnements payants BugClear sont vendus par Paddle, revendeur officiel (Merchant of
        Record). Les demandes de remboursement sont traitées par Paddle selon les présentes
        modalités et les droits légaux applicables.
      </p>

      <h2>1. Droit de rétractation (14 jours)</h2>
      <p>
        Si vous êtes consommateur, vous disposez d'un délai de quatorze (14) jours à compter de
        la souscription pour exercer votre droit de rétractation sans motif. Pour un premier
        abonnement, le remboursement est intégral lorsque la demande intervient dans ce délai,
        sauf si le service a été pleinement exécuté avec votre accord exprès et votre
        renoncement à ce droit. La demande peut être adressée par email à <ContactValue /> ou
        depuis le portail de facturation Paddle accessible dans votre espace personnel.
      </p>

      <h2>2. Renouvellement et résiliation</h2>
      <p>
        Au-delà du délai de rétractation, l'abonnement mensuel se renouvelle par tacite
        reconduction. Vous pouvez le résilier à tout moment depuis « Gérer mon abonnement » ; la
        résiliation prend effet à la fin de la période déjà réglée. Les sommes correspondant à
        la période en cours ne sont pas remboursées au prorata, sauf disposition légale
        contraire ou geste commercial accordé par l'éditeur.
      </p>

      <h2>3. Traitement des demandes</h2>
      <p>
        Pour toute demande, indiquez l'adresse email du compte et, si possible, la référence de
        la facture Paddle. Une demande éligible est traitée dans un délai de quatorze (14) jours
        par Paddle sur le moyen de paiement initial. Les remboursements peuvent apparaître sur
        votre relevé sous un délai supplémentaire dépendant de votre banque.
      </p>

      <h2>4. Droits légaux</h2>
      <p>
        Ces modalités ne limitent pas les droits dont vous disposez en vertu de la loi
        applicable, notamment en cas de service non conforme ou non fourni. Pour toute question :{" "}
        <ContactValue />.
      </p>
    </>
  );
}

export function LegalPage({ page }: LegalPageProps) {
  return (
    <div className="public-page">
      <article className="panel legal-page">
        <p className="kicker">Informations légales</p>
        <h1 className="legal-title">{PAGE_TITLES[page]}</h1>
        <p className="legal-updated">Dernière mise à jour : {LEGAL_LAST_UPDATED}</p>

        <LegalNav page={page} />

        <div className="legal-content">
          {page === "mentions-legales" ? (
            <MentionsLegales />
          ) : page === "cgu" ? (
            <ConditionsGenerales />
          ) : page === "remboursement" ? (
            <Remboursement />
          ) : page === "confidentialite" ? (
            <Confidentialite />
          ) : (
            <Cookies />
          )}
        </div>

        <p className="public-back">
          <a href="#/">Retour au générateur</a>
          <span aria-hidden="true"> · </span>
          <a href="#/tarifs">Voir les tarifs</a>
        </p>
      </article>
    </div>
  );
}
