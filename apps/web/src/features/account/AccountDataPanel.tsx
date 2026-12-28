import { useState } from "react";
import type { FormEvent } from "react";
import { ApiError, deleteAccount, exportAccountData } from "../../services/api/client";
import { PasswordField } from "./PasswordField";

interface AccountDataPanelProps {
  email: string;
  hasPassword: boolean;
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
  hasPassword,
  onAccountDeleted,
  onSessionExpired
}: AccountDataPanelProps) {
  const [busy, setBusy] = useState<"export" | "delete" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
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
      setNotice("Export téléchargé : compte, rapports, équipes, projets et intégrations (sans identifiants).");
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

    if (hasPassword && password.length === 0) {
      setNotice("");
      setError("Saisissez votre mot de passe pour confirmer la suppression.");
      return;
    }

    if (!hasPassword && confirmation !== "SUPPRIMER") {
      setNotice("");
      setError("Saisissez SUPPRIMER pour confirmer la suppression.");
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
      await deleteAccount(hasPassword ? { password } : { confirmation });
      setPassword("");
      setConfirmation("");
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
            rapports, vos équipes et projets, la liste de vos intégrations (sans identifiants)
            et l'état de votre offre (sans identifiants de facturation Paddle). Il est généré à
            la demande et n'est pas conservé après le téléchargement.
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
              {hasPassword ? (
                <PasswordField
                  id="account-delete-password"
                  name="confirm-password"
                  label="Mot de passe actuel"
                  autoComplete="current-password"
                  maxLength={128}
                  wide
                  value={password}
                  onChange={(next) => {
                    setPassword(next);
                    if (error) {
                      setError("");
                    }
                  }}
                  placeholder="Mot de passe du compte"
                />
              ) : (
                <label className="field field-wide" htmlFor="account-delete-confirmation">
                  <span className="label-text">Confirmation</span>
                  <input
                    id="account-delete-confirmation"
                    name="confirmation"
                    type="text"
                    autoComplete="off"
                    maxLength={20}
                    required
                    value={confirmation}
                    onChange={(event) => {
                      setConfirmation(event.target.value);
                      if (error) {
                        setError("");
                      }
                    }}
                    placeholder="SUPPRIMER"
                  />
                  <span className="hint">
                    Votre compte utilise la connexion Google. Saisissez SUPPRIMER pour confirmer.
                  </span>
                </label>
              )}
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
                disabled={
                  busy !== null ||
                  !confirmed ||
                  (hasPassword ? password.length === 0 : confirmation !== "SUPPRIMER")
                }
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
