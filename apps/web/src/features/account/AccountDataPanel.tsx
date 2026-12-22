import { useState } from "react";
import type { FormEvent } from "react";
import { ApiError, deleteAccount, exportAccountData } from "../../services/api/client";

interface AccountDataPanelProps {
  email: string;
  /** Appelé une fois le compte supprimé côté serveur. */
  onAccountDeleted: () => void;
  onSessionExpired: () => void;
}

function downloadJson(data: unknown): void {
  const date = new Date().toISOString().slice(0, 10);
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json;charset=utf-8"
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = `bugclear-export-${date}.json`;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AccountDataPanel({
  email,
  onAccountDeleted,
  onSessionExpired
}: AccountDataPanelProps) {
  const [busy, setBusy] = useState<"export" | "delete" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [password, setPassword] = useState("");
  const [confirmed, setConfirmed] = useState(false);

  function handleError(caught: unknown, fallback: string) {
    if (caught instanceof ApiError && caught.status === 401) {
      onSessionExpired();
      return;
    }

    setNotice("");
    setError(caught instanceof ApiError ? caught.message : fallback);
  }

  async function handleExport() {
    if (busy !== null) {
      return;
    }

    setError("");
    setNotice("");
    setBusy("export");

    try {
      const data = await exportAccountData();
      downloadJson(data);
      setNotice("Export téléchargé : données du compte, rapports, équipes, projets et intégrations (sans secrets).");
    } catch (caught) {
      handleError(caught, "Impossible d'exporter vos données pour le moment.");
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (busy !== null) {
      return;
    }

    if (password.length === 0) {
      setNotice("");
      setError("Saisissez votre mot de passe pour confirmer la suppression.");
      return;
    }

    if (!confirmed) {
      setNotice("");
      setError("Cochez la case pour confirmer que la suppression est définitive.");
      return;
    }

    setError("");
    setNotice("");
    setBusy("delete");

    try {
      await deleteAccount(password);
      setPassword("");
      setConfirmed(false);
      onAccountDeleted();
    } catch (caught) {
      handleError(caught, "Impossible de supprimer le compte pour le moment.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section
      id="account-data-panel"
      className="panel account-data-panel"
      aria-labelledby="account-data-title"
    >
      <div className="panel-head">
        <div>
          <h2 id="account-data-title">Données personnelles et compte</h2>
          <p className="hint account-intro">
            Vous pouvez récupérer une copie de vos données ou supprimer définitivement votre compte
            BugClear, conformément au RGPD.
          </p>
        </div>
        <div className="panel-actions">
          <button
            type="button"
            id="account-export"
            className="btn btn-small"
            disabled={busy !== null}
            onClick={() => void handleExport()}
          >
            {busy === "export" ? "Préparation…" : "Exporter mes données (JSON)"}
          </button>
        </div>
      </div>

      <p
        id="account-data-status"
        className={error ? "status is-error team-status" : "status team-status"}
        role="status"
        aria-live="polite"
      >
        {error || notice}
      </p>

      <div className="account-data-grid">
        <div className="account-data-block">
          <h3 className="account-data-heading">Export des données</h3>
          <p className="account-data-text">
            Le fichier JSON contient votre adresse email, la date de création du compte, vos
            rapports, vos équipes et projets, la liste de vos intégrations (sans secrets ni clés)
            et l'état de votre offre (sans identifiants de facturation Paddle). Il est généré à
            la demande et n'est pas conservé sur le serveur.
          </p>
          <p className="account-data-text">
            Consultez la page{" "}
            <a href="#/confidentialite">Confidentialité</a> pour connaître les finalités et les
            durées de conservation.
          </p>
        </div>

        <div className="account-data-block account-danger">
          <h3 className="account-data-heading">Supprimer mon compte</h3>
          <p className="account-data-text">
            La suppression est immédiate et définitive pour le compte <strong>{email}</strong> :
            vos rapports, intégrations et appartenances aux équipes sont effacés. Si vous êtes le
            dernier membre d'une équipe, elle est supprimée ; sinon un autre membre en devient
            administrateur. Un abonnement payant actif est résilié immédiatement auprès de Paddle.
            Cette action est irréversible.
          </p>

          <form id="account-delete-form" className="account-form" onSubmit={handleDelete} noValidate>
            <div className="field-grid">
              <label className="field field-wide" htmlFor="account-delete-password">
                <span className="label-text">Mot de passe actuel</span>
                <input
                  id="account-delete-password"
                  name="confirm-password"
                  type="password"
                  autoComplete="current-password"
                  maxLength={128}
                  required
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    if (error) {
                      setError("");
                    }
                  }}
                  placeholder="Mot de passe du compte"
                />
              </label>
            </div>

            <label className="checkbox-field" htmlFor="account-delete-confirm">
              <input
                id="account-delete-confirm"
                type="checkbox"
                checked={confirmed}
                onChange={(event) => {
                  setConfirmed(event.target.checked);
                  if (error) {
                    setError("");
                  }
                }}
              />
              <span>Je comprends que la suppression de mon compte est définitive et irréversible.</span>
            </label>

            <div className="actions">
              <button
                type="submit"
                id="account-delete"
                className="btn btn-danger"
                disabled={busy !== null || password.length === 0 || !confirmed}
              >
                {busy === "delete" ? "Suppression…" : "Supprimer définitivement mon compte"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}
