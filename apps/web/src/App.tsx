import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  EMPTY_REPORT,
  REQUIRED_FIELDS,
  SEVERITIES,
  TEMPLATE_TEXT_FIELDS
} from "./features/bug-report/constants";
import { buildMarkdown } from "./features/bug-report/markdown";
import { computeQuality } from "./features/bug-report/quality";
import { clearDraft, loadDraft, saveDraft } from "./features/bug-report/storage";
import { TEMPLATES } from "./features/bug-report/templates";
import { BugReportForm } from "./features/bug-report/BugReportForm";
import { ReportPreview } from "./features/bug-report/ReportPreview";
import type {
  BugReportData,
  ReportField,
  StatusMessage,
  TemplateKey
} from "./features/bug-report/types";
import { AccountDataPanel } from "./features/account/AccountDataPanel";
import { AccountPanel } from "./features/account/AccountPanel";
import type { AuthMode } from "./features/account/AccountPanel";
import { BillingPanel } from "./features/account/BillingPanel";
import {
  initializePaddleCheckout,
  isValidPaddleClientToken,
  PADDLE_TRANSACTION_PATTERN
} from "./features/account/paddle";
import { IntegrationsPanel } from "./features/account/IntegrationsPanel";
import { SavedReportsPanel } from "./features/account/SavedReportsPanel";
import { TeamProjectsPanel } from "./features/account/TeamProjectsPanel";
import { LEGAL_INFO } from "./features/legal/legal";
import { LegalPage } from "./pages/LegalPages";
import { PricingPage } from "./pages/PricingPage";
import { readRoute } from "./pages/routes";
import type { AppRoute } from "./pages/routes";
import { ForbiddenPage, NotFoundPage } from "./pages/StatusPages";
import { copyText } from "./utils/clipboard";
import {
  ApiError,
  createReport,
  deleteReport,
  exportReport,
  fetchCurrentUser,
  getBillingPlans,
  getBillingStatus,
  listIntegrations,
  listProjects,
  listReports,
  loginAccount,
  logoutAccount,
  registerAccount
} from "./services/api/client";
import type {
  AccountUser,
  BillingCatalog,
  BillingStatus,
  IntegrationProvider,
  IntegrationSummary,
  Plan,
  Project,
  SavedReport
} from "./services/api/client";

const EXAMPLE_REPORT: BugReportData = {
  title: "Le bouton Paiement ne répond pas sur mobile",
  severity: "Majeure",
  environment: "iOS 17, Safari, production",
  version: "v2.4.1",
  steps: "Ouvrir le panier\nAjouter un article\nTaper sur Payer",
  expected: "Le paiement démarre et la confirmation s'affiche.",
  actual: "Aucune action, aucun message d'erreur.",
  evidence: "Capture vidéo et identifiant de session",
  impact: "Parcours checkout bloqué sur mobile"
};

function hasContent(data: BugReportData): boolean {
  return REQUIRED_FIELDS.some((field) => data[field].trim() !== "");
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

function focusFirstInvalid(field: ReportField): void {
  const element = document.getElementById(field);

  if (element) {
    element.focus();
  }
}

const RESET_TOKEN_PATTERN = /^[0-9a-f]{64}$/;

function readResetToken(): string | null {
  const token = new URLSearchParams(window.location.search).get("reset");

  return token !== null && RESET_TOKEN_PATTERN.test(token) ? token : null;
}

function stripResetParam(): void {
  const params = new URLSearchParams(window.location.search);

  if (!params.has("reset")) {
    return;
  }

  params.delete("reset");
  const query = params.toString();
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`
  );
}

function stripCheckoutParam(): void {
  const params = new URLSearchParams(window.location.search);

  if (!params.has("_ptxn")) {
    return;
  }

  params.delete("_ptxn");
  const query = params.toString();
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`
  );
}

