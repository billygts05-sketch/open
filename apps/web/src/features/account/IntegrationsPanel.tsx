import { useState } from "react";
import type { FormEvent } from "react";
import { ApiError, deleteIntegration, saveIntegration } from "../../services/api/client";
import type { IntegrationProvider, IntegrationSummary } from "../../services/api/client";

interface IntegrationsPanelProps {
  integrations: IntegrationSummary[];
  enabled: boolean;
  onChanged: () => Promise<void>;
  onSessionExpired: () => void;
}

interface FieldDefinition {
  key: string;
  label: string;
  placeholder: string;
  type: "text" | "email" | "password";
  maxLength: number;
  secret?: boolean;
}

interface ProviderUi {
  provider: IntegrationProvider;
  name: string;
  description: string;
  summary: (config: Record<string, unknown>) => string;
  fields: FieldDefinition[];
}

function configString(config: Record<string, unknown>, key: string): string {
  const value = config[key];
  return typeof value === "string" ? value : "";
}

const PROVIDERS: ProviderUi[] = [
  {
    provider: "github",
    name: "GitHub Issues",
    description: "Crée une issue dans un dépôt GitHub.",
    summary: (config) => `${configString(config, "owner")}/${configString(config, "repo")}`,
    fields: [
      {
        key: "owner",
        label: "Propriétaire",
        placeholder: "organisation ou utilisateur",
        type: "text",
        maxLength: 39
      },
      {
        key: "repo",
        label: "Dépôt",
        placeholder: "nom-du-depot",
        type: "text",
        maxLength: 100
      },
      {
        key: "token",
        label: "Jeton personnel",
        placeholder: "Jeton avec accès aux issues",
        type: "password",
        maxLength: 500,
        secret: true
      }
    ]
  },
  {
    provider: "jira",
    name: "Jira",
    description: "Crée un ticket dans un projet Jira Cloud.",
    summary: (config) =>
      `${configString(config, "site")} · projet ${configString(config, "projectKey")}`,
    fields: [
      {
        key: "site",
        label: "Site Jira",
        placeholder: "entreprise.atlassian.net",
        type: "text",
        maxLength: 253
      },
      {
        key: "projectKey",
        label: "Clé de projet",
        placeholder: "BUG",
        type: "text",
        maxLength: 10
      },
      {
        key: "email",
        label: "Email du compte",
        placeholder: "vous@entreprise.com",
        type: "email",
        maxLength: 254,
        secret: true
      },
      {
        key: "apiToken",
        label: "Jeton API",
        placeholder: "Jeton API Atlassian",
        type: "password",
        maxLength: 500,
        secret: true
      }
    ]
  },
  {
    provider: "linear",
    name: "Linear",
    description: "Crée une issue dans une équipe Linear.",
    summary: (config) => `Équipe ${configString(config, "teamId")}`,
    fields: [
      {
        key: "teamId",
        label: "Identifiant d'équipe",
        placeholder: "UUID de l'équipe Linear",
        type: "text",
        maxLength: 36
      },
      {
        key: "apiKey",
        label: "Clé API",
        placeholder: "Clé API personnelle",
        type: "password",
        maxLength: 500,
        secret: true
      }
    ]
  },
  {
    provider: "slack",
    name: "Slack",
    description: "Envoie une notification dans un canal Slack.",
    summary: () => "Webhook configuré",
    fields: [
      {
        key: "webhookUrl",
        label: "URL du webhook",
        placeholder: "https://hooks.slack.com/services/…",
        type: "password",
        maxLength: 300,
        secret: true
      }
    ]
  }
];

function initialForm(ui: ProviderUi, config: Record<string, unknown> | null): Record<string, string> {
  const values: Record<string, string> = {};

  for (const field of ui.fields) {
    const stored = config ? config[field.key] : undefined;
    values[field.key] = !field.secret && typeof stored === "string" ? stored : "";
  }

  return values;
}

