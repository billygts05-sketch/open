export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 256 * 1024;

export class ExternalServiceError extends Error {
  readonly service: string;

  constructor(service: string) {
    super("Le service externe n'a pas répondu correctement.");
    this.name = "ExternalServiceError";
    this.service = service;
  }
}

async function readLimitedText(response: Response, service: string): Promise<string> {
  if (!response.body) {
    return "";
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      total += value.byteLength;

      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new ExternalServiceError(service);
      }

      text += decoder.decode(value, { stream: true });
    }

    text += decoder.decode();
    return text;
  } catch (error) {
    if (error instanceof ExternalServiceError) {
      throw error;
    }

    throw new ExternalServiceError(service);
  } finally {
    reader.releaseLock();
  }
}

/**
 * Appel HTTP sortant maîtrisé : délai maximal, redirections refusées,
 * réponse plafonnée, aucune donnée sensible journalisée.
 * `acceptedErrorStatuses` permet de traiter certains statuts d'erreur comme un succès
 * (ex. 404/400 d'un abonnement Paddle déjà annulé).
 */
export async function externalRequest(
  fetchImpl: FetchLike,
  service: string,
  url: string,
  init: RequestInit,
  acceptedErrorStatuses: readonly number[] = []
): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    let response: Response;

    try {
      response = await fetchImpl(url, { ...init, redirect: "error", signal: controller.signal });
    } catch {
      throw new ExternalServiceError(service);
    }

    const text = await readLimitedText(response, service);

    if (!response.ok && !acceptedErrorStatuses.includes(response.status)) {
      throw new ExternalServiceError(service);
    }

    return { status: response.status, text };
  } finally {
    clearTimeout(timer);
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseJsonObject(text: string, service: string): Record<string, unknown> {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ExternalServiceError(service);
  }

  if (!isRecord(parsed)) {
    throw new ExternalServiceError(service);
  }

  return parsed;
}
