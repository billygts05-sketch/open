import { isIP } from "node:net";

export type PaddleEnvironment = "sandbox" | "live";

export interface PaddleConfig {
  environment: PaddleEnvironment;
  /** Clé API secrète côté serveur uniquement (pdl_live_apikey_… ou pdl_sdbx_apikey_…). */
  apiKey: string;
  /** Secret de destination de notification Paddle (pdl_ntfset_… ou ntfset_…). */
  webhookSecret: string;
  pricePro: string;
  /** Prix Paddle de l'offre Team. Absent = offre Team non achetable en ligne. */
  priceTeam: string | null;
  /**
   * Jeton client Paddle.js (public par conception : test_… en sandbox, live_… en live).
   * Exposé par le catalogue public des offres pour ouvrir le paiement ; jamais de clé API ici.
   */
  clientToken: string;
  /** Origine publique de l'interface, utilisée pour le lien de paiement et les redirections. */
  webOrigin: string;
}

/** Prix d'affichage des offres payantes (centimes d'euro par mois et par compte, hors taxes). */
export interface PlanPrices {
  proCents: number;
  teamCents: number;
}

/** Fournisseur d'email transactionnel (réinitialisation de mot de passe). Absent = fonction désactivée. */
export interface EmailConfig {
  provider: "resend" | "brevo";
  apiKey: string;
  from: string;
}

/**
 * Connexion Google (OpenID Connect, flux code + PKCE). Absente = bouton masqué et routes désactivées.
 * Le secret client reste uniquement côté serveur ; l'URI de retour doit pointer vers l'API sur l'origine publique.
 */
export interface GoogleAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/**
 * Reverse proxies de confiance devant l'API : désactivé ou liste d'adresses/plages
 * (IP, CIDR, ou plages nommées `loopback`, `linklocal`, `uniquelocal`).
 */
export type TrustProxySetting = false | string;

export interface AppConfig {
  nodeEnv: string;
  host: string;
  port: number;
  webOrigins: string[];
  jwtSecret: string;
  dbPath: string;
  logLevel: string;
  /** Permet de lire l'IP réelle du client derrière un reverse proxy (rate limiting, journaux). */
  trustProxy: TrustProxySetting;
  /** Clé AES-256 (64 caractères hexadécimaux) pour chiffrer les secrets d'intégration. Absente = connecteurs désactivés. */
  integrationsKey?: string | null;
  /** Configuration Paddle complète (clé API, secret webhook, prix Pro, jeton client). Absente = facturation désactivée. */
  paddle?: PaddleConfig | null;
  /** Prix affichés dans l'interface (alignés avec les prix Paddle réels). */
  pricing: PlanPrices;
  /** Configuration d'envoi d'emails (mot de passe oublié). Absente = réinitialisation par email désactivée. */
  email: EmailConfig | null;
  /** Configuration Google OAuth. Absente = connexion Google désactivée. */
  google?: GoogleAuthConfig | null;
}

const PLACEHOLDER_JWT_PATTERNS = [/remplacer-par/i, /change-me/i, /changez-moi/i];
const TRUST_PROXY_RANGES = new Set(["loopback", "linklocal", "uniquelocal"]);
const DEFAULT_PRO_PRICE_CENTS = 900;
const DEFAULT_TEAM_PRICE_CENTS = 2900;
const MAX_PRICE_CENTS = 1_000_000;
const EMAIL_PROVIDERS = new Set(["resend", "brevo"]);
const PADDLE_ENVIRONMENTS = new Set(["sandbox", "live"]);
const PADDLE_API_KEY_PATTERN = /^pdl_(live|sdbx)_apikey_[a-z\d]{26}_[A-Za-z\d]{22}_[A-Za-z\d]{3}$/;
const PADDLE_WEBHOOK_SECRET_PATTERN = /^(?:pdl_)?ntfset_[A-Za-z0-9_]{8,200}$/;
const PADDLE_PRICE_PATTERN = /^pri_[a-z0-9]{8,64}$/;
const PADDLE_CLIENT_TOKEN_PATTERN = /^(test|live)_[A-Za-z0-9_]{8,200}$/;
const GOOGLE_CLIENT_ID_PATTERN = /^[A-Za-z0-9-]+\.apps\.googleusercontent\.com$/;
const GOOGLE_CALLBACK_PATH = "/api/v1/auth/google/callback";

