"use client";

// File helpers: authenticated downloads, single-use report links, authed image
// object URLs and multipart uploads. Nothing here builds documents in the
// browser (FC-02, FC-03): every file comes from the API.

import { useEffect, useState } from "react";
import { API_ORIGIN, ApiError, apiFetch, apiRequest, errorMessage, NETWORK_ERROR } from "./api";
import { PortalRole, ReportLink, UserRole } from "@/types/vmart";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_LOGO_BYTES = 1024 * 1024;

export function portalRoleOf(role: UserRole): PortalRole {
  return role === "admin" ? "admin" : role === "outlab" ? "outlab" : "lab";
}

// ---------------------------------------------------------------------------
// Notice handler: lets legacy fire-and-forget wrappers surface errors as toasts.
// The store registers showToast here.
// ---------------------------------------------------------------------------
let noticeHandler: ((msg: string) => void) | null = null;
export function setFileNoticeHandler(fn: ((msg: string) => void) | null) {
  noticeHandler = fn;
}
export function notifyFileError(e: unknown) {
  noticeHandler?.(errorMessage(e, "Download failed."));
}

// ---------------------------------------------------------------------------
// Saving blobs
// ---------------------------------------------------------------------------
function sanitizeFilename(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").replace(/^\.+/, "").trim();
  return cleaned.slice(0, 150) || "download";
}

/** Reads the filename from a Content-Disposition header (RFC 5987 filename* first). */
export function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)?''([^;]+)/i.exec(header);
  if (star) {
    try {
      return sanitizeFilename(decodeURIComponent(star[1].trim().replace(/^"|"$/g, "")));
    } catch {
      // fall through to plain filename
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  return plain ? sanitizeFilename(plain[1].trim()) : null;
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = sanitizeFilename(filename);
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * GET an API path with the Bearer token (refresh on 401 included), read the
 * Content-Disposition filename and save the file. Throws ApiError on failure.
 */
export async function downloadAuthed(path: string, fallbackName: string): Promise<void> {
  const res = await apiFetch(path, { method: "GET", timeoutMs: 120000 });
  const blob = await res.blob();
  saveBlob(blob, filenameFromDisposition(res.headers.get("Content-Disposition")) || fallbackName);
}

/**
 * Report download (FC-02): asks the role's report-link endpoint for a signed,
 * single-use link (~5 min), then fetches API_ORIGIN + url WITHOUT the Bearer
 * header and saves it. mode "open" tries a new tab first (may be blocked by the
 * browser after the await; then it saves instead). 404 = no report file (show
 * the result summary instead).
 */
export async function openReportLink(
  role: PortalRole,
  sampleId: string,
  mode: "save" | "open" = "save"
): Promise<void> {
  const link = await apiRequest<ReportLink>(`/${role}/samples/${encodeURIComponent(sampleId)}/report-link`);
  if (!link?.url || !link.url.startsWith("/api/")) {
    throw new ApiError("The report link is not valid. Please try again.", 0);
  }
  let res: Response;
  try {
    res = await fetch(`${API_ORIGIN}${link.url}`, { method: "GET", cache: "no-store", credentials: "omit" });
  } catch {
    throw new ApiError(NETWORK_ERROR, 0);
  }
  if (!res.ok) {
    throw new ApiError(
      res.status === 401
        ? "The report link has expired or was already used. Please try again."
        : res.status === 404
        ? "The report file was not found."
        : `Report download failed (${res.status}).`,
      res.status
    );
  }
  const blob = await res.blob();
  const name = filenameFromDisposition(res.headers.get("Content-Disposition")) || `${sampleId}-report`;
  if (mode === "open") {
    const url = URL.createObjectURL(blob);
    const win = window.open(url, "_blank", "noopener");
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    if (win) return;
  }
  saveBlob(blob, name);
}

/** POST (or PUT) multipart form data to an API path. Throws ApiError on failure. */
export function uploadMultipart<T>(path: string, form: FormData, method: "POST" | "PUT" = "POST"): Promise<T> {
  return apiRequest<T>(path, { method, body: form, timeoutMs: 120000 });
}

// ---------------------------------------------------------------------------
// Authed images (material photos). Ref-counted object URL cache.
// Paths: /admin/materials/{id}/photos/{photoId} or /lab/materials/{id}/photos/{photoId}
// ---------------------------------------------------------------------------
interface ImageEntry {
  promise: Promise<string>;
  url?: string;
  refs: number;
}
const imageCache = new Map<string, ImageEntry>();

/** Fetches an authed image once and returns an object URL. Call releaseAuthedImage(path) when done. */
export function authedImageUrl(path: string): Promise<string> {
  const existing = imageCache.get(path);
  if (existing) {
    existing.refs += 1;
    return existing.promise;
  }
  const entry: ImageEntry = { refs: 1, promise: Promise.resolve("") };
  entry.promise = (async () => {
    const res = await apiFetch(path, { method: "GET" });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    entry.url = url;
    return url;
  })();
  entry.promise.catch(() => {
    imageCache.delete(path);
  });
  imageCache.set(path, entry);
  return entry.promise;
}

export function releaseAuthedImage(path: string) {
  const entry = imageCache.get(path);
  if (!entry) return;
  entry.refs -= 1;
  if (entry.refs > 0) return;
  imageCache.delete(path);
  if (entry.url) URL.revokeObjectURL(entry.url);
  else entry.promise.then((u) => u && URL.revokeObjectURL(u)).catch(() => {});
}

/** Revokes every cached image URL (called on sign-out). */
export function revokeAllAuthedImages() {
  for (const entry of imageCache.values()) {
    if (entry.url) URL.revokeObjectURL(entry.url);
  }
  imageCache.clear();
}

export function materialPhotoPath(role: PortalRole, materialId: string, photoId: string): string {
  const scope = role === "admin" ? "admin" : "lab";
  return `/${scope}/materials/${encodeURIComponent(materialId)}/photos/${encodeURIComponent(photoId)}`;
}

/** React hook: object URL for an authed image path (null while loading or on error). Revoked on unmount. */
export function useAuthedImage(path: string | null | undefined): string | null {
  const [state, setState] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    let alive = true;
    authedImageUrl(path)
      .then((url) => {
        if (alive) setState({ path, url });
      })
      .catch(() => {
        if (alive) setState(null);
      });
    return () => {
      alive = false;
      releaseAuthedImage(path);
    };
  }, [path]);
  return path && state?.path === path ? state.url : null;
}