export function IntegrationsPanel({
  integrations,
  enabled,
  onChanged,
  onSessionExpired
}: IntegrationsPanelProps) {
  const [editing, setEditing] = useState<IntegrationProvider | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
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

  function startEditing(ui: ProviderUi, integration: IntegrationSummary | undefined) {
    clearStatus();
    setEditing(ui.provider);
    setForm(initialForm(ui, integration?.configured ? integration.config : null));
  }

  function cancelEditing() {
    setEditing(null);
    setForm({});
  }

  async function handleSave(event: FormEvent<HTMLFormElement>, ui: ProviderUi) {
    event.preventDefault();

    if (busy !== null) {
      return;
    }

    clearStatus();
    const payload: Record<string, string> = {};

    for (const field of ui.fields) {
      const value = (form[field.key] ?? "").trim();

      if (!value) {
        setError(`Le champ « ${field.label} » est obligatoire.`);
        return;
      }

      payload[field.key] = value;
    }

    setBusy(ui.provider);

    try {
      await saveIntegration(ui.provider, payload);
      await onChanged();
      setEditing(null);
      setForm({});
      setNotice(`Intégration ${ui.name} enregistrée.`);
    } catch (caught) {
      handleApiError(caught, "Impossible d'enregistrer cette intégration.");
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete(ui: ProviderUi) {
    if (busy !== null) {
      return;
    }

    if (!window.confirm(`Supprimer l'intégration ${ui.name} ?`)) {
      return;
    }

    clearStatus();
    setBusy(ui.provider);

    try {
      await deleteIntegration(ui.provider);
      await onChanged();

      if (editing === ui.provider) {
        setEditing(null);
        setForm({});
      }

      setNotice(`Intégration ${ui.name} supprimée.`);
    } catch (caught) {
      handleApiError(caught, "Impossible de supprimer cette intégration.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section
      id="integrations-panel"
      className="panel integrations-panel"
      aria-labelledby="integrations-title"
    >
      <div className="panel-head">
        <div>
          <h2 id="integrations-title">Intégrations</h2>
          <p className="hint account-intro">
            Connectez un outil de suivi pour exporter vos rapports enregistrés. Les jetons sont
            chiffrés et ne sont jamais réaffichés. L'export vers ces outils est réservé à l'offre
            Pro.
          </p>
        </div>
      </div>

      <p
        id="integrations-status"
        className={error ? "status is-error team-status" : "status team-status"}
        role="status"
        aria-live="polite"
      >
        {error || notice}
      </p>

      {!enabled ? (
        <p className="hint">
          Les intégrations sont désactivées sur ce serveur (clé de chiffrement absente).
        </p>
      ) : (
        <ul className="integration-list">
          {PROVIDERS.map((ui) => {
            const integration = integrations.find((item) => item.provider === ui.provider);
            const configured = integration?.configured === true;
            const isEditing = editing === ui.provider;
            const itemBusy = busy === ui.provider;

            return (
              <li key={ui.provider} className="integration-item">
                <div className="integration-head">
                  <div className="integration-main">
                    <p className="integration-name">
                      <span>{ui.name}</span>
                      {configured ? <span className="badge">Configuré</span> : null}
                    </p>
                    <p className="integration-desc">
                      {configured && integration?.config
                        ? ui.summary(integration.config)
                        : ui.description}
                    </p>
                  </div>

                  <div className="integration-actions">
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={busy !== null}
                      onClick={() =>
                        isEditing ? cancelEditing() : startEditing(ui, integration)
                      }
                    >
                      {isEditing ? "Fermer" : configured ? "Modifier" : "Configurer"}
                    </button>
                    {configured && !isEditing ? (
                      <button
                        type="button"
                        className="btn btn-small btn-quiet"
                        disabled={busy !== null}
                        onClick={() => void handleDelete(ui)}
                      >
                        {itemBusy ? "Suppression…" : "Supprimer"}
                      </button>
                    ) : null}
                  </div>
                </div>

                {isEditing ? (
                  <form
                    className="integration-form"
                    onSubmit={(event) => void handleSave(event, ui)}
                    noValidate
                  >
                    <div className="integration-fields">
                      {ui.fields.map((field) => (
                        <label key={field.key} className="integration-field">
                          <span className="label-text">{field.label}</span>
                          <input
                            type={field.type}
                            name={field.key}
                            autoComplete={field.type === "password" ? "new-password" : "off"}
                            spellCheck={false}
                            maxLength={field.maxLength}
                            placeholder={field.placeholder}
                            value={form[field.key] ?? ""}
                            onChange={(event) =>
                              setForm((previous) => ({
                                ...previous,
                                [field.key]: event.target.value
                              }))
                            }
                          />
                        </label>
                      ))}
                    </div>

                    {configured ? (
                      <p className="hint">
                        Ressaisissez les identifiants pour mettre à jour l'intégration.
                      </p>
                    ) : null}

                    <div className="actions">
                      <button
                        type="submit"
                        className="btn btn-primary btn-small"
                        disabled={busy !== null}
                      >
                        {itemBusy ? "Enregistrement…" : "Enregistrer"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-small btn-quiet"
                        disabled={busy !== null}
                        onClick={cancelEditing}
                      >
                        Annuler
                      </button>
                    </div>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
