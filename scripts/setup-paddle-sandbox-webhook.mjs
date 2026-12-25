// Configure le lien de paiement par défaut et la destination webhook sandbox
// BugClear dans Paddle Billing à partir de PUBLIC_URL (infra/docker/.env).
// - Lit la clé API sandbox dans l'environnement ou dans infra/docker/.env.
// - Refuse toute clé live : ce script n'écrit que dans le sandbox.
// - PUBLIC_URL doit être une origine HTTPS publique (ex. tunnel cloudflared).
// - Idempotent : met à jour la destination « BugClear webhook (sandbox) » existante.
// - N'affiche jamais la clé API ni le secret de signature.
//
// Utilisation : node scripts/setup-paddle-sandbox-webhook.mjs

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENV_PATH = resolve(ROOT, "infra/docker/.env");
const API_BASE = "https://sandbox-api.paddle.com";

const WEBHOOK_DESCRIPTION = "BugClear webhook (sandbox)";
const SUBSCRIBED_EVENTS = [
  "subscription.created",
  "subscription.activated",
  "subscription.updated",
  "subscription.canceled",
  "subscription.past_due",
  "subscription.paused",
  "subscription.resumed",
  "subscription.trialing"
];

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readEnvFile(path) {
  if (!existsSync(path)) {
    return { text: "", values: new Map() };
  }
  const text = readFileSync(path, "utf8");
  const values = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (match) {
      let value = match[2].trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      values.set(match[1], value);
    }
  }
  return { text, values };
}

function setEnvValues(text, updates) {
  const lines = text === "" ? [] : text.split(/\r?\n/);
  const pending = new Map(Object.entries(updates));
  const output = lines.map((line) => {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
    if (match && pending.has(match[1])) {
      const key = match[1];
      const value = pending.get(key);
      pending.delete(key);
      return `${key}=${value}`;
    }
    return line;
  });
  for (const [key, value] of pending) {
    output.push(`${key}=${value}`);
  }
  return `${output.join("\n").replace(/\n+$/, "")}\n`;
}

async function paddle(method, path, body) {
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text.slice(0, 200) };
  }
  if (!response.ok) {
    const error = payload?.error ?? payload;
    const code = error?.code ?? "http_error";
    const detail = error?.detail ?? error?.message ?? `HTTP ${response.status}`;
    throw new Error(`Paddle ${method} ${path} : ${response.status} ${code} - ${detail}`);
  }
  return payload;
}

const envFile = readEnvFile(ENV_PATH);
const apiKey = process.env.PADDLE_API_KEY || envFile.values.get("PADDLE_API_KEY") || "";
if (!apiKey) {
  fail(
    "Clé API absente. Renseignez PADDLE_API_KEY=pdl_sdbx_apikey_... dans infra/docker/.env."
  );
}
if (!apiKey.startsWith("pdl_sdbx_apikey_")) {
  fail(
    "Ce script accepte uniquement une clé API sandbox (préfixe pdl_sdbx_apikey_). Aucune modification effectuée."
  );
}

const environment = envFile.values.get("PADDLE_ENVIRONMENT") || "";
if (environment && environment !== "sandbox") {
  fail(
    `PADDLE_ENVIRONMENT=${environment} dans infra/docker/.env : ce script exige sandbox. Aucune modification effectuée.`
  );
}

const rawPublicUrl = (process.env.PUBLIC_URL || envFile.values.get("PUBLIC_URL") || "")
  .trim()
  .replace(/\/+$/, "");
if (!rawPublicUrl) {
  fail(
    "PUBLIC_URL absente. Renseignez PUBLIC_URL=https://<origine-publique> dans infra/docker/.env."
  );
}
let publicUrl;
try {
  publicUrl = new URL(rawPublicUrl);
} catch {
  fail("PUBLIC_URL n'est pas une URL valide. Aucune modification effectuée.");
}
if (
  publicUrl.protocol !== "https:" ||
  publicUrl.origin !== rawPublicUrl ||
  publicUrl.username !== "" ||
  publicUrl.password !== ""
) {
  fail(
    "PUBLIC_URL doit être une origine HTTPS simple (ex. https://bugclear.trycloudflare.com, sans chemin ni identifiants). Aucune modification effectuée."
  );
}