function parsePriceCents(value: string | undefined, fallback: number, name: string): number {
  const raw = (value ?? "").trim();

  if (raw === "") {
    return fallback;
  }

  const match = /^([0-9]{1,5})(?:[.,]([0-9]{1,2}))?$/.exec(raw);

  if (!match) {
    throw new Error(`${name} doit être un montant en euros (ex. 9 ou 9.90).`);
  }

  const euros = Number(match[1]);
  const cents = Number((match[2] ?? "").padEnd(2, "0"));
  const total = euros * 100 + cents;

  if (!Number.isSafeInteger(total) || total < 0 || total > MAX_PRICE_CENTS) {
    throw new Error(`${name} doit être compris entre 0 et 10000 euros.`);
  }

  return total;
}

/**
 * `EMAIL_FROM` accepte une adresse nue (`contact@exemple.fr`) ou le format
 * `BugClear <contact@exemple.fr>`. Les retours à la ligne et caractères de contrôle
 * sont refusés pour empêcher toute injection d'en-tête dans l'email.
 */
function isValidEmailFrom(value: string): boolean {
  if (value.length > 254 || /[\u0000-\u001f\u007f]/.test(value)) {
    return false;
  }

  const named = /^(?:([^<>@]{1,80})\s+)?<([^<>\s]+@[^<>\s]+\.[^<>\s]+)>$/.exec(value);

  if (named) {
    return named[1] === undefined || named[1].trim().length > 0;
  }

  return /^[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+$/.test(value);
}

function parseEmailConfig(env: NodeJS.ProcessEnv): EmailConfig | null {
  const provider = (env.EMAIL_PROVIDER ?? "").trim().toLowerCase();
  const apiKey = (env.EMAIL_API_KEY ?? "").trim();
  const from = (env.EMAIL_FROM ?? "").trim();

  if (provider === "" && apiKey === "" && from === "") {
    return null;
  }

  if (provider === "" || apiKey === "" || from === "") {
    throw new Error(
      "EMAIL_PROVIDER, EMAIL_API_KEY et EMAIL_FROM doivent être définis ensemble (ou laissés vides pour désactiver la réinitialisation par email)."
    );
  }

  if (!EMAIL_PROVIDERS.has(provider)) {
    throw new Error("EMAIL_PROVIDER doit valoir resend ou brevo.");
  }

  if (apiKey.length < 8 || apiKey.length > 512 || /[\s\u0000-\u001f\u007f]/.test(apiKey)) {
    throw new Error("EMAIL_API_KEY est invalide.");
  }

  if (!isValidEmailFrom(from)) {
    throw new Error(
      "EMAIL_FROM doit être une adresse email valide, éventuellement au format « BugClear <contact@exemple.fr> »."
    );
  }

  return {
    provider: provider as EmailConfig["provider"],
    apiKey,
    from
  };
}

function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();

  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

function parseGoogleConfig(
  env: NodeJS.ProcessEnv,
  webOrigins: string[],
  nodeEnv: string
): GoogleAuthConfig | null {
  const clientId = (env.GOOGLE_CLIENT_ID ?? "").trim();
  const clientSecret = (env.GOOGLE_CLIENT_SECRET ?? "").trim();
  const rawRedirectUri = (env.GOOGLE_REDIRECT_URI ?? "").trim();

  if (clientId === "" && clientSecret === "" && rawRedirectUri === "") {
    return null;
  }

  if (clientId === "" || clientSecret === "") {
    throw new Error(
      "GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET doivent être définis ensemble (ou laissés vides pour désactiver la connexion Google)."
    );
  }

  if (clientId.length > 256 || !GOOGLE_CLIENT_ID_PATTERN.test(clientId)) {
    throw new Error(
      "GOOGLE_CLIENT_ID doit être un identifiant client Google valide (…apps.googleusercontent.com)."
    );
  }

  if (
    clientSecret.length < 8 ||
    clientSecret.length > 256 ||
    /[\s\u0000-\u001f\u007f]/.test(clientSecret)
  ) {
    throw new Error("GOOGLE_CLIENT_SECRET est invalide.");
  }

  const redirectUri = rawRedirectUri || `${webOrigins[0]}${GOOGLE_CALLBACK_PATH}`;
  let callbackUrl: URL;

  try {
    callbackUrl = new URL(redirectUri);
  } catch {
    throw new Error(
      `GOOGLE_REDIRECT_URI doit être une URL valide (par défaut ${webOrigins[0]}${GOOGLE_CALLBACK_PATH}).`
    );
  }

  if (
    callbackUrl.username.length > 0 ||
    callbackUrl.password.length > 0 ||
    callbackUrl.search.length > 0 ||
    callbackUrl.hash.length > 0 ||
    callbackUrl.pathname !== GOOGLE_CALLBACK_PATH
  ) {
    throw new Error(
      `GOOGLE_REDIRECT_URI doit pointer exactement vers ${GOOGLE_CALLBACK_PATH}, sans identifiants, requête ni fragment.`
    );
  }

  if (!webOrigins.includes(callbackUrl.origin)) {
    throw new Error(
      "GOOGLE_REDIRECT_URI doit utiliser l'une des origines autorisées de CORS_ORIGIN (même origine que l'interface)."
    );
  }

  if (nodeEnv === "production" && callbackUrl.protocol !== "https:" && !isLoopbackHostname(callbackUrl.hostname)) {
    throw new Error("GOOGLE_REDIRECT_URI doit utiliser HTTPS en production (hors hôte local).");
  }

  return {
    clientId,
    clientSecret,
    redirectUri: callbackUrl.toString()
  };
}

function parsePort(value: string | undefined): number {
  const port = Number(value ?? "4000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("API_PORT doit être un entier entre 1 et 65535.");
  }
  return port;
}

function isValidTrustProxyEntry(entry: string): boolean {
  if (TRUST_PROXY_RANGES.has(entry)) {
    return true;
  }

  const parts = entry.split("/");

  if (parts.length > 2) {
    return false;
  }

  const family = isIP(parts[0]);

  if (family === 0) {
    return false;
  }

  if (parts.length === 1) {
    return true;
  }

  if (!/^[0-9]{1,3}$/.test(parts[1])) {
    return false;
  }

  const prefix = Number(parts[1]);
  return prefix >= 0 && prefix <= (family === 6 ? 128 : 32);
}

/**
 * Fastify refuse volontairement un simple nombre de sauts (`trustProxy: 1`) : un client
 * direct pourrait usurper X-Forwarded-For. On exige donc l'adresse ou la plage des proxies
 * de confiance (le pair immédiat doit être un proxy connu pour que l'en-tête soit lu).
 */
function parseTrustProxy(value: string | undefined): TrustProxySetting {
  const raw = (value ?? "").trim();

  if (raw === "" || raw.toLowerCase() === "false") {
    return false;
  }

  if (raw.toLowerCase() === "true") {
    throw new Error(
      "TRUST_PROXY ne peut pas valoir true : indiquer les adresses ou plages des reverse proxies de confiance (ex. loopback, uniquelocal, 172.18.0.0/16)."
    );
  }

  const entries = raw
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);

  if (entries.length === 0 || !entries.every(isValidTrustProxyEntry)) {
    throw new Error(
      "TRUST_PROXY doit valoir false ou une liste d'adresses/plages de reverse proxies de confiance (IP, CIDR, loopback, linklocal, uniquelocal)."
    );
  }

  return [...new Set(entries)].join(",");
}

