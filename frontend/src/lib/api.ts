import { UserRole } from "@/types/vmart";

function normalizeApiBaseUrl(raw?: string): string {
  const cleaned = (raw || "http://localhost:5114/api")
    .trim()
    .replace(/^(https?:\/\/)+/i, (m) => (m.toLowerCase().startsWith("https") ? "https://" : "http://"))
    .replace(/\/+$/, "");
  return cleaned;
}

export const API_BASE_URL = normalizeApiBaseUrl(process.env.NEXT_PUBLIC_API_URL);

const TOKEN_KEY = "vmart_access_token";
const REFRESH_KEY = "vmart_refresh_token";
const SESSION_META_KEY = "vmart_session_meta";
const ACTIVE_TAB_KEY = "vmart_active_tab";
const LAST_ACTIVE_KEY = "vmart_last_active";
const REQUEST_TIMEOUT_MS = 30000;

export interface StoredSessionMeta {
  role: UserRole;
  id: string;
}

export function getStoredSessionMeta(): StoredSessionMeta | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(SESSION_META_KEY);
    if (!raw) return null;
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
  if (typeof window === "undefined") return;
  if (meta) sessionStorage.setItem(SESSION_META_KEY, JSON.stringify(meta));
  else sessionStorage.removeItem(SESSION_META_KEY);
}

export function getStoredActiveTab(): string {
  if (typeof window === "undefined") return "";
  return sessionStorage.getItem(ACTIVE_TAB_KEY) || "";
}

export function setStoredActiveTab(tab: string) {
  if (typeof window === "undefined") return;
  if (tab) sessionStorage.setItem(ACTIVE_TAB_KEY, tab);
  else sessionStorage.removeItem(ACTIVE_TAB_KEY);
}

export function getLastActiveAt(): number {
  if (typeof window === "undefined") return 0;
  const n = Number(sessionStorage.getItem(LAST_ACTIVE_KEY) || "0");
  return Number.isFinite(n) ? n : 0;
}

export function touchLastActive() {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()));
}

export function isAccessTokenValid(bufferSeconds = 30): boolean {
  const token = getAccessToken();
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

export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return sessionStorage.getItem(TOKEN_KEY);
}

export function getRefreshToken(): string | null {
  if (typeof window === "undefined") return null;
  return sessionStorage.getItem(REFRESH_KEY);
}

export function setAccessToken(token: string | null) {
  if (typeof window === "undefined") return;
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(REFRESH_KEY);
    sessionStorage.removeItem(SESSION_META_KEY);
    sessionStorage.removeItem(ACTIVE_TAB_KEY);
    sessionStorage.removeItem(LAST_ACTIVE_KEY);
  }
}

export function setTokens(accessToken: string, refreshToken?: string | null) {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(TOKEN_KEY, accessToken);
  if (refreshToken) sessionStorage.setItem(REFRESH_KEY, refreshToken);
}

let refreshPromise: Promise<ApiLoginResponse | null> | null = null;

export async function apiRefreshSession(): Promise<ApiLoginResponse | null> {
  const rt = getRefreshToken();
  if (!rt) return null;
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: rt }),
        cache: "no-store",
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const data = (await res.json()) as ApiLoginResponse;
      if (!data?.accessToken) return null;
      setTokens(data.accessToken, data.refreshToken);
      return data;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function refreshAccessToken(): Promise<string | null> {
  const data = await apiRefreshSession();
  return data?.accessToken ?? null;
}

export function mapApiRole(apiRole: string): UserRole {
  const r = apiRole.toLowerCase();
  if (r === "admin") return "admin";
  if (r === "outlab") return "outlab";
  return "client";
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  isRetry = false
): Promise<T> {
  const token = getAccessToken();
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };

  if (!(options.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers,
      cache: "no-store",
      signal: options.signal ?? controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith("/auth/")) {
      if (!isRetry && getRefreshToken()) {
        const nextToken = await refreshAccessToken();
        if (nextToken) {
          return apiRequest<T>(path, options, true);
        }
      }
      setAccessToken(null);
      unauthorizedHandler?.();
    }
    let msg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.message) msg = data.message;
      else if (data?.title) msg = data.title;
    } catch {
      // ignore non-json error body
    }
    throw new Error(msg);
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export interface ApiLoginResponse {
  accessToken: string;
  refreshToken: string;
  expiresAtUtc: string;
  user: {
    id: string;
    userCode: string;
    role: string;
    displayName: string;
    labId?: string | null;
    outlabId?: string | null;
  };
}

export async function apiLogin(
  userCode: string,
  password: string,
  role?: UserRole
): Promise<ApiLoginResponse> {
  const data = await apiRequest<ApiLoginResponse>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ userCode, password, role }),
  });
  setTokens(data.accessToken, data.refreshToken);
  return data;
}

export async function apiSendOtp(
  userCode: string,
  role?: UserRole
): Promise<{ message: string }> {
  return apiRequest<{ message: string }>("/auth/otp/send", {
    method: "POST",
    body: JSON.stringify({ userCode, role }),
  });
}

export async function apiVerifyOtp(
  userCode: string,
  otpCode: string,
  role?: UserRole
): Promise<ApiLoginResponse> {
  const data = await apiRequest<ApiLoginResponse>("/auth/otp/verify", {
    method: "POST",
    body: JSON.stringify({ userCode, otpCode, role }),
  });
  setTokens(data.accessToken, data.refreshToken);
  return data;
}