// ---------------------------------------------------------------------------
// Client-side upload checks (FC-15). The API enforces the same rules.
// ---------------------------------------------------------------------------
const REPORT_TYPES: Record<string, string[]> = {
  pdf: ["application/pdf"],
  jpg: ["image/jpeg"],
  jpeg: ["image/jpeg"],
  png: ["image/png"],
};
const IMAGE_TYPES: Record<string, string[]> = {
  jpg: ["image/jpeg"],
  jpeg: ["image/jpeg"],
  png: ["image/png"],
};

function checkFile(file: File, allowed: Record<string, string[]>, maxBytes: number, label: string): string | null {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  const mimes = allowed[ext];
  if (!mimes) return `${label} must be ${Object.keys(allowed).map((e) => e.toUpperCase()).join(", ")}.`;
  if (file.type && !mimes.includes(file.type.toLowerCase())) return `${label} type does not match its extension.`;
  if (file.size <= 0) return `${label} is empty.`;
  if (file.size > maxBytes) return `${label} must be ${Math.round(maxBytes / 1024 / 1024) || 1} MB or smaller.`;
  return null;
}

/** Report file: PDF/JPG/JPEG/PNG, MIME must match, ≤ 10 MB. Returns an error message or null. */
export function validateReportFile(file: File): string | null {
  return checkFile(file, REPORT_TYPES, MAX_UPLOAD_BYTES, "Report file");
}

/** Material photo: JPG/PNG ≤ 10 MB. */
export function validatePhotoFile(file: File): string | null {
  return checkFile(file, IMAGE_TYPES, MAX_UPLOAD_BYTES, "Photo");
}

/** Logo: PNG/JPG ≤ 1 MB. */
export function validateLogoFile(file: File): string | null {
  const msg = checkFile(file, IMAGE_TYPES, MAX_LOGO_BYTES, "Logo");
  return msg;
}

/** Outlab documents: PDF/JPG/PNG ≤ 10 MB. */
export function validateDocumentFile(file: File): string | null {
  return checkFile(file, REPORT_TYPES, MAX_UPLOAD_BYTES, "Document");
}

/** CSV import files. */
export function validateCsvFile(file: File): string | null {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (ext !== "csv") return "Choose a .csv file.";
  if (file.size <= 0) return "The CSV file is empty.";
  if (file.size > MAX_UPLOAD_BYTES) return "The CSV file must be 10 MB or smaller.";
  return null;
}