function readPaddleTransaction(): string | null {
  const transactions = new URLSearchParams(window.location.search).getAll("_ptxn");

  return transactions.length === 1 ? transactions[0] ?? null : null;
}

export default function App() {
  const [initialDraft] = useState<BugReportData | null>(() => loadDraft());
  const [data, setData] = useState<BugReportData>(() => initialDraft ?? { ...EMPTY_REPORT });
  const [template, setTemplate] = useState<TemplateKey>("custom");
  const [generated, setGenerated] = useState<boolean>(
    () => initialDraft !== null && hasContent(initialDraft)
  );
  const [invalidFields, setInvalidFields] = useState<Set<ReportField>>(() => new Set());
  const [status, setStatus] = useState<StatusMessage>(() =>
    initialDraft
      ? { message: "Brouillon restauré.", isError: false }
      : { message: "", isError: false }
  );

  const [route, setRoute] = useState<AppRoute>(() => readRoute());
  const [resetToken, setResetToken] = useState<string | null>(() => readResetToken());
  const [catalog, setCatalog] = useState<BillingCatalog | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [user, setUser] = useState<AccountUser | null>(null);
  const [sessionLoading, setSessionLoading] = useState<boolean>(true);
  const [accountOpen, setAccountOpen] = useState<boolean>(
    () => readResetToken() !== null || readPaddleTransaction() !== null
  );
  const [savedReports, setSavedReports] = useState<SavedReport[]>([]);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [savingOnline, setSavingOnline] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [saveProjectId, setSaveProjectId] = useState("");
  const [savedScope, setSavedScope] = useState("");
  const [integrations, setIntegrations] = useState<IntegrationSummary[]>([]);
  const [integrationsEnabled, setIntegrationsEnabled] = useState(true);
  const [billing, setBilling] = useState<BillingStatus | null>(null);

  const statusTimer = useRef<number | null>(null);
  const reportsRequest = useRef(0);
  const handledBillingReturn = useRef(false);
  const handledPaddleCheckout = useRef(false);

  useEffect(() => {
    return () => {
      if (statusTimer.current !== null) {
        window.clearTimeout(statusTimer.current);
      }
    };
  }, []);

  const quality = useMemo(() => computeQuality(data), [data]);
  const markdown = useMemo(() => buildMarkdown(data), [data]);

  function showStatus(message: string, isError = false) {
    if (statusTimer.current !== null) {
      window.clearTimeout(statusTimer.current);
      statusTimer.current = null;
    }

    setStatus({ message, isError });

    if (message) {
      statusTimer.current = window.setTimeout(() => {
        setStatus({ message: "", isError: false });
        statusTimer.current = null;
      }, 6000);
    }
  }

  function clearAccountState() {
    reportsRequest.current += 1;
    setUser(null);
    setSavedReports([]);
    setProjects([]);
    setIntegrations([]);
    setIntegrationsEnabled(true);
    setBilling(null);
    setSaveProjectId("");
    setSavedScope("");
    setReportsLoading(false);
  }

  function expireSession() {
    clearAccountState();
    setAccountOpen(true);
    showStatus("Session expirée. Reconnectez-vous pour retrouver vos rapports.", true);
  }

  async function loadCatalog(): Promise<void> {
    setCatalogError("");

    try {
      setCatalog(await getBillingPlans());
    } catch (error) {
      setCatalogError(errorMessage(error, "Impossible de charger les offres pour le moment."));
    }
  }

  useEffect(() => {
    const handleHashChange = () => setRoute(readRoute());
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  useEffect(() => {
    if (route.kind !== "home") {
      window.scrollTo(0, 0);
    }
  }, [route]);

  useEffect(() => {
    const titles: Record<AppRoute["kind"], string> = {
      home: "BugClear - Rapports de bugs clairs",
      public: "BugClear - Rapports de bugs clairs",
      forbidden: "Accès refusé - BugClear",
      "not-found": "Page introuvable - BugClear"
    };
    document.title = titles[route.kind];

    const robots = document.querySelector('meta[name="robots"]');
    if (robots) {
      robots.setAttribute(
        "content",
        route.kind === "forbidden" || route.kind === "not-found"
          ? "noindex, nofollow"
          : "index, follow"
      );
    }
  }, [route.kind]);

  useEffect(() => {
    void loadCatalog();
  }, []);

  useEffect(() => {
    if (handledPaddleCheckout.current) {
      return;
    }

    const transactionId = readPaddleTransaction();

    if (transactionId === null) {
      return;
    }

    if (!PADDLE_TRANSACTION_PATTERN.test(transactionId)) {
      handledPaddleCheckout.current = true;
      stripCheckoutParam();
      showStatus("Lien de paiement invalide ou expiré.", true);
      return;
    }

    if (!catalog) {
      if (catalogError) {
        handledPaddleCheckout.current = true;
        stripCheckoutParam();
        showStatus("Le paiement en ligne est momentanément indisponible.", true);
      }
      return;
    }

    const token = catalog.clientToken;

    if (!catalog.billingEnabled || !isValidPaddleClientToken(token)) {
      handledPaddleCheckout.current = true;
      stripCheckoutParam();
      showStatus("Le paiement en ligne n'est pas disponible pour le moment.", true);
      return;
    }

    handledPaddleCheckout.current = true;
    let completed = false;

    showStatus("Ouverture du paiement sécurisé…");

    void initializePaddleCheckout({
      token,
      successUrl: `${window.location.origin}/?billing=success`,
      onEvent: (event) => {
        const name = typeof event?.name === "string" ? event.name : "";

        if (name === "checkout.loaded") {
          showStatus("");
        } else if (name === "checkout.completed") {
          completed = true;
          stripCheckoutParam();
          showStatus(
            "Paiement confirmé. Votre offre se met à jour ; utilisez « Actualiser mon offre » si besoin."
          );
          void refreshBilling().catch(() => undefined);
        } else if (name === "checkout.closed") {
          stripCheckoutParam();

          if (!completed) {
            showStatus("Paiement annulé. Votre offre n'a pas changé.");
          }
        }
      }
    }).catch(() => {
      stripCheckoutParam();
      showStatus(
        "Impossible de charger le paiement sécurisé. Réessayez depuis votre espace personnel.",
        true
      );
    });

    // Pas de nettoyage ici : l'initialisation Paddle.js est unique par page et doit
    // rester active malgré le double montage des effets en mode StrictMode (dev).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, catalogError]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);

    if (params.has("reset") && resetToken === null) {
      stripResetParam();
    }
  }, [resetToken]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authResult = params.get("auth");

    if (authResult === null) {
      return;
    }

    params.delete("auth");
    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`
    );

    const messages: Record<string, { message: string; isError: boolean }> = {
      "google-success": { message: "Connexion réussie avec Google.", isError: false },
      "google-cancelled": { message: "Connexion avec Google annulée.", isError: false },
      "google-conflict": {
        message: "Ce compte est déjà associé à une autre connexion Google.",
        isError: true
      },
      "google-unavailable": {
        message: "La connexion avec Google est momentanément indisponible.",
        isError: true
      },
      "google-error": {
        message: "La connexion avec Google n'a pas abouti. Réessayez.",
        isError: true
      }
    };
    const entry = messages[authResult];

    showStatus(
      entry?.message ?? "La connexion avec Google n'a pas abouti. Réessayez.",
      entry?.isError ?? true
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;

    fetchCurrentUser()
      .then((result) => {
        if (!cancelled) {
          setUser(result.user);
        }
      })
      .catch(() => {
        if (!cancelled && readPaddleTransaction() === null) {
          setAccountOpen(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setSessionLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!user) {
      return;
    }

    let cancelled = false;

    const params = new URLSearchParams(window.location.search);
    const billingReturn = params.get("billing");

    if (billingReturn !== null && !handledBillingReturn.current) {
      handledBillingReturn.current = true;
      params.delete("billing");
      const query = params.toString();
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`
      );

      if (billingReturn === "success") {
        showStatus("Paiement confirmé. Votre offre se met à jour ; utilisez « Actualiser mon offre » si besoin.");
        void refreshBilling().catch(() => undefined);
      }
    }

    void loadReports("");

    listProjects()
      .then((result) => {
        if (!cancelled) {
          setProjects(result.projects);
          setSaveProjectId((current) =>
            result.projects.some((project) => project.id === current) ? current : ""
          );
        }
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }

        if (error instanceof ApiError && error.status === 401) {
          expireSession();
        } else {
          showStatus(errorMessage(error, "Impossible de charger vos projets."), true);
        }
      });

    listIntegrations()
      .then((result) => {
        if (!cancelled) {
          setIntegrations(result.integrations);
          setIntegrationsEnabled(result.enabled);
        }
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }

        if (error instanceof ApiError && error.status === 401) {
          expireSession();
        } else {
          showStatus(errorMessage(error, "Impossible de charger les intégrations."), true);
        }
      });

    getBillingStatus()
      .then((result) => {
        if (!cancelled) {
          setBilling(result);
        }
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }

        if (error instanceof ApiError && error.status === 401) {
          expireSession();
        } else {
          showStatus(errorMessage(error, "Impossible de charger votre offre."), true);
        }
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  function updateField(field: ReportField, value: string) {
    setData((previous) => ({ ...previous, [field]: value } as BugReportData));
    setInvalidFields((previous) => {
      if (!previous.has(field)) {
        return previous;
      }
      const next = new Set(previous);
      next.delete(field);
      return next;
    });
  }

  function validateRequiredFields(): boolean {
    const missing = REQUIRED_FIELDS.filter((field) => !data[field].trim());

    if (missing.length > 0) {
      setInvalidFields(new Set(missing));
      showStatus("Complétez les champs obligatoires signalés.", true);
      focusFirstInvalid(missing[0]);
      return false;
    }

    setInvalidFields(new Set());
    return true;
  }

  function handleGenerate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!validateRequiredFields()) {
      return;
    }

    setGenerated(true);
    showStatus("Rapport généré. Vous pouvez le copier.");
  }

  function handleTemplateChange(key: TemplateKey) {
    setTemplate(key);

    if (key === "custom") {
      showStatus("Modèle personnalisé.");
      return;
    }

    const templateDefinition = TEMPLATES[key];

    setData((previous) => {
      const next: BugReportData = { ...previous };

      TEMPLATE_TEXT_FIELDS.forEach((field) => {
        if (!next[field].trim()) {
          next[field] = templateDefinition[field];
        }
      });

      if (!next.title) {
        next.title = templateDefinition.prefix;
      } else if (/^\[(UI|API|Perf)\]\s*/.test(next.title)) {
        next.title = next.title.replace(/^\[(UI|API|Perf)\]\s*/, templateDefinition.prefix);
      }

      return next;
    });

    showStatus("Modèle appliqué. Les champs déjà remplis sont conservés.");
  }

  function handleSave() {
    const saved = saveDraft(data);

    if (saved) {
      showStatus("Brouillon sauvegardé dans ce navigateur uniquement.");
    } else {
      showStatus("La sauvegarde locale n'est pas disponible dans ce navigateur.", true);
    }
  }

  function handleClear() {
    if (!window.confirm("Effacer le rapport et le brouillon sauvegardé ?")) {
      return;
    }

    clearDraft();
    setData({ ...EMPTY_REPORT });
    setTemplate("custom");
    setGenerated(false);
    setInvalidFields(new Set());
    showStatus("Formulaire effacé.");
  }

  function handleExample() {
    setData({ ...EXAMPLE_REPORT });
    setGenerated(true);
    setInvalidFields(new Set());
    showStatus("Exemple inséré. Modifiez-le ou générez-le tel quel.");
  }

  async function handleCopy() {
    if (!generated) {
      showStatus("Générez d'abord un rapport.", true);
      return;
    }

    const copied = await copyText(markdown);

    if (copied) {
      showStatus("Rapport copié dans le presse-papiers.");
    } else {
      showStatus("La copie a échoué. Sélectionnez le texte pour le copier manuellement.", true);
    }
  }

  async function handleAuthenticate(
    mode: AuthMode,
    email: string,
    password: string
  ): Promise<void> {
    const result =
      mode === "register"
        ? await registerAccount(email, password)
        : await loginAccount(email, password);

    setUser(result.user);
    setAccountOpen(false);
    showStatus(
      mode === "register"
        ? "Compte créé. Vous êtes connecté."
        : "Connexion réussie. Vos rapports enregistrés sont disponibles."
    );
  }

  async function handleLogout() {
    try {
      await logoutAccount();
    } catch {
    }

    clearAccountState();
    setAccountOpen(false);
    showStatus("Vous êtes déconnecté.");
  }

  function handleResetComplete(message: string): void {
    stripResetParam();
    setResetToken(null);
    clearAccountState();
    setAccountOpen(true);
    showStatus(message);
  }

  function handleAccountDeleted(): void {
    stripResetParam();
    setResetToken(null);
    clearAccountState();
    setAccountOpen(false);
    showStatus("Votre compte et vos données ont été supprimés définitivement.");
  }

  function handleCloseAccount(): void {
    if (resetToken !== null) {
      stripResetParam();
      setResetToken(null);
    }

    setAccountOpen(false);
  }

  function handleOpenAccount(): void {
    if (route.kind !== "home") {
      window.location.hash = "#/";
    }

    setAccountOpen(true);
  }

  function handleSelectPlan(plan: Plan): void {
    window.location.hash = "#/";

    if (!user) {
      setAccountOpen(true);
    } else if (plan !== "free") {
      showStatus(
        plan === "pro"
          ? "Choisissez l'offre Pro dans la section « Offre » ci-dessous."
          : "Choisissez l'offre Team dans la section « Offre » ci-dessous."
      );
    }

    window.setTimeout(() => {
      const target = user
        ? document.getElementById("billing-panel")
        : document.getElementById("account-panel");
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
  }

  async function loadReports(scope: string): Promise<void> {
    const requestId = ++reportsRequest.current;
    setReportsLoading(true);

    try {
      const result = await listReports(scope || undefined);

      if (requestId === reportsRequest.current) {
        setSavedReports(result.reports);
      }
    } catch (error) {
      if (requestId !== reportsRequest.current) {
        return;
      }

      if (error instanceof ApiError && error.status === 401) {
        expireSession();
      } else {
        showStatus(errorMessage(error, "Impossible de charger vos rapports."), true);
      }
    } finally {
      if (requestId === reportsRequest.current) {
        setReportsLoading(false);
      }
    }
  }

  function handleScopeChange(scope: string): void {
    setSavedScope(scope);
    void loadReports(scope);
  }

  async function refreshProjects(): Promise<void> {
    const result = await listProjects();
    setProjects(result.projects);
    setSaveProjectId((current) =>
      result.projects.some((project) => project.id === current) ? current : ""
    );
  }

  async function refreshIntegrations(): Promise<void> {
    const result = await listIntegrations();
    setIntegrations(result.integrations);
    setIntegrationsEnabled(result.enabled);
  }

  async function refreshBilling(): Promise<void> {
    const result = await getBillingStatus();
    setBilling(result);
  }

  async function handleSaveOnline() {
    if (!user) {
      setAccountOpen(true);
      showStatus("Connectez-vous ou créez un compte pour enregistrer ce rapport.", true);

      window.requestAnimationFrame(() => {
        document.getElementById("account-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
      return;
    }

    if (!validateRequiredFields()) {
      return;
    }

    setSavingOnline(true);

    try {
      const result = await createReport({ ...data, projectId: saveProjectId || null });
      const created = result.report;

      if (savedScope === "" || savedScope === created.projectId) {
        setSavedReports((previous) => [
          created,
          ...previous.filter((report) => report.id !== created.id)
        ]);
      }

      setGenerated(true);

      const targetProject = created.projectId
        ? projects.find((project) => project.id === created.projectId)
        : undefined;

      showStatus(
        targetProject
          ? `Rapport enregistré dans le projet « ${targetProject.name} » et partagé en lecture avec l'équipe.`
          : "Rapport enregistré dans votre espace."
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        expireSession();
      } else {
        showStatus(errorMessage(error, "Impossible d'enregistrer ce rapport."), true);
      }
    } finally {
      setSavingOnline(false);
    }
  }

  function handleLoadReport(report: SavedReport) {
    setData({
      title: report.title,
      severity: SEVERITIES.includes(report.severity) ? report.severity : "Majeure",
      environment: report.environment,
      version: report.version,
      steps: report.steps,
      expected: report.expected,
      actual: report.actual,
      evidence: report.evidence,
      impact: report.impact
    });
    setTemplate("custom");
    setGenerated(true);
    setInvalidFields(new Set());
    showStatus("Rapport chargé. Vous pouvez le modifier puis le copier.");
    document.getElementById("bug-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function handleDeleteReport(id: string): Promise<void> {
    try {
      await deleteReport(id);
      setSavedReports((previous) => previous.filter((report) => report.id !== id));
      showStatus("Rapport supprimé de votre espace.");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        expireSession();
      } else {
        showStatus(errorMessage(error, "Impossible de supprimer ce rapport."), true);
      }
    }
  }

  async function handleExportReport(
    report: SavedReport,
    provider: IntegrationProvider
  ): Promise<void> {
    try {
      const result = await exportReport(report.id, provider);
      showStatus(
        result.export.url
          ? `${result.export.summary} ${result.export.url}`
          : result.export.summary
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        expireSession();
      } else if (error instanceof ApiError && error.code === "PAYWALL_REQUIRED") {
        void refreshBilling().catch(() => undefined);
        showStatus(error.message, true);
      } else {
        showStatus(errorMessage(error, "Impossible d'exporter ce rapport."), true);
      }
    }
  }

  const accountPanel =
    accountOpen && (!user || resetToken !== null) ? (
      <AccountPanel
        onAuthenticate={handleAuthenticate}
        onClose={handleCloseAccount}
        resetToken={resetToken}
        onResetComplete={handleResetComplete}
      />
    ) : null;
  const accountVisible =
    accountPanel !== null && (route.kind === "home" || resetToken !== null);

  return (
    <>
      <a
        className="skip-link"
        href="#main"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("main")?.focus();
        }}
      >
        Aller au contenu
      </a>

      <header className="site-header">
        <div className="brand-group">
          <div className="brand">BugClear</div>
          <p className="brand-note">Rapports de bugs clairs</p>
        </div>

        <div className="site-account">
          {sessionLoading ? (
            <span className="account-email">Vérification de la session…</span>
          ) : user ? (
            <>
              <span className="account-email" title={user.email}>
                {user.email}
              </span>
              <button
                type="button"
                id="logout"
                className="btn btn-quiet btn-small"
                onClick={handleLogout}
              >
                Se déconnecter
              </button>
            </>
          ) : (
            <button
              type="button"
              id="account-toggle"
              className="btn btn-small"
              aria-expanded={accountVisible}
              aria-controls="account-panel"
              onClick={accountVisible ? handleCloseAccount : handleOpenAccount}
            >
              {accountVisible ? "Masquer l'espace personnel" : "Espace personnel"}
            </button>
          )}
        </div>
      </header>

      <main id="main" className="page" tabIndex={-1}>
        {route.kind === "home" ? (
          <>
            <section className="intro">
              <p className="kicker">Pour les équipes produit et ingénierie</p>
              <h1>Un bug flou devient un ticket clair.</h1>
              <p className="lede">
                Décrivez le problème une fois. BugClear structure le rapport, vérifie sa complétude
                et le prépare pour votre outil de suivi.
              </p>
            </section>

            {accountVisible ? accountPanel : null}

            <div className="workspace">
              <BugReportForm
                data={data}
                template={template}
                invalidFields={invalidFields}
                status={status}
                onFieldChange={updateField}
                onTemplateChange={handleTemplateChange}
                onSubmit={handleGenerate}
                onSave={handleSave}
                onExample={handleExample}
                onClear={handleClear}
              />

              <ReportPreview
                generated={generated}
                markdown={markdown}
                quality={quality}
                savingOnline={savingOnline}
                projectsEnabled={user !== null}
                projects={projects}
                saveProjectId={saveProjectId}
                onSaveProjectChange={setSaveProjectId}
                onCopy={handleCopy}
                onSaveOnline={handleSaveOnline}
              />
            </div>

            {user ? (
              <>
                <BillingPanel
                  billing={billing}
                  catalog={catalog}
                  onRefresh={refreshBilling}
                  onSessionExpired={expireSession}
                />
                <SavedReportsPanel
                  reports={savedReports}
                  projects={projects}
                  integrations={integrations}
                  scope={savedScope}
                  currentUserId={user.id}
                  loading={reportsLoading}
                  isPro={billing?.plan === "pro" || billing?.plan === "team"}
                  onScopeChange={handleScopeChange}
                  onRefresh={() => void loadReports(savedScope)}
                  onLoad={handleLoadReport}
                  onDelete={handleDeleteReport}
                  onExport={handleExportReport}
                />
                <TeamProjectsPanel
                  projects={projects}
                  currentUserId={user.id}
                  onProjectsChanged={refreshProjects}
                  onSessionExpired={expireSession}
                />
                <IntegrationsPanel
                  integrations={integrations}
                  enabled={integrationsEnabled}
                  onChanged={refreshIntegrations}
                  onSessionExpired={expireSession}
                />
                <AccountDataPanel
                  email={user.email}
                  hasPassword={user.hasPassword !== false}
                  onAccountDeleted={handleAccountDeleted}
                  onSessionExpired={expireSession}
                />
              </>
            ) : null}
          </>
        ) : route.kind === "public" ? (
          <>
            {accountVisible ? accountPanel : null}
            {route.page === "tarifs" ? (
              <PricingPage
                catalog={catalog}
                catalogError={catalogError}
                onSelectPlan={handleSelectPlan}
                onRetryCatalog={() => void loadCatalog()}
              />
            ) : (
              <LegalPage page={route.page} />
            )}
          </>
        ) : route.kind === "forbidden" ? (
          <ForbiddenPage signedIn={user !== null} onOpenAccount={handleOpenAccount} />
        ) : (
          <NotFoundPage />
        )}
      </main>

      <footer className="site-footer">
        <p>
          BugClear structure le signalement. La décision et le suivi restent dans votre outil
          habituel.
        </p>
        <nav className="footer-links" aria-label="Tarifs et informations légales">
          <a href="#/tarifs">Tarifs</a>
          <a href="#/mentions-legales">Mentions légales</a>
          <a href="#/cgu">CGU / CGV</a>
          <a href="#/remboursement">Remboursement</a>
          <a href="#/confidentialite">Confidentialité</a>
          <a href="#/cookies">Cookies</a>
          {LEGAL_INFO.contactMailto ? (
            <a href={`mailto:${LEGAL_INFO.contactMailto}`}>Contact</a>
          ) : (
            <a href="#/mentions-legales">Contact</a>
          )}
        </nav>
      </footer>
    </>
  );
}