function parseWebOrigins(raw: string | undefined, nodeEnv: string): string[] {
  const entries = (raw ?? "http://localhost:5173,http://127.0.0.1:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (entries.length === 0) {
    throw new Error("CORS_ORIGIN doit contenir au moins une origine.");
  }

  const origins = entries.map((entry) => {
    let url: URL;

    try {
      url = new URL(entry);
    } catch {
      throw new Error("CORS_ORIGIN doit contenir des URL valides (ex. https://app.exemple.fr).");
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("CORS_ORIGIN doit utiliser les protocoles http ou https.");
    }

    if (
      url.username.length > 0 ||
      url.password.length > 0 ||
      url.search.length > 0 ||
      url.hash.length > 0 ||
      (url.pathname !== "/" && url.pathname !== "")
    ) {
      throw new Error(
        "CORS_ORIGIN doit contenir uniquement des origines (sans chemin, identifiants, requête ni fragment)."
      );
    }

    if (nodeEnv === "production" && url.protocol !== "https:" && !isLoopbackHostname(url.hostname)) {
      throw new Error("CORS_ORIGIN doit utiliser HTTPS en production (hors hôte local).");
    }

    return url.origin;
  });

  return [...new Set(origins)];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (env === process.env && typeof process.loadEnvFile === "function") {
    try {
      process.loadEnvFile();
    } catch {
      // .env is optional; environment variables can be provided directly.
    }
  }

  const nodeEnv = (env.NODE_ENV ?? "").trim() || "development";
  const jwtSecret = env.JWT_SECRET ?? "";

  if (jwtSecret.length < 32) {
    throw new Error("JWT_SECRET doit contenir au moins 32 caractères.");
  }

  if (
    nodeEnv === "production" &&
    (PLACEHOLDER_JWT_PATTERNS.some((pattern) => pattern.test(jwtSecret)) ||
      /^([a-f0-9])\1+$/i.test(jwtSecret))
  ) {
    throw new Error(
      "JWT_SECRET doit être une clé aléatoire dédiée à la production (64 caractères hexadécimaux recommandés)."
    );
  }

  const webOrigins = parseWebOrigins(env.CORS_ORIGIN, nodeEnv);
  const dbPath = (env.DATABASE_PATH ?? "").trim() || "./data/bugclear.db";

  if (nodeEnv === "production" && dbPath === ":memory:") {
    throw new Error("DATABASE_PATH ne peut pas être :memory: en production.");
  }

  const rawIntegrationsKey = (env.INTEGRATIONS_ENCRYPTION_KEY ?? "").trim();
  let integrationsKey: string | null = null;

  if (rawIntegrationsKey.length > 0) {
    if (!/^[0-9a-fA-F]{64}$/.test(rawIntegrationsKey)) {
      throw new Error(
        "INTEGRATIONS_ENCRYPTION_KEY doit être une clé hexadécimale de 64 caractères (32 octets)."
      );
    }

    integrationsKey = rawIntegrationsKey.toLowerCase();
  }

  const rawPaddleApiKey = (env.PADDLE_API_KEY ?? "").trim();
  const rawPaddleWebhookSecret = (env.PADDLE_WEBHOOK_SECRET ?? "").trim();
  const rawPaddlePricePro = (env.PADDLE_PRICE_PRO ?? "").trim();
  const rawPaddlePriceTeam = (env.PADDLE_PRICE_TEAM ?? "").trim();
  const rawPaddleClientToken = (env.PADDLE_CLIENT_TOKEN ?? "").trim();
  const rawPaddleEnvironment = (env.PADDLE_ENVIRONMENT ?? "").trim().toLowerCase();
  const rawPaddleRequired = [
    rawPaddleApiKey,
    rawPaddleWebhookSecret,
    rawPaddlePricePro,
    rawPaddleClientToken
  ];
  const rawPaddleValues = [...rawPaddleRequired, rawPaddlePriceTeam, rawPaddleEnvironment];
  let paddle: PaddleConfig | null = null;

  if (rawPaddleValues.some((value) => value.length > 0)) {
    if (rawPaddleRequired.some((value) => value.length === 0)) {
      throw new Error(
        "PADDLE_API_KEY, PADDLE_WEBHOOK_SECRET, PADDLE_PRICE_PRO et PADDLE_CLIENT_TOKEN doivent être définis ensemble (ou laissés vides pour désactiver la facturation)."
      );
    }

    const apiKeyMatch = PADDLE_API_KEY_PATTERN.exec(rawPaddleApiKey);

    if (!apiKeyMatch) {
      throw new Error(
        "PADDLE_API_KEY doit être une clé API Paddle valide (pdl_live_apikey_... ou pdl_sdbx_apikey_...)."
      );
    }

    const keyEnvironment: PaddleEnvironment = apiKeyMatch[1] === "sdbx" ? "sandbox" : "live";

    if (rawPaddleEnvironment.length > 0) {
      if (!PADDLE_ENVIRONMENTS.has(rawPaddleEnvironment)) {
        throw new Error("PADDLE_ENVIRONMENT doit valoir sandbox ou live.");
      }

      if (rawPaddleEnvironment !== keyEnvironment) {
        throw new Error(
          "PADDLE_ENVIRONMENT ne correspond pas à PADDLE_API_KEY (sdbx = sandbox, live = live)."
        );
      }
    }

    if (!PADDLE_WEBHOOK_SECRET_PATTERN.test(rawPaddleWebhookSecret)) {
      throw new Error(
        "PADDLE_WEBHOOK_SECRET doit être un secret de destination de notification Paddle valide (pdl_ntfset_... ou ntfset_...)."
      );
    }

    if (!PADDLE_PRICE_PATTERN.test(rawPaddlePricePro)) {
      throw new Error("PADDLE_PRICE_PRO doit être un identifiant de prix Paddle valide (pri_...).");
    }

    if (rawPaddlePriceTeam.length > 0 && !PADDLE_PRICE_PATTERN.test(rawPaddlePriceTeam)) {
      throw new Error("PADDLE_PRICE_TEAM doit être un identifiant de prix Paddle valide (pri_...).");
    }

    const clientTokenMatch = PADDLE_CLIENT_TOKEN_PATTERN.exec(rawPaddleClientToken);

    if (!clientTokenMatch) {
      throw new Error(
        "PADDLE_CLIENT_TOKEN doit être un jeton client Paddle.js valide (test_... en sandbox ou live_... en live)."
      );
    }

    if ((clientTokenMatch[1] === "test") !== (keyEnvironment === "sandbox")) {
      throw new Error(
        "PADDLE_CLIENT_TOKEN ne correspond pas à PADDLE_API_KEY (test_... en sandbox, live_... en live)."
      );
    }

    paddle = {
      environment: keyEnvironment,
      apiKey: rawPaddleApiKey,
      webhookSecret: rawPaddleWebhookSecret,
      pricePro: rawPaddlePricePro,
      priceTeam: rawPaddlePriceTeam.length > 0 ? rawPaddlePriceTeam : null,
      clientToken: rawPaddleClientToken,
      webOrigin: webOrigins[0]
    };
  }

  return {
    nodeEnv,
    host: (env.API_HOST ?? "").trim() || "127.0.0.1",
    port: parsePort(env.API_PORT),
    webOrigins,
    jwtSecret,
    dbPath,
    logLevel: (env.LOG_LEVEL ?? "").trim() || "info",
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    integrationsKey,
    paddle,
    pricing: {
      proCents: parsePriceCents(env.PRICE_PRO_MONTHLY, DEFAULT_PRO_PRICE_CENTS, "PRICE_PRO_MONTHLY"),
      teamCents: parsePriceCents(env.PRICE_TEAM_MONTHLY, DEFAULT_TEAM_PRICE_CENTS, "PRICE_TEAM_MONTHLY")
    },
    email: parseEmailConfig(env),
    google: parseGoogleConfig(env, webOrigins, nodeEnv)
  };
}
