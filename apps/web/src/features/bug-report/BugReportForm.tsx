import type { FormEvent } from "react";
import { SEVERITIES } from "./constants";
import type { BugReportData, ReportField, StatusMessage, TemplateKey } from "./types";

interface BugReportFormProps {
  data: BugReportData;
  template: TemplateKey;
  invalidFields: Set<ReportField>;
  status: StatusMessage;
  onFieldChange: (field: ReportField, value: string) => void;
  onTemplateChange: (key: TemplateKey) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onSave: () => void;
  onExample: () => void;
  onClear: () => void;
}

export function BugReportForm({
  data,
  template,
  invalidFields,
  status,
  onFieldChange,
  onTemplateChange,
  onSubmit,
  onSave,
  onExample,
  onClear
}: BugReportFormProps) {
  const invalid = (field: ReportField) => (invalidFields.has(field) ? true : undefined);

  return (
    <form id="bug-form" className="panel form-panel" onSubmit={onSubmit} noValidate autoComplete="off">
      <div className="panel-head">
        <h2>Rapport de bug</h2>
        <label className="inline-field" htmlFor="template">
          Modèle
          <select
            id="template"
            value={template}
            onChange={(event) => onTemplateChange(event.target.value as TemplateKey)}
          >
            <option value="custom">Personnalisé</option>
            <option value="ui">Interface</option>
            <option value="api">API</option>
            <option value="perf">Performance</option>
          </select>
        </label>
      </div>

      <fieldset className="fieldset">
        <legend>Contexte</legend>
        <div className="field-grid">
          <label className="field field-wide" htmlFor="title">
            <span className="label-text">
              Titre du bug <span className="req">obligatoire</span>
            </span>
            <input
              id="title"
              name="title"
              type="text"
              maxLength={160}
              required
              value={data.title}
              aria-invalid={invalid("title")}
              onChange={(event) => onFieldChange("title", event.target.value)}
              placeholder="Ex. Le bouton Paiement ne répond pas sur mobile"
            />
            <span className="hint">Un titre précis, orienté comportement observable.</span>
          </label>

          <label className="field" htmlFor="severity">
            <span className="label-text">Sévérité</span>
            <select
              id="severity"
              name="severity"
              value={data.severity}
              onChange={(event) => onFieldChange("severity", event.target.value)}
            >
              {SEVERITIES.map((severity) => (
                <option key={severity} value={severity}>
                  {severity}
                </option>
              ))}
            </select>
          </label>

          <label className="field" htmlFor="environment">
            <span className="label-text">
              Environnement <span className="req">obligatoire</span>
            </span>
            <input
              id="environment"
              name="environment"
              type="text"
              maxLength={200}
              required
              value={data.environment}
              aria-invalid={invalid("environment")}
              onChange={(event) => onFieldChange("environment", event.target.value)}
              placeholder="Ex. Chrome 126, Windows 11, production"
            />
          </label>

          <label className="field" htmlFor="version">
            <span className="label-text">Version / build</span>
            <input
              id="version"
              name="version"
              type="text"
              maxLength={120}
              value={data.version}
              onChange={(event) => onFieldChange("version", event.target.value)}
              placeholder="Ex. v2.4.1, commit abc123"
            />
          </label>
        </div>
      </fieldset>

      <fieldset className="fieldset">
        <legend>Reproduction</legend>
        <label className="field" htmlFor="steps">
          <span className="label-text">
            Étapes de reproduction <span className="req">obligatoire</span>
          </span>
          <textarea
            id="steps"
            name="steps"
            rows={6}
            maxLength={4000}
            required
            value={data.steps}
            aria-invalid={invalid("steps")}
            onChange={(event) => onFieldChange("steps", event.target.value)}
            placeholder={"1. Ouvrir la page Panier\n2. Taper sur Payer\n3. Observer l'absence de réponse"}
          />
          <span className="hint">Une étape par ligne. La numérotation est normalisée automatiquement.</span>
        </label>

        <div className="field-grid">
          <label className="field" htmlFor="expected">
            <span className="label-text">
              Comportement attendu <span className="req">obligatoire</span>
            </span>
            <textarea
              id="expected"
              name="expected"
              rows={4}
              maxLength={2000}
              required
              value={data.expected}
              aria-invalid={invalid("expected")}
              onChange={(event) => onFieldChange("expected", event.target.value)}
              placeholder="Ce qui devrait se produire"
            />
          </label>

          <label className="field" htmlFor="actual">
            <span className="label-text">
              Comportement observé <span className="req">obligatoire</span>
            </span>
            <textarea
              id="actual"
              name="actual"
              rows={4}
              maxLength={2000}
              required
              value={data.actual}
              aria-invalid={invalid("actual")}
              onChange={(event) => onFieldChange("actual", event.target.value)}
              placeholder="Ce qui se produit réellement"
            />
          </label>
        </div>
      </fieldset>

      <fieldset className="fieldset">
        <legend>Contexte complémentaire</legend>
        <div className="field-grid">
          <label className="field" htmlFor="evidence">
            <span className="label-text">Preuves / logs</span>
            <input
              id="evidence"
              name="evidence"
              type="text"
              maxLength={500}
              value={data.evidence}
              onChange={(event) => onFieldChange("evidence", event.target.value)}
              placeholder="Lien, capture, extrait de log"
            />
          </label>

          <label className="field" htmlFor="impact">
            <span className="label-text">Impact</span>
            <input
              id="impact"
              name="impact"
              type="text"
              maxLength={500}
              value={data.impact}
              onChange={(event) => onFieldChange("impact", event.target.value)}
              placeholder="Ex. 20 % des utilisateurs au checkout"
            />
          </label>
        </div>
      </fieldset>

      <div className="actions">
        <button type="submit" id="generate" className="btn btn-primary">
          Générer le rapport
        </button>
        <button type="button" id="save" className="btn" onClick={onSave}>
          Sauvegarder
        </button>
        <button type="button" id="example" className="btn" onClick={onExample}>
          Insérer un exemple
        </button>
        <button type="button" id="clear" className="btn btn-quiet" onClick={onClear}>
          Effacer
        </button>
        <p
          id="status"
          className={status.isError ? "status is-error" : "status"}
          role="status"
          aria-live="polite"
        >
          {status.message}
        </p>
      </div>
    </form>
  );
}
