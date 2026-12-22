/**
 * Intégration Paddle.js côté navigateur.
 *
 * Le jeton client (`test_…` ou `live_…`) est public par conception et fourni par le
 * catalogue des offres ; la clé API Paddle (`pdl_…`) reste exclusivement côté serveur.
 * Paddle.js n'est chargé depuis le CDN officiel qu'au retour d'un paiement (`_ptxn`).
 */

export const PADDLE_SCRIPT_URL = "https://cdn.paddle.com/paddle/v2/paddle.js";
export const PADDLE_TRANSACTION_PATTERN = /^txn_[a-z0-9]{8,64}$/;
const PADDLE_CLIENT_TOKEN_PATTERN = /^(test|live)_[A-Za-z0-9_]{8,200}$/;
const PORTAL_HOSTS = new Set([
  "customer-portal.paddle.com",
  "sandbox-customer-portal.paddle.com"
]);

export interface PaddleEventData {
  name?: unknown;
}

interface PaddleApi {
  Environment: {
    set(environment: "sandbox"): void;
  };
  Initialize(options: {
    token: string;
    checkout: {
      settings: {
        displayMode: "overlay";
        theme: "light";
        locale: "fr";
        successUrl: string;
      };
    };
    eventCallback: (event: PaddleEventData) => void;
  }): void;
}

declare global {
  interface Window {
    Paddle?: PaddleApi;
  }
}

export function isValidPaddleClientToken(value: unknown): value is string {
  return typeof value === "string" && PADDLE_CLIENT_TOKEN_PATTERN.test(value);
}

/**
 * Vérifie que l'URL de paiement renvoyée par l'API reste sur notre propre origine,
 * ne contient qu'un seul `_ptxn` valide et aucun autre paramètre.
 */
export function isTrustedPaddleCheckoutUrl(value: string): boolean {
  try {
    const url = new URL(value);

    if (
      url.origin !== window.location.origin ||
      url.username !== "" ||
      url.password !== "" ||
      url.pathname !== "/" ||
      url.hash !== ""
    ) {
      return false;
    }

    const transactions = url.searchParams.getAll("_ptxn");

    if (
      transactions.length !== 1 ||
      !PADDLE_TRANSACTION_PATTERN.test(transactions[0] ?? "") ||
      [...url.searchParams.keys()].some((key) => key !== "_ptxn")
    ) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

/** Le portail client Paddle (live ou sandbox) est le seul hôte de redirection accepté. */
export function isTrustedPaddlePortalUrl(value: string): boolean {
  try {
    const url = new URL(value);

    return (
      url.protocol === "https:" &&
      PORTAL_HOSTS.has(url.hostname) &&
      url.port === "" &&
      url.username === "" &&
      url.password === ""
    );
  } catch {
    return false;
  }
}

let loadPromise: Promise<PaddleApi> | null = null;

function loadPaddle(): Promise<PaddleApi> {
  if (window.Paddle) {
    return Promise.resolve(window.Paddle);
  }

  if (loadPromise) {
    return loadPromise;
  }

  loadPromise = new Promise<PaddleApi>((resolve, reject) => {
    const script = document.createElement("script");
    let settled = false;

    const timer = window.setTimeout(() => {
      finish(new Error("Paddle.js : délai de chargement dépassé."));
    }, 15000);

    function finish(error?: Error): void {
      if (settled) {
        return;
      }

      settled = true;
      window.clearTimeout(timer);
      script.removeEventListener("load", handleLoad);
      script.removeEventListener("error", handleError);

      if (error) {
        script.remove();
        reject(error);
        return;
      }

      if (window.Paddle) {
        resolve(window.Paddle);
      } else {
        script.remove();
        reject(new Error("Paddle.js indisponible."));
      }
    }

    function handleLoad(): void {
      finish();
    }

    function handleError(): void {
      finish(new Error("Impossible de charger Paddle.js."));
    }

    script.src = PADDLE_SCRIPT_URL;
    script.async = true;
    script.addEventListener("load", handleLoad);
    script.addEventListener("error", handleError);
    document.head.appendChild(script);
  });

  loadPromise.catch(() => {
    loadPromise = null;
  });

  return loadPromise;
}

/**
 * Charge Paddle.js, sélectionne l'environnement sandbox pour un jeton `test_…` puis
 * initialise le paiement. Lorsque l'URL porte `_ptxn`, Paddle.js ouvre automatiquement
 * le checkout (overlay) de la transaction correspondante.
 */
export async function initializePaddleCheckout(options: {
  token: string;
  successUrl: string;
  onEvent: (event: PaddleEventData) => void;
}): Promise<void> {
  if (!PADDLE_CLIENT_TOKEN_PATTERN.test(options.token)) {
    throw new Error("Jeton client Paddle invalide.");
  }

  const paddle = await loadPaddle();

  if (options.token.startsWith("test_")) {
    paddle.Environment.set("sandbox");
  }

  paddle.Initialize({
    token: options.token,
    checkout: {
      settings: {
        displayMode: "overlay",
        theme: "light",
        locale: "fr",
        successUrl: options.successUrl
      }
    },
    eventCallback: options.onEvent
  });
}
