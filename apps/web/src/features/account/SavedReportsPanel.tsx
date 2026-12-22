import { useState } from "react";
import type {
  IntegrationProvider,
  IntegrationSummary,
  Project,
  SavedReport
} from "../../services/api/client";

interface SavedReportsPanelProps {
  reports: SavedReport[];
  projects: Project[];
  integrations: IntegrationSummary[];
  scope: string;
  currentUserId: string;
  loading: boolean;
  isPro: boolean;
  onScopeChange: (scope: string) => void;
  onRefresh: () => void;
  onLoad: (report: SavedReport) => void;
  onDelete: (id: string) => Promise<void>;
  onExport: (report: SavedReport, provider: IntegrationProvider) => Promise<void>;
}

const PROVIDER_LABELS: Record<IntegrationProvider, string> = {
  github: "GitHub",
  jira: "Jira",
  linear: "Linear",
  slack: "Slack"
};

function formatDate(iso: string): string {
  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

function emptyMessage(scope: string, loading: boolean): string {
  if (loading) {
    return "Chargement des rapports…";
  }

  if (scope) {
    return "Aucun rapport partagé dans ce projet pour le moment.";
  }

  return "Aucun rapport enregistré pour le moment. Générez un rapport puis cliquez sur « Enregistrer en ligne ».";
}

export function SavedReportsPanel({
  reports,
  projects,
  integrations,
  scope,
  currentUserId,
  loading,
  isPro,
  onScopeChange,
  onRefresh,
  onLoad,
  onDelete,
  onExport
}: SavedReportsPanelProps) {
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportProvider, setExportProvider] = useState<IntegrationProvider | "">("");
  const projectNames = new Map(projects.map((project) => [project.id, project.name]));
  const safeScope = projects.some((project) => project.id === scope) ? scope : "";
  const configuredProviders = integrations.filter((integration) => integration.configured);
  const activeProvider: IntegrationProvider | "" = configuredProviders.some(
    (integration) => integration.provider === exportProvider
  )
    ? exportProvider
    : (configuredProviders[0]?.provider ?? "");

  const exportLocked = configuredProviders.length > 0 && !isPro;

  async function handleExport(report: SavedReport) {
    if (exportingId !== null || activeProvider === "" || !isPro) {
      return;
    }

    setExportingId(report.id);

    try {
      await onExport(report, activeProvider);
    } finally {
      setExportingId(null);
    }
  }

  async function handleDelete(report: SavedReport) {
    if (deletingId !== null) {
      return;
    }

    if (!window.confirm(`Supprimer définitivement « ${report.title} » ?`)) {
      return;
    }

    setDeletingId(report.id);

    try {
      await onDelete(report.id);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section id="saved-panel" className="panel saved-panel" aria-labelledby="saved-title">
      <div className="panel-head">
        <h2 id="saved-title">
          Rapports enregistrés{reports.length > 0 ? ` (${reports.length})` : ""}
        </h2>
        <div className="panel-actions saved-controls">
          <label className="inline-field" htmlFor="saved-scope">
            Afficher
            <select
              id="saved-scope"
              value={safeScope}
              disabled={loading}
              onChange={(event) => onScopeChange(event.target.value)}
            >
              <option value="">Mes rapports</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  Projet · {project.name}
                </option>
              ))}
            </select>
          </label>
          {configuredProviders.length > 0 ? (
            <label className="inline-field" htmlFor="saved-export-provider">
              Exporter vers
              <select
                id="saved-export-provider"
                value={activeProvider}
                disabled={loading || exportingId !== null || !isPro}
                title={isPro ? undefined : "Offres Pro ou Team requises"}
                onChange={(event) =>
                  setExportProvider(event.target.value as IntegrationProvider | "")
                }
              >
                {configuredProviders.map((integration) => (
                  <option key={integration.provider} value={integration.provider}>
                    {PROVIDER_LABELS[integration.provider]}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <button
            type="button"
            id="saved-refresh"
            className="btn btn-small"
            onClick={onRefresh}
            disabled={loading}
          >
            {loading ? "Chargement…" : "Actualiser"}
          </button>
        </div>
      </div>

      {exportLocked ? (
        <p className="hint saved-export-hint">
          L'export vers les intégrations est réservé aux offres Pro et Team. Passez à Pro ou Team
          dans la section Offre ci-dessus pour l'activer.
        </p>
      ) : null}

      {safeScope ? (
        <p className="hint saved-scope-hint">
          Lecture partagée avec l'équipe du projet. Seul le propriétaire d'un rapport peut le
          supprimer ; « Charger » copie son contenu dans le formulaire.
        </p>
      ) : null}

      {reports.length === 0 ? (
        <p id="saved-empty" className="hint saved-empty">
          {emptyMessage(safeScope, loading)}
        </p>
      ) : (
        <ul id="saved-list" className="saved-list">
          {reports.map((report) => {
            const isOwner = report.userId === currentUserId;
            const projectName = report.projectId ? projectNames.get(report.projectId) : undefined;
            const meta = [
              report.severity,
              projectName ? `Projet · ${projectName}` : null,
              formatDate(report.createdAt) || null
            ].filter(Boolean);

            return (
              <li key={report.id} className="saved-item">
                <div className="saved-item-main">
                  <p className="saved-item-title">
                    <span>{report.title}</span>
                    {!isOwner ? <span className="badge">Partagé · lecture seule</span> : null}
                  </p>
                  <p className="saved-item-meta">{meta.join(" · ")}</p>
                </div>
                <div className="saved-item-actions">
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={() => onLoad(report)}
                  >
                    Charger
                  </button>
                  {isOwner && activeProvider !== "" ? (
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={exportingId !== null || deletingId !== null || !isPro}
                      title={isPro ? undefined : "Offres Pro ou Team requises"}
                      onClick={() => void handleExport(report)}
                    >
                      {exportingId === report.id
                        ? "Export…"
                        : isPro
                          ? "Exporter"
                          : "Exporter · Pro"}
                    </button>
                  ) : null}
                  {isOwner ? (
                    <button
                      type="button"
                      className="btn btn-quiet btn-small"
                      disabled={deletingId !== null}
                      onClick={() => void handleDelete(report)}
                    >
                      {deletingId === report.id ? "Suppression…" : "Supprimer"}
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
