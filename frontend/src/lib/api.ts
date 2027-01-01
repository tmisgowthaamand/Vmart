import { MfaChallenge, OtpLoginChallenge, UserRole } from "@/types/vmart";

// ---------------------------------------------------------------------------
// API base URL (FC-11)
// Production builds require an https:// NEXT_PUBLIC_API_URL. http://localhost
// (127.0.0.1, [::1]) is accepted only when NODE_ENV !== "production".
// ---------------------------------------------------------------------------
const DEV_DEFAULT_API_URL = "http://localhost:5114/api";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function resolveApiBaseUrl(raw: string | undefined, isProduction: boolean): string {
  const value = (raw || "").trim().replace(/\/+$/, "");
  if (!value) {
    if (isProduction) {
      throw new Error("NEXT_PUBLIC_API_URL must be set to the https:// API URL for production builds.");
    }
    return DEV_DEFAULT_API_URL;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("NEXT_PUBLIC_API_URL is not a valid absolute URL.");
  }
  if (url.protocol === "https:") return value;
  if (url.protocol === "http:" && !isProduction && LOCAL_HOSTS.has(url.hostname)) return value;
  throw new Error(
    "NEXT_PUBLIC_API_URL must use https:// (http://localhost is allowed only in development)."
  );
}

export const API_BASE_URL = resolveApiBaseUrl(
  process.env.NEXT_PUBLIC_API_URL,
  process.env.NODE_ENV === "production"
);

/** Origin of the API (scheme + host + port). Prefix relative URLs such as /api/reports/download or /api/settings/logo. */
export const API_ORIGIN = new URL(API_BASE_URL).origin;

// ---------------------------------------------------------------------------
// Token storage (FC-04)
// Access token: memory only (module variable), lost on reload by design.
// Refresh token: HttpOnly cookie `vmart_rt` (Path=/api/auth) set by the API on
// /auth/login (PasswordOrOtp mode), /auth/otp/verify and /auth/refresh. The browser never sees or stores it; auth
// calls that need it use credentials: "include". After a reload the session is
// restored with POST /auth/refresh {} when session meta exists.
// ---------------------------------------------------------------------------
const LEGACY_ACCESS_KEY = "vmart_access_token";
/** Older builds kept the refresh token here; it is removed on load and never written. */
const LEGACY_REFRESH_KEY = "vmart_refresh_token";
const SESSION_META_KEY = "vmart_session_meta";
const ACTIVE_TAB_KEY = "vmart_active_tab";
const LAST_ACTIVE_KEY = "vmart_last_active";
const REQUEST_TIMEOUT_MS = 30000;

export const GENERIC_AUTH_ERROR = "Invalid credentials or the request has expired. Please try again.";
export const RATE_LIMIT_ERROR = "Too many requests. Please wait a moment and try again.";
export const NETWORK_ERROR = "Could not reach the server. Check your connection and try again.";
export const SESSION_EXPIRED_ERROR = "Session expired. Please sign in again.";

let accessToken: string | null = null;

if (typeof window !== "undefined") {
  // Older builds kept the tokens in sessionStorage; never read them again.
  try {
    sessionStorage.removeItem(LEGACY_ACCESS_KEY);
    sessionStorage.removeItem(LEGACY_REFRESH_KEY);
  } catch {
    // storage unavailable
  }
}

export interface StoredSessionMeta {
  role: UserRole;
  id: string;
}

function readSession(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // storage unavailable or full
  }
}

export function getStoredSessionMeta(): StoredSessionMeta | null {
  const raw = readSession(SESSION_META_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredSessionMeta;
    if (parsed && (parsed.role === "admin" || parsed.role === "client" || parsed.role === "outlab")) {
      return { role: parsed.role, id: String(parsed.id || "") };
    }
    return null;
  } catch {
    return null;
  }
}

export function setStoredSessionMeta(meta: StoredSessionMeta | null) {
  writeSession(SESSION_META_KEY, meta ? JSON.stringify(meta) : null);
}

export function getStoredActiveTab(): string {
  return readSession(ACTIVE_TAB_KEY) || "";
}

export function setStoredActiveTab(tab: string) {
  writeSession(ACTIVE_TAB_KEY, tab || null);
}

export function getLastActiveAt(): number {
  const n = Number(readSession(LAST_ACTIVE_KEY) || "0");
  return Number.isFinite(n) ? n : 0;
}

export function touchLastActive() {
  writeSession(LAST_ACTIVE_KEY, String(Date.now()));
}

