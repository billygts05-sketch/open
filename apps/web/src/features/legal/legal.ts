/**
 * Informations légales de l'éditeur et de l'hébergeur.
 * Toutes les variables `VITE_LEGAL_*` sont intégrées au build et donc publiques :
 * n'y placer que des informations destinées à figurer sur les pages légales.
 * Une valeur absente reste un emplacement explicite « À compléter ».
 */
function readLegalValue(value: string | undefined, fallback = "À compléter"): string {
  const trimmed = (value ?? "").trim();

  return trimmed.length > 0 ? trimmed : fallback;
}

const PUBLISHER_NAME = readLegalValue(import.meta.env.VITE_LEGAL_PUBLISHER_NAME);
const PUBLISHER_FORM = readLegalValue(import.meta.env.VITE_LEGAL_PUBLISHER_FORM);
const PUBLISHER_CAPITAL = readLegalValue(
  import.meta.env.VITE_LEGAL_PUBLISHER_CAPITAL,
  "À compléter si applicable"
);
const PUBLISHER_ADDRESS = readLegalValue(import.meta.env.VITE_LEGAL_PUBLISHER_ADDRESS);
const REGISTRATION_NUMBER = readLegalValue(import.meta.env.VITE_LEGAL_REGISTRATION);
const VAT_NUMBER = readLegalValue(import.meta.env.VITE_LEGAL_VAT, "À compléter si applicable");
const PUBLICATION_DIRECTOR = readLegalValue(import.meta.env.VITE_LEGAL_DIRECTOR);
const CONTACT_EMAIL = readLegalValue(import.meta.env.VITE_LEGAL_CONTACT_EMAIL);
const HOST_NAME = readLegalValue(import.meta.env.VITE_LEGAL_HOST_NAME);
const HOST_ADDRESS = readLegalValue(import.meta.env.VITE_LEGAL_HOST_ADDRESS);
const HOST_PHONE = readLegalValue(import.meta.env.VITE_LEGAL_HOST_PHONE);
const MEDIATOR_NAME = readLegalValue(
  import.meta.env.VITE_LEGAL_MEDIATOR,
  "À compléter si applicable"
);
const MEDIATOR_URL = readLegalValue(import.meta.env.VITE_LEGAL_MEDIATOR_URL);

function isPlaceholder(value: string): boolean {
  return value === "À compléter" || value.startsWith("À compléter ") || /^https?:\/\/a-completer/i.test(value);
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
  /** Email de contact utilisable dans un lien mailto (null si non configuré). */
  contactMailto: !isPlaceholder(CONTACT_EMAIL) && EMAIL_PATTERN.test(CONTACT_EMAIL) ? CONTACT_EMAIL : null,
  /** URL de médiation utilisable dans un lien (null si non configurée). */
  mediatorHref: !isPlaceholder(MEDIATOR_URL) && /^https:\/\//.test(MEDIATOR_URL) ? MEDIATOR_URL : null
} as const;

export function isLegalPlaceholder(value: string): boolean {
  return isPlaceholder(value);
}

export const LEGAL_LAST_UPDATED = "Décembre 2026";
