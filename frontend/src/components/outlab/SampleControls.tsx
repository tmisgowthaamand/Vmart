"use client";

import React from "react";
import { Eye, FileUp, Loader2 } from "lucide-react";
import { SAMPLE_STATUSES } from "@/lib/constants";
import { LabTest, TestSample } from "@/types/vmart";

/** Status codes: -1 Rejected, 0 Ordered, 1 Collected, 2 Received, 3 In testing, 4 Report ready. */
export const STATUS_RECEIVED = 2;
export const STATUS_IN_TESTING = 3;
export const STATUS_REPORT_READY = 4;

export function sampleStatusLabel(status: number): string {
  if (status < 0) return "Rejected";
  return SAMPLE_STATUSES[status] || "Ordered";
}

export function sampleStatusBadgeClass(status: number): string {
  if (status < 0) return "bg-[#FCECEC] text-[#A82020] border border-[#F5CACA]";
  if (status === STATUS_REPORT_READY) return "bg-[#E7F5EC] text-[#17693A] border border-[#C6E8D2]";
  if (status === STATUS_IN_TESTING) return "bg-[#FFF8E8] text-[#8A5A00] border border-[#F0D99B]";
  return "bg-[#EEF2FA] text-[#352999] border border-[#D4DAF2]";
}

function sampleSelectToneClass(status: number): string {
  if (status === STATUS_IN_TESTING) return "border-[#F0D99B] bg-[#FFF8E8] text-[#8A5A00]";
  return "border-[#D4DAF2] bg-[#EEF2FA] text-[#352999]";
}

/** FO-09: patient mobile is shown in full only while the sample is being worked on. */
export function shouldMaskPhone(status: number): boolean {
  return status < 0 || status >= STATUS_REPORT_READY;
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "xxxx";
  return `${digits.slice(0, 2)}${"x".repeat(Math.max(digits.length - 4, 2))}${digits.slice(-2)}`;
}

/** yyyy-MM-dd of a timestamp in India Standard Time (FO-13: matches the API's IST day filter). */
const IST_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export function istDay(ts: number): string {
  return IST_DAY.format(new Date(ts));
}

// ---------------------------------------------------------------------------
// Test status (FO-12): uses approvedByAdmin / isLive / reviewStatus, never a price.
// ---------------------------------------------------------------------------
export type TestState = "live" | "waiting" | "hidden";

export function testState(t: LabTest): TestState {
  if (t.isLive) return "live";
  if (!t.approvedByAdmin || t.awaitingReview) return "waiting";
  return "hidden";
}

export function testStatusLabel(t: LabTest): string {
  if (t.reviewStatus) return t.reviewStatus;
  if (t.isLive) return "Live";
  if (!t.approvedByAdmin) return "Waiting for AVMLabs pricing";
  if (t.awaitingReview) return "Waiting for AVMLabs review";
  return t.on ? "Not offered by AVMLabs" : "Turned off by you";
}

export function TestStatusBadge({ test, className = "" }: { test: LabTest; className?: string }) {
  const state = testState(test);
  const tone =
    state === "live"
      ? "border-[#C6E8D2] bg-[#E7F5EC] text-[#17693A]"
      : state === "waiting"
        ? "border-[#F0D99B] bg-[#FFF8E8] text-[#8A5A00]"
        : "border-[#F5CACA] bg-[#FCECEC] text-[#A82020]";
  return (
    <span className={`inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-semibold sm:text-xs ${tone} ${className}`}>
      {testStatusLabel(test)}
    </span>
  );
}

// ---------------------------------------------------------------------------
// FO-04 / FO-15: status select offering only the current step, the next step and Reject.
// ---------------------------------------------------------------------------
export function SampleStatusSelect({
  sample,
  busy,
  onAdvance,
  onReject,
  compact = false,
}: {
  sample: TestSample;
  busy: boolean;
  onAdvance: (next: number) => void;
  onReject: () => void;
  compact?: boolean;
}) {
  const s = sample.s;
  if (s < 0 || s >= STATUS_REPORT_READY) return null;
  const next = s + 1;
  // "In testing" -> "Report ready" happens through the report upload.
  const canAdvance = next < STATUS_REPORT_READY;
  return (
    <span className="inline-flex items-center gap-1.5">
      <select
        value={String(s)}
        disabled={busy}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (v < 0) onReject();
          else if (v === next) onAdvance(next);
        }}
        aria-label={`Status of ${sample.sid}`}
        className={`${compact ? "h-9 max-w-[168px]" : "h-8"} w-auto rounded-full border px-3 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#BA8835] cursor-pointer disabled:cursor-wait disabled:opacity-60 ${sampleSelectToneClass(s)}`}
      >
        <option value={String(s)} className="bg-white text-[#0C1B42]">
          {sampleStatusLabel(s)}
        </option>
        {canAdvance && (
          <option value={String(next)} className="bg-white text-[#0C1B42]">
            Mark {sampleStatusLabel(next)}
          </option>
        )}
        <option value="-1" className="bg-white text-[#A82020]">
          Reject sample
        </option>
      </select>
      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#352999]" aria-label="Saving" />}
    </span>
  );
}

// ---------------------------------------------------------------------------
// FO-02 / FO-03 / FO-15: report buttons.
// ---------------------------------------------------------------------------
export function SampleReportActions({
  sample,
  viewing,
  onView,
  onUpload,
  variant,
}: {
  sample: TestSample;
  viewing: boolean;
  onView: () => void;
  onUpload: () => void;
  variant: "card" | "table";
}) {
  if (sample.s < 0) return null;
  const card = variant === "card";
  const base = card
    ? "inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold cursor-pointer transition-colors"
    : "inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold cursor-pointer transition-colors";
  const outline = "border border-[#352999] text-[#352999] hover:bg-[#EEF2FA]";
  const muted = "border border-[#E5E7EC] text-[#4F5870] hover:bg-[#F1F2F6]";
  const primary = "bg-[#352999] text-white hover:bg-[#2B217D]";

  if (sample.s < STATUS_RECEIVED) {
    return (
      <span className="inline-flex flex-col items-end gap-0.5">
        <button
          type="button"
          disabled
          title="Mark the sample as Received before uploading the report"
          className={`${base} ${muted} cursor-not-allowed opacity-50`}
        >
          <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
          Upload report
        </button>
        <span className="text-[11px] text-[#5F6678]">After Received</span>
      </span>
    );
  }

  const hasReport = !!sample.hasReport;
  const ready = sample.s === STATUS_REPORT_READY;
  return (
    <span className="inline-flex items-center justify-end gap-1.5">
      {hasReport && (
        <button
          type="button"
          onClick={onView}
          disabled={viewing}
          className={`${base} ${outline} disabled:cursor-wait disabled:opacity-60`}
        >
          {viewing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          View
        </button>
      )}
      {ready && !hasReport && <span className="text-xs font-medium text-[#5F6678]">Summary only</span>}
      <button
        type="button"
        onClick={onUpload}
        className={`${base} ${ready ? muted : sample.s === STATUS_IN_TESTING ? primary : outline}`}
      >
        <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
        {ready ? "Replace" : "Upload report"}
      </button>
    </span>
  );
}
