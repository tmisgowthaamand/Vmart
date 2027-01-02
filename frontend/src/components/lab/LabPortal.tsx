"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  CATEGORIES,
  getCategory,
  LOW_STOCK_THRESHOLD,
  ORDER_STATUSES,
  SAMPLE_STATUSES,
} from "@/lib/constants";
import { Loader2, Search, SlidersHorizontal, X } from "lucide-react";
import {
  calculateTotals,
  formatDate,
  formatDateTime,
  getOrderStatusLabel,
  getSampleStatusLabel,
  inr,
  invoiceIdOf,
  matchesQuery,
} from "@/lib/format";
import { useVMart } from "@/lib/store";
import { Material, Order, PaymentDto, PaymentMode } from "@/types/vmart";
import { OrderDetailModal } from "../OrderDetailModal";
import { MaterialThumb, PaymentStatusBadge, TubeRack } from "../SharedUI";
import { CreditNotesSection } from "./CreditNotesSection";
import { PayOrdersModal } from "./PayOrdersModal";
import {
  LAB_LIMITS,
  OrderPayInfo,
  PatientErrors,
  PatientForm,
  normalizeIndianMobile,
  openPaymentsByOrder,
  orderPayInfo,
  paymentErrorText,
  splitTax,
  validatePatient,
} from "./labHelpers";

const EMPTY_PATIENT: PatientForm = {
  n: "",
  age: "",
  sex: "Female",
  ph: "",
  ref: "",
  dr: "",
  ok: false,
};

function FieldError({ id, msg }: { id: string; msg?: string }) {
  if (!msg) return null;
  return (
    <small id={id} role="alert" className="text-xs font-medium text-[#B3202C]">
      {msg}
    </small>
  );
}

