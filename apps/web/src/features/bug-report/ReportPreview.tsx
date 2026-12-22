import type { Project } from "../../services/api/client";
import type { QualityResult } from "./types";

const EMPTY_PREVIEW_TEXT =
  "Le rapport généré apparaîtra ici.\n\nRemplissez le formulaire, puis générez le ticket.";

interface ReportPreviewProps {
  generated: boolean;
  markdown: string;
  quality: QualityResult;
  savingOnline: boolean;
  projectsEnabled: boolean;
  projects: Project[];
  saveProjectId: string;
  onSaveProjectChange: (projectId: string) => void;
  onCopy: () => void;
  onSaveOnline: () => void;
}

function saveTargetHint(projectsEnabled: boolean, projectCount: number): string {
  if (!projectsEnabled) {
    return "Connectez-vous pour enregistrer ce rapport dans un projet d'équipe.";
  }

  if (projectCount === 0) {
    return "Créez une équipe et un projet dans la section « Équipes et projets » pour partager un rapport.";
  }

  return "Un rapport rattaché à un projet est lisible par les membres de l'équipe. Vous seul pouvez le modifier ou le supprimer.";
}

export function ReportPreview({
  generated,
  markdown,
  quality,
  savingOnline,
  projectsEnabled,
  projects,
  saveProjectId,
  onSaveProjectChange,
  onCopy,
  onSaveOnline
}: ReportPreviewProps) {
  return (
    <aside className="panel preview-panel" aria-labelledby="preview-title">
      <div className="panel-head">
        <h2 id="preview-title">Ticket prêt à partager</h2>
        <div className="panel-actions">
          <button
            type="button"
            id="save-online"
            className="btn"
            onClick={onSaveOnline}
            disabled={savingOnline}
          >
            {savingOnline ? "Enregistrement…" : "Enregistrer en ligne"}
          </button>
          <button type="button" id="copy" className="btn btn-primary" onClick={onCopy}>
            Copier
          </button>
        </div>
      </div>

      <div className="save-target">
        <label className="save-target-label" htmlFor="save-project">
          Enregistrer dans
        </label>
        <select
          id="save-project"
          value={projects.some((project) => project.id === saveProjectId) ? saveProjectId : ""}
          disabled={!projectsEnabled || savingOnline}
          onChange={(event) => onSaveProjectChange(event.target.value)}
        >
          <option value="">Mon espace personnel</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              Projet · {project.name}
            </option>
          ))}
        </select>
        <p className="hint save-target-hint">
          {saveTargetHint(projectsEnabled, projects.length)}
        </p>
      </div>

      <div className="quality">
        <div className="quality-head">
          <span id="quality-label">Qualité du rapport</span>
          <strong id="quality-score">{quality.score}%</strong>
        </div>
        <div
          className="meter"
          role="progressbar"
          aria-labelledby="quality-label"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={quality.score}
          id="quality-meter"
        >
          <span id="quality-bar" style={{ width: `${quality.score}%` }} />
        </div>
        <p id="quality-hint" className="hint">
          {quality.hint}
        </p>
      </div>

      <pre
        id="output"
        className={generated ? "output" : "output is-empty"}
        aria-label="Aperçu du rapport au format Markdown"
      >
        {generated ? markdown : EMPTY_PREVIEW_TEXT}
      </pre>
    </aside>
  );
}
