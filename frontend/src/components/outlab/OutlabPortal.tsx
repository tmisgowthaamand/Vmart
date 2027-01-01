"use client";

import React, { useMemo, useState } from "react";
import {
  Building2,
  CircleMinus,
  Download,
  Eye,
  FileCheck2,
  FileUp,
  FlaskConical,
  Inbox,
  IndianRupee,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  TestTubeDiagonal,
  Upload,
  User,
} from "lucide-react";
import { REJECTION_REASONS, SAMPLE_STATUSES } from "@/lib/constants";
import {
  buildCsvBlob,
  downloadBlob,
  downloadSampleReport,
  formatDate,
  formatIsoDate,
  getSampleStatusLabel,
  inr,
  matchesQuery,
} from "@/lib/format";
import { useVMart } from "@/lib/store";
import { LabTest, TestOrder, TestSample } from "@/types/vmart";
import { Modal } from "../SharedUI";

function sampleStatusBadgeClass(status: number): string {
  if (status < 0) return "bg-[#FCECEC] text-[#A82020] border border-[#F5CACA]";
  if (status === 4)
    return "bg-[#E7F5EC] text-[#17693A] border border-[#C6E8D2]";
  if (status === 3)
    return "bg-[#FFF8E8] text-[#8A5A00] border border-[#F0D99B]";
  return "bg-[#EEF2FA] text-[#1E3A6D] border border-[#D4DAF2]";
}

function sampleSelectToneClass(status: number): string {
  if (status === 3) {
    return "border-[#F0D99B] bg-[#FFF8E8] text-[#8A5A00]";
  }
  return "border-[#D4DAF2] bg-[#EEF2FA] text-[#1E3A6D]";
}

