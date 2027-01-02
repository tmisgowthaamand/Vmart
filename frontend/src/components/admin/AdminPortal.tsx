"use client";

import React, { useEffect, useState } from "react";
import {
  CATEGORIES,
  getCategory,
  LOW_STOCK_THRESHOLD,
  ORDER_STATUSES,
  PAYMENT_STATUS_LABELS,
  SAMPLE_STATUSES,
} from "@/lib/constants";
import {
  buildCsvBlob,
  downloadBlob,
  formatDate,
  getOrderStatusLabel,
  getPaymentStatus,
  getSampleStatusLabel,
  inr,
  invoiceIdOf,
  matchesQuery,
} from "@/lib/format";
import { resolveMaterialPhoto } from "@/lib/materialPhotos";
import { useVMart } from "@/lib/store";
import { ClientMasterSyncResult, Lab, LabTest, Material, MaterialOrder, Order, Outlab } from "@/types/vmart";
import {
  CircleMinus,
  Download,
  Eye,
  Minus,
  Pencil,
  Plus,
  Search,
  Undo2,
  X,
} from "lucide-react";
import { OrderDetailModal } from "../OrderDetailModal";
import { MaterialThumb, PaymentStatusBadge } from "../SharedUI";
import { AuditLogSection } from "./AuditLogSection";
import { BrandScreen } from "./BrandScreen";
import { CsvImportModal, CsvImportTarget } from "./CsvImportModal";
import { InviteLinkBox, InviteModal, InviteTarget } from "./InviteModal";
import { LabFormModal } from "./LabFormModal";
import { LabPriceModal, PriceTarget } from "./LabPriceModal";
import { MaterialFormModal } from "./MaterialFormModal";
import { OutlabDocumentsModal } from "./OutlabDocumentsModal";
import { OutlabFormModal } from "./OutlabFormModal";
import { OverviewScreen } from "./OverviewScreen";
import { PaymentTarget, RecordPaymentModal } from "./RecordPaymentModal";
import { CancelOrderModal, CancelOrderTarget } from "./CancelOrderModal";
import { TestFormModal } from "./TestFormModal";
import { FormError, Pill, SyncNotice, localDay, marginColor, validateHsn } from "./adminUi";

const isLowStock = (st: number) => st > 0 && st < LOW_STOCK_THRESHOLD;