export function getAccessToken(): string | null {
  return accessToken;
}

/** True when this tab had a signed-in session (meta in sessionStorage); the refresh cookie may restore it. */
export function hasStoredSession(): boolean {
  return getStoredSessionMeta() !== null;
}

/** Stores the access token in memory. A refresh token in the body (Development only) is ignored: the cookie is used. */
export function setTokens(nextAccessToken: string) {
  accessToken = nextAccessToken;
}

/** Clears the in-memory token and all session keys (role meta, tab, last-active). */
export function clearSession() {
  accessToken = null;
  writeSession(LEGACY_REFRESH_KEY, null);
  writeSession(SESSION_META_KEY, null);
  writeSession(ACTIVE_TAB_KEY, null);
  writeSession(LAST_ACTIVE_KEY, null);
  writeSession(LEGACY_ACCESS_KEY, null);
}

/** @deprecated Use setTokens / clearSession. Kept for older call sites: null clears the whole session. */
export function setAccessToken(token: string | null) {
  if (token) accessToken = token;
  else clearSession();
}

export function isAccessTokenValid(bufferSeconds = 30): boolean {
  const token = accessToken;
  if (!token) return false;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const payload = JSON.parse(atob(padded)) as { exp?: number };
    if (typeof payload.exp !== "number") return false;
    return payload.exp * 1000 > Date.now() + bufferSeconds * 1000;
  } catch {
    return false;
  }
}

let unauthorizedHandler: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null) {
  unauthorizedHandler = fn;
}

// ---------------------------------------------------------------------------
// Errors (FC-14)
// ---------------------------------------------------------------------------
export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;
  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

function messageFromBody(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { message?: unknown; title?: unknown; errors?: unknown };
  if (typeof b.message === "string" && b.message.trim()) return b.message;
  if (b.errors && typeof b.errors === "object") {
    for (const v of Object.values(b.errors as Record<string, unknown>)) {
      if (Array.isArray(v) && typeof v[0] === "string") return v[0];
    }
  }
  if (typeof b.title === "string" && b.title.trim()) return b.title;
  return null;
}

async function readErrorBody(res: Response): Promise<unknown> {
  try {
    const text = await res.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  } catch {
    return null;
  }
}

function buildApiError(status: number, body: unknown, isAuthPath: boolean): ApiError {
  if (status === 401) {
    return new ApiError(isAuthPath ? GENERIC_AUTH_ERROR : SESSION_EXPIRED_ERROR, status, body);
  }
  if (status === 429) return new ApiError(RATE_LIMIT_ERROR, status, body);
  const serverMsg = messageFromBody(body);
  if (status === 503) {
    return new ApiError(serverMsg || "The service is temporarily unavailable. Please try again later.", status, body);
  }
  if (status === 403) return new ApiError(serverMsg || "You do not have access to this action.", status, body);
  if (status === 404) return new ApiError(serverMsg || "Not found.", status, body);
  // 409 is a business-rule conflict (already cancelled/delivered/paid, stale version):
  // show the server message exactly like a 400.
  if (status === 409) {
    return new ApiError(serverMsg || "This record was changed meanwhile. Reload and try again.", status, body);
  }
  if (status >= 500) return new ApiError("Something went wrong on the server. Please try again.", status, body);
  return new ApiError(serverMsg || `Request failed (${status}).`, status, body);
}

/** User-facing message for any thrown value. */
export function errorMessage(e: unknown, fallback = "Something went wrong. Please try again."): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof DOMException && e.name === "AbortError") return NETWORK_ERROR;
  if (e instanceof TypeError) return NETWORK_ERROR;
  if (e instanceof Error && e.message) return e.message;
  return fallback;
}

// ---------------------------------------------------------------------------
// Refresh (single flight)
// ---------------------------------------------------------------------------
export interface ApiLoginResponse {
  accessToken: string;
  /** null outside Development; never stored (the HttpOnly cookie is used). */
  refreshToken?: string | null;
  expiresAtUtc: string;
  user: {
    id: string;
    userCode: string;
    role: string;
    displayName: string;
    labId?: string | null;
    outlabId?: string | null;
  };
  /** Always false when tokens are issued (the MFA challenge shape has mfaRequired: true). */
  mfaRequired?: boolean;
}

let refreshPromise: Promise<ApiLoginResponse | null> | null = null;

