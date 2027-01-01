"use client";

import React, { useMemo, useState } from "react";
import {
  Building2,
  CircleMinus,
  Download,
  Eye,
  FileCheck2,
  FlaskConical,
  Inbox,
  IndianRupee,
  Loader2,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  TestTubeDiagonal,
  Upload,
  User,
} from "lucide-react";
import { REJECTION_OTHER_MAX, REJECTION_REASONS, buildRejectionReason } from "@/lib/constants";
import { validateCsvFile, validateReportFile } from "@/lib/files";
import { formatDate, inr, matchesQuery } from "@/lib/format";
import { useVMart } from "@/lib/store";
import { ImportResult, LabTest, TestOrder, TestSample } from "@/types/vmart";
import { Modal } from "../SharedUI";
import {
  STATUS_RECEIVED,
  STATUS_REPORT_READY,
  SampleReportActions,
  SampleStatusSelect,
  TestStatusBadge,
  istDay,
  maskPhone,
  sampleStatusBadgeClass,
  sampleStatusLabel,
  shouldMaskPhone,
  testState,
} from "./SampleControls";

/** Select value used for the free-text rejection reason (FO-10). */
const REJECT_OTHER = "__other__";
const MAX_SUMMARY = 4000;
/** Server limits (TestOutlabUpsertRequest). */
const MAX_TEST_NAME = 200;
const MAX_DEPARTMENT = 100;
const MAX_SAMPLE_STORAGE = 300;
const MIN_TAT_DAYS = 1;
const MAX_TAT_DAYS = 180;
const MIN_RATE = 1;
const MAX_RATE = 10_000_000;

const inputClass =
  "min-h-[44px] rounded-lg border border-[#7F8BA3] bg-white px-3 py-2 font-normal text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]";
const primaryBtn =
  "inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1E3A6D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#162C54] cursor-pointer disabled:cursor-wait disabled:opacity-60";
const secondaryBtn =
  "min-h-[44px] rounded-lg border border-[#E5E7EC] px-4 py-2 text-sm font-semibold text-[#4F5870] hover:bg-[#F1F2F6] cursor-pointer disabled:cursor-not-allowed disabled:opacity-60";

