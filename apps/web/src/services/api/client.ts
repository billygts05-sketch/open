// Par défaut, l'application appelle l'API sur la même origine (/api, proxy en dev
// et reverse proxy en production) afin que le cookie de session SameSite=Strict soit envoyé.
const API_BASE_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");

const CSRF_COOKIE_NAME = "bugclear_csrf";
const CSRF_HEADER_NAME = "X-CSRF-Token";
const DEFAULT_TIMEOUT_MS = 10_000;

export type Severity = "Bloquante" | "Majeure" | "Mineure" | "Cosmétique";

export interface AccountUser {
  id: string;
  email: string;
  createdAt?: string;
  hasPassword?: boolean;
}

export interface AuthResponse {
  user: AccountUser;
}

export interface ReportInput {
  title: string;
  severity: Severity;
  environment: string;
  version: string;
  steps: string;
  expected: string;
  actual: string;
  evidence: string;
  impact: string;
  projectId?: string | null;
}

export interface SavedReport extends ReportInput {
  id: string;
  userId: string;
  projectId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  teamId: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export type TeamRole = "admin" | "membre";

export interface Team {
  id: string;
  name: string;
  createdAt: string;
}

export interface TeamSummary extends Team {
  role: TeamRole;
}

export interface TeamMember {
  userId: string;
  email: string;
  role: TeamRole;
}

export interface TeamDetail {
  id: string;
  name: string;
  createdAt: string;
  role: TeamRole;
  members: TeamMember[];
}

export type IntegrationProvider = "github" | "jira" | "linear" | "slack";

export interface IntegrationSummary {
  provider: IntegrationProvider;
  configured: boolean;
  config: Record<string, unknown> | null;
  updatedAt: string | null;
}

export interface IntegrationsResponse {
  enabled: boolean;
  integrations: IntegrationSummary[];
}

export interface ExportResult {
  provider: IntegrationProvider;
  summary: string;
  url?: string;
  externalId?: string;
}

export type Plan = "free" | "pro" | "team";

export interface BillingStatus {
  billingEnabled: boolean;
  plan: Plan;
  teamPlanAvailable: boolean;
  portalAvailable: boolean;
  subscription: {
    status: string | null;
    currentPeriodEnd: string | null;
  } | null;
}

export interface PlanLimits {
  reports: number | null;
  teams: number | null;
  teamMembers: number | null;
}

export interface PlanCatalogEntry {
  id: Plan;
  name: string;
  priceCents: number;
  limits: PlanLimits;
  purchasable: boolean;
}

export interface BillingCatalog {
  billingEnabled: boolean;
  teamPlanAvailable: boolean;
  /** Jeton client Paddle.js (public par conception : test_… ou live_…). */
  clientToken: string | null;
  plans: PlanCatalogEntry[];
}

export interface AuthOptions {
  passwordResetEnabled: boolean;
  googleEnabled: boolean;
}

export interface ReportListResponse {
  reports: SavedReport[];
  total: number;
  limit: number;
  offset: number;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function readCsrfToken(): string | null {
  try {
    for (const entry of document.cookie.split(";")) {
      const separator = entry.indexOf("=");

      if (separator > 0 && entry.slice(0, separator).trim() === CSRF_COOKIE_NAME) {
        const value = decodeURIComponent(entry.slice(separator + 1).trim());
        return value.length > 0 && value.length <= 128 ? value : null;
      }
    }
  } catch {
  }

  return null;
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  auth?: boolean;
}

function extractApiError(payload: unknown, status: number): ApiError {
  if (typeof payload === "object" && payload !== null && "error" in payload) {
    const nested = (payload as { error?: unknown }).error;

    if (typeof nested === "object" && nested !== null) {
      const candidate = nested as { code?: unknown; message?: unknown };
      const message =
        typeof candidate.message === "string" && candidate.message.length > 0
          ? candidate.message.slice(0, 300)
          : "L'action n'a pas abouti. Réessayez.";
      const code =
        typeof candidate.code === "string" && candidate.code.length > 0
          ? candidate.code.slice(0, 60)
          : "REQUEST_FAILED";

      return new ApiError(message, code, status);
    }
  }

  return new ApiError("L'action n'a pas abouti. Réessayez.", "REQUEST_FAILED", status);
}

async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = { Accept: "application/json" };

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (options.auth && UNSAFE_METHODS.has(method)) {
    const csrfToken = readCsrfToken();

    if (csrfToken) {
      headers[CSRF_HEADER_NAME] = csrfToken;
    }
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

  try {
    let response: Response;

    try {
      response = await fetch(`${API_BASE_URL}${path}`, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        credentials: "include",
        cache: "no-store",
        signal: controller.signal
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new ApiError("BugClear met trop de temps à répondre.", "TIMEOUT", 0);
      }

      throw new ApiError(
        "Impossible de joindre BugClear. Vérifiez votre connexion.",
        "NETWORK_ERROR",
        0
      );
    }

    if (response.status === 204) {
      return undefined as T;
    }

    let payload: unknown = null;

    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      throw extractApiError(payload, response.status);
    }

    return payload as T;
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function registerAccount(email: string, password: string): Promise<AuthResponse> {
  return apiRequest<AuthResponse>("/api/v1/auth/register", {
    method: "POST",
    body: { email, password }
  });
}

export async function loginAccount(email: string, password: string): Promise<AuthResponse> {
  return apiRequest<AuthResponse>("/api/v1/auth/login", {
    method: "POST",
    body: { email, password }
  });
}

export async function logoutAccount(): Promise<void> {
  await apiRequest<void>("/api/v1/auth/logout", {
    method: "POST",
    auth: true
  });
}

export async function fetchCurrentUser(): Promise<{ user: AccountUser }> {
  return apiRequest<{ user: AccountUser }>("/api/v1/auth/me", { auth: true });
}

export async function getAuthOptions(): Promise<AuthOptions> {
  return apiRequest<AuthOptions>("/api/v1/auth/options");
}

export function googleAuthUrl(): string {
  // Toujours l'origine de l'interface : le cookie d'état et le retour Google sont sur cette origine.
  return "/api/v1/auth/google/start";
}

export async function forgotPassword(email: string): Promise<{ message: string }> {
  return apiRequest<{ message: string }>("/api/v1/auth/forgot-password", {
    method: "POST",
    body: { email }
  });
}

export async function resetPassword(
  token: string,
  password: string
): Promise<{ message: string }> {
  return apiRequest<{ message: string }>("/api/v1/auth/reset-password", {
    method: "POST",
    body: { token, password }
  });
}

export async function exportAccountData(): Promise<unknown> {
  return apiRequest<unknown>("/api/v1/auth/account/export", { auth: true });
}

export async function deleteAccount(input: {
  password?: string;
  confirmation?: string;
}): Promise<void> {
  await apiRequest<void>("/api/v1/auth/account", {
    method: "DELETE",
    body: input,
    auth: true
  });
}

export async function createReport(input: ReportInput): Promise<{ report: SavedReport }> {
  return apiRequest<{ report: SavedReport }>("/api/v1/reports", {
    method: "POST",
    body: { ...input, projectId: input.projectId ?? null },
    auth: true
  });
}

export async function listReports(projectId?: string): Promise<ReportListResponse> {
  const projectQuery = projectId ? `&projectId=${encodeURIComponent(projectId)}` : "";
  return apiRequest<ReportListResponse>(`/api/v1/reports?limit=50&offset=0${projectQuery}`, {
    auth: true
  });
}

export async function deleteReport(id: string): Promise<void> {
  await apiRequest<void>(`/api/v1/reports/${encodeURIComponent(id)}`, {
    method: "DELETE",
    auth: true
  });
}

export async function listTeams(): Promise<{ teams: TeamSummary[] }> {
  return apiRequest<{ teams: TeamSummary[] }>("/api/v1/teams", { auth: true });
}

export async function createTeam(name: string): Promise<{ team: Team }> {
  return apiRequest<{ team: Team }>("/api/v1/teams", {
    method: "POST",
    body: { name },
    auth: true
  });
}

export async function getTeamDetail(id: string): Promise<{ team: TeamDetail }> {
  return apiRequest<{ team: TeamDetail }>(`/api/v1/teams/${encodeURIComponent(id)}`, {
    auth: true
  });
}

export async function addTeamMember(teamId: string, email: string): Promise<{ member: TeamMember }> {
  return apiRequest<{ member: TeamMember }>(
    `/api/v1/teams/${encodeURIComponent(teamId)}/members`,
    {
      method: "POST",
      body: { email },
      auth: true
    }
  );
}

export async function updateTeamMemberRole(
  teamId: string,
  userId: string,
  role: TeamRole
): Promise<{ member: TeamMember }> {
  return apiRequest<{ member: TeamMember }>(
    `/api/v1/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`,
    {
      method: "PATCH",
      body: { role },
      auth: true
    }
  );
}

export async function removeTeamMember(teamId: string, userId: string): Promise<void> {
  await apiRequest<void>(
    `/api/v1/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`,
    {
      method: "DELETE",
      auth: true
    }
  );
}

export async function listProjects(teamId?: string): Promise<{ projects: Project[] }> {
  const query = teamId ? `?teamId=${encodeURIComponent(teamId)}` : "";
  return apiRequest<{ projects: Project[] }>(`/api/v1/projects${query}`, { auth: true });
}

export async function createProject(input: {
  teamId: string;
  name: string;
  description?: string;
}): Promise<{ project: Project }> {
  return apiRequest<{ project: Project }>("/api/v1/projects", {
    method: "POST",
    body: input,
    auth: true
  });
}

export async function listIntegrations(): Promise<IntegrationsResponse> {
  return apiRequest<IntegrationsResponse>("/api/v1/integrations", { auth: true });
}

export async function saveIntegration(
  provider: IntegrationProvider,
  input: Record<string, string>
): Promise<{ integration: IntegrationSummary }> {
  return apiRequest<{ integration: IntegrationSummary }>(
    `/api/v1/integrations/${encodeURIComponent(provider)}`,
    {
      method: "PUT",
      body: input,
      auth: true
    }
  );
}

export async function deleteIntegration(provider: IntegrationProvider): Promise<void> {
  await apiRequest<void>(`/api/v1/integrations/${encodeURIComponent(provider)}`, {
    method: "DELETE",
    auth: true
  });
}

export async function exportReport(
  reportId: string,
  provider: IntegrationProvider
): Promise<{ export: ExportResult }> {
  return apiRequest<{ export: ExportResult }>(
    `/api/v1/reports/${encodeURIComponent(reportId)}/export/${encodeURIComponent(provider)}`,
    {
      method: "POST",
      auth: true
    }
  );
}

export async function getBillingStatus(): Promise<BillingStatus> {
  return apiRequest<BillingStatus>("/api/v1/billing/me", { auth: true });
}

export async function getBillingPlans(): Promise<BillingCatalog> {
  return apiRequest<BillingCatalog>("/api/v1/billing/plans");
}

export async function createCheckoutSession(plan: "pro" | "team" = "pro"): Promise<{ url: string }> {
  return apiRequest<{ url: string }>("/api/v1/billing/checkout", {
    method: "POST",
    body: { plan },
    auth: true
  });
}

export async function createPortalSession(): Promise<{ url: string }> {
  return apiRequest<{ url: string }>("/api/v1/billing/portal", {
    method: "POST",
    auth: true
  });
}
