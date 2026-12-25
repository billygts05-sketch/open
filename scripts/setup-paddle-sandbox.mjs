// Crée (ou vérifie) le catalogue sandbox BugClear dans Paddle Billing.
// - Lit la clé API sandbox dans l'environnement ou dans infra/docker/.env.
// - Refuse toute clé live : ce script n'écrit que dans le sandbox.
// - Idempotent : réutilise le produit et les prix existants s'ils correspondent.
// - N'affiche jamais la clé API.
//
// Utilisation : node scripts/setup-paddle-sandbox.mjs

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENV_PATH = resolve(ROOT, "infra/docker/.env");
const API_BASE = "https://sandbox-api.paddle.com";

const PRODUCT_NAME = "BugClear";
const PRODUCT_DESCRIPTION = "Rapports de bugs clairs, reproductibles et prêts à partager.";
const PRODUCT_TAX_CATEGORY = "saas";
const PRICES = [
  {
    plan: "pro",
    envKey: "PADDLE_PRICE_PRO",
    name: "Pro",
    description: "BugClear Pro - abonnement mensuel par compte (9 EUR HT)",
    amount: "900",
    currency: "EUR"
  },
  {
    plan: "team",
    envKey: "PADDLE_PRICE_TEAM",
    name: "Team",
    description: "BugClear Team - abonnement mensuel par compte (29 EUR HT)",
    amount: "2900",
    currency: "EUR"
  }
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
    const issues =
      Array.isArray(error?.errors) && error.errors.length > 0
        ? ` (${error.errors.map((item) => item.field ?? item.code ?? "erreur").join(", ")})`
        : "";
    throw new Error(`Paddle ${method} ${path} : ${response.status} ${code} - ${detail}${issues}`);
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
if (process.env.PADDLE_API_KEY && envFile.values.get("PADDLE_ENVIRONMENT") === "live") {
  fail("PADDLE_ENVIRONMENT=live dans infra/docker/.env. Aucune modification effectuée.");
}

function normalizeName(value) {
  return String(value ?? "").trim().toLocaleLowerCase("fr");
}

async function listActiveProducts() {
  const products = [];
  let after;
  for (;;) {
    const query = new URLSearchParams({ status: "active", include: "prices", per_page: "200" });
    if (after) query.set("after", after);
    const payload = await paddle("GET", `/products?${query.toString()}`);
    const page = Array.isArray(payload.data) ? payload.data : [];
    products.push(...page);
    const pagination = payload.meta?.pagination;
    if (!pagination?.has_more || !pagination?.next || page.length === 0) break;
    after = page[page.length - 1].id;
  }
  return products;
}

function findMatchingPrice(prices, spec) {
  return (prices ?? []).find(
    (price) =>
      price.status === "active" &&
      normalizeName(price.name) === normalizeName(spec.name)
  );
}

function assertPriceMatches(price, spec) {
  const amount = price.unit_price?.amount;
  const currency = price.unit_price?.currency_code;
  const interval = price.billing_cycle?.interval;
  const frequency = price.billing_cycle?.frequency;
  const minQuantity = price.quantity?.minimum;
  const maxQuantity = price.quantity?.maximum;
  const problems = [];
  if (amount !== spec.amount || currency !== spec.currency) {
    problems.push(`prix ${amount} ${currency} au lieu de ${spec.amount} ${spec.currency}`);
  }
  if (interval !== "month" || frequency !== 1) {
    problems.push(`cycle ${interval} x${frequency} au lieu de month x1`);
  }
  if (minQuantity !== 1 || maxQuantity !== 1) {
    problems.push(`quantité ${minQuantity}-${maxQuantity} au lieu de 1-1`);
  }
  if (price.tax_mode !== "external") {
    problems.push(`tax_mode ${price.tax_mode} au lieu de external (prix HT)`);
  }
  if (problems.length > 0) {
    throw new Error(
      `Le prix sandbox existant « ${spec.name} » (${price.id}) ne correspond pas : ${problems.join(", ")}. Aucune modification effectuée.`
    );
  }
}

let product = (await listActiveProducts()).find(
  (item) => normalizeName(item.name) === normalizeName(PRODUCT_NAME)
);
let createdProduct = false;

if (!product) {
  const payload = await paddle("POST", "/products", {
    name: PRODUCT_NAME,
    tax_category: PRODUCT_TAX_CATEGORY,
    description: PRODUCT_DESCRIPTION
  });
  product = payload.data;
  product.prices = [];
  createdProduct = true;
  console.log(`Produit créé : ${product.id} (${PRODUCT_NAME}, tax_category=${PRODUCT_TAX_CATEGORY})`);
} else {
  if (product.tax_category !== PRODUCT_TAX_CATEGORY) {
    throw new Error(
      `Le produit existant « ${PRODUCT_NAME} » (${product.id}) a la catégorie ${product.tax_category} au lieu de ${PRODUCT_TAX_CATEGORY}. Aucune modification effectuée.`
    );
  }
  console.log(`Produit existant réutilisé : ${product.id} (${PRODUCT_NAME})`);
}

const priceIds = {};
const envUpdates = { PADDLE_ENVIRONMENT: "sandbox" };

for (const spec of PRICES) {
  let price = findMatchingPrice(product.prices, spec);
  if (price) {
    assertPriceMatches(price, spec);
    console.log(`Prix existant réutilisé : ${spec.name} = ${price.id}`);
  } else {
    const payload = await paddle("POST", "/prices", {
      product_id: product.id,
      name: spec.name,
      description: spec.description,
      unit_price: { amount: spec.amount, currency_code: spec.currency },
      billing_cycle: { interval: "month", frequency: 1 },
      quantity: { minimum: 1, maximum: 1 },
      tax_mode: "external"
    });
    price = payload.data;
    console.log(`Prix créé : ${spec.name} = ${price.id} (${spec.amount} ${spec.currency} / mois)`);
  }
  assertPriceMatches(price, spec);
  priceIds[spec.plan] = price.id;
  envUpdates[spec.envKey] = price.id;
}

const verifyPayload = await paddle(
  "GET",
  `/products/${encodeURIComponent(product.id)}?include=prices`
);
const verifiedProduct = verifyPayload.data;
const activePrices = (verifiedProduct.prices ?? []).filter((price) => price.status === "active");
for (const spec of PRICES) {
  const price = activePrices.find((item) => item.id === priceIds[spec.plan]);
  if (!price) {
    throw new Error(`Vérification impossible : le prix ${priceIds[spec.plan]} est introuvable ou inactif.`);
  }
  assertPriceMatches(price, spec);
}

if (!envFile.values.has("PADDLE_API_KEY") && process.env.PADDLE_API_KEY) {
  console.log(
    "Information : la clé PADDLE_API_KEY n'est pas enregistrée dans infra/docker/.env (utilisée via l'environnement)."
  );
}

const nextEnvText = setEnvValues(envFile.text, envUpdates);
writeFileSync(ENV_PATH, nextEnvText, "utf8");

console.log("");
console.log("Catalogue sandbox vérifié :");
console.log(`- Produit : ${verifiedProduct.id} (${verifiedProduct.name}, ${verifiedProduct.tax_category})`);
for (const spec of PRICES) {
  console.log(`- ${spec.name} : ${priceIds[spec.plan]} (${spec.amount} ${spec.currency} / mois, quantité 1-1)`);
}
console.log("");
console.log("infra/docker/.env mis à jour avec PADDLE_ENVIRONMENT, PADDLE_PRICE_PRO et PADDLE_PRICE_TEAM.");
console.log("Étape suivante : créer le jeton client sandbox (test_...) puis le renseigner dans PADDLE_CLIENT_TOKEN.");