export function LabPortal() {
  const {
    user,
    activeTab,
    setActiveTab,
    mats,
    tests,
    orders,
    pics,
    cart,
    notifications,
    orderInFlight,
    getLab,
    getOutlab,
    getOrderTotals,
    refresh,
    updateCart,
    removeFromCart,
    reorderMaterials,
    placeMaterialOrder,
    placeTestOrder,
    cancelOrder,
    listPayments,
    listPayableOrders,
    downloadInvoicePdf,
    downloadReport,
    markNotificationRead,
  } = useVMart();

  const currentLab = user ? getLab(user.id) : undefined;
  // FL-04: credit due, limit and balance come from the server lab profile.
  const dueAmount = currentLab?.due ?? 0;

  // Shop / Cart state
  const [catFilter, setCatFilter] = useState("");
  const [shopQ, setShopQ] = useState("");
  const [stockFilter, setStockFilter] = useState<"all" | "in" | "low">("all");
  const [gstFilter, setGstFilter] = useState<string>("all");
  const [priceFilter, setPriceFilter] = useState<"all" | "u1k" | "1k10k" | "o10k">("all");
  const [sortBy, setSortBy] = useState<"cat" | "price-asc" | "price-desc" | "name">("cat");
  const [showFilters, setShowFilters] = useState(false);
  const [poNumber, setPoNumber] = useState("");
  const [matPayMode, setMatPayMode] = useState<PaymentMode>("now");
  const [matOrderErr, setMatOrderErr] = useState("");

  // Orders filter state
  const [moQ, setMoQ] = useState("");
  const [moSt, setMoSt] = useState("");
  const [toQ, setToQ] = useState("");
  const [toSt, setToSt] = useState("");

  // Test order builder state
  const [testQ, setTestQ] = useState("");
  const [testOl, setTestOl] = useState("");
  const [selectedTestIds, setSelectedTestIds] = useState<string[]>([]);
  const [testPayMode, setTestPayMode] = useState<PaymentMode>("now");
  const [patient, setPatient] = useState<PatientForm>(EMPTY_PATIENT);
  const [patientErrors, setPatientErrors] = useState<PatientErrors>({});
  const [testOrderErr, setTestOrderErr] = useState("");

  // Modals
  const [viewOrder, setViewOrder] = useState<Order | null>(null);
  const [payModal, setPayModal] = useState<{ ids: string[]; existing?: PaymentDto } | null>(null);

  // Server state used by the payment views
  const [payments, setPayments] = useState<PaymentDto[]>([]);
  const [paymentsTick, setPaymentsTick] = useState(0);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [placedNotice, setPlacedNotice] = useState<{
    id: string;
    total: number | null;
    mode: PaymentMode;
    expiresAt: number | null;
  } | null>(null);
  const [retryErr, setRetryErr] = useState("");
  const [retrying, setRetrying] = useState(false);
  const [loadStalled, setLoadStalled] = useState(false);

  // BC-18: server list for "Pay all due" (unpaid, window open, no payment in progress). null = not loaded.
  const [payableDue, setPayableDue] = useState<Map<string, number> | null>(null);
  const [reorderingId, setReorderingId] = useState<string | null>(null);

  // Latest-ref pattern: store functions are not memoised.
  const listPaymentsRef = useRef(listPayments);
  const listPayableRef = useRef(listPayableOrders);
  useEffect(() => {
    listPaymentsRef.current = listPayments;
    listPayableRef.current = listPayableOrders;
  });

  // Open online payments (FL-09) and payable orders. Reloaded after every re-sync of the orders.
  const labId = currentLab?.id;
  useEffect(() => {
    if (!labId) return;
    let alive = true;
    listPaymentsRef.current().then((r) => {
      if (alive && r.ok) setPayments(r.data || []);
    });
    listPayableRef.current().then((r) => {
      if (!alive) return;
      // On failure fall back to the client-side rule (payInfo) instead of hiding the button.
      setPayableDue(r.ok ? new Map((r.data || []).map((p) => [p.id, Number(p.amountDue) || 0])) : null);
    });
    return () => {
      alive = false;
    };
  }, [labId, orders, paymentsTick]);

  // Only reveal the Retry button if initial profile sync fails or takes longer than 6 seconds.
  useEffect(() => {
    if (currentLab) return;
    let isActive = true;
    const timer = setTimeout(() => {
      if (isActive) setLoadStalled(true);
    }, 6000);
    return () => {
      isActive = false;
      clearTimeout(timer);
      setLoadStalled(false);
    };
  }, [currentLab]);

  // FL-13: first sync still running or failed.
  if (!currentLab) {
    if (retryErr || loadStalled) {
      return (
        <section className="mx-auto max-w-[640px] px-4 py-16 text-center">
          <p role="alert" className="text-sm font-semibold text-[#B3202C]">
            {retryErr || "Loading your lab is taking longer than expected."}
          </p>
          <div className="mt-4">
            <button
              type="button"
              disabled={retrying}
              onClick={async () => {
                setRetrying(true);
                const r = await refresh();
                setRetrying(false);
                setRetryErr(r.ok ? "" : r.error || "Your lab could not be loaded.");
              }}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-[#1E3A6D] px-4 text-sm font-semibold text-[#1E3A6D] hover:bg-[#EEF2FA] disabled:opacity-60 cursor-pointer"
            >
              {retrying && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Retry
            </button>
          </div>
        </section>
      );
    }

    return (
      <section
        aria-busy="true"
        aria-label="Loading your lab"
        className="mx-auto max-w-[1320px] px-3 py-5 sm:px-6 lg:px-8"
      >
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="h-8 w-52 animate-pulse rounded-md bg-[#E8ECF2]" />
            <div className="mt-2.5 h-[3px] w-10 rounded-full bg-[#BA8835]/70" />
          </div>
          <div className="h-10 w-36 animate-pulse rounded-lg bg-[#E8ECF2]" />
        </div>
        <div className="mb-6 grid grid-cols-3 gap-2.5 sm:grid-cols-5 lg:grid-cols-9">
          {Array.from({ length: 9 }).map((_, i) => (
            <div key={i} className="h-[74px] animate-pulse rounded-xl border border-[#E5E7EC] bg-white" />
          ))}
        </div>
        <div className="grid gap-5 lg:grid-cols-[248px_1fr]">
          <div className="hidden h-[360px] animate-pulse rounded-xl border border-[#E5E7EC] bg-white lg:block" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="rounded-xl border border-[#E5E7EC] bg-white p-4">
                <div className="h-32 animate-pulse rounded-lg bg-[#F0F2F6]" />
                <div className="mt-3 h-4 w-3/4 animate-pulse rounded bg-[#E8ECF2]" />
                <div className="mt-2 h-3.5 w-1/2 animate-pulse rounded bg-[#F0F2F6]" />
                <div className="mt-4 h-10 w-full animate-pulse rounded-lg bg-[#E8ECF2]" />
              </div>
            ))}
          </div>
        </div>
      </section>
    );
  }

  const canCredit = currentLab.lim > 0;
  const creditLeft = Math.max(0, currentLab.lim - dueAmount);
  const creditBalance = currentLab.creditBalance ?? 0;
  const myOrders = orders.filter((o) => o.lab === currentLab.id);

  // FL-14: CGST/SGST vs IGST label from the server (latest order totals);
  // before the first order, the preview rule (same state as the seller).
  const serverIntra = myOrders.find((o) => o.totals)?.totals?.isIntraState;

  // Cart totals (guard against deactivated/removed items). ESTIMATE only (FL-04).
  const cartItems = Object.entries(cart).flatMap(([id, q]) => {
    const m = mats.find((x) => x.id === id);
    if (!m) return [];
    return [{ id: m.id, n: m.n, pk: m.pk, hsn: m.hsn, q, p: m.p, g: m.g, c: m.c, st: m.st }];
  });
  const cartPreview = calculateTotals({ k: "m", it: cartItems }, currentLab.state);
  const cartTotals = splitTax(cartPreview, serverIntra ?? cartPreview.isIntraState);

  // FL-11: only tests that are still orderable count; ids removed by a re-sync are dropped.
  const orderableTests = tests.filter((t) => t.on && t.p != null && getOutlab(t.ol)?.on);
  const orderableIds = new Set(orderableTests.map((t) => t.id));
  const selectedTests = selectedTestIds.flatMap((tid) => {
    const t = tests.find((x) => x.id === tid);
    return t && orderableIds.has(tid) ? [t] : [];
  });
  const validSelectedIds = selectedTests.map((t) => t.id);
  const selectedSamplesPreview = selectedTests.map((t) => ({ p: t.p ?? 0, g: t.g, s: 0 }));
  const testPreview = calculateTotals({ k: "t", sm: selectedSamplesPreview }, currentLab.state);
  const testTotals = splitTax(testPreview, serverIntra ?? testPreview.isIntraState);

  const toggleTestSelection = (testId: string) => {
    const target = tests.find((t) => t.id === testId);
    if (!target) return;
    setSelectedTestIds((prev) => {
      const current = prev.filter((id) => orderableIds.has(id));
      if (current.includes(testId)) return current.filter((id) => id !== testId);
      // Avoid selecting two outlabs for the exact same test name in one order
      const withoutSameName = current.filter(
        (id) => tests.find((x) => x.id === id)?.n !== target.n
      );
      return [...withoutSameName, testId];
    });
  };

  // FL-05: credit only when the lab has a limit and the estimate fits.
  const matMode: PaymentMode = canCredit && matPayMode === "credit" ? "credit" : "now";
  const testMode: PaymentMode = canCredit && testPayMode === "credit" ? "credit" : "now";
  const matOverCredit = cartTotals.total > creditLeft;
  const testOverCredit = testTotals.total > creditLeft;

  // Payment state per order (FL-09, FL-10)
  const openPayments = openPaymentsByOrder(payments);
  const payInfo = (o: Order): OrderPayInfo => orderPayInfo(o, getOrderTotals(o).total, openPayments);
  const payableOrders = payableDue
    ? myOrders.filter((o) => payableDue.has(o.id) && !payInfo(o).inProgress)
    : myOrders.filter((o) => payInfo(o).payable);
  const payableTotal = payableOrders.reduce(
    (a, o) => a + (payableDue?.get(o.id) ?? payInfo(o).amountDue),
    0
  );

  const handleReorder = async (orderId: string) => {
    setReorderingId(orderId);
    await reorderMaterials(orderId);
    setReorderingId(null);
  };

  const openPay = (ids: string[], existing?: PaymentDto) => setPayModal({ ids, existing });
  const payModalDue = payModal
    ? payModal.ids.reduce((sum, id) => {
        const o = orders.find((x) => x.id === id);
        return o ? sum + payInfo(o).amountDue : sum;
      }, 0)
    : 0;

  // FL-08: confirm before the soft cancel.
  const confirmCancel = async (o: Order) => {
    const ok = window.confirm(
      `Cancel order ${o.id}? This cannot be undone. The invoice is marked Cancelled${
        o.k === "m" ? " and the stock is released" : ""
      }.`
    );
    if (!ok) return;
    setBusyOrderId(o.id);
    await cancelOrder(o.id);
    setBusyOrderId(null);
  };

  const downloadInvoice = async (o: Order) => {
    setBusyOrderId(`inv-${o.id}`);
    await downloadInvoicePdf(invoiceIdOf(o));
    setBusyOrderId(null);
  };

  // New report notifications (unread, per sample)
  const newReportSampleIds = new Set(
    notifications
      .filter((n) => !n.readAtUtc && n.entityType === "TestSample")
      .map((n) => n.entityId)
  );
  const openReport = async (sampleId: string) => {
    setBusyOrderId(`rep-${sampleId}`);
    const r = await downloadReport(sampleId);
    setBusyOrderId(null);
    if (r.ok) {
      for (const n of notifications) {
        if (!n.readAtUtc && n.entityType === "TestSample" && n.entityId === sampleId) {
          void markNotificationRead(n.id);
        }
      }
    }
  };

  /** Payment badge + pay/in-progress buttons shared by the order lists. */
  const renderPayBadge = (o: Order, size: "s" | "m" = "m") => {
    const info = payInfo(o);
    return (
      <span className={size === "s" ? "text-[11px]" : ""}>
        <PaymentStatusBadge status={info.status} label={info.label} />
      </span>
    );
  };

  const renderPayButton = (o: Order, pad = "0 14px") => {
    const info = payInfo(o);
    if (info.inProgress && info.openPayment) {
      return (
        <button
          type="button"
          onClick={() => openPay([o.id], info.openPayment)}
          style={{ height: 36, borderRadius: 8, border: "1px solid #F0D99B", backgroundColor: "#FFF8E8", color: "#8A5A00", padding: pad, fontSize: 12.5, fontWeight: 600 }}
          className="cursor-pointer"
        >
          Payment in progress
        </button>
      );
    }
    if (!info.payable) return null;
    return (
      <button
        type="button"
        onClick={() => openPay([o.id])}
        style={{ height: 36, borderRadius: 8, backgroundColor: "#1E3A6D", color: "#FFFFFF", padding: pad, fontSize: 12.5, fontWeight: 600 }}
        className="hover:bg-[#162C54] cursor-pointer"
      >
        Pay now
      </button>
    );
  };

  /** Order status chip; cancelled orders get a red chip. */
  const renderStatusChip = (o: Order, size: "s" | "m" = "m") => {
    const cancelled = payInfo(o).cancelled;
    return (
      <span
        style={{
          borderRadius: 999,
          padding: size === "s" ? "2px 9px" : "3px 10px",
          fontSize: size === "s" ? 11 : 11.5,
          fontWeight: 600,
          backgroundColor: cancelled ? "#FEECEC" : "#F1F2F6",
          color: cancelled ? "#B3202C" : "#0C1B42",
        }}
      >
        {getOrderStatusLabel(o)}
      </span>
    );
  };

  // FL-02: server invoice PDF, only when the server issued an invoice.
  const renderInvoiceButton = (o: Order, pad = "0 12px") =>
    !o.invoiceId ? null : (
    <button
      type="button"
      onClick={() => downloadInvoice(o)}
      disabled={busyOrderId === `inv-${o.id}`}
      style={{ height: 36, borderRadius: 8, border: "1px solid #D5DAE3", color: "#0C1B42", padding: pad, fontSize: 12.5, fontWeight: 600 }}
      className="inline-flex items-center gap-1.5 bg-white hover:border-[#1E3A6D] disabled:opacity-60 cursor-pointer"
    >
      {busyOrderId === `inv-${o.id}` && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
      Invoice
    </button>
  );

  const renderCancelButton = (o: Order) => (
    <button
      type="button"
      onClick={() => confirmCancel(o)}
      disabled={busyOrderId === o.id}
      style={{ height: 36, borderRadius: 8, border: "1px solid #E5B8BC", color: "#B3202C", padding: "0 12px", fontSize: 12.5, fontWeight: 600 }}
      className="inline-flex items-center gap-1.5 bg-white hover:bg-red-50 disabled:opacity-60 cursor-pointer"
    >
      {busyOrderId === o.id && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
      Cancel
    </button>
  );

  /** Pay-by deadline of an unpaid pay-now order. */
  const renderPayBy = (o: Order) => {
    const info = payInfo(o);
    if (o.paymentMode !== "now" || o.paid || info.cancelled || !o.paymentExpiresAt) return null;
    if (info.status === "Expired") {
      return (
        <small className="mt-1 block text-[12px] text-[#5F6678]">
          The payment window closed on {formatDateTime(o.paymentExpiresAt)}. This order is cancelled automatically.
        </small>
      );
    }
    return (
      <small className="mt-1 block text-[12px] text-[#8A5A00]">
        Pay by {formatDateTime(o.paymentExpiresAt)}. Unpaid pay-now orders are cancelled automatically after this time.
      </small>
    );
  };

  const amountDueNote = (o: Order) => {
    const info = payInfo(o);
    const total = getOrderTotals(o).total;
    if (info.cancelled || o.paid || info.amountDue <= 0 || Math.abs(info.amountDue - total) < 0.005) return null;
    return <small className="block text-[12px] text-[#5F6678] tabular-nums">Due {inr(info.amountDue)}</small>;
  };

  const validatedPatient = () => {
    const errs = validatePatient(patient);
    setPatientErrors(errs);
    return Object.keys(errs).length === 0;
  };
  const setPatientField = <K extends keyof PatientForm>(key: K, value: PatientForm[K]) => {
    setPatient((p) => ({ ...p, [key]: value }));
    if (patientErrors[key]) setPatientErrors((e) => ({ ...e, [key]: undefined }));
  };

  return (
    <section
      key={activeTab}
      className="vmart-fade-up mx-auto max-w-[1320px] px-3 py-5 pb-[max(28px,env(safe-area-inset-bottom))] sm:px-6 lg:px-8"
    >
      {/* FL-04: server total of the order just placed */}
      {placedNotice && (activeTab === "material-orders" || activeTab === "test-orders") && (
        <div
          role="status"
          className="mx-auto mb-4 flex max-w-[1280px] flex-wrap items-start justify-between gap-2 rounded-xl border border-[#C6E8D2] bg-[#E7F5EC] px-4 py-3 text-sm text-[#17693A]"
        >
          <span>
            Order <b>{placedNotice.id}</b> placed
            {placedNotice.total != null && (
              <>
                {" "}
                · Total (server) <b className="tabular-nums">{inr(placedNotice.total)}</b>
              </>
            )}
            {placedNotice.mode === "credit"
              ? " · Added to your credit account."
              : placedNotice.expiresAt
              ? ` · Pay by ${formatDateTime(placedNotice.expiresAt)}. Unpaid pay-now orders are cancelled automatically after this time.`
              : " · Complete the payment to release it."}
          </span>
          <button
            type="button"
            onClick={() => setPlacedNotice(null)}
            aria-label="Dismiss"
            className="rounded-md p-1 hover:bg-white/60 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* SHOP MATERIALS */}
      {activeTab === "shop" && (
        <div className="mx-auto max-w-[1280px]">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-[24px] font-bold leading-tight tracking-[-0.02em] text-[#0C1B42] sm:text-[30px]">
                Order materials
              </h1>
              <div
                aria-hidden="true"
                className="mt-2 rounded-full bg-[#BA8835]"
                style={{ width: 50, height: 3 }}
              />
            </div>
            <button
              type="button"
              onClick={() => setActiveTab("cart")}
              className="min-h-[44px] whitespace-nowrap rounded-lg bg-[#1E3A6D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#162C54] cursor-pointer"
            >
              Material cart ({Object.keys(cart).length})
            </button>
          </div>

          <TubeRack
            selectedCategory={catFilter}
            onSelectCategory={setCatFilter}
          />

          {(() => {
            const activeMats = mats.filter((m) => m.on);
            const gstSlabs = Array.from(new Set(activeMats.map((m) => m.g))).sort(
              (a, b) => a - b
            );
            const activeFilterCount =
              (catFilter ? 1 : 0) +
              (stockFilter !== "all" ? 1 : 0) +
              (gstFilter !== "all" ? 1 : 0) +
              (priceFilter !== "all" ? 1 : 0) +
              (shopQ.trim() ? 1 : 0);

            const clearAllFilters = () => {
              setCatFilter("");
              setStockFilter("all");
              setGstFilter("all");
              setPriceFilter("all");
              setShopQ("");
            };

            const list = activeMats
              .filter((m) => {
                if (catFilter && m.c !== catFilter) return false;
                if (stockFilter === "in" && m.st <= 0) return false;
                if (stockFilter === "low" && (m.st <= 0 || m.st > LOW_STOCK_THRESHOLD)) return false;
                if (gstFilter !== "all" && String(m.g) !== gstFilter) return false;
                if (priceFilter === "u1k" && m.p >= 1000) return false;
                if (priceFilter === "1k10k" && (m.p < 1000 || m.p > 10000)) return false;
                if (priceFilter === "o10k" && m.p <= 10000) return false;
                if (!matchesQuery(m.id + m.n + getCategory(m.c).name + m.hsn, shopQ))
                  return false;
                return true;
              })
              .sort((a, b) => {
                if (sortBy === "price-asc") return a.p - b.p;
                if (sortBy === "price-desc") return b.p - a.p;
                if (sortBy === "name") return a.n.localeCompare(b.n);
                const ca = CATEGORIES.findIndex((x) => x.id === a.c);
                const cb = CATEGORIES.findIndex((x) => x.id === b.c);
                return ca !== cb ? ca - cb : a.n.localeCompare(b.n);
              });

            const renderProductCard = (m: Material, idx: number) => {
              const inCart = cart[m.id] || 0;
              return (
                <article
                  key={m.id}
                  style={{
                    animationDelay: `${Math.min(idx, 8) * 30}ms`,
                  }}
                  className="vmart-mat-card vmart-slide-card flex min-w-0 flex-col gap-1.5 rounded-xl border border-[#E5E7EC] bg-white p-2.5 sm:p-3.5"
                >
                  <MaterialThumb
                    materialId={m.id}
                    categoryId={m.c}
                    photos={pics[m.id]}
                    size="l"
                    label={m.n}
                  />
                  <h3 className="break-words text-[13px] font-bold leading-snug text-[var(--ink)] sm:text-[14.5px]">
                    {m.n}
                  </h3>
                  <span className="break-words text-[11.5px] text-[var(--soft)] tabular-nums sm:text-[12.5px]">
                    {m.id} · {m.pk}
                  </span>
                  <div>
                    {m.st === 0 ? (
                      <span className="inline-block rounded-md bg-red-50 px-2 py-0.5 text-[10.5px] font-semibold text-[var(--bad)] sm:text-xs">
                        Out of stock
                      </span>
                    ) : m.st <= LOW_STOCK_THRESHOLD ? (
                      <span className="inline-block rounded-md bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 sm:text-xs">
                        {m.st} left
                      </span>
                    ) : (
                      <span className="inline-block rounded-md bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 sm:text-xs">
                        In stock
                      </span>
                    )}
                  </div>
                  <div className="mt-1">
                    <span className="block text-[15.5px] font-bold leading-tight tracking-[-0.015em] text-[var(--ink)] tabular-nums sm:inline sm:text-[18px]">
                      {inr(m.p)}
                    </span>{" "}
                    <small className="text-[10.5px] text-[var(--soft)] sm:text-xs">
                      + {m.g}% GST
                    </small>
                  </div>
                  <div className="mt-auto pt-2">
                    {inCart > 0 ? (
                      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1">
                        <button
                          type="button"
                          onClick={() => updateCart(m.id, -1)}
                          aria-label={`Decrease quantity of ${m.n}`}
                          className="min-h-[44px] rounded-lg border border-[var(--main)] text-base font-bold text-[var(--main)] hover:bg-[var(--tint)] cursor-pointer"
                        >
                          −
                        </button>
                        <b className="min-w-[28px] text-center text-sm tabular-nums">
                          {inCart}
                        </b>
                        <button
                          type="button"
                          onClick={() => updateCart(m.id, 1)}
                          disabled={inCart >= m.st}
                          title={inCart >= m.st ? `Only ${m.st} in stock` : undefined}
                          aria-label={`Increase quantity of ${m.n}`}
                          className="min-h-[44px] rounded-lg border border-[var(--main)] text-base font-bold text-[var(--main)] hover:bg-[var(--tint)] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                    ) : m.st > 0 ? (
                      <button
                        type="button"
                        onClick={() => updateCart(m.id, 1)}
                        className="vmart-btn-tap min-h-[44px] w-full rounded-lg bg-[#1E3A6D] px-2 text-[12.5px] font-semibold text-white transition-colors hover:bg-[#162C54] cursor-pointer sm:px-3 sm:text-sm"
                      >
                        Add to cart
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled
                        className="h-9 w-full rounded-lg border border-[var(--line)] bg-slate-50 px-2 text-[12.5px] font-medium text-[var(--soft)] opacity-60 cursor-not-allowed sm:h-10 sm:px-3 sm:text-sm"
                      >
                        Out of stock
                      </button>
                    )}
                  </div>
                </article>
              );
            };

            const groupedCategories =
              sortBy === "cat" && !catFilter
                ? CATEGORIES.map((c) => ({
                    cat: c,
                    items: list.filter((m) => m.c === c.id),
                  })).filter((g) => g.items.length > 0)
                : null;

            return (
              <div className="mt-5 grid grid-cols-1 items-start gap-5 lg:grid-cols-[248px_1fr]">
                {/* Mobile / Tablet Filter Toggle */}
                <div className="flex items-center gap-2 lg:hidden">
                  <input
                    type="search"
                    value={shopQ}
                    onChange={(e) => setShopQ(e.target.value)}
                    placeholder="Search tubes, kits, HSN…"
                    aria-label="Search materials"
                    className="h-10 min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-white px-3.5 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowFilters((v) => !v)}
                    className="vmart-btn-tap inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-[var(--line-strong)] bg-white px-3.5 text-xs font-semibold text-[var(--ink)] cursor-pointer"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
                  </button>
                </div>

                {/* Amazon-Style Left Filter Sidebar */}
                <aside
                  aria-label="Filters"
                  className={`${
                    showFilters ? "block" : "hidden"
                  } rounded-2xl border border-[var(--line)] bg-white p-4 shadow-[var(--shadow-card)] lg:sticky lg:top-[124px] lg:block`}
                >
                  <div className="mb-3 flex items-center justify-between border-b border-[var(--line)] pb-2.5">
                    <b className="font-[var(--font-display)] text-sm font-bold uppercase tracking-wider text-[var(--ink)]">
                      Filters
                    </b>
                    <div className="flex items-center gap-2">
                      {activeFilterCount > 0 && (
                        <button
                          type="button"
                          onClick={clearAllFilters}
                          className="text-xs font-semibold text-[var(--link)] hover:underline cursor-pointer"
                        >
                          Clear all
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowFilters(false)}
                        aria-label="Close filters"
                        className="rounded-md p-1 text-[var(--soft)] hover:bg-[var(--lavender-soft)] lg:hidden cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Desktop Search inside sidebar */}
                  <div className="mb-4 hidden lg:block">
                    <label className="grid gap-1 text-xs font-semibold text-[var(--soft)]">
                      Search
                      <input
                        type="search"
                        value={shopQ}
                        onChange={(e) => setShopQ(e.target.value)}
                        placeholder="Tubes, kits, HSN…"
                        className="h-10 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-sm font-normal text-[var(--ink)] focus:bg-white"
                      />
                    </label>
                  </div>

                  {/* Category List with Live Counts */}
                  <div className="mb-4">
                    <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--ink)]">
                      Categories
                    </p>
                    <ul className="grid gap-0.5 text-[13px]">
                      <li>
                        <button
                          type="button"
                          onClick={() => setCatFilter("")}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left transition cursor-pointer ${
                            !catFilter
                              ? "bg-[var(--lavender-soft)] font-bold text-[var(--ink)]"
                              : "text-[var(--soft)] hover:bg-[var(--bg)] hover:text-[var(--ink)]"
                          }`}
                        >
                          <span>All categories</span>
                          <span className="text-xs tabular-nums">{activeMats.length}</span>
                        </button>
                      </li>
                      {CATEGORIES.map((c) => {
                        const count = activeMats.filter((m) => m.c === c.id).length;
                        if (count === 0) return null;
                        const active = catFilter === c.id;
                        return (
                          <li key={c.id}>
                            <button
                              type="button"
                              onClick={() => {
                                setCatFilter(active ? "" : c.id);
                                setShowFilters(false);
                              }}
                              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition cursor-pointer ${
                                active
                                  ? "bg-[#1E3A6D] font-semibold text-white"
                                  : "text-[var(--soft)] hover:bg-[var(--bg)] hover:text-[var(--ink)]"
                              }`}
                            >
                              <span className="truncate">{c.name}</span>
                              <span className="shrink-0 text-xs tabular-nums opacity-80">
                                {count}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>

                  {/* Availability Filter */}
                  <div className="mb-4 border-t border-[var(--line)] pt-3.5">
                    <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--ink)]">
                      Availability
                    </p>
                    <div className="grid gap-1.5 text-[13px]">
                      {(
                        [
                          ["all", "All items"],
                          ["in", "In stock only"],
                          ["low", `Low stock (${LOW_STOCK_THRESHOLD} or fewer)`],
                        ] as const
                      ).map(([val, lbl]) => (
                        <label
                          key={val}
                          className="flex items-center gap-2 text-[var(--ink)] cursor-pointer"
                        >
                          <input
                            type="radio"
                            name="stockFilter"
                            checked={stockFilter === val}
                            onChange={() => setStockFilter(val)}
                            className="accent-[var(--ink)]"
                          />
                          <span>{lbl}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Price Range Filter */}
                  <div className="mb-4 border-t border-[var(--line)] pt-3.5">
                    <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--ink)]">
                      Price range
                    </p>
                    <div className="grid gap-1.5 text-[13px]">
                      {(
                        [
                          ["all", "All prices"],
                          ["u1k", "Under ₹1,000"],
                          ["1k10k", "₹1,000 – ₹10,000"],
                          ["o10k", "₹10,000 & above"],
                        ] as const
                      ).map(([val, lbl]) => (
                        <label
                          key={val}
                          className="flex items-center gap-2 text-[var(--ink)] cursor-pointer"
                        >
                          <input
                            type="radio"
                            name="priceFilter"
                            checked={priceFilter === val}
                            onChange={() => setPriceFilter(val)}
                            className="accent-[var(--ink)]"
                          />
                          <span>{lbl}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* GST Slab Filter */}
                  <div className="border-t border-[var(--line)] pt-3.5">
                    <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--ink)]">
                      GST rate
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setGstFilter("all")}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                          gstFilter === "all"
                            ? "border-[var(--ink)] bg-[var(--ink)] text-white"
                            : "border-[var(--line)] bg-white text-[var(--soft)] hover:text-[var(--ink)]"
                        }`}
                      >
                        All
                      </button>
                      {gstSlabs.map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => setGstFilter(String(g))}
                          className={`rounded-lg border px-2.5 py-1 text-xs font-semibold tabular-nums cursor-pointer ${
                            gstFilter === String(g)
                              ? "border-[var(--ink)] bg-[var(--ink)] text-white"
                              : "border-[var(--line)] bg-white text-[var(--soft)] hover:text-[var(--ink)]"
                          }`}
                        >
                          {g}%
                        </button>
                      ))}
                    </div>
                  </div>
                </aside>

                {/* Right Results Area */}
                <div className="min-w-0">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 text-sm shadow-[var(--shadow-card)]">
                    <span className="text-[var(--soft)]">
                      <b className="font-semibold text-[var(--ink)] tabular-nums">
                        {list.length}
                      </b>{" "}
                      item{list.length === 1 ? "" : "s"}
                      {catFilter ? ` in ${getCategory(catFilter).name}` : " grouped by category"}
                      <span className="ml-2 text-xs text-[#5F6678]">· Prices exclude GST</span>
                    </span>
                    <div className="flex items-center gap-2">
                      {activeFilterCount > 0 && (
                        <button
                          type="button"
                          onClick={clearAllFilters}
                          className="rounded-lg border border-[var(--line)] px-2.5 py-1 text-xs font-semibold text-[var(--link)] hover:bg-[var(--lavender-soft)] cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                      <select
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                        aria-label="Sort materials"
                        className="h-9 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 text-xs font-semibold text-[var(--ink)] cursor-pointer"
                      >
                        <option value="cat">Sort: Category wise</option>
                        <option value="price-asc">Price: Low to high</option>
                        <option value="price-desc">Price: High to low</option>
                        <option value="name">Name: A to Z</option>
                      </select>
                    </div>
                  </div>

                  {list.length === 0 ? (
                    <div className="rounded-2xl border border-[var(--line)] bg-white p-8 text-center">
                      <p className="text-sm text-[var(--soft)]">
                        No materials match your selected filters.
                      </p>
                      <button
                        type="button"
                        onClick={clearAllFilters}
                        className="mt-3 rounded-lg bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                      >
                        Reset filters
                      </button>
                    </div>
                  ) : groupedCategories ? (
                    <div className="grid gap-7">
                      {groupedCategories.map(({ cat, items }) => (
                        <div key={cat.id}>
                          <div className="mb-3 flex items-center justify-between border-b border-[var(--line)] pb-2">
                            <div className="flex items-center gap-2.5">
                              <h2 className="text-[17px] font-bold tracking-[-0.02em] text-[#0C1B42] sm:text-[19px]">
                                {cat.name}
                              </h2>
                              <span className="rounded-full bg-[#F1F2F6] px-2.5 py-0.5 text-[11px] font-semibold text-[#4F5870] tabular-nums">
                                {items.length}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setCatFilter(cat.id)}
                              className="text-xs font-semibold text-[var(--link)] hover:underline cursor-pointer"
                            >
                              View only
                            </button>
                          </div>
                          <div className="grid grid-cols-1 gap-2.5 min-[360px]:grid-cols-2 sm:gap-3.5 md:grid-cols-3">
                            {items.map((m, idx) => renderProductCard(m, idx))}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div
                      key={`${catFilter}-${sortBy}-${stockFilter}-${gstFilter}-${priceFilter}`}
                      className="grid grid-cols-1 gap-2.5 min-[360px]:grid-cols-2 sm:gap-3.5 md:grid-cols-3"
                    >
                      {list.map((m, idx) => renderProductCard(m, idx))}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* MATERIAL CART */}
      {activeTab === "cart" && (
        <div className="mx-auto max-w-[1280px]">
          {cartItems.length === 0 ? (
            <div className="rounded-xl border border-[#E5E7EC] bg-white px-5 py-10 text-center">
              <h1 className="text-[22px] font-bold tracking-[-0.02em] text-[#0C1B42]">
                Your material cart is empty
              </h1>
              <div
                aria-hidden="true"
                className="mx-auto mb-5 mt-2 rounded-full bg-[#BA8835]"
                style={{ width: 50, height: 3 }}
              />
              <button
                type="button"
                onClick={() => setActiveTab("shop")}
                className="min-h-[44px] rounded-lg bg-[#1E3A6D] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#162C54] cursor-pointer"
              >
                Browse materials
              </button>
            </div>
          ) : (
            <div>
              <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h1 className="text-[24px] font-bold leading-tight tracking-[-0.02em] text-[#0C1B42] sm:text-[30px]">
                    Material cart
                  </h1>
                  <div
                    aria-hidden="true"
                    className="mt-2 rounded-full bg-[#BA8835]"
                    style={{ width: 50, height: 3 }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab("shop")}
                  className="min-h-[44px] rounded-lg border border-[#E5E7EC] bg-white px-4 py-2 text-sm font-semibold text-[#0C1B42] hover:bg-[#F1F2F6] cursor-pointer"
                >
                  ← Continue shopping
                </button>
              </div>
              <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_360px]">
                <div className="grid gap-3">
                  {cartItems.map((i) => {
                    return (
                      <div
                        key={i.id}
                        className="flex flex-col gap-3 rounded-xl border border-[#E5E7EC] bg-white p-4 sm:flex-row sm:items-stretch sm:justify-between"
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-3.5">
                          <MaterialThumb
                            materialId={i.id}
                            categoryId={i.c}
                            photos={pics[i.id]}
                            label={i.n}
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <h3 className="break-words text-[14.5px] font-bold leading-snug text-[#0C1B42]">
                              {i.n}
                            </h3>
                            <p className="text-xs text-[#5F6678] tabular-nums">
                              {i.id} · {i.pk}
                            </p>
                            <p className="text-xs text-[#5F6678] tabular-nums">
                              {inr(i.p)} + {i.g}% GST
                            </p>
                            <div className="inline-flex items-center rounded-lg border border-[#E5E7EC] bg-white pt-0">
                              <button
                                type="button"
                                onClick={() => updateCart(i.id, -1)}
                                aria-label={`Decrease quantity of ${i.n}`}
                                className="h-10 w-10 text-base font-semibold text-[#0C1B42] hover:bg-[#F1F2F6] cursor-pointer"
                              >
                                −
                              </button>
                              <b className="min-w-[34px] text-center text-sm font-semibold text-[#0C1B42] tabular-nums">
                                {i.q}
                              </b>
                              <button
                                type="button"
                                onClick={() => updateCart(i.id, 1)}
                                disabled={i.q >= i.st}
                                title={i.q >= i.st ? `Only ${i.st} in stock` : undefined}
                                aria-label={`Increase quantity of ${i.n}`}
                                className="h-10 w-10 text-base font-semibold text-[#0C1B42] hover:bg-[#F1F2F6] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                              >
                                +
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between border-t border-[#E5E7EC] pt-2.5 sm:flex-col sm:items-end sm:border-t-0 sm:pt-0">
                          <b className="text-[15.5px] font-bold text-[#0C1B42] tabular-nums whitespace-nowrap">
                            {inr(i.p * i.q)}
                          </b>
                          <button
                            type="button"
                            onClick={() => removeFromCart(i.id)}
                            className="min-h-[38px] rounded-lg px-2.5 text-xs font-semibold text-[#B3202C] hover:bg-[#FCECEC] cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (orderInFlight) return;
                    setMatOrderErr("");
                    const po = poNumber.trim();
                    if (po.length > LAB_LIMITS.po) {
                      setMatOrderErr(`PO number must be ${LAB_LIMITS.po} characters or fewer.`);
                      return;
                    }
                    if (matMode === "credit" && matOverCredit) {
                      setMatOrderErr("This order is more than your credit left. Choose Pay now.");
                      return;
                    }
                    const res = await placeMaterialOrder(po, matMode);
                    if (!res.ok || !res.data) {
                      setMatOrderErr(paymentErrorText(res, "The order could not be placed."));
                      return;
                    }
                    const placed = res.data.order;
                    setPoNumber("");
                    setPlacedNotice({
                      id: res.data.id,
                      total: placed.totals?.total ?? null,
                      mode: matMode,
                      expiresAt: placed.paymentExpiresAt ?? null,
                    });
                    if (matMode === "now") openPay([res.data.id]);
                  }}
                  className="grid gap-3 rounded-xl border border-[#E5E7EC] bg-white p-5"
                >
                  <h2 className="text-xl font-bold tracking-[-0.015em] text-[#0C1B42]">Order summary</h2>
                  <p className="text-sm text-[var(--soft)]">
                    Deliver to {currentLab.n}, {currentLab.city},{" "}
                    {currentLab.state}
                  </p>
                  <label className="grid gap-1 text-sm font-semibold">
                    PO number (optional)
                    <input
                      value={poNumber}
                      maxLength={LAB_LIMITS.po}
                      onChange={(e) => setPoNumber(e.target.value)}
                      className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                    />
                  </label>
                  <label className="grid gap-1 text-sm font-semibold">
                    Payment
                    <select
                      value={matMode}
                      onChange={(e) => {
                        setMatPayMode(e.target.value as PaymentMode);
                        setMatOrderErr("");
                      }}
                      className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                    >
                      <option value="now">Pay now</option>
                      {canCredit && (
                        <option value="credit" disabled={matOverCredit && matMode !== "credit"}>
                          Add to credit account
                        </option>
                      )}
                    </select>
                  </label>
                  {canCredit && (
                    <small className="text-xs text-[var(--soft)]">
                      Credit left: {inr(creditLeft)} of {inr(currentLab.lim)}
                    </small>
                  )}
                  {canCredit && matOverCredit && (
                    <small className="text-xs font-medium text-[#B3202C]">
                      This order is more than your credit left, so it cannot go on credit. Choose Pay now.
                    </small>
                  )}

                  <div className="space-y-1 border-t border-[var(--line)] pt-3 text-sm">
                    <p className="text-xs text-[var(--soft)]">Estimate; the final amount comes from the server.</p>
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span>{inr(cartTotals.subtotal)}</span>
                    </div>
                    {cartTotals.isIntraState ? (
                      <>
                        <div className="flex justify-between">
                          <span>CGST</span>
                          <span>{inr(cartTotals.cgst)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>SGST</span>
                          <span>{inr(cartTotals.sgst)}</span>
                        </div>
                      </>
                    ) : (
                      <div className="flex justify-between">
                        <span>IGST</span>
                        <span>{inr(cartTotals.igst)}</span>
                      </div>
                    )}
                    <div className="flex justify-between pt-1 text-lg font-semibold tracking-[-0.01em]">
                      <span>Estimated total</span>
                      <span>{inr(cartTotals.total)}</span>
                    </div>
                  </div>

                  {matOrderErr && (
                    <p role="alert" className="rounded-lg border border-[#F5CACA] bg-[#FCECEC] px-3 py-2 text-sm font-semibold text-[#A82020]">
                      {matOrderErr}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={orderInFlight || (matMode === "credit" && matOverCredit)}
                    aria-busy={orderInFlight}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#1E3A6D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#162C54] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                  >
                    {orderInFlight && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    {orderInFlight ? "Placing order…" : "Place material order"}
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MATERIAL ORDERS */}
      {activeTab === "material-orders" && (() => {
        const myMatOrders = myOrders.filter(
          (o): o is Extract<Order, { k: "m" }> => o.k === "m"
        );
        const filteredMatOrders = myMatOrders.filter(
          (o) =>
            (!moSt || String(o.s) === moSt) &&
            matchesQuery(o.id + " " + o.it.map((i) => i.n).join(" "), moQ)
        );
        const hasMoFilters = Boolean(moQ.trim()) || Boolean(moSt);
        const stageChips = [
          { id: "", label: "All", count: myMatOrders.length },
          { id: "0", label: "Placed", count: myMatOrders.filter((o) => o.s === 0).length },
          { id: "1", label: "Approved", count: myMatOrders.filter((o) => o.s === 1).length },
          { id: "2", label: "Packed", count: myMatOrders.filter((o) => o.s === 2).length },
          { id: "3", label: "Dispatched", count: myMatOrders.filter((o) => o.s === 3).length },
          { id: "4", label: "Delivered", count: myMatOrders.filter((o) => o.s === 4).length },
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
            {/* Title & CTA */}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.025em", color: "#0C1B42", lineHeight: 1.15 }}>
                  Material orders
                </h1>
                <div aria-hidden="true" style={{ width: 50, height: 3, backgroundColor: "#BA8835", marginTop: 10, borderRadius: 2 }} />
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("shop")}
                style={{ minHeight: 42, backgroundColor: "#1E3A6D", color: "#FFFFFF", borderRadius: 8, padding: "0 16px", fontSize: 13.5, fontWeight: 600 }}
                className="w-full shadow-xs transition hover:bg-[#162C54] sm:w-auto cursor-pointer"
              >
                Order materials
              </button>
            </div>

            {/* Filter Toolbar & Stage Chips */}
            <div
              style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EC", borderRadius: 10, padding: "12px 14px" }}
              className="flex flex-col gap-3 shadow-[0_1px_2px_rgba(12,27,66,0.03)]"
            >
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1.5fr_1fr]">
                <div className="relative flex min-w-0 items-center">
                  <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 text-[#5F6678]" />
                  <input
                    type="search"
                    value={moQ}
                    onChange={(e) => setMoQ(e.target.value)}
                    placeholder="Order or material"
                    aria-label="Search orders or materials"
                    style={{ height: 40, border: "1px solid #D0D5DD", borderRadius: 8, color: "#0C1B42", fontSize: 13.5 }}
                    className="w-full min-w-0 bg-white pl-9 pr-3 placeholder:text-[#5F6678] focus:border-[#1E3A6D] focus:outline-none"
                  />
                </div>
                <select
                  value={moSt}
                  onChange={(e) => setMoSt(e.target.value)}
                  aria-label="Filter by order status"
                  style={{ height: 40, border: "1px solid #D0D5DD", borderRadius: 8, color: "#0C1B42", fontSize: 13.5, backgroundColor: "#FFFFFF", padding: "0 12px" }}
                  className="font-medium focus:border-[#1E3A6D] focus:outline-none"
                >
                  <option value="">All statuses</option>
                  {ORDER_STATUSES.map((s, idx) => (
                    <option key={s} value={String(idx)}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap">
                {stageChips.map((chip) => {
                  const active = moSt === chip.id;
                  return (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => setMoSt((v) => (chip.id === "" ? "" : v === chip.id ? "" : chip.id))}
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
                {hasMoFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoQ("");
                      setMoSt("");
                    }}
                    style={{ height: 36, color: "#1E3A6D", fontSize: 13, fontWeight: 600, padding: "0 10px" }}
                    className="ml-auto rounded-lg hover:bg-[#F1F2F6] cursor-pointer"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            </div>

            {/* Order List */}
            <div
              style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EC", borderRadius: 12, boxShadow: "0 1px 2px rgba(12,27,66,0.03)" }}
              className="divide-y divide-[#E5E7EC] px-4 sm:px-5"
            >
              {filteredMatOrders.length === 0 ? (
                <p className="py-10 text-center text-sm text-[#5F6678]">
                  No material orders match your filters.
                </p>
              ) : (
                filteredMatOrders.map((o) => {
                  const t = getOrderTotals(o);
                  return (
                    <div
                      key={o.id}
                      className="flex flex-col gap-3 py-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4"
                    >
                      <div className="min-w-0 w-full sm:flex-1">
                        <div className="flex flex-wrap items-start justify-between gap-2 sm:block">
                          <h3 className="text-[15px] font-bold text-[#0C1B42]">
                            {o.id} · <span className="font-medium text-[#5F6678] whitespace-nowrap">{formatDate(o.on)}</span>
                          </h3>
                          <b className="text-[16px] font-bold text-[#0C1B42] tabular-nums sm:hidden">{inr(t.total)}</b>
                        </div>
                        {o.invoiceNumber && (
                          <small className="block text-[12px] text-[#5F6678]">Invoice {o.invoiceNumber}</small>
                        )}
                        <div className="mt-1.5 flex flex-wrap gap-1.5 sm:hidden">
                          {renderStatusChip(o, "s")}
                          {renderPayBadge(o, "s")}
                        </div>
                        {renderPayBy(o)}
                        <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-3">
                          {o.it.map((i) => {
                            const m = mats.find((x) => x.id === i.id);
                            return (
                              <div key={i.id} className="flex min-w-0 items-center gap-2">
                                <MaterialThumb
                                  materialId={i.id}
                                  categoryId={m?.c || "blood"}
                                  photos={pics[i.id]}
                                  size="s"
                                  label={i.n}
                                />
                                <span className="min-w-0 break-words text-[13px] text-[#4F5870] tabular-nums">
                                  <b className="font-semibold text-[#0C1B42]">{i.q} ×</b> {i.n}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      <div className="hidden text-right sm:block">
                        <b className="text-[17px] font-bold text-[#0C1B42] tabular-nums">{inr(t.total)}</b>
                        {amountDueNote(o)}
                        <div className="mt-1.5 flex justify-end gap-1.5">
                          {renderStatusChip(o)}
                          {renderPayBadge(o)}
                        </div>
                      </div>

                      <div className="flex w-full flex-wrap justify-start gap-1.5 border-t border-[#F1F2F6] pt-3 sm:w-auto sm:justify-end sm:border-t-0 sm:pt-0">
                        <button
                          type="button"
                          onClick={() => setViewOrder(o)}
                          style={{ height: 36, borderRadius: 8, border: "1px solid #1E3A6D", color: "#1E3A6D", padding: "0 12px", fontSize: 12.5, fontWeight: 600 }}
                          className="bg-white hover:bg-[#EEF2FA] cursor-pointer"
                        >
                          View order
                        </button>
                        {renderPayButton(o)}
                        {renderInvoiceButton(o)}
                        {(() => {
                          const info = payInfo(o);
                          return o.s === 0 && !o.paid && !info.cancelled && !info.inProgress
                            ? renderCancelButton(o)
                            : null;
                        })()}
                        <button
                          type="button"
                          disabled={reorderingId === o.id}
                          onClick={() => void handleReorder(o.id)}
                          style={{ height: 36, borderRadius: 8, border: "1px solid #1E3A6D", color: "#1E3A6D", padding: "0 12px", fontSize: 12.5, fontWeight: 600 }}
                          className="bg-white hover:bg-[#EEF2FA] cursor-pointer disabled:cursor-wait disabled:opacity-60"
                        >
                          {reorderingId === o.id ? "Loading…" : "Order again"}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        );
      })()}

      {/* ORDER TESTS / SERVICES */}
      {activeTab === "tests" && (
        <div
          style={{
            maxWidth: 1280,
            margin: "0 auto",
            fontFamily: "var(--font-geist), var(--font-inter), sans-serif",
          }}
          className="flex flex-col gap-4"
        >
          <div>
            <h1 style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.025em", color: "#0C1B42", lineHeight: 1.15 }}>
              Order tests/services
            </h1>
            <div aria-hidden="true" style={{ width: 50, height: 3, backgroundColor: "#BA8835", marginTop: 10, borderRadius: 2 }} />
          </div>

          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_360px]">
            <div className="flex flex-col gap-3">
              {/* Filter Toolbar */}
              <div
                style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EC", borderRadius: 10, padding: "12px 14px" }}
                className="grid grid-cols-1 gap-2.5 shadow-[0_1px_2px_rgba(12,27,66,0.03)] sm:grid-cols-[1.4fr_1fr]"
              >
                <div className="relative flex min-w-0 items-center">
                  <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 text-[#5F6678]" />
                  <input
                    type="search"
                    value={testQ}
                    onChange={(e) => setTestQ(e.target.value)}
                    placeholder="Test or department"
                    aria-label="Search tests or department"
                    style={{ height: 40, border: "1px solid #D0D5DD", borderRadius: 8, color: "#0C1B42", fontSize: 13.5 }}
                    className="w-full min-w-0 bg-white pl-9 pr-3 placeholder:text-[#5F6678] focus:border-[#1E3A6D] focus:outline-none"
                  />
                </div>
                <select
                  value={testOl}
                  onChange={(e) => setTestOl(e.target.value)}
                  aria-label="Filter by outlab"
                  style={{ height: 40, border: "1px solid #D0D5DD", borderRadius: 8, color: "#0C1B42", fontSize: 13.5, backgroundColor: "#FFFFFF", padding: "0 12px" }}
                  className="font-medium focus:border-[#1E3A6D] focus:outline-none"
                >
                  <option value="">All outlabs</option>
                  {tests
                    .map((t) => t.ol)
                    .filter((v, i, a) => a.indexOf(v) === i)
                    .map((olId) => {
                      const ol = getOutlab(olId);
                      if (!ol || !ol.on) return null;
                      return (
                        <option key={ol.id} value={ol.id}>
                          {ol.n}, {ol.city}
                        </option>
                      );
                    })}
                </select>
              </div>

              <div
                style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EC", borderRadius: 12, boxShadow: "0_1px_2px_rgba(12,27,66,0.03)" }}
                className="divide-y divide-[#E5E7EC] px-4"
              >
                {tests
                  .filter(
                    (t) =>
                      t.on &&
                      t.p != null &&
                      getOutlab(t.ol)?.on &&
                      matchesQuery(t.n + " " + t.d, testQ) &&
                      (!testOl || t.ol === testOl)
                  )
                  .sort((a, b) => a.n.localeCompare(b.n) || (a.p || 0) - (b.p || 0))
                  .map((t) => {
                    const ol = getOutlab(t.ol);
                    const checked = selectedTestIds.includes(t.id);
                    return (
                      <label
                        key={t.id}
                        style={{ backgroundColor: checked ? "#EEF2FA" : "transparent" }}
                        className="-mx-4 flex cursor-pointer items-center gap-3 px-4 py-3.5 transition hover:bg-[#F7F9FC]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleTestSelection(t.id)}
                          className="h-5 w-5 shrink-0 accent-[#1E3A6D] cursor-pointer"
                        />
                        <span className="min-w-0 flex-1">
                          <b className="block break-words text-[14px] font-semibold text-[#0C1B42] sm:text-[14.5px]">{t.n}</b>
                          <small className="block break-words text-[12px] text-[#5F6678] sm:text-[12.5px]">
                            {ol?.n}, {ol?.city} · {t.sm} · Report in {t.days}{" "}
                            {t.days === 1 ? "day" : "days"}
                          </small>
                        </span>
                        <div className="shrink-0 pl-2 text-right">
                          <b className="block text-[14px] font-bold text-[#0C1B42] tabular-nums sm:text-[15px]">{inr(t.p || 0)}</b>
                          <small className="text-[11px] text-[#5F6678] tabular-nums sm:text-[11.5px]">
                            + {t.g}% GST
                          </small>
                        </div>
                      </label>
                    );
                  })}
              </div>
            </div>

            <form
              noValidate
              onSubmit={async (e) => {
                e.preventDefault();
                if (orderInFlight) return;
                setTestOrderErr("");
                if (validSelectedIds.length === 0) {
                  setTestOrderErr("Select one or more tests.");
                  return;
                }
                if (!validatedPatient()) return;
                if (testMode === "credit" && testOverCredit) {
                  setTestOrderErr("This order is more than your credit left. Choose Pay now.");
                  return;
                }
                const phone = patient.ph.trim() ? normalizeIndianMobile(patient.ph) ?? "" : "";
                const res = await placeTestOrder(
                  validSelectedIds,
                  {
                    n: patient.n.trim(),
                    age: Number(patient.age.trim()),
                    sex: patient.sex,
                    ph: phone,
                    ref: patient.ref.trim(),
                    dr: patient.dr.trim(),
                    ok: patient.ok,
                  },
                  testMode
                );
                if (!res.ok || !res.data) {
                  setTestOrderErr(paymentErrorText(res, "The order could not be placed."));
                  return;
                }
                const placed = res.data.order;
                setSelectedTestIds([]);
                setPatient(EMPTY_PATIENT);
                setPatientErrors({});
                setPlacedNotice({
                  id: res.data.id,
                  total: placed.totals?.total ?? null,
                  mode: testMode,
                  expiresAt: placed.paymentExpiresAt ?? null,
                });
                if (testMode === "now") openPay([res.data.id]);
              }}
              className="grid gap-3 rounded-xl bg-[var(--tint)] p-5"
            >
              <h2 className="text-xl font-semibold tracking-[-0.015em]">Patient and payment</h2>

              <div className="space-y-1 border-b border-[var(--line)] pb-3 text-sm">
                {selectedTests.length === 0 ? (
                  <p className="text-[var(--soft)]">Select one or more tests.</p>
                ) : (
                  selectedTests.map((t) => (
                    <div key={t.id} className="flex justify-between">
                      <span>{t.n}</span>
                      <span>{inr(t.p || 0)}</span>
                    </div>
                  ))
                )}
                <p className="pt-1 text-xs text-[var(--soft)]">Estimate; the final amount comes from the server.</p>
                <div className="flex justify-between pt-2">
                  <span>Subtotal</span>
                  <span>{inr(testTotals.subtotal)}</span>
                </div>
                {(() => {
                  const uniqueRates = [...new Set(selectedSamplesPreview.map((x) => x.g))];
                  const rateLabel = uniqueRates.length === 1 ? `${uniqueRates[0]}%` : "";
                  const halfLabel = uniqueRates.length === 1 ? `${uniqueRates[0] / 2}%` : "";
                  return testTotals.isIntraState ? (
                    <>
                      <div className="flex justify-between text-[var(--soft)]">
                        <span>CGST{halfLabel ? ` (${halfLabel})` : ""}</span>
                        <span>{inr(testTotals.cgst)}</span>
                      </div>
                      <div className="flex justify-between text-[var(--soft)]">
                        <span>SGST{halfLabel ? ` (${halfLabel})` : ""}</span>
                        <span>{inr(testTotals.sgst)}</span>
                      </div>
                    </>
                  ) : (
                    <div className="flex justify-between text-[var(--soft)]">
                      <span>IGST{rateLabel ? ` (${rateLabel})` : ""}</span>
                      <span>{inr(testTotals.igst)}</span>
                    </div>
                  );
                })()}
                <div className="flex justify-between pt-1 text-lg font-semibold tracking-[-0.01em]">
                  <span>Estimated total</span>
                  <span>{inr(testTotals.total)}</span>
                </div>
              </div>

              <label className="grid gap-1 text-sm font-semibold">
                Patient name
                <input
                  required
                  value={patient.n}
                  maxLength={LAB_LIMITS.name}
                  onChange={(e) => setPatientField("n", e.target.value)}
                  aria-invalid={!!patientErrors.n}
                  aria-describedby={patientErrors.n ? "pat-n-err" : undefined}
                  className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                />
                <FieldError id="pat-n-err" msg={patientErrors.n} />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="grid gap-1 text-sm font-semibold">
                  Age in years
                  <input
                    required
                    type="number"
                    inputMode="numeric"
                    min="0"
                    max="120"
                    step="1"
                    value={patient.age}
                    onChange={(e) => setPatientField("age", e.target.value)}
                    aria-invalid={!!patientErrors.age}
                    aria-describedby={patientErrors.age ? "pat-age-err" : undefined}
                    className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                  />
                  <FieldError id="pat-age-err" msg={patientErrors.age} />
                </label>
                <label className="grid gap-1 text-sm font-semibold">
                  Sex
                  <select
                    value={patient.sex}
                    onChange={(e) => setPatientField("sex", e.target.value)}
                    aria-invalid={!!patientErrors.sex}
                    aria-describedby={patientErrors.sex ? "pat-sex-err" : undefined}
                    className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                  >
                    <option value="Female">Female</option>
                    <option value="Male">Male</option>
                    <option value="Other">Other</option>
                  </select>
                  <FieldError id="pat-sex-err" msg={patientErrors.sex} />
                </label>
              </div>
              <label className="grid gap-1 text-sm font-semibold">
                Patient mobile (optional)
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="off"
                  value={patient.ph}
                  maxLength={LAB_LIMITS.phone}
                  onChange={(e) => setPatientField("ph", e.target.value)}
                  aria-invalid={!!patientErrors.ph}
                  aria-describedby={patientErrors.ph ? "pat-ph-err" : undefined}
                  className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                />
                <FieldError id="pat-ph-err" msg={patientErrors.ph} />
              </label>
              <label className="grid gap-1 text-sm font-semibold">
                Your sample reference
                <input
                  required
                  value={patient.ref}
                  maxLength={LAB_LIMITS.ref}
                  onChange={(e) => setPatientField("ref", e.target.value)}
                  aria-invalid={!!patientErrors.ref}
                  aria-describedby={patientErrors.ref ? "pat-ref-err" : undefined}
                  className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                />
                <FieldError id="pat-ref-err" msg={patientErrors.ref} />
              </label>
              <label className="grid gap-1 text-sm font-semibold">
                Referring doctor (optional)
                <input
                  value={patient.dr}
                  maxLength={LAB_LIMITS.doctor}
                  onChange={(e) => setPatientField("dr", e.target.value)}
                  aria-invalid={!!patientErrors.dr}
                  aria-describedby={patientErrors.dr ? "pat-dr-err" : undefined}
                  className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                />
                <FieldError id="pat-dr-err" msg={patientErrors.dr} />
              </label>

              <div className="grid gap-1">
                <label className="flex cursor-pointer items-center gap-2.5 py-1 text-sm">
                  <input
                    required
                    type="checkbox"
                    checked={patient.ok}
                    onChange={(e) => setPatientField("ok", e.target.checked)}
                    aria-invalid={!!patientErrors.ok}
                    aria-describedby={patientErrors.ok ? "pat-ok-err" : undefined}
                    className="h-5 w-5 accent-[var(--main)]"
                  />
                  <span>
                    The patient agrees to share these details with the outlab
                  </span>
                </label>
                <FieldError id="pat-ok-err" msg={patientErrors.ok} />
              </div>

              <label className="grid gap-1 text-sm font-semibold">
                Payment
                <select
                  value={testMode}
                  onChange={(e) => {
                    setTestPayMode(e.target.value as PaymentMode);
                    setTestOrderErr("");
                  }}
                  className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                >
                  <option value="now">Pay now</option>
                  {canCredit && (
                    <option value="credit" disabled={testOverCredit && testMode !== "credit"}>
                      Add to credit account
                    </option>
                  )}
                </select>
              </label>
              {canCredit && (
                <small className="text-xs text-[var(--soft)]">
                  Credit left: {inr(creditLeft)} of {inr(currentLab.lim)}
                </small>
              )}
              {canCredit && testOverCredit && (
                <small className="text-xs font-medium text-[#B3202C]">
                  This order is more than your credit left, so it cannot go on credit. Choose Pay now.
                </small>
              )}

              {testOrderErr && (
                <p role="alert" className="rounded-lg border border-[#F5CACA] bg-[#FCECEC] px-3 py-2 text-sm font-semibold text-[#A82020]">
                  {testOrderErr}
                </p>
              )}

              <button
                type="submit"
                disabled={validSelectedIds.length === 0 || orderInFlight || (testMode === "credit" && testOverCredit)}
                aria-busy={orderInFlight}
                style={{
                  minHeight: 44,
                  backgroundColor: "#1E3A6D",
                  color: "#FFFFFF",
                  borderRadius: 8,
                  fontSize: 14,
                  fontWeight: 600,
                }}
                className="inline-flex w-full items-center justify-center gap-2 px-4 py-2 transition hover:bg-[#162C54] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
              >
                {orderInFlight && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {orderInFlight ? "Placing order…" : "Place test/service order"}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TEST ORDERS */}
      {activeTab === "test-orders" && (() => {
        const myTestOrders = myOrders.filter(
          (o): o is Extract<Order, { k: "t" }> => o.k === "t"
        );
        const mySamples = myTestOrders.flatMap((o) => o.sm);
        const filteredTestOrders = myTestOrders.filter(
          (o) =>
            (!toSt ||
              (toSt === "in-progress"
                ? o.sm.some((s) => s.s >= 1 && s.s < 4)
                : o.sm.some((s) => String(s.s) === toSt))) &&
            matchesQuery(
              o.id + " " + o.pat.n + " " + o.pat.ref + " " + o.sm.map((s) => s.n + " " + s.sid).join(" "),
              toQ
            )
        );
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
            {/* Title & CTA */}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.025em", color: "#0C1B42", lineHeight: 1.15 }}>
                  Test/service orders
                </h1>
                <div aria-hidden="true" style={{ width: 50, height: 3, backgroundColor: "#BA8835", marginTop: 10, borderRadius: 2 }} />
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("tests")}
                style={{ minHeight: 42, backgroundColor: "#1E3A6D", color: "#FFFFFF", borderRadius: 8, padding: "0 16px", fontSize: 13.5, fontWeight: 600 }}
                className="w-full shadow-xs transition hover:bg-[#162C54] sm:w-auto cursor-pointer"
              >
                Order tests/services
              </button>
            </div>

            {/* Filter Toolbar + Chips */}
            <div
              style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EC", borderRadius: 10, padding: "12px 14px" }}
              className="flex flex-col gap-3 shadow-[0_1px_2px_rgba(12,27,66,0.03)]"
            >
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1.5fr_1fr]">
                <div className="relative flex min-w-0 items-center">
                  <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 text-[#5F6678]" />
                  <input
                    type="search"
                    value={toQ}
                    onChange={(e) => setToQ(e.target.value)}
                    placeholder="Order, patient, sample or test"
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
                  <option value="in-progress">In progress</option>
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
                  { id: "", label: "All samples", count: mySamples.length },
                  { id: "0", label: "Ordered", count: mySamples.filter((s) => s.s === 0).length },
                  { id: "in-progress", label: "In progress", count: mySamples.filter((s) => s.s >= 1 && s.s < 4).length },
                  { id: "4", label: "Reports ready", count: mySamples.filter((s) => s.s === 4).length },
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

            {/* Order List */}
            <div
              style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EC", borderRadius: 12, boxShadow: "0_1px_2px_rgba(12,27,66,0.03)" }}
              className="divide-y divide-[#E5E7EC] px-4 sm:px-5"
            >
              {filteredTestOrders.length === 0 ? (
                <p className="py-10 text-center text-sm text-[#5F6678]">
                  No test/service orders match your filters.
                </p>
              ) : (
                filteredTestOrders.map((o) => {
                  const t = getOrderTotals(o);
                  return (
                    <div
                      key={o.id}
                      className="flex flex-col gap-3 py-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-4"
                    >
                      <div className="min-w-0 w-full sm:flex-1">
                        <div className="flex flex-wrap items-start justify-between gap-2 sm:block">
                          <h3 className="text-[15px] font-bold text-[#0C1B42]">
                            {o.id} · <span className="font-medium text-[#5F6678] whitespace-nowrap">{formatDate(o.on)}</span>
                          </h3>
                          <b className="text-[16px] font-bold text-[#0C1B42] tabular-nums sm:hidden">{inr(t.total)}</b>
                        </div>
                        <span className="block break-words text-[13px] text-[#5F6678]">
                          {o.pat.n}, {o.pat.age}, {o.pat.sex} ·{" "}
                          <span className="whitespace-nowrap">Ref {o.pat.ref}</span>
                        </span>
                        {o.invoiceNumber && (
                          <small className="block text-[12px] text-[#5F6678]">Invoice {o.invoiceNumber}</small>
                        )}
                        <div className="mt-1.5 flex flex-wrap gap-1.5 sm:hidden">
                          {renderStatusChip(o, "s")}
                          {renderPayBadge(o, "s")}
                        </div>
                        {renderPayBy(o)}
                        <div className="mt-2 space-y-1.5">
                          {o.sm.map((s) => (
                            <div
                              key={s.sid}
                              className="flex flex-wrap items-center gap-2 text-[13.5px] text-[#0C1B42]"
                            >
                              <span className="font-medium">
                                {s.sid}: {s.n}
                              </span>
                              <span
                                style={{
                                  borderRadius: 999,
                                  padding: "2px 10px",
                                  fontSize: 11.5,
                                  fontWeight: 600,
                                  backgroundColor:
                                    s.s < 0 ? "#FEECEC" : s.s === 4 ? "#E8F7EE" : "#EEF2FA",
                                  color:
                                    s.s < 0 ? "#B3202C" : s.s === 4 ? "#1B7A43" : "#1E3A6D",
                                }}
                              >
                                {getSampleStatusLabel(s)}
                              </span>
                              {s.s < 0 && s.why && (
                                <small className="text-[#5F6678]">{s.why}</small>
                              )}
                              {s.s === 4 && newReportSampleIds.has(s.sid) && (
                                <span
                                  style={{ borderRadius: 999, padding: "2px 8px", fontSize: 11, fontWeight: 700, backgroundColor: "#FFF8E8", color: "#8A5A00" }}
                                >
                                  New
                                </span>
                              )}
                              {/* FL-03: real uploaded file via the server's signed link */}
                              {s.s === 4 && (s.hasReport ?? s.file === "report") ? (
                                <button
                                  type="button"
                                  onClick={() => openReport(s.sid)}
                                  disabled={busyOrderId === `rep-${s.sid}`}
                                  style={{ border: "1px solid #1E3A6D", color: "#1E3A6D", borderRadius: 6, padding: "2px 10px", fontSize: 12, fontWeight: 600 }}
                                  className="inline-flex items-center gap-1 hover:bg-[#EEF2FA] disabled:opacity-60 cursor-pointer"
                                >
                                  {busyOrderId === `rep-${s.sid}` && (
                                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                  )}
                                  Download report
                                </button>
                              ) : s.s === 4 && s.res ? (
                                <small className="break-words text-[#4F5870]">Result: {s.res}</small>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="hidden text-right sm:block">
                        <b className="text-[17px] font-bold text-[#0C1B42] tabular-nums">{inr(t.total)}</b>
                        {amountDueNote(o)}
                        <div className="mt-1.5 flex justify-end gap-1.5">
                          {renderStatusChip(o)}
                          {renderPayBadge(o)}
                        </div>
                      </div>

                      <div className="flex w-full flex-wrap justify-end gap-1.5 border-t border-[#F1F2F6] pt-3 sm:w-auto sm:border-t-0 sm:pt-0">
                        <button
                          type="button"
                          onClick={() => setViewOrder(o)}
                          style={{ height: 36, borderRadius: 8, border: "1px solid #1E3A6D", color: "#1E3A6D", padding: "0 12px", fontSize: 12.5, fontWeight: 600 }}
                          className="bg-white hover:bg-[#EEF2FA] cursor-pointer"
                        >
                          View order
                        </button>
                        {renderPayButton(o)}
                        {renderInvoiceButton(o)}
                        {(() => {
                          const info = payInfo(o);
                          return o.sm.every((s) => s.s === 0) && !o.paid && !info.cancelled && !info.inProgress
                            ? renderCancelButton(o)
                            : null;
                        })()}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        );
      })()}

      {/* PAYMENTS & INVOICES */}
      {activeTab === "payments" && (() => {
        const paidTotal = myOrders
          .filter((o) => o.paid && !payInfo(o).cancelled)
          .reduce((a, o) => a + getOrderTotals(o).total, 0);

        return (
          <div
            style={{
              maxWidth: 1280,
              margin: "0 auto",
              fontFamily: "var(--font-geist), var(--font-inter), sans-serif",
            }}
            className="flex flex-col gap-5"
          >
            {/* Title & Pay all due */}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.025em", color: "#0C1B42", lineHeight: 1.15 }}>
                  Payments and invoices
                </h1>
                <div aria-hidden="true" style={{ width: 50, height: 3, backgroundColor: "#BA8835", marginTop: 10, borderRadius: 2 }} />
              </div>
              {payableOrders.length > 0 && (
                <button
                  type="button"
                  onClick={() => openPay(payableOrders.map((o) => o.id))}
                  style={{ minHeight: 42, backgroundColor: "#1E3A6D", color: "#FFFFFF", borderRadius: 8, padding: "0 18px", fontSize: 14, fontWeight: 600 }}
                  className="w-full shadow-xs transition hover:bg-[#162C54] sm:w-auto cursor-pointer"
                >
                  Pay all due, {inr(payableTotal)}
                </button>
              )}
            </div>

            {/* Summary from the server lab profile (FL-04) */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
              {[
                { label: "Credit due", value: inr(dueAmount), warn: dueAmount > 0, wide: false },
                { label: "Credit limit", value: canCredit ? inr(currentLab.lim) : "None", warn: false, wide: false },
                { label: "Credit balance", value: inr(creditBalance), warn: false, wide: false },
                { label: "Paid so far", value: inr(paidTotal), warn: false, wide: false },
              ].map((s) => (
                <div
                  key={s.label}
                  style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EC", borderRadius: 12, padding: "14px 16px", boxShadow: "0 1px 2px rgba(12,27,66,0.03)" }}
                  className={s.wide ? "col-span-2 sm:col-span-1" : ""}
                >
                  <span className="block text-[12px] font-medium text-[#5F6678] sm:text-[13px]">{s.label}</span>
                  <b
                    style={{ color: s.warn ? "#B3202C" : "#0C1B42" }}
                    className="mt-1 block break-words text-[20px] font-bold tracking-[-0.02em] tabular-nums sm:mt-1.5 sm:text-[26px]"
                  >
                    {s.value}
                  </b>
                </div>
              ))}
            </div>

            {(
              [
                ["m", "Material invoices"],
                ["t", "Test/service invoices"],
              ] as const
            ).map(([kind, heading]) => {
              const rows = myOrders.filter((o) => o.k === kind);
              const invoiceLabel = (o: Order) => o.invoiceNumber || `Order ${o.id}`;
              return (
                <div key={kind} className="flex flex-col gap-2.5">
                  <h2 style={{ fontSize: 19, fontWeight: 700, letterSpacing: "-0.015em", color: "#0C1B42" }}>
                    {heading}
                  </h2>

                  {rows.length === 0 ? (
                    <div style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EC", borderRadius: 12, padding: "24px", color: "#5F6678", fontSize: 14 }}>
                      No {heading.toLowerCase()} yet.
                    </div>
                  ) : (
                    <>
                      {/* Mobile cards (< 768px) */}
                      <div className="grid grid-cols-1 gap-2.5 md:hidden">
                        {rows.map((o) => (
                          <div
                            key={o.id}
                            style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EC", borderRadius: 12, padding: 14 }}
                            className="flex flex-col gap-3"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <b className="block break-words text-[14.5px] font-bold text-[#0C1B42]">{invoiceLabel(o)}</b>
                                <small className="text-[12px] text-[#5F6678]">
                                  {o.invoiceNumber ? `${o.id} · ` : ""}
                                  {formatDate(o.on)}
                                </small>
                              </div>
                              {renderPayBadge(o, "s")}
                            </div>
                            {renderPayBy(o)}
                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F2F6] pt-2.5">
                              <div>
                                <b className="text-[16px] font-bold text-[#0C1B42] tabular-nums">{inr(getOrderTotals(o).total)}</b>
                                {amountDueNote(o)}
                              </div>
                              <div className="flex flex-wrap items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setViewOrder(o)}
                                  style={{ height: 36, borderRadius: 8, border: "1px solid #1E3A6D", color: "#1E3A6D", padding: "0 11px", fontSize: 12.5, fontWeight: 600 }}
                                  className="cursor-pointer"
                                >
                                  View
                                </button>
                                {renderPayButton(o, "0 12px")}
                                {renderInvoiceButton(o, "0 11px")}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Desktop / Tablet table (>= 768px) */}
                      <div
                        style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EC", borderRadius: 12, overflow: "hidden", boxShadow: "0 1px 2px rgba(12,27,66,0.03)" }}
                        className="hidden md:block"
                      >
                        <table style={{ width: "100%", borderCollapse: "collapse" }}>
                          <thead>
                            <tr style={{ backgroundColor: "#1E3A6D", color: "#FFFFFF" }}>
                              <th style={{ padding: "13px 16px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>Invoice</th>
                              <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "right" }}>Amount (incl. GST)</th>
                              <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "center" }}>Payment</th>
                              <th style={{ padding: "13px 16px", fontSize: 13, fontWeight: 600, textAlign: "right", width: 320 }}>Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map((o) => (
                              <tr key={o.id} style={{ borderBottom: "1px solid #E5E7EC" }} className="hover:bg-[#F7F9FC]">
                                <td style={{ padding: "14px 16px" }}>
                                  <b className="block text-[14px] font-bold text-[#0C1B42]">{invoiceLabel(o)}</b>
                                  <small className="text-[12px] text-[#5F6678]">
                                    {o.invoiceNumber ? `${o.id} · ` : ""}
                                    {formatDate(o.on)}
                                  </small>
                                  {renderPayBy(o)}
                                </td>
                                <td style={{ padding: "14px 12px", textAlign: "right", fontSize: 15, fontWeight: 700, color: "#0C1B42" }} className="tabular-nums">
                                  {inr(getOrderTotals(o).total)}
                                  {amountDueNote(o)}
                                </td>
                                <td style={{ padding: "14px 12px", textAlign: "center" }}>
                                  {renderPayBadge(o)}
                                  {o.paid && o.how && <div className="mt-0.5 text-[11px] text-[#5F6678]">{o.how}</div>}
                                </td>
                                <td style={{ padding: "14px 16px", textAlign: "right" }}>
                                  <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setViewOrder(o)}
                                      style={{ height: 36, borderRadius: 8, border: "1px solid #1E3A6D", color: "#1E3A6D", padding: "0 12px", fontSize: 12.5, fontWeight: 600 }}
                                      className="bg-white hover:bg-[#EEF2FA] cursor-pointer"
                                    >
                                      View order
                                    </button>
                                    {renderPayButton(o)}
                                    {renderInvoiceButton(o)}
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
              );
            })}

            {/* FL-02: server credit notes */}
            <CreditNotesSection />
          </div>
        );
      })()}

      {/* MODALS */}
      <OrderDetailModal
        order={viewOrder}
        onClose={() => setViewOrder(null)}
        onPayNow={(id) => {
          const o = orders.find((x) => x.id === id);
          const info = o ? payInfo(o) : null;
          if (info?.inProgress && info.openPayment) openPay([id], info.openPayment);
          else if (info?.payable) openPay([id]);
        }}
      />

      {/* FL-01 / FL-13 / FL-17: server-side payment start; paid only via the gateway webhook */}
      {payModal && (
        <PayOrdersModal
          orderIds={payModal.ids}
          amountDue={payModalDue}
          existing={payModal.existing}
          onClose={() => setPayModal(null)}
          onChanged={() => setPaymentsTick((t) => t + 1)}
        />
      )}
    </section>
  );
}