export function OutlabPortal() {
  const {
    user,
    activeTab,
    tests,
    orders,
    reportFiles,
    getLab,
    getOutlab,
    saveTest,
    toggleTest,
    importTestsCsv,
    updateSampleStatus,
    uploadSampleReport,
    showToast,
  } = useVMart();

  const currentOutlab = user ? getOutlab(user.id) : undefined;

  // Filters - samples queue
  const [sq, setSq] = useState("");
  const [ss, setSs] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [showDates, setShowDates] = useState(false);

  // Filters - my tests
  const [mtQ, setMtQ] = useState("");
  const [mtStatus, setMtStatus] = useState<"" | "live" | "waiting" | "hidden">(
    ""
  );

  // Modals
  const [rejSample, setRejSample] = useState<TestSample | null>(null);
  const [rejReason, setRejReason] = useState(REJECTION_REASONS[0]);

  const [repModal, setRepModal] = useState<TestSample | null>(null);
  const [repSummary, setRepSummary] = useState("");
  const [repFile, setRepFile] = useState<File | undefined>(undefined);
  const [repErr, setRepErr] = useState("");

  const [testModal, setTestModal] = useState<{ open: boolean; item?: LabTest }>(
    {
      open: false,
    }
  );
  const [testForm, setTestForm] = useState({
    n: "",
    d: "",
    sm: "",
    days: "3",
    c: "",
  });

  const [csvOpen, setCsvOpen] = useState(false);

  const allMySamples = useMemo(() => {
    if (!currentOutlab) return [];
    return orders.flatMap((o) =>
      o.k === "t"
        ? o.sm
            .filter((x) => x.ol === currentOutlab.id)
            .map((x) => ({ order: o, sample: x }))
        : []
    );
  }, [orders, currentOutlab]);

  const filteredSamples = useMemo(() => {
    return allMySamples.filter(({ order, sample }) => {
      const iso = formatIsoDate(order.on);
      return (
        matchesQuery(
          order.pat.n + sample.sid + sample.n + order.pat.ref + order.id,
          sq
        ) &&
        (!ss || String(sample.s) === ss) &&
        (!fromDate || iso >= fromDate) &&
        (!toDate || iso <= toDate)
      );
    });
  }, [allMySamples, sq, ss, fromDate, toDate]);

  const outlabTests = useMemo(() => {
    if (!currentOutlab) return [];
    return tests.filter((t) => t.ol === currentOutlab.id);
  }, [tests, currentOutlab]);

  const filteredTests = useMemo(() => {
    return outlabTests.filter((t) => {
      if (!matchesQuery(t.n + t.d + t.sm, mtQ)) return false;
      if (mtStatus === "live") return t.on && t.p != null;
      if (mtStatus === "waiting") return t.p == null;
      if (mtStatus === "hidden") return !t.on && t.p != null;
      return true;
    });
  }, [outlabTests, mtQ, mtStatus]);

  if (!currentOutlab) return null;

  const hasSampleFilters = Boolean(sq || ss || fromDate || toDate);
  const hasDateFilters = Boolean(fromDate || toDate);
  const hasTestFilters = Boolean(mtQ || mtStatus);

  const sampleCounts = {
    all: allMySamples.length,
    s0: allMySamples.filter((z) => z.sample.s === 0).length,
    s1: allMySamples.filter((z) => z.sample.s === 1).length,
    s2: allMySamples.filter((z) => z.sample.s === 2).length,
    s3: allMySamples.filter((z) => z.sample.s === 3).length,
    s4: allMySamples.filter((z) => z.sample.s === 4).length,
    rej: allMySamples.filter((z) => z.sample.s < 0).length,
    inProg: allMySamples.filter((z) => z.sample.s > 0 && z.sample.s < 4).length,
    earnings: allMySamples
      .filter((z) => z.sample.s === 4)
      .reduce((a, z) => a + z.sample.c, 0),
  };

  const testCounts = {
    all: outlabTests.length,
    live: outlabTests.filter((t) => t.on && t.p != null).length,
    waiting: outlabTests.filter((t) => t.p == null).length,
    hidden: outlabTests.filter((t) => !t.on && t.p != null).length,
  };

  const handleDownloadOrderList = () => {
    if (!filteredSamples.length) {
      showToast("No samples to download");
      return;
    }
    const rows = [
      [
        "Sample ID",
        "Order",
        "Order date",
        "Patient name",
        "Age",
        "Sex",
        "Mobile",
        "Sample reference",
        "Referring doctor",
        "Test",
        "Sample and storage",
        "Sent by",
        "Status",
      ],
      ...filteredSamples.map(({ order, sample }) => {
        const l = getLab(order.lab);
        return [
          sample.sid,
          order.id,
          formatIsoDate(order.on),
          order.pat.n,
          order.pat.age,
          order.pat.sex,
          order.pat.ph,
          order.pat.ref,
          order.pat.dr,
          sample.n,
          sample.sm,
          l ? `${l.n}, ${l.city}` : order.lab,
          getSampleStatusLabel(sample),
        ];
      }),
    ];
    downloadBlob(
      `vmart-order-list-${formatIsoDate(Date.now())}.csv`,
      buildCsvBlob(rows)
    );
    showToast("Order list CSV downloaded");
  };

  const handleDownloadTemplate = () => {
    downloadBlob(
      "tests-template.csv",
      buildCsvBlob([
        [
          "Test name",
          "Department",
          "Sample and storage",
          "Report in days",
          "Outlab rate",
        ],
        ["Sample test", "Molecular", "EDTA blood 2-8 C", 3, 1000],
      ])
    );
  };

  const openTestForm = (t?: LabTest) => {
    setTestForm(
      t
        ? {
            n: t.n,
            d: t.d,
            sm: t.sm,
            days: String(t.days),
            c: String(t.c),
          }
        : { n: "", d: "", sm: "", days: "3", c: "" }
    );
    setTestModal({ open: true, item: t });
  };

  const openReportModal = (sample: TestSample) => {
    setRepModal(sample);
    setRepSummary(sample.res);
    setRepFile(undefined);
    setRepErr("");
  };

  const handleToggleTest = (t: LabTest) => {
    if (t.on) {
      const ok = window.confirm(
        `Hide "${t.n}" from ordering labs? Existing orders and invoices will be kept.`
      );
      if (!ok) return;
    }
    toggleTest(t.id);
  };

  const clearSampleFilters = () => {
    setSq("");
    setSs("");
    setFromDate("");
    setToDate("");
  };

  const sampleChips: { label: string; value: string; count: number }[] = [
    { label: "All", value: "", count: sampleCounts.all },
    { label: "Ordered", value: "0", count: sampleCounts.s0 },
    { label: "Collected", value: "1", count: sampleCounts.s1 },
    { label: "Received", value: "2", count: sampleCounts.s2 },
    { label: "In testing", value: "3", count: sampleCounts.s3 },
    { label: "Report ready", value: "4", count: sampleCounts.s4 },
    { label: "Rejected", value: "-1", count: sampleCounts.rej },
  ];

  const testChips: {
    label: string;
    value: "" | "live" | "waiting" | "hidden";
    count: number;
  }[] = [
    { label: "All", value: "", count: testCounts.all },
    { label: "Live", value: "live", count: testCounts.live },
    { label: "Waiting", value: "waiting", count: testCounts.waiting },
    { label: "Hidden", value: "hidden", count: testCounts.hidden },
  ];

  return (
    <section
      key={activeTab}
      style={{ fontFamily: "var(--font-geist), var(--font-inter), sans-serif" }}
      className="vmart-fade-up mx-auto max-w-[1280px] px-4 py-4 pb-[max(32px,env(safe-area-inset-bottom))] sm:px-6 sm:py-5 lg:px-8"
    >
      {/* SAMPLES QUEUE */}
      {activeTab === "samples" && (
        <div className="space-y-3.5 sm:space-y-4">
          {/* Header */}
          <div className="flex items-start justify-between gap-3 sm:items-end">
            <div className="min-w-0">
              <h1 className="text-[24px] font-bold leading-tight tracking-[-0.02em] text-[#0C1B42] sm:text-[30px]">
                Test/service orders
              </h1>
              <div
                className="mt-2 rounded-full bg-[#BA8835]"
                style={{ width: 46, height: 3 }}
                aria-hidden="true"
              />
            </div>

            {/* Compact icon button on phone, full button on sm+ */}
            <button
              type="button"
              onClick={handleDownloadOrderList}
              title="Download order list CSV"
              aria-label="Download order list CSV"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1E3A6D] text-sm font-semibold text-white transition-colors hover:bg-[#162C54] cursor-pointer sm:h-auto sm:min-h-[42px] sm:w-auto sm:px-4 sm:py-2"
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Download order list</span>
            </button>
          </div>

          {/* 4 Icon Summary KPIs */}
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4 md:gap-3">
            <div className="rounded-xl border border-[#E5E7EC] bg-white p-3 sm:p-4">
              <div className="flex items-center gap-2 text-xs font-medium text-[#5F6678]">
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#EEF2FA] text-[#1E3A6D]">
                  <Inbox className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span>New</span>
              </div>
              <div className="mt-1.5 text-[22px] font-bold leading-none tabular-nums text-[#0C1B42] sm:text-2xl">
                {sampleCounts.s0}
              </div>
            </div>

            <div className="rounded-xl border border-[#E5E7EC] bg-white p-3 sm:p-4">
              <div className="flex items-center gap-2 text-xs font-medium text-[#5F6678]">
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#FFF8E8] text-[#8A5A00]">
                  <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span>In progress</span>
              </div>
              <div className="mt-1.5 text-[22px] font-bold leading-none tabular-nums text-[#0C1B42] sm:text-2xl">
                {sampleCounts.inProg}
              </div>
            </div>

            <div className="rounded-xl border border-[#E5E7EC] bg-white p-3 sm:p-4">
              <div className="flex items-center gap-2 text-xs font-medium text-[#5F6678]">
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#E7F5EC] text-[#17693A]">
                  <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="truncate">Reports ready</span>
              </div>
              <div className="mt-1.5 text-[22px] font-bold leading-none tabular-nums text-[#0C1B42] sm:text-2xl">
                {sampleCounts.s4}
              </div>
            </div>

            <div className="rounded-xl border border-[#E5E7EC] bg-white p-3 sm:p-4">
              <div className="flex items-center gap-2 text-xs font-medium text-[#5F6678]">
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#F1F2F6] text-[#4F5870]">
                  <IndianRupee className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="truncate">Your earnings</span>
              </div>
              <div className="mt-1.5 text-[19px] font-bold leading-none tabular-nums text-[#0C1B42] sm:text-2xl">
                {inr(sampleCounts.earnings)}
              </div>
            </div>
          </div>

          {/* Compact Filter Bar */}
          <div className="space-y-2.5">
            {/* Mobile (< 768px): single-row Search + collapsible Dates toggle */}
            <div className="flex items-center gap-2 md:hidden">
              <div className="relative min-w-0 flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5F6678]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={sq}
                  onChange={(e) => setSq(e.target.value)}
                  placeholder="Patient, sample or test"
                  aria-label="Search samples"
                  className="min-h-[44px] w-full rounded-lg border border-[#7F8BA3] bg-white pl-9 pr-3 py-2 text-sm text-[#0C1B42] placeholder:text-[#6B7287] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowDates((v) => !v)}
                aria-expanded={showDates}
                className={`relative inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border px-3 text-sm font-semibold transition-colors cursor-pointer ${
                  showDates || hasDateFilters
                    ? "border-[#1E3A6D] bg-[#EEF2FA] text-[#1E3A6D]"
                    : "border-[#7F8BA3] bg-white text-[#0C1B42]"
                }`}
              >
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                <span>Dates</span>
                {hasDateFilters && (
                  <span
                    className="h-2 w-2 rounded-full bg-[#BA8835]"
                    aria-hidden="true"
                  />
                )}
              </button>
            </div>

            {showDates && (
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-[#E5E7EC] bg-white p-3 md:hidden">
                <label className="grid gap-1 text-[11px] font-semibold text-[#4F5870]">
                  Ordered from
                  <input
                    type="date"
                    value={fromDate}
                    onChange={(e) => setFromDate(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-[#7F8BA3] bg-white px-2 text-xs font-normal text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
                  />
                </label>
                <label className="grid gap-1 text-[11px] font-semibold text-[#4F5870]">
                  Ordered to
                  <input
                    type="date"
                    value={toDate}
                    onChange={(e) => setToDate(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-[#7F8BA3] bg-white px-2 text-xs font-normal text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
                  />
                </label>
              </div>
            )}

            {/* Tablet / Desktop (>= 768px): compact single-row toolbar */}
            <div className="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)_minmax(0,0.8fr)_auto] items-center gap-2.5 md:grid">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5F6678]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={sq}
                  onChange={(e) => setSq(e.target.value)}
                  placeholder="Patient, sample or test"
                  aria-label="Search samples"
                  className="min-h-[44px] w-full rounded-lg border border-[#7F8BA3] bg-white pl-9 pr-3 py-2 text-sm text-[#0C1B42] placeholder:text-[#6B7287] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
                />
              </div>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                aria-label="Ordered from"
                className="min-h-[44px] w-full rounded-lg border border-[#7F8BA3] bg-white px-3 text-sm text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
              />
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                aria-label="Ordered to"
                className="min-h-[44px] w-full rounded-lg border border-[#7F8BA3] bg-white px-3 text-sm text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
              />
              <button
                type="button"
                disabled={!hasSampleFilters}
                onClick={clearSampleFilters}
                className="min-h-[44px] rounded-lg border border-[#E5E7EC] bg-white px-3.5 text-sm font-semibold text-[#0C1B42] transition-colors hover:bg-[#F1F2F6] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
              >
                Clear
              </button>
            </div>

            {/* Single horizontally scrollable status chip strip */}
            <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {sampleChips.map((chip) => {
                const active = ss === chip.value;
                return (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={() => setSs(chip.value)}
                    aria-pressed={active}
                    className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? "bg-[#1E3A6D] text-white"
                        : "border border-[#E5E7EC] bg-white text-[#4F5870] hover:bg-[#F1F2F6]"
                    }`}
                  >
                    <span>{chip.label}</span>
                    <span
                      className={`tabular-nums ${
                        active ? "text-white/85" : "text-[#5F6678]"
                      }`}
                    >
                      {chip.count}
                    </span>
                  </button>
                );
              })}
              {hasSampleFilters && (
                <button
                  type="button"
                  onClick={clearSampleFilters}
                  className="inline-flex h-8 shrink-0 items-center rounded-full px-2.5 text-xs font-semibold text-[#1E3A6D] hover:bg-[#EEF2FA] cursor-pointer md:hidden"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {filteredSamples.length === 0 ? (
            <div className="rounded-xl border border-[#E5E7EC] bg-white px-5 py-10 text-center">
              <p className="text-sm font-medium text-[#4F5870]">
                No samples match your filters.
              </p>
              {hasSampleFilters && (
                <button
                  type="button"
                  onClick={clearSampleFilters}
                  className="mt-3 min-h-[40px] rounded-lg border border-[#1E3A6D] px-4 text-sm font-semibold text-[#1E3A6D] hover:bg-[#EEF2FA] cursor-pointer"
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Mobile / Foldable / Tablet Cards (< 1024px) */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:hidden">
                {filteredSamples.map(({ order, sample }) => {
                  const lab = getLab(order.lab);
                  return (
                    <article
                      key={sample.sid}
                      className="flex flex-col gap-3 rounded-xl border border-[#E5E7EC] bg-white p-3.5 sm:p-4"
                    >
                      <div className="flex items-start justify-between gap-2 border-b border-[#E5E7EC] pb-2.5">
                        <div className="min-w-0">
                          <div className="text-[15px] font-bold text-[#0C1B42]">
                            {sample.sid}
                          </div>
                          <div className="text-xs text-[#5F6678]">
                            {order.id} · {formatDate(order.on)}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${sampleStatusBadgeClass(
                            sample.s
                          )}`}
                        >
                          {sample.s < 0
                            ? "Rejected"
                            : sample.s === 4
                            ? "Report ready"
                            : SAMPLE_STATUSES[sample.s]}
                        </span>
                      </div>

                      <div className="space-y-2 text-[13px]">
                        <div className="flex items-start gap-2.5">
                          <User
                            className="mt-0.5 h-4 w-4 shrink-0 text-[#5F6678]"
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-[#0C1B42] break-words">
                              {order.pat.n}
                            </div>
                            <div className="text-xs text-[#5F6678]">
                              {order.pat.age}, {order.pat.sex}
                              {order.pat.ph ? (
                                <>
                                  {" · "}
                                  <a
                                    href={`tel:${order.pat.ph.replace(/\s+/g, "")}`}
                                    className="tabular-nums hover:text-[#1E3A6D] hover:underline"
                                  >
                                    {order.pat.ph}
                                  </a>
                                </>
                              ) : null}
                              {" · Ref "}
                              {order.pat.ref}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-start gap-2.5">
                          <TestTubeDiagonal
                            className="mt-0.5 h-4 w-4 shrink-0 text-[#5F6678]"
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-[#0C1B42] break-words">
                              {sample.n}
                            </div>
                            <div className="text-xs text-[#5F6678] break-words">
                              {sample.sm}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-start gap-2.5">
                          <Building2
                            className="mt-0.5 h-4 w-4 shrink-0 text-[#5F6678]"
                            aria-hidden="true"
                          />
                          <div className="min-w-0 text-xs text-[#4F5870] break-words">
                            {lab ? `${lab.n}, ${lab.city}` : order.lab}
                          </div>
                        </div>

                        {sample.s < 0 && sample.why && (
                          <div className="rounded-lg bg-[#FCECEC] px-3 py-2 text-xs text-[#A82020]">
                            Reason: {sample.why}
                          </div>
                        )}
                      </div>

                      {sample.s >= 0 && (
                        <div className="mt-auto flex items-center justify-between gap-2 border-t border-[#E5E7EC] pt-2.5">
                          {sample.s < 4 ? (
                            <select
                              value={String(sample.s)}
                              onChange={(e) => {
                                if (e.target.value === "-1") {
                                  setRejSample(sample);
                                  setRejReason(REJECTION_REASONS[0]);
                                } else {
                                  updateSampleStatus(
                                    sample.sid,
                                    Number(e.target.value)
                                  );
                                }
                              }}
                              aria-label={`Status of ${sample.sid}`}
                              className={`h-9 w-auto max-w-[152px] rounded-full border px-3 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#BA8835] cursor-pointer ${sampleSelectToneClass(
                                sample.s
                              )}`}
                            >
                              {SAMPLE_STATUSES.slice(0, 4).map((st, idx) => (
                                <option
                                  key={st}
                                  value={String(idx)}
                                  className="bg-white text-[#0C1B42]"
                                >
                                  {st}
                                </option>
                              ))}
                              <option
                                value="-1"
                                className="bg-white text-[#A82020]"
                              >
                                Reject sample
                              </option>
                            </select>
                          ) : (
                            <span className="text-xs font-medium text-[#5F6678]">
                              Report uploaded
                            </span>
                          )}

                          {sample.s === 4 ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  downloadSampleReport(
                                    sample,
                                    order as TestOrder,
                                    currentOutlab,
                                    reportFiles[sample.sid]
                                  )
                                }
                                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E3A6D] px-3 text-xs font-semibold text-[#1E3A6D] hover:bg-[#EEF2FA] cursor-pointer"
                              >
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                View
                              </button>
                              <button
                                type="button"
                                onClick={() => openReportModal(sample)}
                                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EC] px-3 text-xs font-semibold text-[#4F5870] hover:bg-[#F1F2F6] cursor-pointer"
                              >
                                <FileUp
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                Replace
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openReportModal(sample)}
                              className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold cursor-pointer transition-colors ${
                                sample.s === 3
                                  ? "bg-[#1E3A6D] text-white hover:bg-[#162C54]"
                                  : "border border-[#1E3A6D] text-[#1E3A6D] hover:bg-[#EEF2FA]"
                              }`}
                            >
                              <FileUp
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              Upload
                            </button>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>

              {/* Desktop Table (>= 1024px) */}
              <div className="hidden overflow-x-auto rounded-xl border border-[#E5E7EC] bg-white lg:block">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="sticky top-0 z-10 bg-[#1E3A6D] text-[13px] font-semibold text-white">
                      <th className="px-4 py-3.5">Sample</th>
                      <th className="px-4 py-3.5">Patient</th>
                      <th className="px-4 py-3.5">Test</th>
                      <th className="px-4 py-3.5">Sent by</th>
                      <th className="px-4 py-3.5 text-center">Status</th>
                      <th className="px-4 py-3.5 text-right">Report</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EC]">
                    {filteredSamples.map(({ order, sample }) => {
                      const lab = getLab(order.lab);
                      return (
                        <tr
                          key={sample.sid}
                          className="transition-colors hover:bg-[#FAFAF8]"
                        >
                          <td className="px-4 py-3.5 align-top whitespace-nowrap">
                            <div className="font-bold text-[#0C1B42]">
                              {sample.sid}
                            </div>
                            <div className="text-xs text-[#5F6678]">
                              {formatDate(order.on)}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 align-top">
                            <div className="font-semibold text-[#0C1B42]">
                              {order.pat.n}
                            </div>
                            <div className="text-xs text-[#5F6678]">
                              {order.pat.age}, {order.pat.sex}
                            </div>
                            {order.pat.ph && (
                              <div className="text-xs tabular-nums text-[#5F6678]">
                                {order.pat.ph}
                              </div>
                            )}
                            <div className="text-xs text-[#5F6678]">
                              Ref {order.pat.ref}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 align-top">
                            <div className="font-medium text-[#0C1B42]">
                              {sample.n}
                            </div>
                            <div className="text-xs text-[#5F6678]">
                              {sample.sm}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 align-top text-[#4F5870]">
                            {lab ? `${lab.n}, ${lab.city}` : order.lab}
                          </td>
                          <td className="px-4 py-3.5 align-top text-center">
                            {sample.s < 0 ? (
                              <div>
                                <span
                                  className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${sampleStatusBadgeClass(
                                    sample.s
                                  )}`}
                                >
                                  Rejected
                                </span>
                                {sample.why && (
                                  <div className="mt-1 text-xs text-[#5F6678]">
                                    {sample.why}
                                  </div>
                                )}
                              </div>
                            ) : sample.s === 4 ? (
                              <span
                                className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${sampleStatusBadgeClass(
                                  sample.s
                                )}`}
                              >
                                Report ready
                              </span>
                            ) : (
                              <select
                                value={String(sample.s)}
                                onChange={(e) => {
                                  if (e.target.value === "-1") {
                                    setRejSample(sample);
                                    setRejReason(REJECTION_REASONS[0]);
                                  } else {
                                    updateSampleStatus(
                                      sample.sid,
                                      Number(e.target.value)
                                    );
                                  }
                                }}
                                aria-label={`Status of ${sample.sid}`}
                                className={`h-8 w-auto rounded-full border px-3 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#BA8835] cursor-pointer ${sampleSelectToneClass(
                                  sample.s
                                )}`}
                              >
                                {SAMPLE_STATUSES.slice(0, 4).map((st, idx) => (
                                  <option
                                    key={st}
                                    value={String(idx)}
                                    className="bg-white text-[#0C1B42]"
                                  >
                                    {st}
                                  </option>
                                ))}
                                <option
                                  value="-1"
                                  className="bg-white text-[#A82020]"
                                >
                                  Reject sample
                                </option>
                              </select>
                            )}
                          </td>
                          <td className="px-4 py-3.5 align-top text-right whitespace-nowrap">
                            {sample.s < 0 ? null : sample.s === 4 ? (
                              <div className="inline-flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    downloadSampleReport(
                                      sample,
                                      order as TestOrder,
                                      currentOutlab,
                                      reportFiles[sample.sid]
                                    )
                                  }
                                  className="min-h-[36px] rounded-lg border border-[#1E3A6D] px-3 py-1 text-xs font-semibold text-[#1E3A6D] hover:bg-[#EEF2FA] cursor-pointer"
                                >
                                  View
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openReportModal(sample)}
                                  className="min-h-[36px] rounded-lg border border-[#E5E7EC] px-3 py-1 text-xs font-semibold text-[#4F5870] hover:bg-[#F1F2F6] cursor-pointer"
                                >
                                  Replace
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openReportModal(sample)}
                                className={`min-h-[36px] rounded-lg px-3 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                                  sample.s === 3
                                    ? "bg-[#1E3A6D] text-white hover:bg-[#162C54]"
                                    : "border border-[#1E3A6D] text-[#1E3A6D] hover:bg-[#EEF2FA]"
                                }`}
                              >
                                Upload report
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* MY TESTS / SERVICES (NO KPI STATS ROW — MATCHES HTML WIREFRAME) */}
      {activeTab === "my-tests" && (
        <div className="space-y-3.5 sm:space-y-4">
          {/* Header */}
          <div className="flex items-start justify-between gap-2.5 sm:items-end">
            <div className="min-w-0">
              <h1 className="text-[24px] font-bold leading-tight tracking-[-0.02em] text-[#0C1B42] sm:text-[30px]">
                My tests/services
              </h1>
              <div
                className="mt-2 rounded-full bg-[#BA8835]"
                style={{ width: 46, height: 3 }}
                aria-hidden="true"
              />
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={handleDownloadTemplate}
                title="CSV template"
                aria-label="Download CSV template"
                className="inline-flex h-10 w-10 items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EC] bg-white text-sm font-semibold text-[#0C1B42] hover:bg-[#F1F2F6] cursor-pointer sm:h-auto sm:min-h-[42px] sm:w-auto sm:px-3.5 sm:py-2"
              >
                <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">CSV template</span>
              </button>
              <button
                type="button"
                onClick={() => setCsvOpen(true)}
                title="Import CSV"
                aria-label="Import CSV"
                className="inline-flex h-10 w-10 items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EC] bg-white text-sm font-semibold text-[#0C1B42] hover:bg-[#F1F2F6] cursor-pointer sm:h-auto sm:min-h-[42px] sm:w-auto sm:px-3.5 sm:py-2"
              >
                <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Import CSV</span>
              </button>
              <button
                type="button"
                onClick={() => openTestForm()}
                className="inline-flex h-10 items-center justify-center gap-1 rounded-lg bg-[#1E3A6D] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#162C54] cursor-pointer sm:h-auto sm:min-h-[42px] sm:gap-1.5 sm:px-4 sm:py-2 sm:text-sm"
              >
                <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="sm:hidden">Add</span>
                <span className="hidden sm:inline">Add test/service</span>
              </button>
            </div>
          </div>

          {/* Search + single-row scrollable chips */}
          <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
            <div className="relative w-full md:max-w-[360px]">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5F6678]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={mtQ}
                onChange={(e) => setMtQ(e.target.value)}
                placeholder="Search test or department"
                aria-label="Search tests"
                className="min-h-[44px] w-full rounded-lg border border-[#7F8BA3] bg-white pl-9 pr-3 py-2 text-sm text-[#0C1B42] placeholder:text-[#6B7287] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
              />
            </div>

            <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {testChips.map((chip) => {
                const active = mtStatus === chip.value;
                return (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={() => setMtStatus(chip.value)}
                    aria-pressed={active}
                    className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? "bg-[#1E3A6D] text-white"
                        : "border border-[#E5E7EC] bg-white text-[#4F5870] hover:bg-[#F1F2F6]"
                    }`}
                  >
                    <span>{chip.label}</span>
                    <span
                      className={`tabular-nums ${
                        active ? "text-white/85" : "text-[#5F6678]"
                      }`}
                    >
                      {chip.count}
                    </span>
                  </button>
                );
              })}
              {hasTestFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setMtQ("");
                    setMtStatus("");
                  }}
                  className="inline-flex h-8 shrink-0 items-center rounded-full px-2.5 text-xs font-semibold text-[#1E3A6D] hover:bg-[#EEF2FA] cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {filteredTests.length === 0 ? (
            <div className="rounded-xl border border-[#E5E7EC] bg-white px-5 py-10 text-center">
              <p className="text-sm font-medium text-[#4F5870]">
                No tests match your filters.
              </p>
              {hasTestFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setMtQ("");
                    setMtStatus("");
                  }}
                  className="mt-3 min-h-[40px] rounded-lg border border-[#1E3A6D] px-4 text-sm font-semibold text-[#1E3A6D] hover:bg-[#EEF2FA] cursor-pointer"
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Mobile / Foldable / Tablet Cards (< 1024px) */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:hidden">
                {filteredTests.map((t) => (
                  <article
                    key={t.id}
                    className="flex flex-col gap-3 rounded-xl border border-[#E5E7EC] bg-white p-3.5 sm:p-4"
                  >
                    <div className="flex items-start justify-between gap-2.5 border-b border-[#E5E7EC] pb-2.5">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EEF2FA] text-[#1E3A6D]">
                          <FlaskConical
                            className="h-4 w-4"
                            aria-hidden="true"
                          />
                        </span>
                        <div className="min-w-0">
                          <h2 className="text-[14px] font-bold text-[#0C1B42] break-words">
                            {t.n}
                          </h2>
                          <p className="text-xs text-[#5F6678] break-words">
                            {t.d}
                          </p>
                        </div>
                      </div>
                      {t.p == null ? (
                        <span className="shrink-0 rounded-full border border-[#F0D99B] bg-[#FFF8E8] px-2.5 py-0.5 text-[11px] font-semibold text-[#8A5A00]">
                          Waiting
                        </span>
                      ) : t.on ? (
                        <span className="shrink-0 rounded-full border border-[#C6E8D2] bg-[#E7F5EC] px-2.5 py-0.5 text-[11px] font-semibold text-[#17693A]">
                          Live
                        </span>
                      ) : (
                        <span className="shrink-0 rounded-full border border-[#F5CACA] bg-[#FCECEC] px-2.5 py-0.5 text-[11px] font-semibold text-[#A82020]">
                          Hidden
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <span className="inline-flex items-center rounded-md bg-[#F1F2F6] px-2.5 py-1 text-xs font-medium text-[#4F5870] break-words">
                        {t.sm}
                      </span>
                      <span className="inline-flex items-center rounded-md bg-[#F1F2F6] px-2.5 py-1 text-xs font-medium text-[#4F5870]">
                        {t.days} {t.days === 1 ? "day" : "days"}
                      </span>
                      <span className="inline-flex items-center rounded-md bg-[#F1F2F6] px-2.5 py-1 text-xs font-medium tabular-nums text-[#4F5870]">
                        {t.g}% GST
                      </span>
                    </div>

                    <div className="mt-auto flex items-center justify-between gap-3 border-t border-[#E5E7EC] pt-2.5">
                      <div>
                        <div className="text-[11px] font-medium text-[#5F6678]">
                          Your rate
                        </div>
                        <div className="text-[17px] font-bold tabular-nums text-[#0C1B42]">
                          {inr(t.c)}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openTestForm(t)}
                          aria-label={`Edit ${t.n}`}
                          title="Edit"
                          className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#E5E7EC] bg-white text-[#4F5870] transition-colors hover:border-[#1E3A6D] hover:text-[#1E3A6D] cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </button>
                        {t.p != null && (
                          <button
                            type="button"
                            onClick={() => handleToggleTest(t)}
                            aria-label={`${t.on ? "Hide" : "Show"} ${t.n}`}
                            title={t.on ? "Hide" : "Show"}
                            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#E5E7EC] bg-white text-[#4F5870] transition-colors hover:border-[#1E3A6D] hover:text-[#1E3A6D] cursor-pointer"
                          >
                            {t.on ? (
                              <CircleMinus
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                            ) : (
                              <Eye className="h-4 w-4" aria-hidden="true" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>

              {/* Desktop Table (>= 1024px) */}
              <div className="hidden overflow-x-auto rounded-xl border border-[#E5E7EC] bg-white lg:block">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="sticky top-0 z-10 bg-[#1E3A6D] text-[13px] font-semibold text-white">
                      <th className="px-4 py-3.5">Test</th>
                      <th className="px-4 py-3.5">Department</th>
                      <th className="px-4 py-3.5">Sample</th>
                      <th className="px-4 py-3.5 text-right">Report in</th>
                      <th className="px-4 py-3.5 text-right">Your rate</th>
                      <th className="px-4 py-3.5 text-right">GST</th>
                      <th className="px-4 py-3.5 text-center">Status</th>
                      <th className="px-4 py-3.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EC]">
                    {filteredTests.map((t) => (
                      <tr
                        key={t.id}
                        className="transition-colors hover:bg-[#FAFAF8]"
                      >
                        <td className="px-4 py-3.5 font-semibold text-[#0C1B42]">
                          {t.n}
                        </td>
                        <td className="px-4 py-3.5 text-[#4F5870]">{t.d}</td>
                        <td className="px-4 py-3.5 text-[#4F5870]">{t.sm}</td>
                        <td className="px-4 py-3.5 text-right whitespace-nowrap text-[#4F5870]">
                          {t.days} {t.days === 1 ? "day" : "days"}
                        </td>
                        <td className="px-4 py-3.5 text-right font-bold tabular-nums text-[#0C1B42] whitespace-nowrap">
                          {inr(t.c)}
                        </td>
                        <td className="px-4 py-3.5 text-right tabular-nums text-[#4F5870]">
                          {t.g}%
                        </td>
                        <td className="px-4 py-3.5 text-center whitespace-nowrap">
                          {t.p == null ? (
                            <span className="inline-block rounded-full border border-[#F0D99B] bg-[#FFF8E8] px-2.5 py-0.5 text-xs font-semibold text-[#8A5A00]">
                              Waiting for AVMLabs
                            </span>
                          ) : t.on ? (
                            <span className="inline-block rounded-full border border-[#C6E8D2] bg-[#E7F5EC] px-2.5 py-0.5 text-xs font-semibold text-[#17693A]">
                              Live
                            </span>
                          ) : (
                            <span className="inline-block rounded-full border border-[#F5CACA] bg-[#FCECEC] px-2.5 py-0.5 text-xs font-semibold text-[#A82020]">
                              Hidden
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => openTestForm(t)}
                              aria-label={`Edit ${t.n}`}
                              title="Edit"
                              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#E5E7EC] bg-white text-[#4F5870] transition-colors hover:border-[#1E3A6D] hover:text-[#1E3A6D] cursor-pointer"
                            >
                              <Pencil className="h-4 w-4" aria-hidden="true" />
                            </button>
                            {t.p != null && (
                              <button
                                type="button"
                                onClick={() => handleToggleTest(t)}
                                aria-label={`${t.on ? "Hide" : "Show"} ${t.n}`}
                                title={t.on ? "Hide" : "Show"}
                                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#E5E7EC] bg-white text-[#4F5870] transition-colors hover:border-[#1E3A6D] hover:text-[#1E3A6D] cursor-pointer"
                              >
                                {t.on ? (
                                  <CircleMinus
                                    className="h-4 w-4"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Eye className="h-4 w-4" aria-hidden="true" />
                                )}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* REJECT SAMPLE MODAL */}
      <Modal
        open={!!rejSample}
        onClose={() => setRejSample(null)}
        title={rejSample ? `Reject sample ${rejSample.sid}` : ""}
      >
        {rejSample && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              updateSampleStatus(rejSample.sid, -1, rejReason);
              setRejSample(null);
            }}
            className="grid gap-3"
          >
            <label className="grid gap-1 text-sm font-semibold text-[#0C1B42]">
              Reason
              <select
                value={rejReason}
                onChange={(e) => setRejReason(e.target.value)}
                className="min-h-[44px] rounded-lg border border-[#7F8BA3] bg-white px-3 py-2 font-normal text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
              >
                {REJECTION_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="submit"
                className="min-h-[44px] rounded-lg bg-[#1E3A6D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#162C54] cursor-pointer"
              >
                Confirm reject
              </button>
              <button
                type="button"
                onClick={() => setRejSample(null)}
                className="min-h-[44px] rounded-lg border border-[#E5E7EC] px-4 py-2 text-sm font-semibold text-[#4F5870] hover:bg-[#F1F2F6] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* UPLOAD REPORT MODAL */}
      <Modal
        open={!!repModal}
        onClose={() => setRepModal(null)}
        title={repModal ? `Report for ${repModal.sid}` : ""}
      >
        {repModal && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!repFile && !repSummary.trim()) {
                setRepErr("Add a result summary or a report file.");
                return;
              }
              if (repFile && !/\.(pdf|jpe?g|png)$/i.test(repFile.name)) {
                setRepErr("Use a PDF, JPG or PNG file.");
                return;
              }
              if (repFile && repFile.size > 10_000_000) {
                setRepErr("The file is over 10 MB.");
                return;
              }
              uploadSampleReport(repModal.sid, repSummary, repFile);
              setRepModal(null);
            }}
            className="grid gap-3"
          >
            <label className="grid gap-1 text-sm font-semibold text-[#0C1B42]">
              Result summary
              <textarea
                rows={3}
                value={repSummary}
                onChange={(e) => setRepSummary(e.target.value)}
                className="rounded-lg border border-[#7F8BA3] bg-white p-3 font-normal text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
              />
            </label>
            <label className="grid gap-1 text-sm font-semibold text-[#0C1B42]">
              Report file (PDF, JPG or PNG, max 10 MB)
              <input
                type="file"
                accept=".pdf,.jpg,.jpeg,.png"
                onChange={(e) => setRepFile(e.target.files?.[0])}
                className="rounded-lg border border-[#7F8BA3] bg-white p-2 font-normal text-[#0C1B42]"
              />
            </label>
            {repErr && (
              <p className="rounded-lg border border-[#F5CACA] bg-[#FCECEC] px-3 py-2 text-sm font-semibold text-[#A82020]">
                {repErr}
              </p>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="submit"
                className="min-h-[44px] rounded-lg bg-[#1E3A6D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#162C54] cursor-pointer"
              >
                Save report
              </button>
              <button
                type="button"
                onClick={() => setRepModal(null)}
                className="min-h-[44px] rounded-lg border border-[#E5E7EC] px-4 py-2 text-sm font-semibold text-[#4F5870] hover:bg-[#F1F2F6] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* ADD / EDIT OUTLAB TEST MODAL */}
      <Modal
        open={testModal.open}
        onClose={() => setTestModal({ open: false })}
        title={testModal.item ? "Edit test/service" : "Add test/service"}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveTest(testModal.item?.id || null, {
              ol: currentOutlab.id,
              n: testForm.n,
              d: testForm.d,
              sm: testForm.sm,
              sac: testModal.item?.sac,
              g: testModal.item?.g,
              days: Number(testForm.days),
              c: Number(testForm.c),
              p: testModal.item ? testModal.item.p : null,
            });
            setTestModal({ open: false });
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <label className="grid gap-1 text-sm font-semibold text-[#0C1B42] sm:col-span-2">
            Test/service name
            <input
              required
              value={testForm.n}
              onChange={(e) => setTestForm({ ...testForm, n: e.target.value })}
              className="min-h-[44px] rounded-lg border border-[#7F8BA3] bg-white px-3 py-2 font-normal text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold text-[#0C1B42]">
            Department
            <input
              required
              value={testForm.d}
              onChange={(e) => setTestForm({ ...testForm, d: e.target.value })}
              className="min-h-[44px] rounded-lg border border-[#7F8BA3] bg-white px-3 py-2 font-normal text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold text-[#0C1B42]">
            Report in (days)
            <input
              required
              type="number"
              min="1"
              value={testForm.days}
              onChange={(e) =>
                setTestForm({ ...testForm, days: e.target.value })
              }
              className="min-h-[44px] rounded-lg border border-[#7F8BA3] bg-white px-3 py-2 font-normal text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold text-[#0C1B42] sm:col-span-2">
            Sample and storage
            <input
              required
              value={testForm.sm}
              onChange={(e) => setTestForm({ ...testForm, sm: e.target.value })}
              className="min-h-[44px] rounded-lg border border-[#7F8BA3] bg-white px-3 py-2 font-normal text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold text-[#0C1B42] sm:col-span-2">
            Your rate (₹)
            <input
              required
              type="number"
              min="0"
              step="0.01"
              value={testForm.c}
              onChange={(e) => setTestForm({ ...testForm, c: e.target.value })}
              className="min-h-[44px] rounded-lg border border-[#7F8BA3] bg-white px-3 py-2 font-normal text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
            />
          </label>
          <div className="mt-2 flex flex-wrap gap-2 sm:col-span-2">
            <button
              type="submit"
              className="min-h-[44px] rounded-lg bg-[#1E3A6D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#162C54] cursor-pointer"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setTestModal({ open: false })}
              className="min-h-[44px] rounded-lg border border-[#E5E7EC] px-4 py-2 text-sm font-semibold text-[#4F5870] hover:bg-[#F1F2F6] cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      </Modal>

      {/* CSV IMPORT MODAL */}
      <Modal
        open={csvOpen}
        onClose={() => setCsvOpen(false)}
        title={`Import tests CSV (${currentOutlab.n})`}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const input = e.currentTarget.elements.namedItem(
              "csvFile"
            ) as HTMLInputElement;
            const file = input?.files?.[0];
            if (!file) return;
            const res = await importTestsCsv(currentOutlab.id, file, false);
            if (res.ok) setCsvOpen(false);
          }}
          className="grid gap-3"
        >
          <label className="grid gap-1 text-sm font-semibold text-[#0C1B42]">
            CSV file made from the template
            <input
              required
              name="csvFile"
              type="file"
              accept=".csv"
              className="rounded-lg border border-[#7F8BA3] bg-white p-2 font-normal text-[#0C1B42]"
            />
          </label>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="submit"
              className="min-h-[44px] rounded-lg bg-[#1E3A6D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#162C54] cursor-pointer"
            >
              Import
            </button>
            <button
              type="button"
              onClick={() => setCsvOpen(false)}
              className="min-h-[44px] rounded-lg border border-[#E5E7EC] px-4 py-2 text-sm font-semibold text-[#4F5870] hover:bg-[#F1F2F6] cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      </Modal>
    </section>
  );
}
