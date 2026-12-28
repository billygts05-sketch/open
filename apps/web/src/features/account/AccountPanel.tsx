import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  ApiError,
  forgotPassword,
  getAuthOptions,
  googleAuthUrl,
  resetPassword
} from "../../services/api/client";
import { PasswordField } from "./PasswordField";

export type AuthMode = "login" | "register";

interface AccountPanelProps {
  onAuthenticate: (mode: AuthMode, email: string, password: string) => Promise<void>;
  onClose: () => void;
  resetToken?: string | null;
  onResetComplete?: (message: string) => void;
}

type PanelView = "auth" | "forgot" | "reset";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 128;

function validateEmail(value: string): string {
  return EMAIL_PATTERN.test(value) ? "" : "Saisissez une adresse email valide.";
}

function validatePassword(value: string): string {
  if (value.length < MIN_PASSWORD_LENGTH) {
    return `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.`;
  }

  if (value.length > MAX_PASSWORD_LENGTH) {
    return "Le mot de passe ne doit pas dépasser 128 caractères.";
  }

  return "";
}

export function AccountPanel({
  onAuthenticate,
  onClose,
  resetToken = null,
  onResetComplete
}: AccountPanelProps) {
  const [view, setView] = useState<PanelView>(resetToken ? "reset" : "auth");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [resetEnabled, setResetEnabled] = useState(true);
  const [googleEnabled, setGoogleEnabled] = useState(false);

  useEffect(() => {
    let cancelled = false;

    getAuthOptions()
      .then((options) => {
        if (!cancelled) {
          setResetEnabled(options.passwordResetEnabled);
          setGoogleEnabled(options.googleEnabled);
        }
      })
      .catch(() => {
      });

    return () => {
      cancelled = true;
    };
  }, []);

  function changeView(next: PanelView) {
    setView(next);
    setError("");
    setNotice("");
    setPassword("");
    setConfirmPassword("");
  }

  async function submitAuth(mode: AuthMode) {
    if (busy !== null) {
      return;
    }

    const normalizedEmail = email.trim();
    const emailError = validateEmail(normalizedEmail);

    if (emailError) {
      setError(emailError);
      return;
    }

    const passwordError = validatePassword(password);

    if (passwordError) {
      setError(passwordError);
      return;
    }

    setError("");
    setNotice("");
    setBusy(mode);

    try {
      await onAuthenticate(mode, normalizedEmail, password);
      setPassword("");
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
      } else {
        setError("Une erreur inattendue est survenue. Réessayez.");
      }
    } finally {
      setBusy(null);
    }
  }

  async function submitForgot(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (busy !== null) {
      return;
    }

    const normalizedEmail = email.trim();
    const emailError = validateEmail(normalizedEmail);

    if (emailError) {
      setError(emailError);
      return;
    }

    setError("");
    setNotice("");
    setBusy("forgot");

    try {
      const result = await forgotPassword(normalizedEmail);
      setNotice(result.message);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
      } else {
        setError("Une erreur inattendue est survenue. Réessayez.");
      }
    } finally {
      setBusy(null);
    }
  }

  async function submitReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (busy !== null || !resetToken) {
      return;
    }

    const passwordError = validatePassword(password);

    if (passwordError) {
      setError(passwordError);
      return;
    }

    if (password !== confirmPassword) {
      setError("Les deux mots de passe ne correspondent pas.");
      return;
    }

    setError("");
    setNotice("");
    setBusy("reset");

    try {
      const result = await resetPassword(resetToken, password);
      setPassword("");
      setConfirmPassword("");
      setView("auth");
      setNotice(result.message);
      onResetComplete?.(result.message);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
      } else {
        setError("Une erreur inattendue est survenue. Réessayez.");
      }
    } finally {
      setBusy(null);
    }
  }

  function handleAuthSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitAuth("login");
  }

  const titles: Record<PanelView, string> = {
    auth: "Espace personnel",
    forgot: "Mot de passe oublié",
    reset: "Nouveau mot de passe"
  };

  return (
    <section id="account-panel" className="panel account-panel" aria-labelledby="account-title">
      <div className="panel-head">
        <div>
          <h2 id="account-title">{titles[view]}</h2>
          {view === "auth" ? (
            <p className="hint account-intro">
              Optionnel. Créez un compte pour enregistrer vos rapports et les retrouver plus tard.
            </p>
          ) : view === "forgot" ? (
            <p className="hint account-intro">
              Saisissez l'adresse email de votre compte. Si un compte existe, un lien de
              réinitialisation valable 30 minutes vous sera envoyé.
            </p>
          ) : (
            <p className="hint account-intro">
              Choisissez un nouveau mot de passe. Toutes vos sessions ouvertes seront déconnectées.
            </p>
          )}
        </div>
        <button type="button" id="account-close" className="btn btn-quiet" onClick={onClose}>
          Fermer
        </button>
      </div>

      {view === "auth" ? (
        <>
          {googleEnabled ? (
            <div className="auth-google">
              <a id="auth-google" className="btn auth-google-btn" href={googleAuthUrl()}>
                Continuer avec Google
              </a>
              <p className="auth-divider">ou avec votre adresse email</p>
            </div>
          ) : null}
          <form id="account-form" className="account-form" onSubmit={handleAuthSubmit} noValidate>
            <div className="field-grid">
              <label className="field" htmlFor="auth-email">
                <span className="label-text">Email</span>
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  maxLength={254}
                  required
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    if (error) {
                      setError("");
                    }
                  }}
                  placeholder="vous@exemple.com"
                />
              </label>

              <PasswordField
                id="auth-password"
                name="password"
                label="Mot de passe"
                autoComplete="current-password"
                minLength={MIN_PASSWORD_LENGTH}
                maxLength={MAX_PASSWORD_LENGTH}
                value={password}
                onChange={(next) => {
                  setPassword(next);
                  if (error) {
                    setError("");
                  }
                }}
                placeholder={`${MIN_PASSWORD_LENGTH} caractères minimum`}
                hint="12 caractères minimum. Utilisez un mot de passe unique."
              />
            </div>

            <div className="actions">
              <button
                type="submit"
                id="auth-login"
                className="btn btn-primary"
                disabled={busy !== null}
              >
                {busy === "login" ? "Connexion…" : "Se connecter"}
              </button>
              <button
                type="button"
                id="auth-register"
                className="btn"
                disabled={busy !== null}
                onClick={() => void submitAuth("register")}
              >
                {busy === "register" ? "Création…" : "Créer un compte"}
              </button>
              <p
                id="auth-status"
                className={error ? "status is-error" : "status"}
                role="status"
                aria-live="polite"
              >
                {error || notice}
              </p>
            </div>

            {resetEnabled ? (
              <div className="account-links">
                <button
                  type="button"
                  id="auth-forgot-link"
                  className="btn-link"
                  onClick={() => changeView("forgot")}
                >
                  Mot de passe oublié ?
                </button>
              </div>
            ) : null}
          </form>
        </>
      ) : view === "forgot" ? (
        <form id="forgot-form" className="account-form" onSubmit={submitForgot} noValidate>
          <div className="field-grid">
            <label className="field field-wide" htmlFor="forgot-email">
              <span className="label-text">Email du compte</span>
              <input
                id="forgot-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                maxLength={254}
                required
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (error || notice) {
                    setError("");
                    setNotice("");
                  }
                }}
                placeholder="vous@exemple.com"
              />
              <span className="hint">Vérifiez aussi vos courriers indésirables.</span>
            </label>
          </div>

          <div className="actions">
            <button
              type="submit"
              id="forgot-submit"
              className="btn btn-primary"
              disabled={busy !== null}
            >
              {busy === "forgot" ? "Envoi…" : "Envoyer le lien"}
            </button>
            <button
              type="button"
              id="forgot-back"
              className="btn btn-quiet"
              disabled={busy !== null}
              onClick={() => changeView("auth")}
            >
              Retour à la connexion
            </button>
            <p
              id="forgot-status"
              className={error ? "status is-error" : "status"}
              role="status"
              aria-live="polite"
            >
              {error || notice}
            </p>
          </div>
        </form>
      ) : (
        <form id="reset-form" className="account-form" onSubmit={submitReset} noValidate>
          <div className="field-grid">
            <PasswordField
              id="reset-password"
              name="new-password"
              label="Nouveau mot de passe"
              autoComplete="new-password"
              minLength={MIN_PASSWORD_LENGTH}
              maxLength={MAX_PASSWORD_LENGTH}
              value={password}
              onChange={(next) => {
                setPassword(next);
                if (error) {
                  setError("");
                }
              }}
              placeholder={`${MIN_PASSWORD_LENGTH} caractères minimum`}
            />

            <PasswordField
              id="reset-password-confirm"
              name="confirm-password"
              label="Confirmer le mot de passe"
              autoComplete="new-password"
              minLength={MIN_PASSWORD_LENGTH}
              maxLength={MAX_PASSWORD_LENGTH}
              value={confirmPassword}
              onChange={(next) => {
                setConfirmPassword(next);
                if (error) {
                  setError("");
                }
              }}
              placeholder={`${MIN_PASSWORD_LENGTH} caractères minimum`}
            />
          </div>

          <div className="actions">
            <button
              type="submit"
              id="reset-submit"
              className="btn btn-primary"
              disabled={busy !== null || !resetToken}
            >
              {busy === "reset" ? "Enregistrement…" : "Enregistrer le mot de passe"}
            </button>
            <button
              type="button"
              id="reset-new-link"
              className="btn btn-quiet"
              disabled={busy !== null}
              onClick={() => changeView("forgot")}
            >
              Demander un nouveau lien
            </button>
            <p
              id="reset-status"
              className={error ? "status is-error" : "status"}
              role="status"
              aria-live="polite"
            >
              {error}
            </p>
          </div>
        </form>
      )}
    </section>
  );
}
