"use client";

// Small shared pieces for the Admin portal: form styles, inline errors,
// field validation (GSTIN, mobile, HSN, IFSC) and local-date helpers.
// The API validates the same rules; these checks only give earlier feedback.

import React from "react";
import { formatIsoDate } from "@/lib/format";

export const INPUT_CLS =
  "min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal disabled:bg-[var(--bg)] read-only:bg-[var(--bg)] read-only:text-[var(--soft)]";
export const SAVE_BTN_CLS =
  "min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer disabled:cursor-not-allowed disabled:opacity-60";
export const CANCEL_BTN_CLS =
  "min-h-[42px] rounded-lg border border-[var(--line)] px-4 py-2 text-sm font-semibold cursor-pointer disabled:opacity-60";
export const NAVY_BTN_CLS =
  "min-h-[42px] rounded-lg bg-[#352999] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#2B217D] cursor-pointer disabled:cursor-not-allowed disabled:opacity-60";
export const OUTLINE_BTN_CLS =
  "min-h-[38px] rounded-lg border border-[#352999] bg-white px-3 py-1.5 text-[12.5px] font-semibold text-[#352999] transition hover:bg-[#EEF2FA] cursor-pointer disabled:cursor-not-allowed disabled:opacity-60";

/** Inline error under a form. Renders nothing when msg is empty. */
export function FormError({ msg }: { msg?: string | null }) {
  if (!msg) return null;
  return (
    <p role="alert" className="rounded-lg border border-[#F3C5C9] bg-[#FEECEC] px-3 py-2 text-sm font-medium text-[#B3202C] sm:col-span-2">
      {msg}
    </p>
  );
}

/** Loading / sync-error banner used while role data is not loaded yet (FA-19). */
export function SyncNotice({
  state,
  onRetry,
}: {
  state: "loading" | "error" | "ready";
  onRetry: () => void;
}) {
  if (state === "ready") return null;
  return (
    <div
      role="status"
      className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
        state === "error" ? "border-[#F3C5C9] bg-[#FEECEC] text-[#B3202C]" : "border-[#C6D3EE] bg-[#EEF2FA] text-[#352999]"
      }`}
    >
      <span className="font-medium">
        {state === "error"
          ? "Live data could not be loaded. Lists below may be empty or out of date."
          : "Loading live data…"}
      </span>
      {state === "error" && (
        <button type="button" onClick={onRetry} className={OUTLINE_BTN_CLS}>
          Retry
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// GST state codes (first 2 digits of a GSTIN). Keys match INDIAN_STATES.
// ---------------------------------------------------------------------------
export const GST_STATE_CODES: Record<string, string> = {
  "Andhra Pradesh": "37",
  Assam: "18",
  Bihar: "10",
  Chhattisgarh: "22",
  Delhi: "07",
  Goa: "30",
  Gujarat: "24",
  Haryana: "06",
  Jharkhand: "20",
  Karnataka: "29",
  Kerala: "32",
  "Madhya Pradesh": "23",
  Maharashtra: "27",
  Odisha: "21",
  Punjab: "03",
  Rajasthan: "08",
  "Tamil Nadu": "33",
  Telangana: "36",
  "Uttar Pradesh": "09",
  Uttarakhand: "05",
  "West Bengal": "19",
};

export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Empty GSTIN is allowed (optional). Returns an error message or null. */
export function validateGstin(gstin: string, state: string): string | null {
  const g = gstin.trim().toUpperCase();
  if (!g) return null;
  if (!GSTIN_PATTERN.test(g)) return "GSTIN must be 15 characters, for example 36ABCDE1234F1Z5.";
  const code = GST_STATE_CODES[state];
  if (code && g.slice(0, 2) !== code) {
    return `GSTIN starts with ${g.slice(0, 2)}, but ${state} has GST state code ${code}.`;
  }
  return null;
}

/** Accepts 10 digits starting 6-9, with optional +91 / 91 / 0 prefix and spaces or dashes. */
export function normalizeMobile(ph: string): string {
  let d = ph.replace(/[\s-]+/g, "");
  if (d.startsWith("+91")) d = d.slice(3);
  else if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return d;
}

export function validateMobile(ph: string): string | null {
  return /^[6-9]\d{9}$/.test(normalizeMobile(ph)) ? null : "Enter a 10-digit Indian mobile number (starts with 6-9).";
}

/** HSN is optional; when given it must be 4, 6 or 8 digits. */
export function validateHsn(hsn: string): string | null {
  const h = hsn.trim();
  if (!h) return null;
  return /^\d{4}(\d{2}){0,2}$/.test(h) ? null : "HSN must be 4, 6 or 8 digits.";
}

export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/** Upper bound for a lab credit limit (₹1 crore). */
export const CREDIT_LIMIT_MAX = 10_000_000;

/** Today's local (IST on Indian devices) date as yyyy-MM-dd. */
export function todayLocalIso(): string {
  return formatIsoDate(Date.now());
}

/** Local date (yyyy-MM-dd) of a timestamp; "" for invalid values (FA-16). */
export function localDay(ts: number): string {
  return Number.isFinite(ts) ? formatIsoDate(ts) : "";
}

/**
 * yyyy-MM-dd (local) -> ISO UTC string for paidOnUtc. Today maps to "now" so it
 * is never in the future; earlier days map to local noon of that day.
 */
export function localDateToUtcIso(day: string): string {
  if (!day || day === todayLocalIso()) return new Date().toISOString();
  const d = new Date(`${day}T12:00:00`);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

/** Margin colour: red when negative (FA-26), green when positive, grey otherwise. */
export function marginColor(margin: number | null | undefined): string {
  if (margin == null || !Number.isFinite(margin)) return "#5F6678";
  if (margin < 0) return "#B3202C";
  if (margin === 0) return "#9A6700";
  return "#1B7A43";
}

export const PAYMENT_METHODS = ["Bank transfer", "UPI", "NEFT / RTGS", "Cheque", "Cash"];

/** Small inline pill used in tables. */
export function Pill({ bg, fg, children, title }: { bg: string; fg: string; children: React.ReactNode; title?: string }) {
  return (
    <span
      title={title}
      style={{ display: "inline-block", borderRadius: 999, padding: "4px 11px", fontSize: 12, fontWeight: 600, backgroundColor: bg, color: fg }}
      className="whitespace-nowrap"
    >
      {children}
    </span>
  );
}
