/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_LEGAL_PUBLISHER_NAME?: string;
  readonly VITE_LEGAL_PUBLISHER_FORM?: string;
  readonly VITE_LEGAL_PUBLISHER_CAPITAL?: string;
  readonly VITE_LEGAL_PUBLISHER_ADDRESS?: string;
  readonly VITE_LEGAL_REGISTRATION?: string;
  readonly VITE_LEGAL_VAT?: string;
  readonly VITE_LEGAL_DIRECTOR?: string;
  readonly VITE_LEGAL_CONTACT_EMAIL?: string;
  readonly VITE_LEGAL_HOST_NAME?: string;
  readonly VITE_LEGAL_HOST_ADDRESS?: string;
  readonly VITE_LEGAL_HOST_PHONE?: string;
  readonly VITE_LEGAL_MEDIATOR?: string;
  readonly VITE_LEGAL_MEDIATOR_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
