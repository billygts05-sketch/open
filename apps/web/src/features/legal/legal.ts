/**
 * Informations légales publiques injectées au build via `VITE_LEGAL_*` (voir `.env.example`).
 * En développement, une valeur vide affiche « À compléter » ; en production, « Non communiqué ».
 */
const DEV_PLACEHOLDER = "À compléter";
const PROD_FALLBACK = "Non communiqué";
const PLACEHOLDER = import.meta.env.DEV ? DEV_PLACEHOLDER : PROD_FALLBACK;
const APPLICABLE_PLACEHOLDER = import.meta.env.DEV ? `${DEV_PLACEHOLDER} si applicable` : PROD_FALLBACK;

function readLegalValue(value: string | undefined, fallback = PLACEHOLDER): string {
  const trimmed = (value ?? "").trim();

  return trimmed.length > 0 ? trimmed : fallback;
}

const PUBLISHER_NAME = readLegalValue(import.meta.env.VITE_LEGAL_PUBLISHER_NAME);
const PUBLISHER_FORM = readLegalValue(import.meta.env.VITE_LEGAL_PUBLISHER_FORM);
const PUBLISHER_CAPITAL = readLegalValue(
  import.meta.env.VITE_LEGAL_PUBLISHER_CAPITAL,
  APPLICABLE_PLACEHOLDER
);
const PUBLISHER_ADDRESS = readLegalValue(import.meta.env.VITE_LEGAL_PUBLISHER_ADDRESS);
const REGISTRATION_NUMBER = readLegalValue(import.meta.env.VITE_LEGAL_REGISTRATION);
const VAT_NUMBER = readLegalValue(import.meta.env.VITE_LEGAL_VAT, APPLICABLE_PLACEHOLDER);
const PUBLICATION_DIRECTOR = readLegalValue(import.meta.env.VITE_LEGAL_DIRECTOR);
const CONTACT_EMAIL = readLegalValue(import.meta.env.VITE_LEGAL_CONTACT_EMAIL);
const HOST_NAME = readLegalValue(import.meta.env.VITE_LEGAL_HOST_NAME);
const HOST_ADDRESS = readLegalValue(import.meta.env.VITE_LEGAL_HOST_ADDRESS);
const HOST_PHONE = readLegalValue(import.meta.env.VITE_LEGAL_HOST_PHONE);
const MEDIATOR_NAME = readLegalValue(
  import.meta.env.VITE_LEGAL_MEDIATOR,
  APPLICABLE_PLACEHOLDER
);
const MEDIATOR_URL = readLegalValue(import.meta.env.VITE_LEGAL_MEDIATOR_URL);

function isPlaceholder(value: string): boolean {
  return (
    value === PLACEHOLDER ||
    value === APPLICABLE_PLACEHOLDER ||
    value === PROD_FALLBACK ||
    /^https?:\/\/a-completer/i.test(value)
  );
}

const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export const LEGAL_INFO = {
  publisherName: PUBLISHER_NAME,
  publisherForm: PUBLISHER_FORM,
  publisherCapital: PUBLISHER_CAPITAL,
  publisherAddress: PUBLISHER_ADDRESS,
  registrationNumber: REGISTRATION_NUMBER,
  vatNumber: VAT_NUMBER,
  publicationDirector: PUBLICATION_DIRECTOR,
  contactEmail: CONTACT_EMAIL,
  hostName: HOST_NAME,
  hostAddress: HOST_ADDRESS,
  hostPhone: HOST_PHONE,
  mediatorName: MEDIATOR_NAME,
  mediatorUrl: MEDIATOR_URL,
  contactMailto: !isPlaceholder(CONTACT_EMAIL) && EMAIL_PATTERN.test(CONTACT_EMAIL) ? CONTACT_EMAIL : null,
  mediatorHref: !isPlaceholder(MEDIATOR_URL) && /^https:\/\//.test(MEDIATOR_URL) ? MEDIATOR_URL : null
} as const;

export function isLegalPlaceholder(value: string): boolean {
  return isPlaceholder(value);
}

export const LEGAL_LAST_UPDATED = "Décembre 2026";