const checkoutPageUrl = `${publicUrl.origin}/`;
const webhookUrl = `${publicUrl.origin}/api/v1/billing/webhook`;

// 1. Lien de paiement par défaut : Paddle y ajoute `?_ptxn=...` à l'ouverture.
const checkoutSettings = await paddle("PATCH", "/settings/checkout-url", {
  default_url: checkoutPageUrl
});
if (checkoutSettings.data?.default_url !== checkoutPageUrl) {
  fail(
    `Lien de paiement par défaut inattendu (${checkoutSettings.data?.default_url ?? "vide"}).`
  );
}
console.log(`Lien de paiement par défaut : ${checkoutSettings.data.default_url}`);

// 2. Destination webhook : réutiliser/mettre à jour celle du sandbox BugClear.
async function listNotificationSettings() {
  const items = [];
  let after;
  for (;;) {
    const query = new URLSearchParams({ per_page: "200" });
    if (after) query.set("after", after);
    const payload = await paddle("GET", `/notification-settings?${query.toString()}`);
    const page = Array.isArray(payload.data) ? payload.data : [];
    items.push(...page);
    const pagination = payload.meta?.pagination;
    if (!pagination?.has_more || !pagination?.next || page.length === 0) break;
    after = page[page.length - 1].id;
  }
  return items;
}

const settings = await listNotificationSettings();
const existing =
  settings.find(
    (item) => item.type === "url" && item.description === WEBHOOK_DESCRIPTION
  ) ?? null;

const destinationBody = {
  description: WEBHOOK_DESCRIPTION,
  destination: webhookUrl,
  active: true,
  traffic_source: "all",
  subscribed_events: SUBSCRIBED_EVENTS
};

let notification;
let action;
if (existing) {
  const updated = await paddle(
    "PATCH",
    `/notification-settings/${encodeURIComponent(existing.id)}`,
    destinationBody
  );
  notification = updated.data;
  action = "mise à jour";
} else {
  const created = await paddle("POST", "/notification-settings", {
    type: "url",
    ...destinationBody
  });
  notification = created.data;
  action = "création";
}

if (notification?.type !== "url" || notification?.destination !== webhookUrl) {
  fail("La destination webhook renvoyée par Paddle ne correspond pas à PUBLIC_URL.");
}
const subscribed = (notification.subscribed_events ?? []).map((item) =>
  typeof item === "string" ? item : item?.name
);
const missingEvents = SUBSCRIBED_EVENTS.filter((name) => !subscribed.includes(name));
if (missingEvents.length > 0) {
  fail(`Événements webhook manquants : ${missingEvents.join(", ")}.`);
}

const secret = notification.endpoint_secret_key;
if (typeof secret !== "string" || !/^(?:pdl_)?ntfset_[A-Za-z0-9_]{8,200}$/.test(secret)) {
  fail("Secret de signature (endpoint_secret_key) absent ou invalide.");
}

writeFileSync(
  ENV_PATH,
  setEnvValues(envFile.text, { PADDLE_WEBHOOK_SECRET: secret }),
  "utf8"
);

console.log(
  `Destination webhook (${action}) : ${notification.id} (${subscribed.length} événements subscription.*)`
);
console.log(`URL webhook : ${notification.destination}`);
console.log(
  `Secret de signature ${secret.startsWith("pdl_ntfset_") ? "pdl_ntfset_" : "ntfset_"}… enregistré dans infra/docker/.env (PADDLE_WEBHOOK_SECRET, valeur non affichée).`
);
console.log("");
console.log("Étapes suivantes :");
console.log("- Recréer l'API pour recharger .env : cd infra/docker; docker compose up -d api");
console.log("- Tester un paiement sandbox (carte 4242 4242 4242 4242, date future, CVV quelconque).");
console.log(
  "- Après l'essai, arrêter le tunnel et remettre PUBLIC_URL sur l'origine locale dans infra/docker/.env."
);