function InlineError({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-lg border border-[#F5CACA] bg-[#FCECEC] px-3 py-2 text-sm font-semibold text-[#A82020]">
      {message}
    </p>
  );
}

/**
 * FO-09: full mobile only while the sample is being worked on. After Report
 * ready / Rejected the API sends a masked number (serverMasked); "Show number"
 * fetches the full number for this sample (audited, 5 per minute). The number
 * is kept in this component's state only and never stored.
 */
function PatientPhone({
  phone,
  status,
  sampleId,
  serverMasked,
}: {
  phone: string;
  status: number;
  sampleId: string;
  serverMasked?: boolean;
}) {
  const { revealPatientPhone } = useVMart();
  const [revealed, setRevealed] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  if (!phone) return null;

  const tel = (p: string) => (
    <a href={`tel:${p.replace(/\s+/g, "")}`} className="tabular-nums hover:text-[#1E3A6D] hover:underline">
      {p}
    </a>
  );
  if (revealed) return tel(revealed);

  const masked = !!serverMasked || shouldMaskPhone(status);
  if (!masked) return tel(phone);

  const show = async () => {
    setLoading(true);
    const res = await revealPatientPhone(sampleId);
    setLoading(false);
    if (res.ok && res.data) setRevealed(res.data);
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      <span className="tabular-nums" title="Hidden after the report is ready or the sample is rejected">
        {serverMasked ? phone : maskPhone(phone)}
      </span>
      <button
        type="button"
        disabled={loading}
        onClick={() => void show()}
        aria-label={`Show the patient's number for ${sampleId}`}
        className="font-semibold text-[#1E3A6D] underline underline-offset-2 cursor-pointer disabled:cursor-wait disabled:opacity-60"
      >
        {loading ? "Loading…" : "Show number"}
      </button>
    </span>
  );
}

/** Summary-only and file reports both show the result summary text (FO-02). */
function ResultSummary({ sample }: { sample: TestSample }) {
  if (sample.s !== STATUS_REPORT_READY || !sample.res) return null;
  return (
    <div className="mt-1 line-clamp-3 whitespace-pre-line break-words text-xs text-[#17693A]" title={sample.res}>
      Result: {sample.res}
    </div>
  );
}

export function OutlabPortal() {
  const {
    user,
    activeTab,
    tests,
    orders,
    getLab,
    getOutlab,
    saveTest,
    toggleTest,
    importTestsCsv,
    updateSampleStatus,
    uploadSampleReport,
    exportSamplesCsv,
    downloadReport,
    downloadCsvTemplate,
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
  const [mtStatus, setMtStatus] = useState<"" | "live" | "waiting" | "hidden">("");

  // In-flight flags
  const [statusBusySid, setStatusBusySid] = useState<string | null>(null);
  const [viewingSid, setViewingSid] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [toggleBusyId, setToggleBusyId] = useState<string | null>(null);

  // Reject modal
  const [rejSample, setRejSample] = useState<TestSample | null>(null);
  const [rejReason, setRejReason] = useState<string>(REJECTION_REASONS[0]);
  const [rejOther, setRejOther] = useState("");
  const [rejErr, setRejErr] = useState("");
  const [rejBusy, setRejBusy] = useState(false);

  // Report modal
  const [repModal, setRepModal] = useState<TestSample | null>(null);
  const [repSummary, setRepSummary] = useState("");
  const [repFile, setRepFile] = useState<File | undefined>(undefined);
  const [repErr, setRepErr] = useState("");
  const [repBusy, setRepBusy] = useState(false);

  // Test modal
  const [testModal, setTestModal] = useState<{ open: boolean; item?: LabTest }>({ open: false });
  const [testForm, setTestForm] = useState({ n: "", d: "", sm: "", days: "3", c: "" });
  const [testErr, setTestErr] = useState("");
  const [testBusy, setTestBusy] = useState(false);

  // CSV import modal
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvFile, setCsvFile] = useState<File | undefined>(undefined);
  const [csvErr, setCsvErr] = useState("");
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvResult, setCsvResult] = useState<ImportResult | null>(null);

  const allMySamples = useMemo(() => {
    if (!currentOutlab) return [];
    return orders.flatMap((o) =>
      o.k === "t"
        ? o.sm.filter((x) => x.ol === currentOutlab.id).map((x) => ({ order: o as TestOrder, sample: x }))
        : []
    );
  }, [orders, currentOutlab]);

  const filteredSamples = useMemo(() => {
    return allMySamples.filter(({ order, sample }) => {
      // FO-13: IST calendar day, same as the API's from/to filter.
      const day = istDay(order.on);
      return (
        matchesQuery(order.pat.n + sample.sid + sample.n + order.pat.ref + order.id, sq) &&
        (!ss || String(sample.s) === ss) &&
        (!fromDate || day >= fromDate) &&
        (!toDate || day <= toDate)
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
      return !mtStatus || testState(t) === mtStatus;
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
    s4: allMySamples.filter((z) => z.sample.s === STATUS_REPORT_READY).length,
    rej: allMySamples.filter((z) => z.sample.s < 0).length,
    inProg: allMySamples.filter((z) => z.sample.s > 0 && z.sample.s < STATUS_REPORT_READY).length,
    // Own rate only (never a lab price). All time, not the AVMLabs payable figure (FO-11).
    earnings: allMySamples
      .filter((z) => z.sample.s === STATUS_REPORT_READY)
      .reduce((a, z) => a + z.sample.c, 0),
  };

  const testCounts = {
    all: outlabTests.length,
    live: outlabTests.filter((t) => testState(t) === "live").length,
    waiting: outlabTests.filter((t) => testState(t) === "waiting").length,
    hidden: outlabTests.filter((t) => testState(t) === "hidden").length,
  };

  const labLabel = (order: TestOrder) => {
    const l = getLab(order.lab);
    return l ? `${l.n}, ${l.city}` : order.labName || order.lab;
  };

  // FO-01: server export (audited) with the current filters.
  const handleDownloadOrderList = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await exportSamplesCsv({
        q: sq.trim() || undefined,
        status: ss === "" ? undefined : Number(ss),
        from: fromDate || undefined,
        to: toDate || undefined,
      });
    } finally {
      setExporting(false);
    }
  };

  const handleViewReport = async (sample: TestSample) => {
    if (viewingSid) return;
    setViewingSid(sample.sid);
    try {
      await downloadReport(sample.sid, "open");
    } finally {
      setViewingSid(null);
    }
  };

  // FO-04: next step only, no optimistic change (the select stays on the server value).
  const handleAdvance = async (sample: TestSample, next: number) => {
    if (statusBusySid) return;
    setStatusBusySid(sample.sid);
    try {
      await updateSampleStatus(sample.sid, next);
    } finally {
      setStatusBusySid(null);
    }
  };

  const openRejectModal = (sample: TestSample) => {
    setRejSample(sample);
    setRejReason(REJECTION_REASONS[0]);
    setRejOther("");
    setRejErr("");
  };

  const closeRejectModal = () => {
    if (!rejBusy) setRejSample(null);
  };

  const submitReject = async () => {
    if (!rejSample || rejBusy) return;
    const reason =
      rejReason === REJECT_OTHER ? buildRejectionReason("Other", rejOther) : buildRejectionReason(rejReason);
    if (!reason) {
      setRejErr(`Describe the reason (up to ${REJECTION_OTHER_MAX} characters).`);
      return;
    }
    setRejErr("");
    setRejBusy(true);
    try {
      const res = await updateSampleStatus(rejSample.sid, -1, reason);
      if (res.ok) setRejSample(null);
      else setRejErr(res.error || "The sample could not be rejected.");
    } finally {
      setRejBusy(false);
    }
  };

  const openReportModal = (sample: TestSample) => {
    if (sample.s < STATUS_RECEIVED) return;
    setRepModal(sample);
    setRepSummary(sample.res);
    setRepFile(undefined);
    setRepErr("");
  };

  const closeReportModal = () => {
    if (!repBusy) setRepModal(null);
  };

  const submitReport = async () => {
    if (!repModal || repBusy) return;
    if (repModal.s >= 0 && repModal.s < STATUS_RECEIVED) {
      setRepErr("Mark the sample as Received before uploading the report.");
      return;
    }
    if (!repFile && !repSummary.trim()) {
      setRepErr("Add a result summary or a report file.");
      return;
    }
    if (repFile) {
      const fileErr = validateReportFile(repFile);
      if (fileErr) {
        setRepErr(fileErr);
        return;
      }
    }
    setRepErr("");
    setRepBusy(true);
    try {
      const res = await uploadSampleReport(repModal.sid, repSummary, repFile);
      if (res.ok) setRepModal(null);
      else setRepErr(res.error || "The report could not be uploaded.");
    } finally {
      setRepBusy(false);
    }
  };

  const openTestForm = (t?: LabTest) => {
    setTestForm(
      t ? { n: t.n, d: t.d, sm: t.sm, days: String(t.days), c: String(t.c) } : { n: "", d: "", sm: "", days: "3", c: "" }
    );
    setTestErr("");
    setTestModal({ open: true, item: t });
  };

  const closeTestModal = () => {
    if (!testBusy) setTestModal({ open: false });
  };

  const submitTest = async () => {
    if (testBusy) return;
    const n = testForm.n.trim();
    const d = testForm.d.trim();
    const sm = testForm.sm.trim();
    const days = Number(testForm.days);
    const rate = Number(testForm.c);
    if (!n || !d || !sm) {
      setTestErr("Fill in the name, department and sample and storage.");
      return;
    }
    if (!Number.isInteger(days) || days < MIN_TAT_DAYS || days > MAX_TAT_DAYS) {
      setTestErr(`Report in (days) must be a whole number from ${MIN_TAT_DAYS} to ${MAX_TAT_DAYS}.`);
      return;
    }
    if (!Number.isFinite(rate) || rate < MIN_RATE || rate > MAX_RATE) {
      setTestErr(`Your rate must be at least ₹${MIN_RATE}.`);
      return;
    }
    setTestErr("");
    setTestBusy(true);
    try {
      // Outlab payload: name, department, sample, TAT and own rate only. No lab price.
      const res = await saveTest(testModal.item?.id || null, { ol: currentOutlab.id, n, d, sm, days, c: rate });
      if (res.ok) setTestModal({ open: false });
      else setTestErr(res.error || "The test could not be saved.");
    } finally {
      setTestBusy(false);
    }
  };

  // FO-06: await the server; the store updates the row from the response.
  const handleToggleTest = async (t: LabTest) => {
    if (toggleBusyId) return;
    if (t.on) {
      const ok = window.confirm(
        `Turn off "${t.n}"? Labs will not be able to order it. Existing orders and invoices will be kept.`
      );
      if (!ok) return;
    }
    setToggleBusyId(t.id);
    try {
      await toggleTest(t.id);
    } finally {
      setToggleBusyId(null);
    }
  };

  const openCsvModal = () => {
    setCsvFile(undefined);
    setCsvErr("");
    setCsvResult(null);
    setCsvOpen(true);
  };

  const closeCsvModal = () => {
    if (!csvBusy) setCsvOpen(false);
  };

  const submitCsv = async () => {
    if (csvBusy) return;
    if (!csvFile) {
      setCsvErr("Choose a CSV file.");
      return;
    }
    const fileErr = validateCsvFile(csvFile);
    if (fileErr) {
      setCsvErr(fileErr);
      return;
    }
    setCsvErr("");
    setCsvResult(null);
    setCsvBusy(true);
    try {
      const res = await importTestsCsv(currentOutlab.id, csvFile, false);
      if (res.ok && res.data) setCsvResult(res.data);
      else if (!res.ok) setCsvErr(res.error || "The file could not be imported.");
    } finally {
      setCsvBusy(false);
    }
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

  const testChips: { label: string; value: "" | "live" | "waiting" | "hidden"; count: number }[] = [
    { label: "All", value: "", count: testCounts.all },
    { label: "Live", value: "live", count: testCounts.live },
    { label: "Waiting for AVMLabs", value: "waiting", count: testCounts.waiting },
    { label: "Not live", value: "hidden", count: testCounts.hidden },
  ];

  const renderToggleButton = (t: LabTest) => {
    const busy = toggleBusyId === t.id;
    const label = t.on ? "Turn off" : "Turn on";
    return (
      <button
        type="button"
        onClick={() => handleToggleTest(t)}
        disabled={!!toggleBusyId}
        aria-label={`${label} ${t.n}`}
        title={label}
        className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#E5E7EC] bg-white text-[#4F5870] transition-colors hover:border-[#1E3A6D] hover:text-[#1E3A6D] cursor-pointer disabled:cursor-wait disabled:opacity-60"
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : t.on ? (
          <CircleMinus className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Eye className="h-4 w-4" aria-hidden="true" />
        )}
      </button>
    );
  };

  const renderEditButton = (t: LabTest) => (
    <button
      type="button"
      onClick={() => openTestForm(t)}
      aria-label={`Edit ${t.n}`}
      title="Edit"
      className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#E5E7EC] bg-white text-[#4F5870] transition-colors hover:border-[#1E3A6D] hover:text-[#1E3A6D] cursor-pointer"
    >
      <Pencil className="h-4 w-4" aria-hidden="true" />
    </button>
  );

  return (
    <section
      key={activeTab}
      style={{ fontFamily: "var(--font-geist), var(--font-inter), sans-serif" }}
      className="vmart-fade-up mx-auto max-w-[1280px] px-4 py-4 pb-[max(32px,env(safe-area-inset-bottom))] sm:px-6 sm:py-5 lg:px-8"
    >
      {/* SAMPLES QUEUE */}
      {activeTab === "samples" && (
        <div className="space-y-3.5 sm:space-y-4">
          <div className="flex items-start justify-between gap-3 sm:items-end">
            <div className="min-w-0">
              <h1 className="text-[24px] font-bold leading-tight tracking-[-0.02em] text-[#0C1B42] sm:text-[30px]">
                Test/service orders
              </h1>
              <div className="mt-2 rounded-full bg-[#BA8835]" style={{ width: 46, height: 3 }} aria-hidden="true" />
            </div>

            <button
              type="button"
              onClick={handleDownloadOrderList}
              disabled={exporting}
              title="Download order list CSV (uses the current filters)"
              aria-label="Download order list CSV"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1E3A6D] text-sm font-semibold text-white transition-colors hover:bg-[#162C54] cursor-pointer disabled:cursor-wait disabled:opacity-60 sm:h-auto sm:min-h-[42px] sm:w-auto sm:px-4 sm:py-2"
            >
              {exporting ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">Download order list</span>
            </button>
          </div>

          {/* KPIs */}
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
              <div className="flex items-start gap-2 text-xs font-medium text-[#5F6678]">
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#F1F2F6] text-[#4F5870]">
                  <IndianRupee className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="leading-tight">Earned (reports ready, all time)</span>
              </div>
              <div className="mt-1.5 text-[19px] font-bold leading-none tabular-nums text-[#0C1B42] sm:text-2xl">
                {inr(sampleCounts.earnings)}
              </div>
            </div>
          </div>

          {/* Filters */}
          <div className="space-y-2.5">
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
                  maxLength={100}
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
                {hasDateFilters && <span className="h-2 w-2 rounded-full bg-[#BA8835]" aria-hidden="true" />}
              </button>
            </div>

            {showDates && (
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-[#E5E7EC] bg-white p-3 md:hidden">
                <label className="grid gap-1 text-[11px] font-semibold text-[#4F5870]">
                  Ordered from (IST)
                  <input
                    type="date"
                    value={fromDate}
                    max={toDate || undefined}
                    onChange={(e) => setFromDate(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-[#7F8BA3] bg-white px-2 text-xs font-normal text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
                  />
                </label>
                <label className="grid gap-1 text-[11px] font-semibold text-[#4F5870]">
                  Ordered to (IST)
                  <input
                    type="date"
                    value={toDate}
                    min={fromDate || undefined}
                    onChange={(e) => setToDate(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-[#7F8BA3] bg-white px-2 text-xs font-normal text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
                  />
                </label>
              </div>
            )}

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
                  maxLength={100}
                  placeholder="Patient, sample or test"
                  aria-label="Search samples"
                  className="min-h-[44px] w-full rounded-lg border border-[#7F8BA3] bg-white pl-9 pr-3 py-2 text-sm text-[#0C1B42] placeholder:text-[#6B7287] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
                />
              </div>
              <input
                type="date"
                value={fromDate}
                max={toDate || undefined}
                onChange={(e) => setFromDate(e.target.value)}
                aria-label="Ordered from (IST)"
                title="Ordered from (IST)"
                className="min-h-[44px] w-full rounded-lg border border-[#7F8BA3] bg-white px-3 text-sm text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
              />
              <input
                type="date"
                value={toDate}
                min={fromDate || undefined}
                onChange={(e) => setToDate(e.target.value)}
                aria-label="Ordered to (IST)"
                title="Ordered to (IST)"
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
                    <span className={`tabular-nums ${active ? "text-white/85" : "text-[#5F6678]"}`}>{chip.count}</span>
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
              <p className="text-sm font-medium text-[#4F5870]">No samples match your filters.</p>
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
              {/* Cards (< 1024px) */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:hidden">
                {filteredSamples.map(({ order, sample }) => (
                  <article
                    key={sample.sid}
                    className="flex flex-col gap-3 rounded-xl border border-[#E5E7EC] bg-white p-3.5 sm:p-4"
                  >
                    <div className="flex items-start justify-between gap-2 border-b border-[#E5E7EC] pb-2.5">
                      <div className="min-w-0">
                        <div className="text-[15px] font-bold text-[#0C1B42]">{sample.sid}</div>
                        <div className="text-xs text-[#5F6678]">
                          {order.id} · {formatDate(order.on)}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${sampleStatusBadgeClass(sample.s)}`}
                      >
                        {sampleStatusLabel(sample.s)}
                      </span>
                    </div>

                    <div className="space-y-2 text-[13px]">
                      <div className="flex items-start gap-2.5">
                        <User className="mt-0.5 h-4 w-4 shrink-0 text-[#5F6678]" aria-hidden="true" />
                        <div className="min-w-0">
                          <div className="font-semibold text-[#0C1B42] break-words">{order.pat.n}</div>
                          <div className="text-xs text-[#5F6678]">
                            {order.pat.age}, {order.pat.sex}
                            {order.pat.ph ? (
                              <>
                                {" · "}
                                <PatientPhone
                                  phone={order.pat.ph}
                                  status={sample.s}
                                  sampleId={sample.sid}
                                  serverMasked={order.pat.phMasked}
                                />
                              </>
                            ) : null}
                            {" · Ref "}
                            {order.pat.ref}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-start gap-2.5">
                        <TestTubeDiagonal className="mt-0.5 h-4 w-4 shrink-0 text-[#5F6678]" aria-hidden="true" />
                        <div className="min-w-0">
                          <div className="font-semibold text-[#0C1B42] break-words">{sample.n}</div>
                          <div className="text-xs text-[#5F6678] break-words">{sample.sm}</div>
                          <ResultSummary sample={sample} />
                        </div>
                      </div>

                      <div className="flex items-start gap-2.5">
                        <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-[#5F6678]" aria-hidden="true" />
                        <div className="min-w-0 text-xs text-[#4F5870] break-words">{labLabel(order)}</div>
                      </div>

                      {sample.s < 0 && sample.why && (
                        <div className="rounded-lg bg-[#FCECEC] px-3 py-2 text-xs text-[#A82020]">
                          Reason: {sample.why}
                        </div>
                      )}
                    </div>

                    {sample.s >= 0 && (
                      <div className="mt-auto flex items-center justify-between gap-2 border-t border-[#E5E7EC] pt-2.5">
                        {sample.s < STATUS_REPORT_READY ? (
                          <SampleStatusSelect
                            compact
                            sample={sample}
                            busy={statusBusySid === sample.sid}
                            onAdvance={(next) => handleAdvance(sample, next)}
                            onReject={() => openRejectModal(sample)}
                          />
                        ) : (
                          <span className="text-xs font-medium text-[#5F6678]">Report ready</span>
                        )}
                        <SampleReportActions
                          variant="card"
                          sample={sample}
                          viewing={viewingSid === sample.sid}
                          onView={() => handleViewReport(sample)}
                          onUpload={() => openReportModal(sample)}
                        />
                      </div>
                    )}
                  </article>
                ))}
              </div>

              {/* Table (>= 1024px) */}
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
                    {filteredSamples.map(({ order, sample }) => (
                      <tr key={sample.sid} className="transition-colors hover:bg-[#FAFAF8]">
                        <td className="px-4 py-3.5 align-top whitespace-nowrap">
                          <div className="font-bold text-[#0C1B42]">{sample.sid}</div>
                          <div className="text-xs text-[#5F6678]">{formatDate(order.on)}</div>
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          <div className="font-semibold text-[#0C1B42]">{order.pat.n}</div>
                          <div className="text-xs text-[#5F6678]">
                            {order.pat.age}, {order.pat.sex}
                          </div>
                          {order.pat.ph && (
                            <div className="text-xs text-[#5F6678]">
                              <PatientPhone
                                phone={order.pat.ph}
                                status={sample.s}
                                sampleId={sample.sid}
                                serverMasked={order.pat.phMasked}
                              />
                            </div>
                          )}
                          <div className="text-xs text-[#5F6678]">Ref {order.pat.ref}</div>
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          <div className="font-medium text-[#0C1B42]">{sample.n}</div>
                          <div className="text-xs text-[#5F6678]">{sample.sm}</div>
                          <ResultSummary sample={sample} />
                        </td>
                        <td className="px-4 py-3.5 align-top text-[#4F5870]">{labLabel(order)}</td>
                        <td className="px-4 py-3.5 align-top text-center">
                          {sample.s < 0 || sample.s >= STATUS_REPORT_READY ? (
                            <div>
                              <span
                                className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${sampleStatusBadgeClass(sample.s)}`}
                              >
                                {sampleStatusLabel(sample.s)}
                              </span>
                              {sample.s < 0 && sample.why && (
                                <div className="mt-1 text-xs text-[#5F6678]">{sample.why}</div>
                              )}
                            </div>
                          ) : (
                            <SampleStatusSelect
                              sample={sample}
                              busy={statusBusySid === sample.sid}
                              onAdvance={(next) => handleAdvance(sample, next)}
                              onReject={() => openRejectModal(sample)}
                            />
                          )}
                        </td>
                        <td className="px-4 py-3.5 align-top text-right whitespace-nowrap">
                          <SampleReportActions
                            variant="table"
                            sample={sample}
                            viewing={viewingSid === sample.sid}
                            onView={() => handleViewReport(sample)}
                            onUpload={() => openReportModal(sample)}
                          />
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

      {/* MY TESTS / SERVICES */}
      {activeTab === "my-tests" && (
        <div className="space-y-3.5 sm:space-y-4">
          <div className="flex items-start justify-between gap-2.5 sm:items-end">
            <div className="min-w-0">
              <h1 className="text-[24px] font-bold leading-tight tracking-[-0.02em] text-[#0C1B42] sm:text-[30px]">
                My tests/services
              </h1>
              <div className="mt-2 rounded-full bg-[#BA8835]" style={{ width: 46, height: 3 }} aria-hidden="true" />
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => downloadCsvTemplate("outlab-tests")}
                title="CSV template"
                aria-label="Download CSV template"
                className="inline-flex h-10 w-10 items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EC] bg-white text-sm font-semibold text-[#0C1B42] hover:bg-[#F1F2F6] cursor-pointer sm:h-auto sm:min-h-[42px] sm:w-auto sm:px-3.5 sm:py-2"
              >
                <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">CSV template</span>
              </button>
              <button
                type="button"
                onClick={openCsvModal}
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
                maxLength={100}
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
                    <span className={`tabular-nums ${active ? "text-white/85" : "text-[#5F6678]"}`}>{chip.count}</span>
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
              <p className="text-sm font-medium text-[#4F5870]">No tests match your filters.</p>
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
              {/* Cards (< 1024px) */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:hidden">
                {filteredTests.map((t) => (
                  <article
                    key={t.id}
                    className="flex flex-col gap-3 rounded-xl border border-[#E5E7EC] bg-white p-3.5 sm:p-4"
                  >
                    <div className="flex items-start justify-between gap-2.5 border-b border-[#E5E7EC] pb-2.5">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EEF2FA] text-[#1E3A6D]">
                          <FlaskConical className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <h2 className="text-[14px] font-bold text-[#0C1B42] break-words">{t.n}</h2>
                          <p className="text-xs text-[#5F6678] break-words">{t.d}</p>
                        </div>
                      </div>
                      <TestStatusBadge test={t} className="shrink-0 text-right" />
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
                        <div className="text-[11px] font-medium text-[#5F6678]">Your rate</div>
                        <div className="text-[17px] font-bold tabular-nums text-[#0C1B42]">{inr(t.c)}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        {renderEditButton(t)}
                        {renderToggleButton(t)}
                      </div>
                    </div>
                  </article>
                ))}
              </div>

              {/* Table (>= 1024px) */}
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
                      <tr key={t.id} className="transition-colors hover:bg-[#FAFAF8]">
                        <td className="px-4 py-3.5 font-semibold text-[#0C1B42]">{t.n}</td>
                        <td className="px-4 py-3.5 text-[#4F5870]">{t.d}</td>
                        <td className="px-4 py-3.5 text-[#4F5870]">{t.sm}</td>
                        <td className="px-4 py-3.5 text-right whitespace-nowrap text-[#4F5870]">
                          {t.days} {t.days === 1 ? "day" : "days"}
                        </td>
                        <td className="px-4 py-3.5 text-right font-bold tabular-nums text-[#0C1B42] whitespace-nowrap">
                          {inr(t.c)}
                        </td>
                        <td className="px-4 py-3.5 text-right tabular-nums text-[#4F5870]">{t.g}%</td>
                        <td className="px-4 py-3.5 text-center">
                          <TestStatusBadge test={t} />
                        </td>
                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-2">
                            {renderEditButton(t)}
                            {renderToggleButton(t)}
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

      {/* REJECT SAMPLE MODAL (FO-05, FO-10) */}
      <Modal open={!!rejSample} onClose={closeRejectModal} title={rejSample ? `Reject sample ${rejSample.sid}` : ""}>
        {rejSample && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitReject();
            }}
            className="grid gap-3"
          >
            <label className="grid gap-1 text-sm font-semibold text-[#0C1B42]">
              Reason
              <select
                value={rejReason}
                disabled={rejBusy}
                onChange={(e) => {
                  setRejReason(e.target.value);
                  setRejErr("");
                }}
                className={inputClass}
              >
                {REJECTION_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
                <option value={REJECT_OTHER}>Other</option>
              </select>
            </label>
            {rejReason === REJECT_OTHER && (
              <label className="grid gap-1 text-sm font-semibold text-[#0C1B42]">
                Describe the reason
                <textarea
                  required
                  rows={3}
                  value={rejOther}
                  disabled={rejBusy}
                  maxLength={REJECTION_OTHER_MAX}
                  onChange={(e) => setRejOther(e.target.value)}
                  className="rounded-lg border border-[#7F8BA3] bg-white p-3 font-normal text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
                />
                <span className="text-right text-xs font-normal text-[#5F6678]">
                  {rejOther.length}/{REJECTION_OTHER_MAX}
                </span>
              </label>
            )}
            <p className="text-xs text-[#5F6678]">
              The sample is removed from the lab&apos;s invoice. If the lab has already paid, AVMLabs issues a credit note.
            </p>
            <InlineError message={rejErr} />
            <div className="flex flex-wrap gap-2 pt-1">
              <button type="submit" disabled={rejBusy} className={primaryBtn}>
                {rejBusy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {rejBusy ? "Rejecting…" : "Confirm reject"}
              </button>
              <button type="button" disabled={rejBusy} onClick={closeRejectModal} className={secondaryBtn}>
                Cancel
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* UPLOAD REPORT MODAL (FO-03) */}
      <Modal open={!!repModal} onClose={closeReportModal} title={repModal ? `Report for ${repModal.sid}` : ""}>
        {repModal && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitReport();
            }}
            className="grid gap-3"
          >
            <label className="grid gap-1 text-sm font-semibold text-[#0C1B42]">
              Result summary
              <textarea
                rows={3}
                value={repSummary}
                disabled={repBusy}
                maxLength={MAX_SUMMARY}
                onChange={(e) => setRepSummary(e.target.value)}
                className="rounded-lg border border-[#7F8BA3] bg-white p-3 font-normal text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
              />
              <span className="text-right text-xs font-normal text-[#5F6678]">
                {repSummary.length}/{MAX_SUMMARY}
              </span>
            </label>
            <label className="grid gap-1 text-sm font-semibold text-[#0C1B42]">
              {repModal.hasReport ? "New report file (replaces the current one)" : "Report file"} (PDF, JPG or PNG, max 10 MB)
              <input
                type="file"
                disabled={repBusy}
                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  setRepFile(f);
                  setRepErr(f ? validateReportFile(f) || "" : "");
                }}
                className="rounded-lg border border-[#7F8BA3] bg-white p-2 font-normal text-[#0C1B42]"
              />
            </label>
            <InlineError message={repErr} />
            <div className="flex flex-wrap gap-2 pt-1">
              <button type="submit" disabled={repBusy} className={primaryBtn}>
                {repBusy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {repBusy ? "Uploading…" : "Save report"}
              </button>
              <button type="button" disabled={repBusy} onClick={closeReportModal} className={secondaryBtn}>
                Cancel
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* ADD / EDIT OUTLAB TEST MODAL (FO-07) */}
      <Modal
        open={testModal.open}
        onClose={closeTestModal}
        title={testModal.item ? "Edit test/service" : "Add test/service"}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitTest();
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <label className="grid gap-1 text-sm font-semibold text-[#0C1B42] sm:col-span-2">
            Test/service name
            <input
              required
              maxLength={MAX_TEST_NAME}
              disabled={testBusy}
              value={testForm.n}
              onChange={(e) => setTestForm({ ...testForm, n: e.target.value })}
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold text-[#0C1B42]">
            Department
            <input
              required
              maxLength={MAX_DEPARTMENT}
              disabled={testBusy}
              value={testForm.d}
              onChange={(e) => setTestForm({ ...testForm, d: e.target.value })}
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold text-[#0C1B42]">
            Report in (days)
            <input
              required
              type="number"
              min={MIN_TAT_DAYS}
              max={MAX_TAT_DAYS}
              step="1"
              disabled={testBusy}
              value={testForm.days}
              onChange={(e) => setTestForm({ ...testForm, days: e.target.value })}
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold text-[#0C1B42] sm:col-span-2">
            Sample and storage
            <input
              required
              maxLength={MAX_SAMPLE_STORAGE}
              disabled={testBusy}
              value={testForm.sm}
              onChange={(e) => setTestForm({ ...testForm, sm: e.target.value })}
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold text-[#0C1B42] sm:col-span-2">
            Your rate (₹)
            <input
              required
              type="number"
              min={MIN_RATE}
              max={MAX_RATE}
              step="0.01"
              disabled={testBusy}
              value={testForm.c}
              onChange={(e) => setTestForm({ ...testForm, c: e.target.value })}
              className={inputClass}
            />
          </label>
          {testModal.item?.approvedByAdmin && (
            <p className="text-xs text-[#5F6678] sm:col-span-2">
              Changing the name, department, sample or rate sends the test to AVMLabs for review. Labs cannot order it
              until the change is approved.
            </p>
          )}
          <div className="sm:col-span-2">
            <InlineError message={testErr} />
          </div>
          <div className="mt-2 flex flex-wrap gap-2 sm:col-span-2">
            <button type="submit" disabled={testBusy} className={primaryBtn}>
              {testBusy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {testBusy ? "Saving…" : "Save"}
            </button>
            <button type="button" disabled={testBusy} onClick={closeTestModal} className={secondaryBtn}>
              Cancel
            </button>
          </div>
        </form>
      </Modal>

      {/* CSV IMPORT MODAL (FO-08) */}
      <Modal open={csvOpen} onClose={closeCsvModal} title={`Import tests CSV (${currentOutlab.n})`}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitCsv();
          }}
          className="grid gap-3"
        >
          <label className="grid gap-1 text-sm font-semibold text-[#0C1B42]">
            CSV file made from the template
            <input
              required
              name="csvFile"
              type="file"
              accept=".csv,text/csv"
              disabled={csvBusy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                setCsvFile(f);
                setCsvResult(null);
                setCsvErr(f ? validateCsvFile(f) || "" : "");
              }}
              className="rounded-lg border border-[#7F8BA3] bg-white p-2 font-normal text-[#0C1B42]"
            />
          </label>
          <InlineError message={csvErr} />
          {csvResult && (
            <div className="grid gap-2 rounded-lg border border-[#E5E7EC] bg-[#FAFAF8] p-3 text-sm text-[#0C1B42]">
              <div className="flex flex-wrap gap-3 font-semibold">
                <span className="text-[#17693A]">Imported: {csvResult.imported}</span>
                <span className={csvResult.skipped ? "text-[#8A5A00]" : "text-[#4F5870]"}>
                  Skipped: {csvResult.skipped}
                </span>
              </div>
              {csvResult.message && <p className="text-xs text-[#4F5870]">{csvResult.message}</p>}
              {csvResult.errors.length > 0 && (
                <div className="max-h-48 overflow-y-auto rounded-md border border-[#F5CACA] bg-white">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-[#FCECEC] text-[#A82020]">
                        <th className="px-2 py-1.5">Row</th>
                        <th className="px-2 py-1.5">Problem</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F5CACA]">
                      {csvResult.errors.map((er, i) => (
                        <tr key={`${er.row}-${i}`}>
                          <td className="px-2 py-1 tabular-nums">{er.row}</td>
                          <td className="px-2 py-1 break-words">{er.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="submit" disabled={csvBusy} className={primaryBtn}>
              {csvBusy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {csvBusy ? "Importing…" : "Import"}
            </button>
            <button type="button" disabled={csvBusy} onClick={closeCsvModal} className={secondaryBtn}>
              {csvResult ? "Done" : "Cancel"}
            </button>
          </div>
        </form>
      </Modal>
    </section>
  );
}