export function AdminPortal() {
  const {
    activeTab,
    setActiveTab,
    mats,
    labs,
    outs,
    tests,
    orders,
    pics,
    overview,
    gstSlabs,
    getLab,
    getOutlab,
    getLabDue,
    getOrderTotals,
    loadOverview,
    refresh,
    saveMaterial,
    toggleMaterial,
    toggleLab,
    toggleOutlab,
    toggleTest,
    syncClientMaster,
    advanceMaterialOrder,
    downloadInvoicePdf,
    downloadReport,
    downloadCsvTemplate,
    listInvoices,
    showToast,
  } = useVMart();

  // Filters
  const [matQ, setMatQ] = useState("");
  const [matCat, setMatCat] = useState("");
  const [matStock, setMatStock] = useState<"all" | "in" | "low" | "out" | "hidden">("all");
  const [matGst, setMatGst] = useState<string>("all");
  const [matCollapsed, setMatCollapsed] = useState<Record<string, boolean>>({});
  const [matSelected, setMatSelected] = useState<Set<string>>(new Set());
  const [bulkHsnOpen, setBulkHsnOpen] = useState(false);
  const [bulkHsnValue, setBulkHsnValue] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [undoHide, setUndoHide] = useState<{ id: string; name: string } | null>(null);
  const [labQ, setLabQ] = useState("");
  const [labSrc, setLabSrc] = useState("");
  const [testQ, setTestQ] = useState("");
  const [testOl, setTestOl] = useState("");
  const [moQ, setMoQ] = useState("");
  const [moSt, setMoSt] = useState("");
  const [moPay, setMoPay] = useState<"all" | "paid" | "due">("all");
  const [moLab, setMoLab] = useState("");
  const [moFrom, setMoFrom] = useState("");
  const [moTo, setMoTo] = useState("");
  const [toQ, setToQ] = useState("");
  const [toSt, setToSt] = useState("");

  // Rows with a request in flight (toggles, advance, invoice): buttons are disabled meanwhile.
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const isBusy = (key: string) => busyIds.has(key);
  const withBusy = async <T,>(key: string, fn: () => Promise<T>): Promise<T> => {
    setBusyIds((prev) => new Set(prev).add(key));
    try {
      return await fn();
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  // Client Master sync (FA-22)
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncResult, setSyncResult] = useState<ClientMasterSyncResult | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [showAudit, setShowAudit] = useState(false);

  // Modals
  const [viewOrder, setViewOrder] = useState<Order | null>(null);
  const [matModal, setMatModal] = useState<{ open: boolean; item?: Material }>({ open: false });
  const [labModal, setLabModal] = useState<{ open: boolean; item?: Lab }>({ open: false });
  const [outModal, setOutModal] = useState<{ open: boolean; item?: Outlab }>({ open: false });
  const [testModal, setTestModal] = useState<{ open: boolean; item?: LabTest }>({ open: false });
  const [priceTarget, setPriceTarget] = useState<PriceTarget | null>(null);
  const [csvTarget, setCsvTarget] = useState<CsvImportTarget | null>(null);
  const [payTarget, setPayTarget] = useState<PaymentTarget | null>(null);
  const [cancelTarget, setCancelTarget] = useState<CancelOrderTarget | null>(null);
  const [inviteTarget, setInviteTarget] = useState<InviteTarget | null>(null);
  const [docsOutlab, setDocsOutlab] = useState<Outlab | null>(null);

  // Server KPIs (FA-04) and load state (FA-19). store.tsx already fetches /admin/overview
  // in parallel inside syncRoleDataFromApi on login; sync loadState when it lands and only
  // fetch directly if it still hasn't arrived after a brief fallback delay (avoids duplicate call).
  const [loadState, setLoadState] = useState<"loading" | "error" | "ready">(overview ? "ready" : "loading");
  useEffect(() => {
    if (overview) setLoadState("ready");
  }, [overview]);
  useEffect(() => {
    if (overview) return;
    let alive = true;
    const timer = setTimeout(() => {
      void (async () => {
        const res = await loadOverview();
        if (alive) setLoadState(res.ok ? "ready" : "error");
      })();
    }, 3500);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // Run only while overview is still missing; loadOverview is recreated on every store render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overview]);
  const retryLoad = async () => {
    setLoadState("loading");
    const res = await refresh();
    const ov = res.ok ? await loadOverview() : res;
    setLoadState(ov.ok ? "ready" : "error");
  };
  const listsLoading = loadState === "loading";

  // Derived samples
  const allSamples = orders.flatMap((o) =>
    o.k === "t" ? o.sm.map((x) => ({ order: o, sample: x })) : []
  );

  // Handlers
  const openMaterialForm = (m?: Material) => setMatModal({ open: true, item: m });
  const openLabForm = (l?: Lab) => setLabModal({ open: true, item: l });
  const openOutlabForm = (o?: Outlab) => setOutModal({ open: true, item: o });
  const openTestForm = (t?: LabTest) => setTestModal({ open: true, item: t });

  const downloadInvoice = (o: Order) =>
    withBusy(`inv:${o.id}`, () => downloadInvoicePdf(invoiceIdOf(o)));

  /** FA-11: record payment for material AND test orders. amountDue comes from the server. */
  const openRecordPayment = async (o: Order) => {
    const labName = getLab(o.lab)?.n || o.labName;
    if (o.k === "m" || typeof o.amountDue === "number") {
      setPayTarget({ kind: o.k === "m" ? "materials" : "tests", orderId: o.id, amountDue: o.amountDue ?? getOrderTotals(o).total, labName });
      return;
    }
    // Admin test-order rows carry no amountDue: read it from the server invoice.
    const res = await withBusy(`pay:${o.id}`, () => listInvoices({ labId: o.lab, take: 500 }));
    const inv = res.ok ? (res.data || []).find((i) => i.orderId === o.id) : undefined;
    if (!inv) {
      showToast(res.ok ? `No invoice found for ${o.id}.` : res.error || "The invoice could not be loaded.");
      return;
    }
    if (!(inv.amountDue > 0)) {
      showToast(`Nothing is due on ${o.id}.`);
      return;
    }
    setPayTarget({ kind: "tests", orderId: o.id, amountDue: inv.amountDue, labName });
  };

  const handleSyncClientMaster = async () => {
    setSyncBusy(true);
    setSyncError(null);
    setSyncResult(null);
    const res = await syncClientMaster();
    setSyncBusy(false);
    if (res.ok && res.data) setSyncResult(res.data);
    else if (res.status === 503)
      setSyncError("The AVMLabs Client Master is not configured yet. Ask IT to add the Client Master connection, then try again.");
    else if (res.status === 502) setSyncError("The AVMLabs Client Master could not be reached. Try again later.");
    else setSyncError(res.error || "The sync failed.");
  };

  return (
    <section
      key={activeTab}
      className="vmart-fade-up mx-auto max-w-[1320px] px-3 py-5 pb-[max(28px,env(safe-area-inset-bottom))] sm:px-6 lg:px-8"
    >
      <SyncNotice state={loadState} onRetry={() => void retryLoad()} />
      {/* OVERVIEW */}
      {activeTab === "overview" && (
        <OverviewScreen
          onOpenMaterial={(m) => openMaterialForm(m)}
          onPrice={(t) => setPriceTarget(t)}
          onReviewOrders={() => {
            setMoSt("0");
            setActiveTab("all-material-orders");
          }}
          onTrackSamples={() => {
            setToSt("in-progress");
            setActiveTab("all-test-orders");
          }}
          onGoTab={setActiveTab}
        />
      )}
      {/* MATERIALS */}
      {activeTab === "materials" && (() => {
        const visibleMats = mats.filter((m) => m.on);
        const hiddenMats = mats.filter((m) => !m.on);
        const activeItemsCount = visibleMats.length;
        const hiddenCount = hiddenMats.length;
        const lowStockCount = visibleMats.filter((m) => isLowStock(m.st)).length;
        const outStockCount = visibleMats.filter((m) => m.st === 0).length;
        const isPlaceholderHsn = (hsn: string) => {
          const clean = (hsn || "").trim();
          return clean === "" || clean === "0000";
        };
        // Current slabs from /settings plus any legacy rate still on a material (FC-07).
        const gstFilterOptions = Array.from(
          new Set([...gstSlabs, ...(matStock === "hidden" ? hiddenMats : visibleMats).map((m) => m.g)])
        ).sort((a, b) => a - b);

        const hasMatFilters =
          Boolean(matQ.trim()) ||
          Boolean(matCat) ||
          matStock !== "all" ||
          matGst !== "all";

        const sourceMats = matStock === "hidden" ? hiddenMats : visibleMats;
        const filteredMats = sourceMats.filter((m) => {
          if (
            !matchesQuery(
              m.n + " " + m.id + " " + m.hsn + " " + getCategory(m.c).name + " " + m.pk,
              matQ
            )
          )
            return false;
          if (matCat && m.c !== matCat) return false;
          if (matGst !== "all" && String(m.g) !== matGst) return false;
          if (matStock === "in" && m.st < LOW_STOCK_THRESHOLD) return false;
          if (matStock === "low" && !isLowStock(m.st)) return false;
          if (matStock === "out" && m.st !== 0) return false;
          return true;
        });

        const matGroups = CATEGORIES.map((c) => ({
          cat: c,
          items: filteredMats
            .filter((m) => m.c === c.id)
            .sort((a, b) => a.n.localeCompare(b.n)),
        })).filter((g) => g.items.length > 0);

        const visibleIds = filteredMats.map((m) => m.id);
        const allVisibleSelected =
          visibleIds.length > 0 && visibleIds.every((id) => matSelected.has(id));
        const selectedCount = matSelected.size;

        const toggleSelectAll = () => {
          setMatSelected((prev) => {
            const next = new Set(prev);
            if (allVisibleSelected) {
              visibleIds.forEach((id) => next.delete(id));
            } else {
              visibleIds.forEach((id) => next.add(id));
            }
            return next;
          });
        };

        const toggleSelectOne = (id: string) => {
          setMatSelected((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          });
        };

        const clearAllFilters = () => {
          setMatQ("");
          setMatCat("");
          setMatStock("all");
          setMatGst("all");
        };

        // FA-13: one request at a time, awaited; report how many worked.
        const runBulk = async (
          targets: Material[],
          action: (m: Material) => Promise<{ ok: boolean; error?: string }>,
          done: (okCount: number) => string
        ) => {
          if (targets.length === 0 || bulkBusy) return;
          setBulkBusy(true);
          let okCount = 0;
          const failed: string[] = [];
          const failedIds = new Set<string>();
          for (const m of targets) {
            const res = await action(m);
            if (res.ok) okCount += 1;
            else {
              failed.push(`${m.n}: ${res.error || "failed"}`);
              failedIds.add(m.id);
            }
          }
          setBulkBusy(false);
          // Keep only the failed items selected so the admin can retry them.
          setMatSelected(failedIds);
          showToast(
            failed.length
              ? `${done(okCount)} ${failed.length} failed (still selected). ${failed.slice(0, 3).join("; ")}${failed.length > 3 ? " …" : ""}`
              : done(okCount)
          );
          return failed.length;
        };

        const materialInput = (m: Material, patch: Partial<Pick<Material, "hsn" | "g">>) => ({
          n: m.n,
          c: m.c,
          pk: m.pk,
          hsn: patch.hsn ?? m.hsn,
          p: m.p,
          g: patch.g ?? m.g,
          st: m.st,
        });

        const applyBulkHsn = async () => {
          const nextHsn = bulkHsnValue.trim();
          if (!nextHsn) {
            showToast("Enter an HSN code first.");
            return;
          }
          const hsnErr = validateHsn(nextHsn);
          if (hsnErr) {
            showToast(hsnErr);
            return;
          }
          const targets = mats.filter((m) => matSelected.has(m.id));
          const failedCount = await runBulk(
            targets,
            (m) => saveMaterial(m.id, materialInput(m, { hsn: nextHsn }), { version: m.version }),
            (n) => `Updated HSN to ${nextHsn} for ${n} of ${targets.length} item(s).`
          );
          if (failedCount === 0) {
            setBulkHsnOpen(false);
            setBulkHsnValue("");
          }
        };

        const applyBulkGst = async (rate: number) => {
          const targets = mats.filter((m) => matSelected.has(m.id));
          await runBulk(
            targets,
            (m) => saveMaterial(m.id, materialInput(m, { g: rate }), { version: m.version }),
            (n) => `Updated GST to ${rate}% for ${n} of ${targets.length} item(s).`
          );
        };

        const applyBulkHide = async () => {
          const isHiddenTab = matStock === "hidden";
          const targets = mats.filter(
            (m) => matSelected.has(m.id) && (isHiddenTab ? !m.on : m.on)
          );
          if (targets.length === 0) return;
          if (
            !isHiddenTab &&
            !window.confirm(
              `Hide ${targets.length} selected material(s) from the active catalog?`
            )
          )
            return;
          await runBulk(
            targets,
            (m) => toggleMaterial(m.id),
            (n) => (isHiddenTab ? `Restored ${n} material(s).` : `Hidden ${n} material(s).`)
          );
        };

        const handleSingleHide = async (m: Material) => {
          if (
            m.on &&
            !window.confirm(
              `Hide "${m.n}" (${m.id}) from the active catalog?\nYou can restore it anytime from the Hidden filter.`
            )
          ) {
            return;
          }
          const res = await withBusy(`mat:${m.id}`, () => toggleMaterial(m.id));
          if (!res.ok) return; // the store already showed the error
          setMatSelected((prev) => {
            const next = new Set(prev);
            next.delete(m.id);
            return next;
          });
          if (m.on) setUndoHide({ id: m.id, name: m.n });
          else showToast(`Restored "${m.n}" (${m.id}) to active catalog.`);
        };

        const handleUndoHide = async () => {
          if (!undoHide) return;
          const res = await withBusy(`mat:${undoHide.id}`, () => toggleMaterial(undoHide.id));
          if (res.ok) setUndoHide(null);
        };

        const formatAmount = (val: number) =>
          val.toLocaleString("en-IN", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          });

        let runningIndex = 0;

        return (
          <div
            style={{
              maxWidth: 1280,
              margin: "0 auto",
              fontFamily: "var(--font-geist), var(--font-inter), sans-serif",
            }}
            className="flex flex-col gap-4"
          >
            {/* 1. Title & Action Buttons */}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1
                  style={{
                    fontSize: 30,
                    fontWeight: 700,
                    letterSpacing: "-0.025em",
                    color: "#0C1B42",
                    lineHeight: 1.15,
                  }}
                >
                  Manage materials
                </h1>
                <div
                  aria-hidden="true"
                  style={{
                    width: 50,
                    height: 3,
                    backgroundColor: "#BA8835",
                    marginTop: 10,
                    borderRadius: 2,
                  }}
                />
              </div>

              <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
                <button
                  type="button"
                  onClick={() => void downloadCsvTemplate("materials")}
                  style={{
                    minHeight: 40,
                    border: "1px solid #D5DAE3",
                    backgroundColor: "#FFFFFF",
                    color: "#0C1B42",
                    borderRadius: 8,
                    padding: "0 14px",
                    fontSize: 13.5,
                    fontWeight: 600,
                  }}
                  className="transition hover:border-[#1E3A6D] hover:bg-[#F7F8FA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 cursor-pointer"
                >
                  CSV template
                </button>
                <button
                  type="button"
                  onClick={() => setCsvTarget({ kind: "mat", outlabId: "" })}
                  style={{
                    minHeight: 40,
                    border: "1px solid #D5DAE3",
                    backgroundColor: "#FFFFFF",
                    color: "#0C1B42",
                    borderRadius: 8,
                    padding: "0 14px",
                    fontSize: 13.5,
                    fontWeight: 600,
                  }}
                  className="transition hover:border-[#1E3A6D] hover:bg-[#F7F8FA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 cursor-pointer"
                >
                  Import CSV
                </button>
                <button
                  type="button"
                  onClick={() => openMaterialForm()}
                  style={{
                    minHeight: 42,
                    backgroundColor: "#1E3A6D",
                    color: "#FFFFFF",
                    borderRadius: 8,
                    padding: "0 16px",
                    fontSize: 13.5,
                    fontWeight: 600,
                  }}
                  className="col-span-2 inline-flex items-center justify-center gap-1.5 shadow-xs transition hover:bg-[#162C54] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 sm:col-span-1 cursor-pointer"
                >
                  <Plus size={16} strokeWidth={2.3} />
                  <span>Add material</span>
                </button>
              </div>
            </div>

            {/* 2. Sticky Toolbar */}
            <div
              style={{
                backgroundColor: "#FFFFFF",
                border: "1px solid #E5E7EC",
                borderRadius: 10,
                padding: "12px 14px",
              }}
              className="flex flex-col gap-3 shadow-[0_1px_2px_rgba(12,27,66,0.03)] lg:sticky lg:top-[106px] lg:z-20 lg:flex-row lg:items-center"
            >
              {/* Search input */}
              <div className="relative flex flex-1 min-w-0 items-center">
                <Search
                  size={16}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 text-[#5F6678]"
                />
                <input
                  type="search"
                  value={matQ}
                  onChange={(e) => setMatQ(e.target.value)}
                  placeholder="Search name, code or pack size"
                  aria-label="Search materials by name, code, or pack size"
                  style={{
                    height: 40,
                    border: "1px solid #D0D5DD",
                    borderRadius: 8,
                    color: "#0C1B42",
                    fontSize: 13.5,
                  }}
                  className="w-full min-w-0 bg-white pl-9 pr-3 placeholder:text-[#5F6678] focus:border-[#1E3A6D] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#BA8835]/40"
                />
              </div>

              {/* Selects + Chips */}
              <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
                <div className="grid grid-cols-2 gap-2 lg:flex lg:items-center">
                  <select
                    value={matCat}
                    onChange={(e) => setMatCat(e.target.value)}
                    aria-label="Filter by category"
                    style={{
                      height: 40,
                      border: "1px solid #D0D5DD",
                      borderRadius: 8,
                      color: "#0C1B42",
                      fontSize: 13.5,
                      backgroundColor: "#FFFFFF",
                      padding: "0 10px",
                    }}
                    className="w-full min-w-0 font-medium focus:border-[#1E3A6D] focus:outline-none lg:w-auto lg:min-w-[160px]"
                  >
                    <option value="">All categories</option>
                    {CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>

                  <select
                    value={matGst}
                    onChange={(e) => setMatGst(e.target.value)}
                    aria-label="Filter by GST rate"
                    style={{
                      height: 40,
                      border: "1px solid #D0D5DD",
                      borderRadius: 8,
                      color: "#0C1B42",
                      fontSize: 13.5,
                      backgroundColor: "#FFFFFF",
                      padding: "0 10px",
                    }}
                    className="w-full min-w-0 font-medium focus:border-[#1E3A6D] focus:outline-none lg:w-auto lg:min-w-[104px]"
                  >
                    <option value="all">All GST</option>
                    {gstFilterOptions.map((g) => (
                      <option key={g} value={String(g)}>
                        {g}% GST{gstSlabs.includes(g) ? "" : " (old rate)"}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Status chips */}
                <div className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap">
                <button
                  type="button"
                  onClick={() => setMatStock("all")}
                  aria-pressed={matStock === "all"}
                  style={{
                    height: 36,
                    borderRadius: 999,
                    padding: "0 14px",
                    fontSize: 13,
                    fontWeight: 600,
                    backgroundColor:
                      matStock === "all" ? "#1E3A6D" : "#FFFFFF",
                    color: matStock === "all" ? "#FFFFFF" : "#0C1B42",
                    border:
                      matStock === "all"
                        ? "1px solid #1E3A6D"
                        : "1px solid #D0D5DD",
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 tabular-nums transition hover:border-[#1E3A6D] cursor-pointer"
                >
                  <span>All</span>
                  <span>{activeItemsCount}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setMatStock((v) => (v === "low" ? "all" : "low"))
                  }
                  aria-pressed={matStock === "low"}
                  style={{
                    height: 36,
                    borderRadius: 999,
                    padding: "0 14px",
                    fontSize: 13,
                    fontWeight: 600,
                    backgroundColor:
                      matStock === "low" ? "#1E3A6D" : "#FFFFFF",
                    color: matStock === "low" ? "#FFFFFF" : "#0C1B42",
                    border:
                      matStock === "low"
                        ? "1px solid #1E3A6D"
                        : "1px solid #D0D5DD",
                  }}
                  className="inline-flex items-center gap-1.5 tabular-nums transition hover:border-[#1E3A6D] cursor-pointer"
                >
                  <span>Low stock</span>
                  <span>{lowStockCount}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setMatStock((v) => (v === "out" ? "all" : "out"))
                  }
                  aria-pressed={matStock === "out"}
                  style={{
                    height: 36,
                    borderRadius: 999,
                    padding: "0 14px",
                    fontSize: 13,
                    fontWeight: 600,
                    backgroundColor:
                      matStock === "out" ? "#1E3A6D" : "#FFFFFF",
                    color: matStock === "out" ? "#FFFFFF" : "#0C1B42",
                    border:
                      matStock === "out"
                        ? "1px solid #1E3A6D"
                        : "1px solid #D0D5DD",
                  }}
                  className="inline-flex items-center gap-1.5 tabular-nums transition hover:border-[#1E3A6D] cursor-pointer"
                >
                  <span>Out of stock</span>
                  <span>{outStockCount}</span>
                </button>
                {hiddenCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setMatStock((v) => (v === "hidden" ? "all" : "hidden"))
                    }
                    aria-pressed={matStock === "hidden"}
                    style={{
                      height: 36,
                      borderRadius: 999,
                      padding: "0 14px",
                      fontSize: 13,
                      fontWeight: 600,
                      backgroundColor:
                        matStock === "hidden" ? "#0C1B42" : "#FFF8E8",
                      color: matStock === "hidden" ? "#FFFFFF" : "#8A6116",
                      border:
                        matStock === "hidden"
                          ? "1px solid #0C1B42"
                          : "1px solid #E5CE8E",
                    }}
                    className="inline-flex items-center gap-1.5 tabular-nums transition hover:border-[#0C1B42] cursor-pointer"
                  >
                    <span>Hidden</span>
                    <span>{hiddenCount}</span>
                  </button>
                )}

                {hasMatFilters && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    style={{
                      height: 36,
                      color: "#1E3A6D",
                      fontSize: 13,
                      fontWeight: 600,
                      padding: "0 10px",
                    }}
                    className="rounded-lg hover:bg-[#F1F2F6] cursor-pointer"
                  >
                    Clear filters
                  </button>
                )}
                </div>
              </div>
            </div>

            {/* Bulk Selection Bar */}
            {selectedCount > 0 && (
              <div
                style={{
                  backgroundColor: "#EEF2FA",
                  border: "1px solid #C6D3EE",
                  borderRadius: 10,
                  padding: "10px 14px",
                }}
                className="flex flex-wrap items-center justify-between gap-2.5"
              >
                <span className="text-[13.5px] font-semibold text-[#0C1B42] tabular-nums">
                  {selectedCount} selected
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {bulkHsnOpen ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={bulkHsnValue}
                        onChange={(e) => setBulkHsnValue(e.target.value)}
                        placeholder="Enter HSN"
                        aria-label="Bulk HSN code"
                        style={{
                          height: 34,
                          width: 110,
                          border: "1px solid #7F8BA3",
                          borderRadius: 6,
                          padding: "0 8px",
                          fontSize: 13,
                        }}
                        className="bg-white text-[#0C1B42]"
                      />
                      <button
                        type="button"
                        disabled={bulkBusy}
                        onClick={() => void applyBulkHsn()}
                        style={{
                          height: 34,
                          backgroundColor: "#1E3A6D",
                          color: "#FFFFFF",
                          borderRadius: 6,
                          padding: "0 12px",
                          fontSize: 12.5,
                          fontWeight: 600,
                        }}
                        className="cursor-pointer hover:bg-[#162C54]"
                      >
                        Apply
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setBulkHsnOpen(true)}
                      style={{
                        height: 34,
                        backgroundColor: "#FFFFFF",
                        border: "1px solid #1E3A6D",
                        color: "#1E3A6D",
                        borderRadius: 6,
                        padding: "0 12px",
                        fontSize: 12.5,
                        fontWeight: 600,
                      }}
                      className="cursor-pointer hover:bg-[#F7F8FA]"
                    >
                      Set HSN
                    </button>
                  )}
                  {gstSlabs.map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      disabled={bulkBusy}
                      onClick={() => void applyBulkGst(rate)}
                      style={{
                        height: 34,
                        backgroundColor: "#FFFFFF",
                        border: "1px solid #D0D5DD",
                        color: "#0C1B42",
                        borderRadius: 6,
                        padding: "0 12px",
                        fontSize: 12.5,
                        fontWeight: 600,
                      }}
                      className="cursor-pointer hover:border-[#1E3A6D] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      GST {rate}%
                    </button>
                  ))}
                  {bulkBusy && (
                    <span role="status" className="text-[12.5px] font-semibold text-[#1E3A6D]">
                      Saving…
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void applyBulkHide()}
                    style={{
                      height: 34,
                      backgroundColor: "#FFFFFF",
                      border:
                        matStock === "hidden"
                          ? "1px solid #1E3A6D"
                          : "1px solid #E5B8BC",
                      color: matStock === "hidden" ? "#1E3A6D" : "#B3202C",
                      borderRadius: 6,
                      padding: "0 12px",
                      fontSize: 12.5,
                      fontWeight: 600,
                    }}
                    className="cursor-pointer hover:bg-[#F7F8FA]"
                  >
                    {matStock === "hidden" ? "Restore" : "Hide"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMatSelected(new Set());
                      setBulkHsnOpen(false);
                      setBulkHsnValue("");
                    }}
                    style={{
                      height: 34,
                      color: "#5F6678",
                      padding: "0 10px",
                      fontSize: 12.5,
                      fontWeight: 600,
                    }}
                    className="cursor-pointer hover:text-[#0C1B42]"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* 4–6. Grouped Materials Table */}
            {filteredMats.length === 0 ? (
              <div
                style={{
                  backgroundColor: "#FFFFFF",
                  border: "1px solid #E5E7EC",
                  borderRadius: 12,
                  padding: "48px 24px",
                }}
                className="text-center"
              >
                <p className="text-[16px] font-semibold text-[#0C1B42]">
                  {listsLoading && mats.length === 0 ? "Loading materials…" : mats.length === 0 ? "No materials yet" : "No materials match"}
                </p>
                <p className="mt-1 text-[13.5px] text-[#5F6678]">
                  {listsLoading && mats.length === 0
                    ? "Please wait."
                    : mats.length === 0
                    ? "Add a material or import a CSV."
                    : "Try adjusting your search or filter selections."}
                </p>
                {hasMatFilters && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    style={{
                      minHeight: 40,
                      marginTop: 16,
                      backgroundColor: "#1E3A6D",
                      color: "#FFFFFF",
                      borderRadius: 8,
                      padding: "0 18px",
                      fontSize: 13.5,
                      fontWeight: 600,
                    }}
                    className="cursor-pointer hover:bg-[#162C54]"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            ) : (
              <>
              {/* Mobile / Foldable / Tablet responsive cards (< 1024px) */}
              <div className="flex flex-col gap-3 lg:hidden">
                {matGroups.map(({ cat, items }) => {
                  const isCollapsed = Boolean(matCollapsed[cat.id]);
                  return (
                    <div
                      key={cat.id}
                      style={{
                        backgroundColor: "#FFFFFF",
                        border: "1px solid #E5E7EC",
                        borderRadius: 12,
                        overflow: "hidden",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setMatCollapsed((prev) => ({
                            ...prev,
                            [cat.id]: !prev[cat.id],
                          }))
                        }
                        aria-expanded={!isCollapsed}
                        style={{
                          height: 44,
                          width: "100%",
                          padding: "0 14px",
                          backgroundColor: "#F1F2F6",
                        }}
                        className="flex items-center gap-2 text-left cursor-pointer"
                      >
                        <span aria-hidden="true" className="grid h-5 w-5 place-items-center text-[#0C1B42]">
                          {isCollapsed ? <Plus size={15} strokeWidth={2.2} /> : <Minus size={15} strokeWidth={2.2} />}
                        </span>
                        <span style={{ fontSize: 14, fontWeight: 700, color: "#0C1B42" }}>{cat.name}</span>
                        <span
                          style={{
                            backgroundColor: "#FFFFFF",
                            border: "1px solid #DCE1EA",
                            color: "#0C1B42",
                            borderRadius: 999,
                            padding: "1px 8px",
                            fontSize: 12,
                            fontWeight: 600,
                          }}
                          className="tabular-nums"
                        >
                          {items.length}
                        </span>
                      </button>

                      {!isCollapsed && (
                        <div className="grid grid-cols-2 gap-2.5 p-2.5 sm:grid-cols-3 sm:gap-3 sm:p-3">
                          {items.map((m) => {
                            const selected = matSelected.has(m.id);
                            const photoSrc =
                              pics[m.id]?.[0] ||
                              resolveMaterialPhoto(m.id, m.n) ||
                              "";
                            const hsnText = (m.hsn || "").trim() || "0000";
                            return (
                              <div
                                key={m.id}
                                style={{
                                  backgroundColor: selected ? "#EEF2FA" : "#FFFFFF",
                                  border: "1px solid #E5E7EC",
                                  borderRadius: 12,
                                  padding: 10,
                                }}
                                className="flex min-w-0 flex-col gap-2"
                              >
                                {/* Top row: checkbox + status pill */}
                                <div className="flex items-center justify-between gap-1.5">
                                  <input
                                    type="checkbox"
                                    checked={selected}
                                    onChange={() => toggleSelectOne(m.id)}
                                    aria-label={`Select ${m.n}`}
                                    className="h-4 w-4 shrink-0 rounded accent-[#1E3A6D] cursor-pointer"
                                  />
                                  {!m.on ? (
                                    <span style={{ borderRadius: 999, padding: "2px 7px", fontSize: 10, fontWeight: 600, backgroundColor: "#F1F2F6", color: "#5F6678" }} className="whitespace-nowrap">
                                      Hidden
                                    </span>
                                  ) : m.st === 0 ? (
                                    <span style={{ borderRadius: 999, padding: "2px 7px", fontSize: 10, fontWeight: 600, backgroundColor: "#FEECEC", color: "#B3202C" }} className="whitespace-nowrap">
                                      Out of stock
                                    </span>
                                  ) : m.st < LOW_STOCK_THRESHOLD ? (
                                    <span style={{ borderRadius: 999, padding: "2px 7px", fontSize: 10, fontWeight: 600, backgroundColor: "#FFF4D6", color: "#9A6700" }} className="whitespace-nowrap">
                                      Low stock
                                    </span>
                                  ) : (
                                    <span style={{ borderRadius: 999, padding: "2px 7px", fontSize: 10, fontWeight: 600, backgroundColor: "#E8F7EE", color: "#1B7A43" }} className="whitespace-nowrap">
                                      In stock
                                    </span>
                                  )}
                                </div>

                                {/* Center: product photo */}
                                <div className="flex justify-center py-0.5">
                                  {photoSrc ? (
                                    <MaterialThumb
                                      materialId={m.id}
                                      categoryId={m.c}
                                      photos={pics[m.id]}
                                      size="t"
                                      label={m.n}
                                    />
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => openMaterialForm(m)}
                                      aria-label={`Add photo for ${m.n}`}
                                      style={{
                                        width: 56,
                                        height: 56,
                                        borderRadius: 10,
                                        border: "1.5px dashed #B8C1D1",
                                        color: "#5F6678",
                                        backgroundColor: "#FAFAF8",
                                      }}
                                      className="grid place-items-center cursor-pointer"
                                    >
                                      <Plus size={18} />
                                    </button>
                                  )}
                                </div>

                                {/* Name + code/pack */}
                                <div className="min-w-0 flex-1">
                                  <b className="line-clamp-2 break-words text-[12.5px] font-semibold leading-snug text-[#0C1B42] sm:text-[13.5px]">
                                    {m.n}
                                  </b>
                                  <span className="mt-0.5 block truncate text-[10.5px] text-[#5F6678] sm:text-[11.5px]">
                                    {m.id}{m.pk ? ` · ${m.pk}` : ""}
                                  </span>
                                </div>

                                {/* Price + GST/HSN/Stock */}
                                <div className="min-w-0">
                                  <b className="block text-[14px] font-bold text-[#0C1B42] tabular-nums sm:text-[15px]">
                                    ₹{formatAmount(m.p)}
                                  </b>
                                  <span className="block break-words text-[10px] leading-tight text-[#5F6678] tabular-nums sm:text-[11px]">
                                    {m.g}% GST · HSN {hsnText} · Stock{" "}
                                    <b style={{ color: m.st === 0 ? "#B3202C" : m.st < LOW_STOCK_THRESHOLD ? "#9A6700" : "#0C1B42" }}>
                                      {m.st}
                                    </b>
                                  </span>
                                </div>

                                {/* Bottom actions */}
                                <div className="flex items-center justify-end gap-1.5 border-t border-[#F1F2F6] pt-2">
                                  <button
                                    type="button"
                                    onClick={() => openMaterialForm(m)}
                                    aria-label={`Edit ${m.n}`}
                                    style={{ width: 34, height: 34, borderRadius: 999, border: "1px solid #D5DAE3", backgroundColor: "#FFFFFF", color: "#0C1B42" }}
                                    className="grid place-items-center cursor-pointer"
                                  >
                                    <Pencil size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy(`mat:${m.id}`)}
                                    onClick={() => void handleSingleHide(m)}
                                    aria-label={m.on ? `Hide ${m.n}` : `Restore ${m.n}`}
                                    style={{
                                      width: 34,
                                      height: 34,
                                      borderRadius: 999,
                                      border: m.on ? "1px solid #D5DAE3" : "1px solid #1E3A6D",
                                      backgroundColor: m.on ? "#FFFFFF" : "#EEF2FA",
                                      color: m.on ? "#0C1B42" : "#1E3A6D",
                                    }}
                                    className="grid place-items-center cursor-pointer"
                                  >
                                    {m.on ? <CircleMinus size={14} /> : <Eye size={14} />}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table (>= 1024px) */}
              <div
                style={{
                  backgroundColor: "#FFFFFF",
                  border: "1px solid #E5E7EC",
                  borderRadius: 12,
                  overflow: "hidden",
                  boxShadow: "0 1px 2px rgba(12, 27, 66, 0.03)",
                }}
                className="hidden lg:block"
              >
                <div className="overflow-x-auto">
                  <table
                    style={{
                      width: "100%",
                      minWidth: 1040,
                      borderCollapse: "collapse",
                    }}
                  >
                    <thead className="sticky top-0 z-10">
                      <tr style={{ backgroundColor: "#1E3A6D", color: "#FFFFFF" }}>
                        <th
                          style={{
                            width: 48,
                            padding: "13px 10px",
                            textAlign: "center",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={allVisibleSelected}
                            onChange={toggleSelectAll}
                            aria-label="Select all visible materials"
                            className="h-4 w-4 rounded accent-[#BA8835] cursor-pointer"
                          />
                        </th>
                        <th
                          style={{
                            width: 58,
                            padding: "13px 8px",
                            fontSize: 13,
                            fontWeight: 600,
                            textAlign: "center",
                            whiteSpace: "nowrap",
                          }}
                        >
                          S.No
                        </th>
                        <th
                          style={{
                            width: 96,
                            padding: "13px 10px",
                            fontSize: 13,
                            fontWeight: 600,
                            textAlign: "center",
                          }}
                        >
                          Code
                        </th>
                        <th
                          style={{
                            padding: "13px 12px",
                            fontSize: 13,
                            fontWeight: 600,
                            textAlign: "center",
                          }}
                        >
                          Material
                        </th>
                        <th
                          style={{
                            width: 112,
                            padding: "13px 10px",
                            fontSize: 13,
                            fontWeight: 600,
                            textAlign: "center",
                          }}
                        >
                          HSN
                        </th>
                        <th
                          style={{
                            width: 78,
                            padding: "13px 10px",
                            fontSize: 13,
                            fontWeight: 600,
                            textAlign: "center",
                          }}
                        >
                          GST
                        </th>
                        <th
                          style={{
                            width: 120,
                            padding: "13px 12px",
                            fontSize: 13,
                            fontWeight: 600,
                            textAlign: "center",
                            whiteSpace: "nowrap",
                          }}
                        >
                          Price (₹)
                        </th>
                        <th
                          style={{
                            width: 84,
                            padding: "13px 10px",
                            fontSize: 13,
                            fontWeight: 600,
                            textAlign: "center",
                          }}
                        >
                          Stock
                        </th>
                        <th
                          style={{
                            width: 126,
                            padding: "13px 10px",
                            fontSize: 13,
                            fontWeight: 600,
                            textAlign: "center",
                          }}
                        >
                          Status
                        </th>
                        <th
                          style={{
                            width: 116,
                            padding: "13px 12px",
                            fontSize: 13,
                            fontWeight: 600,
                            textAlign: "center",
                          }}
                        >
                          Actions
                        </th>
                      </tr>
                    </thead>

                    <tbody>
                      {matGroups.map(({ cat, items }) => {
                        const isCollapsed = Boolean(matCollapsed[cat.id]);
                        return (
                          <React.Fragment key={cat.id}>
                            {/* Collapsible Category Group Row */}
                            <tr
                              style={{
                                backgroundColor: "#F1F2F6",
                                borderTop: "1px solid #E5E7EC",
                                borderBottom: "1px solid #E5E7EC",
                              }}
                            >
                              <td colSpan={10} style={{ padding: 0 }}>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setMatCollapsed((prev) => ({
                                      ...prev,
                                      [cat.id]: !prev[cat.id],
                                    }))
                                  }
                                  aria-expanded={!isCollapsed}
                                  style={{
                                    height: 44,
                                    width: "100%",
                                    padding: "0 16px",
                                  }}
                                  className="flex items-center gap-2.5 text-left transition hover:bg-[#E9ECF3] focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#BA8835] cursor-pointer"
                                >
                                  <span
                                    aria-hidden="true"
                                    className="grid h-5 w-5 place-items-center text-[#0C1B42]"
                                  >
                                    {isCollapsed ? (
                                      <Plus size={15} strokeWidth={2.2} />
                                    ) : (
                                      <Minus size={15} strokeWidth={2.2} />
                                    )}
                                  </span>
                                  <span
                                    style={{
                                      fontSize: 14,
                                      fontWeight: 700,
                                      color: "#0C1B42",
                                    }}
                                  >
                                    {cat.name}
                                  </span>
                                  <span
                                    style={{
                                      backgroundColor: "#FFFFFF",
                                      border: "1px solid #DCE1EA",
                                      color: "#0C1B42",
                                      borderRadius: 999,
                                      padding: "1px 8px",
                                      fontSize: 12,
                                      fontWeight: 600,
                                    }}
                                    className="tabular-nums"
                                  >
                                    {items.length}
                                  </span>
                                </button>
                              </td>
                            </tr>

                            {/* Material Rows */}
                            {!isCollapsed &&
                              items.map((m) => {
                                runningIndex += 1;
                                const serialNo = runningIndex;
                                const selected = matSelected.has(m.id);
                                const hsnMissing = isPlaceholderHsn(m.hsn);
                                const photoSrc =
                                  pics[m.id]?.[0] ||
                                  resolveMaterialPhoto(m.id, m.n) ||
                                  "";
                                return (
                                  <tr
                                    key={m.id}
                                    style={{
                                      backgroundColor: selected
                                        ? "#EEF2FA"
                                        : "#FFFFFF",
                                      borderBottom: "1px solid #E5E7EC",
                                      height: 64,
                                    }}
                                    className="transition-colors hover:bg-[#F7F9FC]"
                                  >
                                    <td
                                      style={{
                                        padding: "10px 10px",
                                        textAlign: "center",
                                      }}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={selected}
                                        onChange={() => toggleSelectOne(m.id)}
                                        aria-label={`Select ${m.n}`}
                                        className="h-4 w-4 rounded accent-[#1E3A6D] cursor-pointer"
                                      />
                                    </td>
                                    <td
                                      style={{
                                        padding: "10px 8px",
                                        fontSize: 13.5,
                                        color: "#5F6678",
                                        textAlign: "center",
                                      }}
                                      className="tabular-nums"
                                    >
                                      {serialNo}
                                    </td>
                                    <td style={{ padding: "10px 10px", textAlign: "center" }}>
                                      <span
                                        style={{
                                          backgroundColor: "#F1F2F6",
                                          color: "#0C1B42",
                                          borderRadius: 6,
                                          padding: "4px 8px",
                                          fontSize: 12,
                                          fontWeight: 600,
                                        }}
                                        className="inline-block font-mono"
                                      >
                                        {m.id}
                                      </span>
                                    </td>
                                    <td style={{ padding: "10px 12px" }}>
                                      <div className="flex items-center gap-3">
                                        {photoSrc ? (
                                          <MaterialThumb
                                            materialId={m.id}
                                            categoryId={m.c}
                                            photos={pics[m.id]}
                                            size="s"
                                            label={m.n}
                                          />
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => openMaterialForm(m)}
                                            aria-label={`Add photo for ${m.n}`}
                                            title="Add photo"
                                            style={{
                                              width: 44,
                                              height: 44,
                                              borderRadius: 8,
                                              border: "1.5px dashed #B8C1D1",
                                              color: "#5F6678",
                                              backgroundColor: "#FAFAF8",
                                            }}
                                            className="grid shrink-0 place-items-center transition hover:border-[#1E3A6D] hover:text-[#1E3A6D] cursor-pointer"
                                          >
                                            <Plus size={16} />
                                          </button>
                                        )}
                                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                                          <b
                                            style={{
                                              fontSize: 14,
                                              fontWeight: 600,
                                              color: "#0C1B42",
                                            }}
                                            className="break-words"
                                          >
                                            {m.n}
                                          </b>
                                          {m.pk && (
                                            <span
                                              style={{
                                                backgroundColor: "#EEF2FA",
                                                color: "#1E3A6D",
                                                borderRadius: 6,
                                                padding: "2px 8px",
                                                fontSize: 11.5,
                                                fontWeight: 500,
                                              }}
                                              className="whitespace-nowrap"
                                            >
                                              {m.pk}
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    </td>
                                    <td
                                      style={{
                                        padding: "10px 10px",
                                        textAlign: "center",
                                      }}
                                    >
                                      <span
                                        style={{
                                          display: "inline-block",
                                          borderRadius: 999,
                                          padding: "3px 10px",
                                          fontSize: 12,
                                          fontWeight: 600,
                                          border: hsnMissing
                                            ? "1.5px solid #BA8835"
                                            : "1px solid #D5DAE3",
                                          backgroundColor: hsnMissing
                                            ? "#FFF8E8"
                                            : "#FFFFFF",
                                          color: "#0C1B42",
                                        }}
                                        className="tabular-nums"
                                      >
                                        {(m.hsn || "").trim() || "0000"}
                                      </span>
                                    </td>
                                    <td
                                      style={{
                                        padding: "10px 10px",
                                        textAlign: "center",
                                        fontSize: 13.5,
                                        color: "#0C1B42",
                                      }}
                                      className="tabular-nums"
                                    >
                                      {m.g}%
                                    </td>
                                    <td
                                      style={{
                                        padding: "10px 12px",
                                        textAlign: "center",
                                        fontSize: 16,
                                        fontWeight: 700,
                                        color: "#0C1B42",
                                      }}
                                      className="tabular-nums whitespace-nowrap"
                                    >
                                      {formatAmount(m.p)}
                                    </td>
                                    <td
                                      style={{
                                        padding: "10px 10px",
                                        textAlign: "center",
                                        fontSize: 13.5,
                                        fontWeight: m.st < LOW_STOCK_THRESHOLD ? 700 : 500,
                                        color:
                                          m.st === 0
                                            ? "#B3202C"
                                            : m.st < LOW_STOCK_THRESHOLD
                                            ? "#9A6700"
                                            : "#0C1B42",
                                      }}
                                      className="tabular-nums"
                                    >
                                      {m.st}
                                    </td>
                                    <td
                                      style={{
                                        padding: "10px 10px",
                                        textAlign: "center",
                                      }}
                                    >
                                      {!m.on ? (
                                        <span
                                          style={{
                                            display: "inline-block",
                                            borderRadius: 999,
                                            padding: "4px 11px",
                                            fontSize: 12,
                                            fontWeight: 600,
                                            backgroundColor: "#F1F2F6",
                                            color: "#5F6678",
                                          }}
                                          className="whitespace-nowrap"
                                        >
                                          Hidden
                                        </span>
                                      ) : m.st === 0 ? (
                                        <span
                                          style={{
                                            display: "inline-block",
                                            borderRadius: 999,
                                            padding: "4px 11px",
                                            fontSize: 12,
                                            fontWeight: 600,
                                            backgroundColor: "#FEECEC",
                                            color: "#B3202C",
                                          }}
                                          className="whitespace-nowrap"
                                        >
                                          Out of stock
                                        </span>
                                      ) : m.st < LOW_STOCK_THRESHOLD ? (
                                        <span
                                          style={{
                                            display: "inline-block",
                                            borderRadius: 999,
                                            padding: "4px 11px",
                                            fontSize: 12,
                                            fontWeight: 600,
                                            backgroundColor: "#FFF4D6",
                                            color: "#9A6700",
                                          }}
                                          className="whitespace-nowrap"
                                        >
                                          Low stock
                                        </span>
                                      ) : (
                                        <span
                                          style={{
                                            display: "inline-block",
                                            borderRadius: 999,
                                            padding: "4px 11px",
                                            fontSize: 12,
                                            fontWeight: 600,
                                            backgroundColor: "#E8F7EE",
                                            color: "#1B7A43",
                                          }}
                                          className="whitespace-nowrap"
                                        >
                                          In stock
                                        </span>
                                      )}
                                    </td>
                                    <td
                                      style={{
                                        padding: "10px 12px",
                                        textAlign: "center",
                                      }}
                                    >
                                      <div className="inline-flex items-center justify-center gap-2">
                                        <button
                                          type="button"
                                          onClick={() => openMaterialForm(m)}
                                          aria-label={`Edit ${m.n}`}
                                          title="Edit material"
                                          style={{
                                            width: 40,
                                            height: 40,
                                            borderRadius: 999,
                                            border: "1px solid #D5DAE3",
                                            backgroundColor: "#FFFFFF",
                                            color: "#0C1B42",
                                          }}
                                          className="grid place-items-center transition hover:border-[#1E3A6D] hover:bg-[#F1F2F6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 cursor-pointer"
                                        >
                                          <Pencil size={16} />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isBusy(`mat:${m.id}`)}
                                          onClick={() => void handleSingleHide(m)}
                                          aria-label={m.on ? `Hide ${m.n}` : `Restore ${m.n}`}
                                          title={m.on ? "Hide material" : "Restore material"}
                                          style={{
                                            width: 40,
                                            height: 40,
                                            borderRadius: 999,
                                            border: m.on
                                              ? "1px solid #D5DAE3"
                                              : "1px solid #1E3A6D",
                                            backgroundColor: m.on
                                              ? "#FFFFFF"
                                              : "#EEF2FA",
                                            color: m.on ? "#0C1B42" : "#1E3A6D",
                                          }}
                                          className={`grid place-items-center transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 cursor-pointer ${
                                            m.on
                                              ? "hover:border-[#B3202C] hover:bg-red-50 hover:text-[#B3202C]"
                                              : "hover:bg-[#1E3A6D] hover:text-white"
                                          }`}
                                        >
                                          {m.on ? (
                                            <CircleMinus size={16} />
                                          ) : (
                                            <Eye size={16} />
                                          )}
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
              </>
            )}

            {/* Undo Toast for Single Hide */}
            {undoHide && (
              <div
                role="status"
                style={{
                  backgroundColor: "#0C1B42",
                  color: "#FFFFFF",
                  borderRadius: 10,
                  padding: "12px 16px",
                }}
                className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 shadow-xl"
              >
                <span className="text-[13.5px]">
                  Hidden <b className="font-semibold">{undoHide.name}</b>.
                </span>
                <button
                  type="button"
                  onClick={() => void handleUndoHide()}
                  style={{
                    backgroundColor: "#BA8835",
                    color: "#FFFFFF",
                    borderRadius: 6,
                    padding: "5px 12px",
                    fontSize: 12.5,
                    fontWeight: 600,
                  }}
                  className="inline-flex items-center gap-1 cursor-pointer hover:opacity-90"
                >
                  <Undo2 size={14} />
                  Undo
                </button>
                <button
                  type="button"
                  onClick={() => setUndoHide(null)}
                  aria-label="Dismiss"
                  className="rounded p-1 text-white/75 hover:text-white cursor-pointer"
                >
                  <X size={15} />
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {/* ALL MATERIAL ORDERS */}
      {activeTab === "all-material-orders" && (() => {
        const allMatOrders = orders.filter(
          (o): o is Extract<Order, { k: "m" }> => o.k === "m"
        );
        const countByStatus = (s: number) =>
          allMatOrders.filter((o) => o.s === s).length;

        const hasMoFilters =
          Boolean(moQ.trim()) ||
          Boolean(moSt) ||
          moPay !== "all" ||
          Boolean(moLab) ||
          Boolean(moFrom) ||
          Boolean(moTo);

        const filteredMatOrders = allMatOrders.filter((o) => {
          const l = getLab(o.lab);
          if (
            !matchesQuery(
              o.id + " " + (l?.n || "") + " " + (l?.city || "") + " " + o.it.map((i) => i.n).join(" "),
              moQ
            )
          )
            return false;
          if (moSt && String(o.s) !== moSt) return false;
          if (moPay === "paid" && !o.paid) return false;
          if (moPay === "due" && o.paid) return false;
          if (moLab && o.lab !== moLab) return false;
          if (moFrom || moTo) {
            // FA-16: compare local (IST) calendar days, not UTC.
            const day = localDay(o.on);
            if (moFrom && day && day < moFrom) return false;
            if (moTo && day && day > moTo) return false;
          }
          return true;
        });

        const clearMoFilters = () => {
          setMoQ("");
          setMoSt("");
          setMoPay("all");
          setMoLab("");
          setMoFrom("");
          setMoTo("");
        };

        const handleExportOrdersCsv = () => {
          const rows: (string | number)[][] = [
            [
              "Order ID",
              "Date",
              "Lab",
              "City",
              "Materials",
              "Total (incl. GST)",
              "Payment",
              "Payment Method",
              "Status",
            ],
            ...filteredMatOrders.map((o) => {
              const l = getLab(o.lab);
              const t = getOrderTotals(o);
              return [
                o.id,
                formatDate(o.on),
                l?.n || "",
                l?.city || "",
                o.it.map((i) => `${i.q} x ${i.n}`).join("; "),
                t.total.toFixed(2),
                PAYMENT_STATUS_LABELS[getPaymentStatus(o)] || getPaymentStatus(o),
                o.how || "",
                getOrderStatusLabel(o),
              ];
            }),
          ];
          downloadBlob("material-orders.csv", buildCsvBlob(rows));
        };

        const handleAdvanceClick = async (o: MaterialOrder) => {
          if (o.s >= 4) return;
          const nextLabel = ORDER_STATUSES[o.s + 1];
          const due = o.amountDue ?? getOrderTotals(o).total;
          const msg = o.paid
            ? `Move ${o.id} to "${nextLabel}"?`
            : `Payment of ${inr(due)} is still due for ${o.id}.\nDo you still want to move this order to "${nextLabel}"?`;
          if (!window.confirm(msg)) return;
          // FA-05: the store shows the success/error toast after the API answers; the list
          // is refreshed from the server, so the row never shows a step that was not saved.
          await withBusy(`adv:${o.id}`, () => advanceMaterialOrder(o.id));
        };


        const stageChips = [
          { id: "", label: "All", count: allMatOrders.length },
          { id: "0", label: "To approve", count: countByStatus(0) },
          { id: "1", label: "To pack", count: countByStatus(1) },
          { id: "2", label: "Packed", count: countByStatus(2) },
          { id: "3", label: "Dispatched", count: countByStatus(3) },
          { id: "4", label: "Delivered", count: countByStatus(4) },
        ];

        return (
          <div
            style={{
              maxWidth: 1280,
              margin: "0 auto",
              fontFamily: "var(--font-geist), var(--font-inter), sans-serif",
            }}
            className="flex flex-col gap-4"
          >
            {/* 1. Title & Export */}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1
                  style={{
                    fontSize: 30,
                    fontWeight: 700,
                    letterSpacing: "-0.025em",
                    color: "#0C1B42",
                    lineHeight: 1.15,
                  }}
                >
                  Material orders
                </h1>
                <div
                  aria-hidden="true"
                  style={{
                    width: 50,
                    height: 3,
                    backgroundColor: "#BA8835",
                    marginTop: 10,
                    borderRadius: 2,
                  }}
                />
              </div>
              <button
                type="button"
                onClick={handleExportOrdersCsv}
                style={{
                  minHeight: 40,
                  border: "1px solid #D5DAE3",
                  backgroundColor: "#FFFFFF",
                  color: "#0C1B42",
                  borderRadius: 8,
                  padding: "0 14px",
                  fontSize: 13.5,
                  fontWeight: 600,
                }}
                className="inline-flex items-center gap-2 transition hover:border-[#1E3A6D] hover:bg-[#F7F8FA] cursor-pointer"
              >
                <Download size={15} />
                <span>Export CSV</span>
              </button>
            </div>

            {/* 2. Filter Toolbar & Stage Chips */}
            <div
              style={{
                backgroundColor: "#FFFFFF",
                border: "1px solid #E5E7EC",
                borderRadius: 10,
                padding: "12px 14px",
              }}
              className="flex flex-col gap-3 shadow-[0_1px_2px_rgba(12,27,66,0.03)]"
            >
              {/* Search + Selects + Date Range */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_0.85fr_0.8fr_0.8fr]">
                <div className="relative flex min-w-0 items-center">
                  <Search
                    size={16}
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 text-[#5F6678]"
                  />
                  <input
                    type="search"
                    value={moQ}
                    onChange={(e) => setMoQ(e.target.value)}
                    placeholder="Order, lab or material"
                    aria-label="Search orders, lab, or material"
                    style={{
                      height: 40,
                      border: "1px solid #D0D5DD",
                      borderRadius: 8,
                      color: "#0C1B42",
                      fontSize: 13.5,
                    }}
                    className="w-full min-w-0 bg-white pl-9 pr-3 placeholder:text-[#5F6678] focus:border-[#1E3A6D] focus:outline-none"
                  />
                </div>
                <select
                  value={moLab}
                  onChange={(e) => setMoLab(e.target.value)}
                  aria-label="Filter by lab"
                  style={{
                    height: 40,
                    border: "1px solid #D0D5DD",
                    borderRadius: 8,
                    color: "#0C1B42",
                    fontSize: 13.5,
                    backgroundColor: "#FFFFFF",
                    padding: "0 10px",
                  }}
                  className="font-medium focus:border-[#1E3A6D] focus:outline-none"
                >
                  <option value="">All labs</option>
                  {labs.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.n}, {l.city}
                    </option>
                  ))}
                </select>
                <select
                  value={moPay}
                  onChange={(e) =>
                    setMoPay(e.target.value as "all" | "paid" | "due")
                  }
                  aria-label="Filter by payment status"
                  style={{
                    height: 40,
                    border: "1px solid #D0D5DD",
                    borderRadius: 8,
                    color: "#0C1B42",
                    fontSize: 13.5,
                    backgroundColor: "#FFFFFF",
                    padding: "0 10px",
                  }}
                  className="font-medium focus:border-[#1E3A6D] focus:outline-none"
                >
                  <option value="all">All payments</option>
                  <option value="due">Payment due</option>
                  <option value="paid">Paid</option>
                </select>
                <input
                  type="date"
                  value={moFrom}
                  onChange={(e) => setMoFrom(e.target.value)}
                  aria-label="From date"
                  title="From date"
                  style={{
                    height: 40,
                    border: "1px solid #D0D5DD",
                    borderRadius: 8,
                    color: "#0C1B42",
                    fontSize: 13,
                    padding: "0 10px",
                  }}
                  className="bg-white focus:border-[#1E3A6D] focus:outline-none"
                />
                <input
                  type="date"
                  value={moTo}
                  onChange={(e) => setMoTo(e.target.value)}
                  aria-label="To date"
                  title="To date"
                  style={{
                    height: 40,
                    border: "1px solid #D0D5DD",
                    borderRadius: 8,
                    color: "#0C1B42",
                    fontSize: 13,
                    padding: "0 10px",
                  }}
                  className="bg-white focus:border-[#1E3A6D] focus:outline-none"
                />
              </div>

              {/* Compact Status Filter Chips (sums exactly to Total) */}
              <div className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap">
                {stageChips.map((chip) => {
                  const active = moSt === chip.id;
                  return (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() =>
                        setMoSt((v) =>
                          chip.id === "" ? "" : v === chip.id ? "" : chip.id
                        )
                      }
                      aria-pressed={active}
                      style={{
                        height: 36,
                        borderRadius: 999,
                        padding: "0 14px",
                        fontSize: 13,
                        fontWeight: 600,
                        backgroundColor: active ? "#1E3A6D" : "#FFFFFF",
                        color: active ? "#FFFFFF" : "#0C1B42",
                        border: active
                          ? "1px solid #1E3A6D"
                          : "1px solid #D0D5DD",
                      }}
                      className="inline-flex shrink-0 items-center gap-1.5 tabular-nums transition hover:border-[#1E3A6D] cursor-pointer"
                    >
                      <span>{chip.label}</span>
                      <span>{chip.count}</span>
                    </button>
                  );
                })}
                {hasMoFilters && (
                  <button
                    type="button"
                    onClick={clearMoFilters}
                    style={{
                      height: 36,
                      color: "#1E3A6D",
                      fontSize: 13,
                      fontWeight: 600,
                      padding: "0 10px",
                    }}
                    className="ml-auto rounded-lg hover:bg-[#F1F2F6] cursor-pointer"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            </div>

            {/* 4. Orders Table */}
            {filteredMatOrders.length === 0 ? (
              <div
                style={{
                  backgroundColor: "#FFFFFF",
                  border: "1px solid #E5E7EC",
                  borderRadius: 12,
                  padding: "48px 24px",
                }}
                className="text-center"
              >
                <p className="text-[16px] font-semibold text-[#0C1B42]">
                  {listsLoading && allMatOrders.length === 0
                    ? "Loading orders…"
                    : allMatOrders.length === 0
                    ? "No material orders yet"
                    : "No orders match"}
                </p>
                <p className="mt-1 text-[13.5px] text-[#5F6678]">
                  Try adjusting your search or filter selections.
                </p>
                {hasMoFilters && (
                  <button
                    type="button"
                    onClick={clearMoFilters}
                    style={{
                      minHeight: 40,
                      marginTop: 16,
                      backgroundColor: "#1E3A6D",
                      color: "#FFFFFF",
                      borderRadius: 8,
                      padding: "0 18px",
                      fontSize: 13.5,
                      fontWeight: 600,
                    }}
                    className="cursor-pointer hover:bg-[#162C54]"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            ) : (
              <div
                style={{
                  backgroundColor: "#FFFFFF",
                  border: "1px solid #E5E7EC",
                  borderRadius: 12,
                  overflow: "visible",
                  boxShadow: "0 1px 2px rgba(12, 27, 66, 0.03)",
                }}
              >
                <div className="overflow-x-auto rounded-[12px]">
                  <table
                    style={{
                      width: "100%",
                      minWidth: 1120,
                      borderCollapse: "collapse",
                    }}
                  >
                    <thead>
                      <tr style={{ backgroundColor: "#1E3A6D", color: "#FFFFFF" }}>
                        <th style={{ padding: "13px 14px", fontSize: 13, fontWeight: 600, textAlign: "left", width: 120 }}>
                          Order
                        </th>
                        <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "left", width: 185 }}>
                          Lab
                        </th>
                        <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>
                          Materials
                        </th>
                        <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "right", width: 130, whiteSpace: "nowrap" }}>
                          Total (incl. GST)
                        </th>
                        <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "center", width: 146 }}>
                          Payment
                        </th>
                        <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "center", width: 150 }}>
                          Status
                        </th>
                        <th style={{ padding: "13px 14px", fontSize: 13, fontWeight: 600, textAlign: "right", width: 288 }}>
                          Action
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMatOrders.map((o) => {
                        const l = getLab(o.lab);
                        const t = getOrderTotals(o);
                        const cancelled = getPaymentStatus(o) === "Cancelled";
                        const payStatus = getPaymentStatus(o);
                        const canRecordPayment = !o.paid && !cancelled && (o.amountDue ?? t.total) > 0;
                        // Server blocks advancing pay-now orders until paid, and cancelled orders.
                        const canAdvance = o.s < 4 && !cancelled && payStatus !== "Pending" && payStatus !== "Expired";
                        // BC-18: Admin may cancel until the order is Dispatched (3).
                        const isCancelled = cancelled || !!o.cancelledAt || !!o.cancelReason;
                        const canCancel = !isCancelled && o.s < 3;
                        const cancelByLabel =
                          o.cancelReason === "CancelledByAdmin"
                            ? "By AVMLabs"
                            : o.cancelReason === "CancelledByLab"
                            ? "By the lab"
                            : o.cancelReason === "PaymentExpired"
                            ? "Payment time ran out"
                            : "";
                        const nextLabel =
                          o.s < 4
                            ? o.s === 0
                              ? "Approve"
                              : `Mark ${ORDER_STATUSES[o.s + 1].toLowerCase()}`
                            : "";
                        return (
                          <tr
                            key={o.id}
                            style={{
                              borderBottom: "1px solid #E5E7EC",
                              backgroundColor: "#FFFFFF",
                            }}
                            className="transition-colors hover:bg-[#F7F9FC]"
                          >
                            <td style={{ padding: "14px 14px", textAlign: "left" }}>
                              <b className="block text-[14px] font-bold text-[#0C1B42]">
                                {o.id}
                              </b>
                              <small className="block text-[12px] text-[#5F6678]">
                                {formatDate(o.on)}
                                {o.invoiceNumber ? ` · ${o.invoiceNumber}` : ""}
                              </small>
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "left", fontSize: 13.5, color: "#0C1B42" }}>
                              {l ? `${l.n}, ${l.city}` : o.labName || o.lab}
                            </td>
                            <td style={{ padding: "14px 12px", fontSize: 13.5, color: "#0C1B42" }}>
                              {o.it.map((i) => (
                                <div key={i.id} className="leading-snug">
                                  <span className="font-semibold tabular-nums">{i.q} ×</span>{" "}
                                  {i.n}
                                </div>
                              ))}
                            </td>
                            <td
                              style={{
                                padding: "14px 12px",
                                textAlign: "right",
                                fontSize: 15,
                                fontWeight: 700,
                                color: "#0C1B42",
                              }}
                              className="tabular-nums whitespace-nowrap"
                            >
                              {inr(t.total)}
                              {!o.paid && !cancelled && typeof o.amountDue === "number" && o.amountDue !== t.total && (
                                <small className="block text-[11.5px] font-semibold text-[#B3202C]">
                                  Due {inr(o.amountDue)}
                                </small>
                              )}
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "center" }}>
                              <div className="flex flex-col items-center gap-1">
                                <PaymentStatusBadge status={payStatus} />
                                {canRecordPayment && (
                                  <button
                                    type="button"
                                    onClick={() => void openRecordPayment(o)}
                                    className="text-[12px] font-semibold text-[#1E3A6D] underline underline-offset-2 cursor-pointer"
                                  >
                                    Record payment
                                  </button>
                                )}
                              </div>
                            </td>
                            <td
                              style={{
                                padding: "14px 12px",
                                textAlign: "center",
                                fontSize: 13.5,
                                fontWeight: 500,
                                color: isCancelled ? "#B3202C" : "#0C1B42",
                              }}
                            >
                              {isCancelled ? (
                                <div className="flex flex-col items-center gap-1">
                                  <span className="inline-flex items-center rounded-full border border-[#F0C4C8] bg-[#FDECEE] px-2.5 py-0.5 text-[12px] font-semibold text-[#B3202C]">
                                    Cancelled
                                  </span>
                                  {cancelByLabel && (
                                    <small className="text-[11.5px] font-medium text-[#5F6678]">{cancelByLabel}</small>
                                  )}
                                  {o.cancelNote && (
                                    <small
                                      title={o.cancelNote}
                                      className="max-w-[140px] break-words text-[11.5px] font-normal leading-snug text-[#4F5870]"
                                    >
                                      {o.cancelNote}
                                    </small>
                                  )}
                                </div>
                              ) : (
                                getOrderStatusLabel(o)
                              )}
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "center" }}>
                              {/* Aligned fixed-slot Action buttons: [Next Step] [View] [Invoice] */}
                              <div className="inline-flex items-center justify-center gap-1.5">
                                <div style={{ width: 124 }} className="shrink-0">
                                  {canAdvance ? (
                                    <button
                                      type="button"
                                      disabled={isBusy(`adv:${o.id}`)}
                                      onClick={() => void handleAdvanceClick(o)}
                                      style={{
                                        height: 36,
                                        width: "100%",
                                        borderRadius: 8,
                                        backgroundColor: "#1E3A6D",
                                        color: "#FFFFFF",
                                        fontSize: 12.5,
                                        fontWeight: 600,
                                      }}
                                      className="px-2 transition hover:bg-[#162C54] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 cursor-pointer whitespace-nowrap disabled:cursor-wait disabled:opacity-60"
                                    >
                                      {isBusy(`adv:${o.id}`) ? "Saving…" : nextLabel}
                                    </button>
                                  ) : (
                                    <span aria-hidden="true" className="block h-[36px] w-full" />
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setViewOrder(o)}
                                  aria-label={`View ${o.id}`}
                                  style={{
                                    height: 36,
                                    width: 60,
                                    borderRadius: 8,
                                    border: "1px solid #1E3A6D",
                                    backgroundColor: "#FFFFFF",
                                    color: "#1E3A6D",
                                    fontSize: 12.5,
                                    fontWeight: 600,
                                  }}
                                  className="shrink-0 transition hover:bg-[#EEF2FA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 cursor-pointer"
                                >
                                  View
                                </button>
                                <div style={{ width: 68 }} className="shrink-0">
                                  <button
                                    type="button"
                                    disabled={isBusy(`inv:${o.id}`)}
                                    onClick={() => void downloadInvoice(o)}
                                    aria-label={`Download invoice for ${o.id}`}
                                    style={{
                                      height: 36,
                                      width: "100%",
                                      borderRadius: 8,
                                      border: "1px solid #D5DAE3",
                                      backgroundColor: "#FFFFFF",
                                      color: "#0C1B42",
                                      fontSize: 12.5,
                                      fontWeight: 600,
                                    }}
                                    className="transition hover:border-[#1E3A6D] hover:bg-[#F7F8FA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 cursor-pointer disabled:cursor-wait disabled:opacity-60"
                                  >
                                    {isBusy(`inv:${o.id}`) ? "…" : "Invoice"}
                                  </button>
                                </div>
                              </div>
                              {canCancel && (
                                <div className="mt-1 text-right">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCancelTarget({
                                        orderId: o.id,
                                        labName: l ? `${l.n}, ${l.city}` : o.labName,
                                        paid: o.paid,
                                        total: t.total,
                                      })
                                    }
                                    className="text-[12px] font-semibold text-[#B3202C] underline underline-offset-2 cursor-pointer"
                                  >
                                    Cancel order
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* TESTS & PRICES */}
      {activeTab === "prices" && (() => {
        const filteredTests = tests.filter(
          (t) => matchesQuery(t.n + " " + t.d + " " + t.sm, testQ) && (!testOl || t.ol === testOl)
        );
        // FA-26: t.p == null everywhere. Admin: t.on = live, adminActive = Admin's switch.
        const adminOn = (t: LabTest) => t.adminActive ?? t.on;
        const liveCount = tests.filter((t) => t.on && t.p != null).length;
        const needsPriceCount = tests.filter((t) => t.p == null).length;
        const reviewCount = tests.filter((t) => t.awaitingReview).length;
        const hiddenCount = tests.filter((t) => !adminOn(t)).length;
        const testStatus = (t: LabTest): { label: string; bg: string; fg: string } => {
          if (t.p == null) return { label: "Needs price", bg: "#FFF4D6", fg: "#9A6700" };
          if (t.awaitingReview) return { label: "Awaiting review", bg: "#FFF4D6", fg: "#9A6700" };
          if (!adminOn(t)) return { label: "Hidden", bg: "#F1F2F6", fg: "#5F6678" };
          if (t.outlabActive === false) return { label: "Off by outlab", bg: "#F1F2F6", fg: "#5F6678" };
          if (t.on) return { label: "Live", bg: "#E8F7EE", fg: "#1B7A43" };
          return { label: "Not live", bg: "#F1F2F6", fg: "#5F6678" };
        };
        const handleToggleTest = async (t: LabTest) => {
          const on = adminOn(t);
          if (on && !window.confirm(`Hide "${t.n}" from labs?`)) return;
          await withBusy(`test:${t.id}`, () => toggleTest(t.id));
        };
        const hasTestFilters = Boolean(testQ.trim()) || Boolean(testOl);

        return (
          <div
            style={{
              maxWidth: 1280,
              margin: "0 auto",
              fontFamily: "var(--font-geist), var(--font-inter), sans-serif",
            }}
            className="flex flex-col gap-4"
          >
            {/* Title & Actions */}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1
                  style={{
                    fontSize: 30,
                    fontWeight: 700,
                    letterSpacing: "-0.025em",
                    color: "#0C1B42",
                    lineHeight: 1.15,
                  }}
                >
                  Tests/services and prices
                </h1>
                <div
                  aria-hidden="true"
                  style={{
                    width: 50,
                    height: 3,
                    backgroundColor: "#BA8835",
                    marginTop: 10,
                    borderRadius: 2,
                  }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void downloadCsvTemplate("tests")}
                  style={{
                    minHeight: 40,
                    border: "1px solid #D5DAE3",
                    backgroundColor: "#FFFFFF",
                    color: "#0C1B42",
                    borderRadius: 8,
                    padding: "0 14px",
                    fontSize: 13.5,
                    fontWeight: 600,
                  }}
                  className="transition hover:border-[#1E3A6D] hover:bg-[#F7F8FA] cursor-pointer"
                >
                  CSV template
                </button>
                <button
                  type="button"
                  onClick={() => setCsvTarget({ kind: "test", outlabId: testOl || "" })}
                  style={{
                    minHeight: 40,
                    border: "1px solid #D5DAE3",
                    backgroundColor: "#FFFFFF",
                    color: "#0C1B42",
                    borderRadius: 8,
                    padding: "0 14px",
                    fontSize: 13.5,
                    fontWeight: 600,
                  }}
                  className="transition hover:border-[#1E3A6D] hover:bg-[#F7F8FA] cursor-pointer"
                >
                  Import CSV
                </button>
                <button
                  type="button"
                  onClick={() => openTestForm()}
                  style={{
                    minHeight: 40,
                    backgroundColor: "#1E3A6D",
                    color: "#FFFFFF",
                    borderRadius: 8,
                    padding: "0 16px",
                    fontSize: 13.5,
                    fontWeight: 600,
                  }}
                  className="inline-flex items-center gap-1.5 shadow-xs transition hover:bg-[#162C54] cursor-pointer"
                >
                  <Plus size={16} strokeWidth={2.3} />
                  <span>Add test/service</span>
                </button>
              </div>
            </div>

            {/* Filter Toolbar */}
            <div
              style={{
                backgroundColor: "#FFFFFF",
                border: "1px solid #E5E7EC",
                borderRadius: 10,
                padding: "12px 14px",
              }}
              className="flex flex-col gap-3 shadow-[0_1px_2px_rgba(12,27,66,0.03)] lg:flex-row lg:items-center"
            >
              <div className="relative flex flex-1 min-w-0 items-center">
                <Search
                  size={16}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 text-[#5F6678]"
                />
                <input
                  type="search"
                  value={testQ}
                  onChange={(e) => setTestQ(e.target.value)}
                  placeholder="Test or department"
                  aria-label="Search tests or departments"
                  style={{
                    height: 40,
                    border: "1px solid #D0D5DD",
                    borderRadius: 8,
                    color: "#0C1B42",
                    fontSize: 13.5,
                  }}
                  className="w-full min-w-0 bg-white pl-9 pr-3 placeholder:text-[#5F6678] focus:border-[#1E3A6D] focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={testOl}
                  onChange={(e) => setTestOl(e.target.value)}
                  aria-label="Filter by outlab"
                  style={{
                    height: 40,
                    border: "1px solid #D0D5DD",
                    borderRadius: 8,
                    color: "#0C1B42",
                    fontSize: 13.5,
                    backgroundColor: "#FFFFFF",
                    padding: "0 12px",
                  }}
                  className="min-w-[190px] font-medium focus:border-[#1E3A6D] focus:outline-none"
                >
                  <option value="">All outlabs</option>
                  {outs.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.n}, {o.city}
                    </option>
                  ))}
                </select>
                <span
                  style={{
                    height: 36,
                    borderRadius: 999,
                    padding: "0 13px",
                    fontSize: 13,
                    fontWeight: 600,
                    backgroundColor: "#1E3A6D",
                    color: "#FFFFFF",
                  }}
                  className="inline-flex items-center gap-1.5 tabular-nums"
                >
                  All {tests.length}
                </span>
                <span
                  style={{
                    height: 36,
                    borderRadius: 999,
                    padding: "0 13px",
                    fontSize: 13,
                    fontWeight: 600,
                    backgroundColor: "#E8F7EE",
                    color: "#1B7A43",
                  }}
                  className="inline-flex items-center gap-1.5 tabular-nums"
                >
                  Live {liveCount}
                </span>
                {needsPriceCount > 0 && (
                  <span
                    style={{
                      height: 36,
                      borderRadius: 999,
                      padding: "0 13px",
                      fontSize: 13,
                      fontWeight: 600,
                      backgroundColor: "#FFF4D6",
                      color: "#9A6700",
                    }}
                    className="inline-flex items-center gap-1.5 tabular-nums"
                  >
                    Needs price {needsPriceCount}
                  </span>
                )}
                {reviewCount > 0 && (
                  <span
                    style={{
                      height: 36,
                      borderRadius: 999,
                      padding: "0 13px",
                      fontSize: 13,
                      fontWeight: 600,
                      backgroundColor: "#FFF4D6",
                      color: "#9A6700",
                    }}
                    className="inline-flex items-center gap-1.5 tabular-nums"
                  >
                    Awaiting review {reviewCount}
                  </span>
                )}
                {hiddenCount > 0 && (
                  <span
                    style={{
                      height: 36,
                      borderRadius: 999,
                      padding: "0 13px",
                      fontSize: 13,
                      fontWeight: 600,
                      backgroundColor: "#F1F2F6",
                      color: "#5F6678",
                    }}
                    className="inline-flex items-center gap-1.5 tabular-nums"
                  >
                    Hidden {hiddenCount}
                  </span>
                )}
                {hasTestFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setTestQ("");
                      setTestOl("");
                    }}
                    style={{ height: 36, color: "#1E3A6D", fontSize: 13, fontWeight: 600, padding: "0 10px" }}
                    className="rounded-lg hover:bg-[#F1F2F6] cursor-pointer"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            </div>

            {/* Tests Table */}
            <div
              style={{
                backgroundColor: "#FFFFFF",
                border: "1px solid #E5E7EC",
                borderRadius: 12,
                overflow: "hidden",
                boxShadow: "0 1px 2px rgba(12, 27, 66, 0.03)",
              }}
            >
              <div className="overflow-x-auto">
                <table style={{ width: "100%", minWidth: 960, borderCollapse: "collapse" }}>
                  <thead>
                    <tr style={{ backgroundColor: "#1E3A6D", color: "#FFFFFF" }}>
                      <th style={{ padding: "13px 16px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>Test</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>Outlab</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "right", whiteSpace: "nowrap" }}>Report in</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "right", whiteSpace: "nowrap" }}>Outlab rate</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "right", whiteSpace: "nowrap" }}>Lab price (excl. GST)</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "right" }}>GST</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "right" }}>Margin</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "center" }}>Status</th>
                      <th style={{ padding: "13px 16px", fontSize: 13, fontWeight: 600, textAlign: "right", width: 200 }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTests.length === 0 ? (
                      <tr>
                        <td colSpan={9} style={{ padding: "40px 24px", textAlign: "center", color: "#5F6678" }}>
                          {listsLoading && tests.length === 0
                            ? "Loading tests/services…"
                            : tests.length === 0
                            ? "No tests/services yet."
                            : "No tests/services match your current filters."}
                        </td>
                      </tr>
                    ) : (
                      filteredTests.map((t) => {
                        const ol = getOutlab(t.ol);
                        const margin = t.p == null ? null : t.margin ?? t.p - t.c;
                        const status = testStatus(t);
                        const on = adminOn(t);
                        return (
                          <tr
                            key={t.id}
                            style={{ borderBottom: "1px solid #E5E7EC", backgroundColor: "#FFFFFF" }}
                            className="transition-colors hover:bg-[#F7F9FC]"
                          >
                            <td style={{ padding: "14px 16px" }}>
                              <b className="block text-[14px] font-semibold text-[#0C1B42]">{t.n}</b>
                              <small className="block text-[12px] text-[#5F6678]">{t.sm}</small>
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "left", fontSize: 13.5, color: "#0C1B42" }}>
                              {ol ? `${ol.n}, ${ol.city}` : t.ol}
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "right", fontSize: 13.5, color: "#0C1B42" }} className="whitespace-nowrap">
                              {t.days} {t.days === 1 ? "day" : "days"}
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "right", fontSize: 14, fontWeight: 600, color: "#0C1B42" }} className="tabular-nums whitespace-nowrap">
                              {inr(t.c)}
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "right", fontSize: 14, fontWeight: 700, color: "#0C1B42" }} className="tabular-nums whitespace-nowrap">
                              {t.p == null ? <span className="text-[#9A6700] font-medium">Not set</span> : inr(t.p)}
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "right", fontSize: 13.5, color: "#0C1B42" }} className="tabular-nums whitespace-nowrap">
                              {t.g}%
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "right", fontSize: 13.5, color: marginColor(margin), fontWeight: 600 }} className="tabular-nums whitespace-nowrap">
                              {margin == null ? "—" : inr(margin)}
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "center" }}>
                              <Pill bg={status.bg} fg={status.fg}>
                                {status.label}
                              </Pill>
                            </td>
                            <td style={{ padding: "14px 16px", textAlign: "right" }}>
                              <div className="inline-flex items-center justify-end gap-2">
                                {(t.p == null || t.awaitingReview) && (
                                  <button
                                    type="button"
                                    onClick={() => setPriceTarget({ test: t, mode: t.p == null ? "price" : "approve" })}
                                    style={{ height: 38, borderRadius: 8, backgroundColor: "#1E3A6D", color: "#FFFFFF", fontSize: 12.5, fontWeight: 600, padding: "0 12px" }}
                                    className="whitespace-nowrap transition hover:bg-[#162C54] cursor-pointer"
                                  >
                                    {t.p == null ? "Set price" : "Review"}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openTestForm(t)}
                                  aria-label={t.p == null ? `Set lab price / edit ${t.n}` : `Edit ${t.n}`}
                                  title={t.p == null ? "Set lab price & edit test" : "Edit test/service"}
                                  style={{
                                    width: 40,
                                    height: 40,
                                    borderRadius: 999,
                                    border: "1px solid #D5DAE3",
                                    backgroundColor: "#FFFFFF",
                                    color: "#0C1B42",
                                  }}
                                  className="grid place-items-center transition hover:border-[#1E3A6D] hover:bg-[#F1F2F6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 cursor-pointer"
                                >
                                  <Pencil size={16} />
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy(`test:${t.id}`)}
                                  onClick={() => void handleToggleTest(t)}
                                  aria-label={on ? `Hide ${t.n}` : `Show ${t.n}`}
                                  title={on ? "Hide test/service" : "Show test/service"}
                                  style={{
                                    width: 40,
                                    height: 40,
                                    borderRadius: 999,
                                    border: on ? "1px solid #D5DAE3" : "1px solid #1E3A6D",
                                    backgroundColor: on ? "#FFFFFF" : "#EEF2FA",
                                    color: on ? "#0C1B42" : "#1E3A6D",
                                  }}
                                  className={`grid place-items-center transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 cursor-pointer disabled:cursor-wait disabled:opacity-60 ${
                                    on
                                      ? "hover:border-[#B3202C] hover:bg-red-50 hover:text-[#B3202C]"
                                      : "hover:bg-[#1E3A6D] hover:text-white"
                                  }`}
                                >
                                  {on ? <CircleMinus size={16} /> : <Eye size={16} />}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

          </div>
        );
      })()}

      {/* ALL TEST ORDERS */}
      {activeTab === "all-test-orders" && (() => {
        const filteredSamples = allSamples.filter(({ order, sample }) => {
          const l = getLab(order.lab);
          const o = getOutlab(sample.ol);
          return (
            matchesQuery(
              sample.sid + " " + order.id + " " + (l?.n || "") + " " + (o?.n || "") + " " + sample.n,
              toQ
            ) &&
            (!toSt ||
              (toSt === "in-progress"
                ? sample.s >= 0 && sample.s < 4
                : String(sample.s) === toSt))
          );
        });
        const totalSamples = allSamples.length;
        const orderedCount = allSamples.filter((x) => x.sample.s === 0).length;
        const inProgressCount = allSamples.filter((x) => x.sample.s >= 0 && x.sample.s < 4).length;
        const readyCount = allSamples.filter((x) => x.sample.s === 4).length;
        const rejectedCount = allSamples.filter((x) => x.sample.s < 0).length;
        const hasToFilters = Boolean(toQ.trim()) || Boolean(toSt);

        return (
          <div
            style={{
              maxWidth: 1280,
              margin: "0 auto",
              fontFamily: "var(--font-geist), var(--font-inter), sans-serif",
            }}
            className="flex flex-col gap-4"
          >
            {/* Title */}
            <div>
              <h1
                style={{
                  fontSize: 30,
                  fontWeight: 700,
                  letterSpacing: "-0.025em",
                  color: "#0C1B42",
                  lineHeight: 1.15,
                }}
              >
                Test/service orders
              </h1>
              <div
                aria-hidden="true"
                style={{
                  width: 50,
                  height: 3,
                  backgroundColor: "#BA8835",
                  marginTop: 10,
                  borderRadius: 2,
                }}
              />
            </div>

            {/* Filter Toolbar */}
            <div
              style={{
                backgroundColor: "#FFFFFF",
                border: "1px solid #E5E7EC",
                borderRadius: 10,
                padding: "12px 14px",
              }}
              className="flex flex-col gap-3 shadow-[0_1px_2px_rgba(12,27,66,0.03)]"
            >
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1.5fr_1fr]">
                <div className="relative flex min-w-0 items-center">
                  <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 text-[#5F6678]" />
                  <input
                    type="search"
                    value={toQ}
                    onChange={(e) => setToQ(e.target.value)}
                    placeholder="Sample, lab, outlab or test"
                    aria-label="Search test/service orders"
                    style={{ height: 40, border: "1px solid #D0D5DD", borderRadius: 8, color: "#0C1B42", fontSize: 13.5 }}
                    className="w-full min-w-0 bg-white pl-9 pr-3 placeholder:text-[#5F6678] focus:border-[#1E3A6D] focus:outline-none"
                  />
                </div>
                <select
                  value={toSt}
                  onChange={(e) => setToSt(e.target.value)}
                  aria-label="Filter by sample status"
                  style={{ height: 40, border: "1px solid #D0D5DD", borderRadius: 8, color: "#0C1B42", fontSize: 13.5, backgroundColor: "#FFFFFF", padding: "0 12px" }}
                  className="font-medium focus:border-[#1E3A6D] focus:outline-none"
                >
                  <option value="">All statuses</option>
                  <option value="in-progress">In progress (not ready)</option>
                  {SAMPLE_STATUSES.map((s, idx) => (
                    <option key={s} value={String(idx)}>
                      {s}
                    </option>
                  ))}
                  <option value="-1">Rejected</option>
                </select>
              </div>
              <div className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap">
                {[
                  { id: "", label: "All", count: totalSamples },
                  { id: "0", label: "Ordered", count: orderedCount },
                  { id: "in-progress", label: "In progress", count: inProgressCount },
                  { id: "4", label: "Reports ready", count: readyCount },
                  ...(rejectedCount > 0 ? [{ id: "-1", label: "Rejected", count: rejectedCount }] : []),
                ].map((chip) => {
                  const active = toSt === chip.id;
                  return (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => setToSt((v) => (chip.id === "" ? "" : v === chip.id ? "" : chip.id))}
                      aria-pressed={active}
                      style={{
                        height: 36,
                        borderRadius: 999,
                        padding: "0 14px",
                        fontSize: 13,
                        fontWeight: 600,
                        backgroundColor: active ? "#1E3A6D" : "#FFFFFF",
                        color: active ? "#FFFFFF" : "#0C1B42",
                        border: active ? "1px solid #1E3A6D" : "1px solid #D0D5DD",
                      }}
                      className="inline-flex shrink-0 items-center gap-1.5 tabular-nums transition hover:border-[#1E3A6D] cursor-pointer"
                    >
                      <span>{chip.label}</span>
                      <span>{chip.count}</span>
                    </button>
                  );
                })}
                {hasToFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setToQ("");
                      setToSt("");
                    }}
                    style={{ height: 36, color: "#1E3A6D", fontSize: 13, fontWeight: 600, padding: "0 10px" }}
                    className="ml-auto rounded-lg hover:bg-[#F1F2F6] cursor-pointer"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            </div>

            {/* Test/service Orders Table */}
            <div
              style={{
                backgroundColor: "#FFFFFF",
                border: "1px solid #E5E7EC",
                borderRadius: 12,
                overflow: "hidden",
                boxShadow: "0 1px 2px rgba(12, 27, 66, 0.03)",
              }}
            >
              <div className="overflow-x-auto">
                <table style={{ width: "100%", minWidth: 1240, borderCollapse: "collapse" }}>
                  <thead>
                    <tr style={{ backgroundColor: "#1E3A6D", color: "#FFFFFF" }}>
                      <th style={{ padding: "13px 14px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>Sample</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>Lab</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>Test/service</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>Outlab</th>
                      <th style={{ padding: "13px 10px", fontSize: 13, fontWeight: 600, textAlign: "right", whiteSpace: "nowrap" }}>
                        Lab price (excl. GST)
                      </th>
                      <th style={{ padding: "13px 10px", fontSize: 13, fontWeight: 600, textAlign: "right", whiteSpace: "nowrap" }}>Outlab rate</th>
                      <th style={{ padding: "13px 10px", fontSize: 13, fontWeight: 600, textAlign: "center" }}>Status</th>
                      <th style={{ padding: "13px 10px", fontSize: 13, fontWeight: 600, textAlign: "center" }}>Payment</th>
                      <th style={{ padding: "13px 14px", fontSize: 13, fontWeight: 600, textAlign: "right", width: 220 }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSamples.length === 0 ? (
                      <tr>
                        <td colSpan={9} style={{ padding: "40px 24px", textAlign: "center", color: "#5F6678" }}>
                          {listsLoading && allSamples.length === 0
                            ? "Loading test/service orders…"
                            : allSamples.length === 0
                            ? "No test/service orders yet."
                            : "No test/service orders match."}
                        </td>
                      </tr>
                    ) : (
                      filteredSamples.map(({ order, sample }) => {
                        const l = getLab(order.lab);
                        const o = getOutlab(sample.ol);
                        const payStatus = getPaymentStatus(order);
                        const cancelled = payStatus === "Cancelled";
                        const canRecordPayment = !order.paid && !cancelled;
                        const hasReportFile = sample.hasReport ?? Boolean(sample.file);
                        return (
                          <tr
                            key={sample.sid}
                            style={{ borderBottom: "1px solid #E5E7EC", backgroundColor: "#FFFFFF" }}
                            className="align-top transition-colors hover:bg-[#F7F9FC]"
                          >
                            <td style={{ padding: "14px 14px", textAlign: "left" }}>
                              <b className="block text-[14px] font-bold text-[#0C1B42]">{sample.sid}</b>
                              <small className="block text-[12px] text-[#5F6678]">
                                {order.id} · {formatDate(order.on)}
                              </small>
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "left", fontSize: 13.5, color: "#0C1B42" }}>
                              {l ? `${l.n}, ${l.city}` : order.labName || order.lab}
                            </td>
                            <td style={{ padding: "14px 12px", fontSize: 13.5, fontWeight: 500, color: "#0C1B42" }}>
                              {sample.n}
                              <small className="block text-[12px] font-normal text-[#5F6678]">
                                SAC {sample.sac || "—"} · GST {sample.g}%
                              </small>
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "left", fontSize: 13.5, color: "#0C1B42" }}>
                              {o ? `${o.n}, ${o.city}` : sample.olName || sample.ol}
                            </td>
                            <td style={{ padding: "14px 10px", textAlign: "right", fontSize: 14, fontWeight: 700, color: "#0C1B42" }} className="tabular-nums whitespace-nowrap">
                              {inr(sample.p)}
                              <small className="block text-[11.5px] font-normal text-[#5F6678]">+{sample.g}% GST</small>
                            </td>
                            <td style={{ padding: "14px 10px", textAlign: "right", fontSize: 14, fontWeight: 600, color: "#4F5870" }} className="tabular-nums whitespace-nowrap">
                              {inr(sample.c)}
                            </td>
                            <td style={{ padding: "14px 10px", textAlign: "center" }}>
                              <span
                                style={{
                                  display: "inline-block",
                                  borderRadius: 999,
                                  padding: "4px 11px",
                                  fontSize: 12,
                                  fontWeight: 600,
                                  backgroundColor:
                                    sample.s < 0
                                      ? "#FEECEC"
                                      : sample.s === 4
                                      ? "#E8F7EE"
                                      : "#EEF2FA",
                                  color:
                                    sample.s < 0
                                      ? "#B3202C"
                                      : sample.s === 4
                                      ? "#1B7A43"
                                      : "#1E3A6D",
                                }}
                                className="whitespace-nowrap"
                              >
                                {getSampleStatusLabel(sample)}
                              </span>
                              {sample.s < 0 && sample.why && (
                                <small className="mx-auto mt-1 block max-w-[180px] break-words text-[11.5px] text-[#B3202C]">
                                  {sample.why}
                                </small>
                              )}
                            </td>
                            <td style={{ padding: "14px 10px", textAlign: "center" }}>
                              <div className="flex flex-col items-center gap-1">
                                <PaymentStatusBadge status={payStatus} />
                                {canRecordPayment && (
                                  <button
                                    type="button"
                                    disabled={isBusy(`pay:${order.id}`)}
                                    onClick={() => void openRecordPayment(order)}
                                    className="text-[12px] font-semibold text-[#1E3A6D] underline underline-offset-2 cursor-pointer disabled:cursor-wait disabled:opacity-60"
                                  >
                                    Record payment
                                  </button>
                                )}
                              </div>
                            </td>
                            <td style={{ padding: "14px 14px", textAlign: "right" }}>
                              <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setViewOrder(order)}
                                  aria-label={`View order ${order.id}`}
                                  style={{ height: 36, borderRadius: 8, border: "1px solid #1E3A6D", backgroundColor: "#FFFFFF", color: "#1E3A6D", fontSize: 12.5, fontWeight: 600, padding: "0 10px" }}
                                  className="transition hover:bg-[#EEF2FA] cursor-pointer"
                                >
                                  View
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy(`inv:${order.id}`)}
                                  onClick={() => void downloadInvoice(order)}
                                  aria-label={`Download invoice for ${order.id}`}
                                  style={{ height: 36, borderRadius: 8, border: "1px solid #D5DAE3", backgroundColor: "#FFFFFF", color: "#0C1B42", fontSize: 12.5, fontWeight: 600, padding: "0 10px" }}
                                  className="transition hover:border-[#1E3A6D] hover:bg-[#F7F8FA] cursor-pointer disabled:cursor-wait disabled:opacity-60"
                                >
                                  Invoice
                                </button>
                                {hasReportFile && (
                                  <button
                                    type="button"
                                    disabled={isBusy(`rep:${sample.sid}`)}
                                    onClick={() => void withBusy(`rep:${sample.sid}`, () => downloadReport(sample.sid))}
                                    aria-label={`Download report for ${sample.sid}`}
                                    style={{ height: 36, borderRadius: 8, border: "1px solid #D5DAE3", backgroundColor: "#FFFFFF", color: "#0C1B42", fontSize: 12.5, fontWeight: 600, padding: "0 10px" }}
                                    className="transition hover:border-[#1E3A6D] hover:bg-[#F7F8FA] cursor-pointer disabled:cursor-wait disabled:opacity-60"
                                  >
                                    Report
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* LABS */}
      {activeTab === "labs" && (() => {
        const filteredLabs = labs.filter(
          (l) => matchesQuery(l.n + " " + l.city + " " + l.code, labQ) && (!labSrc || l.src === labSrc)
        );
        const b2bCount = labs.filter((l) => l.src === "b2b").length;
        const adminCount = labs.filter((l) => l.src === "admin").length;
        const hasLabFilters = Boolean(labQ.trim()) || Boolean(labSrc);

        return (
          <div
            style={{
              maxWidth: 1280,
              margin: "0 auto",
              fontFamily: "var(--font-geist), var(--font-inter), sans-serif",
            }}
            className="flex flex-col gap-4"
          >
            {/* Title & Add lab */}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.025em", color: "#0C1B42", lineHeight: 1.15 }}>
                  Labs
                </h1>
                <div aria-hidden="true" style={{ width: 50, height: 3, backgroundColor: "#BA8835", marginTop: 10, borderRadius: 2 }} />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={syncBusy}
                  onClick={() => void handleSyncClientMaster()}
                  style={{ minHeight: 40, border: "1px solid #D5DAE3", backgroundColor: "#FFFFFF", color: "#0C1B42", borderRadius: 8, padding: "0 14px", fontSize: 13.5, fontWeight: 600 }}
                  className="transition hover:border-[#1E3A6D] hover:bg-[#F7F8FA] cursor-pointer disabled:cursor-wait disabled:opacity-60"
                >
                  {syncBusy ? "Syncing…" : "Sync B2B clients"}
                </button>
                <button
                  type="button"
                  onClick={() => openLabForm()}
                  style={{ minHeight: 40, backgroundColor: "#1E3A6D", color: "#FFFFFF", borderRadius: 8, padding: "0 16px", fontSize: 13.5, fontWeight: 600 }}
                  className="inline-flex items-center gap-1.5 shadow-xs transition hover:bg-[#162C54] cursor-pointer"
                >
                  <Plus size={16} strokeWidth={2.3} />
                  <span>Add lab</span>
                </button>
              </div>
            </div>

            {/* Client Master sync result (FA-22) */}
            <FormError msg={syncError} />
            {syncResult && (
              <div role="status" className="grid gap-2 rounded-xl border border-[#C6D3EE] bg-[#EEF2FA] p-4 text-sm text-[#0C1B42]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b>
                    Client Master sync: {syncResult.created} added, {syncResult.updated} updated, {syncResult.deactivated} turned off,{" "}
                    {syncResult.skipped} skipped.
                  </b>
                  <button
                    type="button"
                    onClick={() => setSyncResult(null)}
                    aria-label="Dismiss sync result"
                    className="rounded p-1 text-[#5F6678] hover:text-[#0C1B42] cursor-pointer"
                  >
                    <X size={15} />
                  </button>
                </div>
                {syncResult.errors.length > 0 && (
                  <ul className="max-h-40 list-disc overflow-y-auto pl-5 text-[13px] text-[#8A2A2A]">
                    {syncResult.errors.map((er, i) => (
                      <li key={i}>{er}</li>
                    ))}
                  </ul>
                )}
                {syncResult.invites.length > 0 && (
                  <>
                    <p className="font-semibold text-[#B3202C]">
                      Invite links for new labs are shown only once. Copy them now and send each one privately.
                    </p>
                    {syncResult.invites.map((inv) => (
                      <InviteLinkBox key={inv.userId} invite={inv} />
                    ))}
                  </>
                )}
              </div>
            )}

            {/* Filter Toolbar */}
            <div
              style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EC", borderRadius: 10, padding: "12px 14px" }}
              className="flex flex-col gap-3 shadow-[0_1px_2px_rgba(12,27,66,0.03)] lg:flex-row lg:items-center"
            >
              <div className="relative flex flex-1 min-w-0 items-center">
                <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 text-[#5F6678]" />
                <input
                  type="search"
                  value={labQ}
                  onChange={(e) => setLabQ(e.target.value)}
                  placeholder="Name, city or code"
                  aria-label="Search labs by name, city, or code"
                  style={{ height: 40, border: "1px solid #D0D5DD", borderRadius: 8, color: "#0C1B42", fontSize: 13.5 }}
                  className="w-full min-w-0 bg-white pl-9 pr-3 placeholder:text-[#5F6678] focus:border-[#1E3A6D] focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={labSrc}
                  onChange={(e) => setLabSrc(e.target.value)}
                  aria-label="Filter labs by source"
                  style={{ height: 40, border: "1px solid #D0D5DD", borderRadius: 8, color: "#0C1B42", fontSize: 13.5, backgroundColor: "#FFFFFF", padding: "0 12px" }}
                  className="font-medium focus:border-[#1E3A6D] focus:outline-none"
                >
                  <option value="">All labs</option>
                  <option value="b2b">AVMLabs B2B clients</option>
                  <option value="admin">Added by Admin</option>
                </select>
                {[
                  { id: "", label: "All", count: labs.length },
                  { id: "b2b", label: "B2B clients", count: b2bCount },
                  { id: "admin", label: "Added by Admin", count: adminCount },
                ].map((chip) => {
                  const active = labSrc === chip.id;
                  return (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => setLabSrc((v) => (chip.id === "" ? "" : v === chip.id ? "" : chip.id))}
                      aria-pressed={active}
                      style={{
                        height: 36,
                        borderRadius: 999,
                        padding: "0 14px",
                        fontSize: 13,
                        fontWeight: 600,
                        backgroundColor: active ? "#1E3A6D" : "#FFFFFF",
                        color: active ? "#FFFFFF" : "#0C1B42",
                        border: active ? "1px solid #1E3A6D" : "1px solid #D0D5DD",
                      }}
                      className="inline-flex items-center gap-1.5 tabular-nums transition hover:border-[#1E3A6D] cursor-pointer"
                    >
                      <span>{chip.label}</span>
                      <span>{chip.count}</span>
                    </button>
                  );
                })}
                {hasLabFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setLabQ("");
                      setLabSrc("");
                    }}
                    style={{ height: 36, color: "#1E3A6D", fontSize: 13, fontWeight: 600, padding: "0 10px" }}
                    className="rounded-lg hover:bg-[#F1F2F6] cursor-pointer"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            </div>

            {/* Labs Table */}
            <div style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EC", borderRadius: 12, overflow: "hidden", boxShadow: "0 1px 2px rgba(12, 27, 66, 0.03)" }}>
              <div className="overflow-x-auto">
                <table style={{ width: "100%", minWidth: 960, borderCollapse: "collapse" }}>
                  <thead>
                    <tr style={{ backgroundColor: "#1E3A6D", color: "#FFFFFF" }}>
                      <th style={{ padding: "13px 14px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>Lab</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>Source</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>GSTIN</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "right", whiteSpace: "nowrap" }}>Credit limit</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "right" }}>Due</th>
                      <th style={{ padding: "13px 10px", fontSize: 13, fontWeight: 600, textAlign: "center" }}>Status</th>
                      <th style={{ padding: "13px 14px", fontSize: 13, fontWeight: 600, textAlign: "right", width: 240 }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLabs.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ padding: "40px 24px", textAlign: "center", color: "#5F6678" }}>
                          {listsLoading && labs.length === 0
                            ? "Loading labs…"
                            : labs.length === 0
                            ? "No labs yet."
                            : "No labs match your current filters."}
                        </td>
                      </tr>
                    ) : (
                      filteredLabs.map((l) => {
                        const labDue = getLabDue(l.id);
                        return (
                          <tr key={l.id} style={{ borderBottom: "1px solid #E5E7EC", backgroundColor: "#FFFFFF" }} className="transition-colors hover:bg-[#F7F9FC]">
                            <td style={{ padding: "14px 14px" }}>
                              <b className="block text-[14px] font-semibold text-[#0C1B42]">{l.n}</b>
                              <small className="block text-[12px] text-[#5F6678]">
                                {l.code}, {l.city}
                              </small>
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "left", fontSize: 13.5, color: "#0C1B42" }}>
                              {l.src === "b2b" ? "AVMLabs B2B client" : "Added by Admin"}
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "left", fontSize: 13, color: "#4F5870" }} className="tabular-nums font-mono">
                              {l.gst || "Not given"}
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "right", fontSize: 13.5, color: "#0C1B42" }} className="tabular-nums whitespace-nowrap">
                              {l.lim ? inr(l.lim) : "Pay now only"}
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "right", fontSize: 14, fontWeight: 700, color: labDue > 0 ? "#B3202C" : "#0C1B42" }} className="tabular-nums whitespace-nowrap">
                              {inr(labDue)}
                            </td>
                            <td style={{ padding: "14px 10px", textAlign: "center" }}>
                              <span
                                style={{
                                  display: "inline-block",
                                  borderRadius: 999,
                                  padding: "4px 11px",
                                  fontSize: 12,
                                  fontWeight: 600,
                                  backgroundColor: l.on ? "#E8F7EE" : "#FEECEC",
                                  color: l.on ? "#1B7A43" : "#B3202C",
                                }}
                              >
                                {l.on ? "Active" : "Inactive"}
                              </span>
                            </td>
                            <td style={{ padding: "14px 14px", textAlign: "right" }}>
                              <div className="inline-flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => openLabForm(l)}
                                  aria-label={`Edit ${l.n}`}
                                  title="Edit lab"
                                  style={{
                                    width: 40,
                                    height: 40,
                                    borderRadius: 999,
                                    border: "1px solid #D5DAE3",
                                    backgroundColor: "#FFFFFF",
                                    color: "#0C1B42",
                                  }}
                                  className="grid place-items-center transition hover:border-[#1E3A6D] hover:bg-[#F1F2F6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 cursor-pointer"
                                >
                                  <Pencil size={16} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setInviteTarget({ kind: "lab", id: l.id, name: l.n })}
                                  title="Create a sign-in invite link"
                                  style={{ height: 38, borderRadius: 8, border: "1px solid #1E3A6D", backgroundColor: "#FFFFFF", color: "#1E3A6D", fontSize: 12.5, fontWeight: 600, padding: "0 12px" }}
                                  className="transition hover:bg-[#EEF2FA] whitespace-nowrap cursor-pointer"
                                >
                                  Send invite
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy(`lab:${l.id}`)}
                                  onClick={() => {
                                    if (l.on && !window.confirm(`Deactivate "${l.n}"? It will not be able to sign in until reactivated.`)) return;
                                    void withBusy(`lab:${l.id}`, () => toggleLab(l.id));
                                  }}
                                  aria-label={l.on ? `Deactivate ${l.n}` : `Activate ${l.n}`}
                                  title={l.on ? "Deactivate lab" : "Activate lab"}
                                  style={{
                                    width: 40,
                                    height: 40,
                                    borderRadius: 999,
                                    border: l.on ? "1px solid #D5DAE3" : "1px solid #1E3A6D",
                                    backgroundColor: l.on ? "#FFFFFF" : "#EEF2FA",
                                    color: l.on ? "#0C1B42" : "#1E3A6D",
                                  }}
                                  className={`grid place-items-center transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 cursor-pointer ${
                                    l.on
                                      ? "hover:border-[#B3202C] hover:bg-red-50 hover:text-[#B3202C]"
                                      : "hover:bg-[#1E3A6D] hover:text-white"
                                  }`}
                                >
                                  {l.on ? <CircleMinus size={16} /> : <Eye size={16} />}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Audit log (FA-22): read-only, loaded only when opened */}
            <div className="flex flex-col gap-3">
              <button
                type="button"
                aria-expanded={showAudit}
                onClick={() => setShowAudit((v) => !v)}
                className="inline-flex items-center gap-2 self-start text-[15px] font-bold text-[#0C1B42] cursor-pointer"
              >
                <span aria-hidden="true">{showAudit ? <Minus size={15} /> : <Plus size={15} />}</span>
                Audit log
              </button>
              {showAudit && <AuditLogSection />}
            </div>
          </div>
        );
      })()}

      {/* OUTLABS */}
      {activeTab === "outlabs" && (
        <div
          style={{
            maxWidth: 1280,
            margin: "0 auto",
            fontFamily: "var(--font-geist), var(--font-inter), sans-serif",
          }}
          className="flex flex-col gap-4"
        >
          {/* Title & Onboard outlab */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.025em", color: "#0C1B42", lineHeight: 1.15 }}>
                Outlabs
              </h1>
              <div aria-hidden="true" style={{ width: 50, height: 3, backgroundColor: "#BA8835", marginTop: 10, borderRadius: 2 }} />
            </div>
            <button
              type="button"
              onClick={() => openOutlabForm()}
              style={{ minHeight: 40, backgroundColor: "#1E3A6D", color: "#FFFFFF", borderRadius: 8, padding: "0 16px", fontSize: 13.5, fontWeight: 600 }}
              className="inline-flex items-center gap-1.5 shadow-xs transition hover:bg-[#162C54] cursor-pointer"
            >
              <Plus size={16} strokeWidth={2.3} />
              <span>Onboard outlab</span>
            </button>
          </div>

          {/* Outlabs Table */}
          <div style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EC", borderRadius: 12, overflow: "hidden", boxShadow: "0 1px 2px rgba(12, 27, 66, 0.03)" }}>
            <div className="overflow-x-auto">
              <table style={{ width: "100%", minWidth: 940, borderCollapse: "collapse" }}>
                <thead>
                  <tr style={{ backgroundColor: "#1E3A6D", color: "#FFFFFF" }}>
                    <th style={{ padding: "13px 14px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>Outlab</th>
                    <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>Accreditation</th>
                    <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "right" }}>Tests</th>
                    <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "right" }}>Payable</th>
                    <th style={{ padding: "13px 10px", fontSize: 13, fontWeight: 600, textAlign: "center" }}>Status</th>
                    <th style={{ padding: "13px 14px", fontSize: 13, fontWeight: 600, textAlign: "right", width: 480 }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {outs.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ padding: "40px 24px", textAlign: "center", color: "#5F6678" }}>
                        {listsLoading ? "Loading outlabs…" : "No outlabs onboarded yet."}
                      </td>
                    </tr>
                  ) : (
                    outs.map((o) => {
                      // Server values (FA-04): live tests and payable = report-ready samples minus settlements.
                      const liveCount = o.liveTests ?? tests.filter((t) => t.ol === o.id && t.p != null && t.on).length;
                      const payable = o.payable ?? 0;
                      return (
                        <tr key={o.id} style={{ borderBottom: "1px solid #E5E7EC", backgroundColor: "#FFFFFF" }} className="transition-colors hover:bg-[#F7F9FC]">
                          <td style={{ padding: "14px 14px" }}>
                            <b className="block text-[14px] font-semibold text-[#0C1B42]">{o.n}</b>
                            <small className="block text-[12px] text-[#5F6678]">
                              {o.city}, {o.state}
                            </small>
                          </td>
                          <td style={{ padding: "14px 12px", textAlign: "left", fontSize: 13.5, color: "#0C1B42" }}>
                            {o.ac}
                          </td>
                          <td style={{ padding: "14px 12px", textAlign: "right", fontSize: 13.5, color: "#0C1B42" }} className="tabular-nums">
                            {liveCount} live
                            {(o.testsAwaitingReview ?? 0) > 0 && (
                              <small className="block text-[12px] font-semibold text-[#9A6700]">{o.testsAwaitingReview} to review</small>
                            )}
                          </td>
                          <td style={{ padding: "14px 12px", textAlign: "right", fontSize: 14, fontWeight: 700, color: "#0C1B42" }} className="tabular-nums whitespace-nowrap">
                            {inr(payable)}
                          </td>
                          <td style={{ padding: "14px 10px", textAlign: "center" }}>
                            <span
                              style={{
                                display: "inline-block",
                                borderRadius: 999,
                                padding: "4px 11px",
                                fontSize: 12,
                                fontWeight: 600,
                                backgroundColor: o.on ? "#E8F7EE" : "#FEECEC",
                                color: o.on ? "#1B7A43" : "#B3202C",
                              }}
                            >
                              {o.on ? "Active" : "Inactive"}
                            </span>
                          </td>
                          <td style={{ padding: "14px 14px", textAlign: "right" }}>
                            <div className="inline-flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setTestOl(o.id);
                                  setTestQ("");
                                  setActiveTab("prices");
                                }}
                                style={{ height: 38, borderRadius: 8, border: "1px solid #1E3A6D", backgroundColor: "#FFFFFF", color: "#1E3A6D", fontSize: 12.5, fontWeight: 600, padding: "0 12px" }}
                                className="transition hover:bg-[#EEF2FA] whitespace-nowrap cursor-pointer"
                              >
                                Tests and prices
                              </button>
                              <button
                                type="button"
                                onClick={() => openOutlabForm(o)}
                                aria-label={`Edit ${o.n}`}
                                title="Edit outlab"
                                style={{
                                  width: 40,
                                  height: 40,
                                  borderRadius: 999,
                                  border: "1px solid #D5DAE3",
                                  backgroundColor: "#FFFFFF",
                                  color: "#0C1B42",
                                }}
                                className="grid place-items-center transition hover:border-[#1E3A6D] hover:bg-[#F1F2F6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 cursor-pointer"
                              >
                                <Pencil size={16} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDocsOutlab(o)}
                                style={{ height: 38, borderRadius: 8, border: "1px solid #D5DAE3", backgroundColor: "#FFFFFF", color: "#0C1B42", fontSize: 12.5, fontWeight: 600, padding: "0 12px" }}
                                className="transition hover:border-[#1E3A6D] hover:bg-[#F7F8FA] whitespace-nowrap cursor-pointer"
                              >
                                Documents
                              </button>
                              <button
                                type="button"
                                onClick={() => setInviteTarget({ kind: "outlab", id: o.id, name: o.n })}
                                title="Create a sign-in invite link"
                                style={{ height: 38, borderRadius: 8, border: "1px solid #1E3A6D", backgroundColor: "#FFFFFF", color: "#1E3A6D", fontSize: 12.5, fontWeight: 600, padding: "0 12px" }}
                                className="transition hover:bg-[#EEF2FA] whitespace-nowrap cursor-pointer"
                              >
                                Send invite
                              </button>
                              <button
                                type="button"
                                disabled={isBusy(`out:${o.id}`)}
                                onClick={() => {
                                  if (o.on && !window.confirm(`Deactivate "${o.n}"? It will not be able to sign in and its tests will disappear for labs.`)) return;
                                  void withBusy(`out:${o.id}`, () => toggleOutlab(o.id));
                                }}
                                aria-label={o.on ? `Deactivate ${o.n}` : `Activate ${o.n}`}
                                title={o.on ? "Deactivate outlab" : "Activate outlab"}
                                style={{
                                  width: 40,
                                  height: 40,
                                  borderRadius: 999,
                                  border: o.on ? "1px solid #D5DAE3" : "1px solid #1E3A6D",
                                  backgroundColor: o.on ? "#FFFFFF" : "#EEF2FA",
                                  color: o.on ? "#0C1B42" : "#1E3A6D",
                                }}
                                className={`grid place-items-center transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 cursor-pointer ${
                                  o.on
                                    ? "hover:border-[#B3202C] hover:bg-red-50 hover:text-[#B3202C]"
                                    : "hover:bg-[#1E3A6D] hover:text-white"
                                }`}
                              >
                                {o.on ? <CircleMinus size={16} /> : <Eye size={16} />}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

        </div>
      )}

      {/* BRAND / LOGO */}
      {activeTab === "brand" && <BrandScreen />}
      {/* MODALS */}
      <OrderDetailModal order={viewOrder} onClose={() => setViewOrder(null)} />
      <MaterialFormModal open={matModal.open} item={matModal.item} onClose={() => setMatModal({ open: false })} />
      <LabFormModal
        open={labModal.open}
        item={labModal.item}
        onClose={() => setLabModal({ open: false })}
        onCreated={(id, name) => setInviteTarget({ kind: "lab", id, name, isNew: true })}
      />
      <OutlabFormModal
        open={outModal.open}
        item={outModal.item}
        onClose={() => setOutModal({ open: false })}
        onCreated={(id, name) => {
          // FA-14: hand off to the new outlab's tests using the server id.
          setTestOl(id);
          setTestQ("");
          setActiveTab("prices");
          setInviteTarget({ kind: "outlab", id, name, isNew: true });
        }}
      />
      <TestFormModal
        open={testModal.open}
        item={testModal.item}
        defaultOutlabId={testOl || undefined}
        onClose={() => setTestModal({ open: false })}
      />
      <LabPriceModal target={priceTarget} onClose={() => setPriceTarget(null)} />
      <CsvImportModal target={csvTarget} onClose={() => setCsvTarget(null)} />
      <RecordPaymentModal target={payTarget} onClose={() => setPayTarget(null)} />
      <CancelOrderModal target={cancelTarget} onClose={() => setCancelTarget(null)} />
      <InviteModal target={inviteTarget} onClose={() => setInviteTarget(null)} />
      <OutlabDocumentsModal outlab={docsOutlab} onClose={() => setDocsOutlab(null)} />
    </section>
  );
}
