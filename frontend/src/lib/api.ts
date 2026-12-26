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

let unauthorizedHandler: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null) {
  unauthorizedHandler = fn;
}

export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return sessionStorage.getItem(TOKEN_KEY);
}

export function setAccessToken(token: string | null) {
  if (typeof window === "undefined") return;
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
}

export function mapApiRole(apiRole: string): UserRole {
  const r = apiRole.toLowerCase();
  if (r === "admin") return "admin";
  if (r === "outlab") return "outlab";
  return "client";
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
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

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
    cache: "no-store",
  });

  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith("/auth/")) {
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
  password: string
): Promise<ApiLoginResponse> {
  const data = await apiRequest<ApiLoginResponse>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ userCode, password }),
  });
  setAccessToken(data.accessToken);
  return data;
}

export async function apiSendOtp(userCode: string): Promise<{ message: string }> {
  return apiRequest<{ message: string }>("/auth/otp/send", {
    method: "POST",
    body: JSON.stringify({ userCode }),
  });
}

export async function apiVerifyOtp(
  userCode: string,
  otpCode: string
): Promise<ApiLoginResponse> {
  const data = await apiRequest<ApiLoginResponse>("/auth/otp/verify", {
    method: "POST",
    body: JSON.stringify({ userCode, otpCode }),
  });
  setAccessToken(data.accessToken);
  return data;
}