async function timedFetch(input: string, init: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const outer = init.signal;
  if (outer) {
    if (outer.aborted) controller.abort();
    else outer.addEventListener("abort", () => controller.abort(), { once: true });
  }
  try {
    return await fetch(input, { ...init, cache: "no-store", signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** POST /auth/refresh {} with the HttpOnly cookie. No side effects; null on any failure. */
async function postCookieRefresh(): Promise<ApiLoginResponse | null> {
  try {
    const res = await timedFetch(`${API_BASE_URL}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      credentials: "include",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as ApiLoginResponse;
    return data?.accessToken ? data : null;
  } catch {
    return null;
  }
}

/**
 * Refreshes the access token from the vmart_rt cookie (single flight). The API
 * rotates the cookie on success. A refreshToken in the body (Development) is ignored.
 */
export async function apiRefreshSession(): Promise<ApiLoginResponse | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const data = await postCookieRefresh();
      if (!data) {
        accessToken = null;
        return null;
      }
      setTokens(data.accessToken);
      return data;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export function mapApiRole(apiRole: string): UserRole {
  const r = (apiRole || "").toLowerCase();
  if (r === "admin") return "admin";
  if (r === "outlab") return "outlab";
  return "client";
}

/** Role value the API expects on /auth/login and /auth/password/forgot. */
export function toApiRole(role?: UserRole): string | undefined {
  if (!role) return undefined;
  return role === "admin" ? "Admin" : role === "outlab" ? "Outlab" : "Lab";
}

// ---------------------------------------------------------------------------
// Core request helpers
// ---------------------------------------------------------------------------
export interface ApiFetchOptions extends RequestInit {
  /** Send the Bearer token (default true). */
  auth?: boolean;
  timeoutMs?: number;
}

/**
 * Authenticated fetch to `${API_BASE_URL}${path}`. Returns the Response when ok;
 * throws ApiError otherwise. On 401 (non-auth paths) it refreshes the token once
 * (single flight) and retries; if that fails it clears the session and calls the
 * unauthorized handler.
 */
export async function apiFetch(path: string, options: ApiFetchOptions = {}, isRetry = false): Promise<Response> {
  const { auth = true, timeoutMs, ...init } = options;
  const isAuthPath = path.startsWith("/auth/");
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
  if (init.body !== undefined && !(init.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const token = auth ? accessToken : null;
  if (token) headers["Authorization"] = `Bearer ${token}`;

  // Cookies only go to /auth/* calls that opt in (login, otp/request, otp/verify, refresh, logout, password change).
  const credentials: RequestCredentials = isAuthPath && init.credentials === "include" ? "include" : "omit";
  const res = await timedFetch(
    `${API_BASE_URL}${path}`,
    { ...init, headers, credentials },
    timeoutMs ?? REQUEST_TIMEOUT_MS
  );

  if (res.ok) return res;

  if (res.status === 401 && auth && !isAuthPath) {
    const hadSession = !!token || hasStoredSession();
    if (!isRetry && hadSession) {
      const refreshed = await apiRefreshSession();
      if (refreshed?.accessToken) return apiFetch(path, options, true);
    }
    if (hadSession) {
      clearSession();
      unauthorizedHandler?.();
    }
  }

  const body = await readErrorBody(res);
  throw buildApiError(res.status, body, isAuthPath);
}

async function parseJson<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export async function apiRequest<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const res = await apiFetch(path, options);
  return parseJson<T>(res);
}

/** Like apiRequest but also returns the response headers (X-Total-Count, X-VMart-Warning...). */
export async function apiRequestWithHeaders<T>(
  path: string,
  options: ApiFetchOptions = {}
): Promise<{ data: T; headers: Headers }> {
  const res = await apiFetch(path, options);
  const data = await parseJson<T>(res);
  return { data, headers: res.headers };
}

/** Builds "?a=1&b=2" from defined, non-empty values. */
export function toQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

// ---------------------------------------------------------------------------
// Auth endpoints (FC-01)
// ---------------------------------------------------------------------------

/** True when /auth/login returned tokens (PasswordOrOtp mode) instead of an MFA ticket. */
export function isLoginTokens(data: MfaChallenge | ApiLoginResponse): data is ApiLoginResponse {
  if (!data || data.mfaRequired === true) return false; // still needs the OTP step
  return typeof (data as ApiLoginResponse).accessToken === "string" && !!(data as ApiLoginResponse).accessToken;
}

/**
 * Password sign-in: user ID + password. PasswordOrOtp mode: returns the tokens (stored here; the API sets the
 * HttpOnly refresh cookie). PasswordAndOtp mode: returns an MFA ticket and the OTP is sent by SMS (no tokens).
 */
export async function apiLogin(
  userCode: string,
  password: string,
  role?: UserRole
): Promise<MfaChallenge | ApiLoginResponse> {
  const data = await apiRequest<MfaChallenge | ApiLoginResponse>("/auth/login", {
    method: "POST",
    auth: false,
    credentials: "include", // PasswordOrOtp: the API sets the HttpOnly refresh cookie
    body: JSON.stringify({ userCode, password, role: toApiRole(role) }),
  });
  if (isLoginTokens(data)) setTokens(data.accessToken);
  return data;
}

/** OTP sign-in (PasswordOrOtp mode): user ID only. Always returns a ticket (a decoy when the account is not valid). */
export function apiRequestLoginOtp(userCode: string, role?: UserRole): Promise<OtpLoginChallenge> {
  return apiRequest<OtpLoginChallenge>("/auth/otp/request", {
    method: "POST",
    auth: false,
    credentials: "include",
    body: JSON.stringify({ userCode, role: toApiRole(role) }),
  });
}

/** Step 2: ticket + OTP. Stores the tokens on success. */
export async function apiVerifyOtp(mfaTicket: string, otp: string): Promise<ApiLoginResponse> {
  const data = await apiRequest<ApiLoginResponse>("/auth/otp/verify", {
    method: "POST",
    auth: false,
    credentials: "include", // the API sets the HttpOnly refresh cookie
    body: JSON.stringify({ mfaTicket, otp }),
  });
  setTokens(data.accessToken);
  return data;
}

/** Resend the OTP for a login or reset ticket (server cooldown 30 s). */
export function apiResendOtp(mfaTicket: string): Promise<{ message: string }> {
  return apiRequest<{ message: string }>("/auth/otp/send", {
    method: "POST",
    auth: false,
    body: JSON.stringify({ mfaTicket }),
  });
}

export function apiForgotPassword(
  userCode: string,
  role?: UserRole
): Promise<{ message: string; resetTicket: string; expiresAtUtc: string }> {
  return apiRequest("/auth/password/forgot", {
    method: "POST",
    auth: false,
    body: JSON.stringify({ userCode, role: toApiRole(role) }),
  });
}

export function apiResetPassword(resetTicket: string, otp: string, newPassword: string): Promise<{ message: string }> {
  return apiRequest("/auth/password/reset", {
    method: "POST",
    auth: false,
    body: JSON.stringify({ resetTicket, otp, newPassword }),
  });
}

export function apiSetupPassword(token: string, newPassword: string): Promise<{ message: string }> {
  return apiRequest("/auth/password/setup", {
    method: "POST",
    auth: false,
    body: JSON.stringify({ token, newPassword }),
  });
}

/** Bearer. On success the server invalidates all tokens; the caller must clear the session. */
export function apiChangePassword(currentPassword: string, newPassword: string): Promise<{ message: string }> {
  return apiRequest("/auth/password/change", {
    method: "POST",
    credentials: "include", // the API deletes the refresh cookie
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

/**
 * Best-effort server logout (revokes refresh tokens, bumps token version, deletes
 * the refresh cookie). Reads the in-memory token synchronously, so the caller can
 * clear the session right after calling it. When the access token has expired
 * (e.g. idle sign-out) it gets a fresh one from the cookie first, without storing it.
 */
export async function apiLogout(): Promise<void> {
  const current = isAccessTokenValid(5) ? accessToken : null;
  const hadSession = !!accessToken || hasStoredSession();
  if (!current && !hadSession) return;
  try {
    const token = current || (await postCookieRefresh())?.accessToken;
    if (!token) return;
    await timedFetch(`${API_BASE_URL}/auth/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      credentials: "include",
    });
  } catch {
    // Local sign-out proceeds even if the server call fails.
  }
}

// ---------------------------------------------------------------------------
// Password policy hint (server is the authority)
// ---------------------------------------------------------------------------
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_POLICY_HINT =
  "At least 12 characters, not your user ID, not a common password, with at least 4 different characters.";

/** Quick client-side check; returns an error message or null. The API applies the full policy. */
export function checkPasswordLocally(password: string, userCode?: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  if (new TextEncoder().encode(password).length > 72) return "Password is too long.";
  if (new Set(password).size < 4) return "Use at least 4 different characters.";
  if (userCode && password.trim().toUpperCase() === userCode.trim().toUpperCase()) {
    return "Password must not be the same as your user ID.";
  }
  return null;
}
