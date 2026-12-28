"use client";

import React, { useState } from "react";
import {
  getCategory,
  ORDER_STATUSES,
  SAMPLE_STATUSES,
  SELLER,
} from "@/lib/constants";
import {
  calculateTotals,
  downloadGstInvoicePdf,
  downloadSampleReport,
  formatDate,
  getOrderStatusLabel,
  getSampleStatusLabel,
  inr,
  matchesQuery,
} from "@/lib/format";
import { useVMart } from "@/lib/store";
import { Material, Order } from "@/types/vmart";
import { OrderDetailModal } from "../OrderDetailModal";
import { KpiRow, MaterialThumb, Modal, TubeRack } from "../SharedUI";

export function LabPortal() {
  const {
    user,
    activeTab,
    setActiveTab,
    mats,
    tests,
    orders,
    pics,
    reportFiles,
    cart,
    getLab,
    getOutlab,
    getLabDue,
    getOrderTotals,
    updateCart,
    removeFromCart,
    reorderMaterials,
    placeMaterialOrder,
    placeTestOrder,
    cancelOrder,
    payOrders,
  } = useVMart();

  const currentLab = user ? getLab(user.id) : undefined;
  const dueAmount = currentLab ? getLabDue(currentLab.id) : 0;

  // Shop / Cart state
  const [catFilter, setCatFilter] = useState("");
  const [shopQ, setShopQ] = useState("");
  const [poNumber, setPoNumber] = useState("");
  const [matPayMode, setMatPayMode] = useState<"now" | "credit">("now");
  const [photoModal, setPhotoModal] = useState<{
    mat: Material;
    index: number;
  } | null>(null);

  // Orders filter state
  const [moQ, setMoQ] = useState("");
  const [moSt, setMoSt] = useState("");
  const [toQ, setToQ] = useState("");
  const [toSt, setToSt] = useState("");

  // Test order builder state
  const [testQ, setTestQ] = useState("");
  const [testOl, setTestOl] = useState("");
  const [selectedTestIds, setSelectedTestIds] = useState<string[]>([]);
  const [testPayMode, setTestPayMode] = useState<"now" | "credit">("now");
  const [patient, setPatient] = useState({
    n: "",
    age: "",
    sex: "Female",
    ph: "",
    ref: "",
    dr: "",
    ok: false,
  });

  // Modals
  const [viewOrder, setViewOrder] = useState<Order | null>(null);
  const [payModalIds, setPayModalIds] = useState<string[] | null>(null);
  const [payMethod, setPayMethod] = useState("UPI");

  if (!currentLab) return null;

  const isIntraState = currentLab.state === SELLER.state;
  const creditLeft = Math.max(0, currentLab.lim - dueAmount);

  // Cart totals
  const cartItems = Object.entries(cart).map(([id, q]) => {
    const m = mats.find((x) => x.id === id)!;
    return { id: m.id, n: m.n, pk: m.pk, hsn: m.hsn, q, p: m.p, g: m.g };
  });
  const cartTotals = calculateTotals(
    { k: "m", it: cartItems },
    currentLab.state
  );

  // Selected tests totals (18% GST)
  const selectedSamplesPreview = selectedTestIds.map((tid) => {
    const t = tests.find((x) => x.id === tid)!;
    return { p: t.p ?? 0, g: t.g, s: 0 };
  });
  const testTotals = calculateTotals(
    { k: "t", sm: selectedSamplesPreview },
    currentLab.state
  );

  const toggleTestSelection = (testId: string) => {
    const target = tests.find((t) => t.id === testId);
    if (!target) return;
    setSelectedTestIds((prev) => {
      if (prev.includes(testId)) return prev.filter((id) => id !== testId);
      // Avoid selecting two outlabs for the exact same test name in one order
      const withoutSameName = prev.filter(
        (id) => tests.find((x) => x.id === id)?.n !== target.n
      );
      return [...withoutSameName, testId];
    });
  };

  const myOrders = orders.filter((o) => o.lab === currentLab.id);

  return (
    <section
      key={activeTab}
      className="vmart-fade-up mx-auto max-w-[1320px] px-3 py-5 pb-[max(28px,env(safe-area-inset-bottom))] sm:px-6 lg:px-8"
    >
      {/* SHOP MATERIALS */}
      {activeTab === "shop" && (
        <div>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <h1 className="font-[var(--font-display)] text-[24px] font-bold uppercase tracking-[-0.03em] text-[var(--ink)] sm:text-[30px]">
              Order <span className="vmart-highlight">materials</span>
            </h1>
            <button
              type="button"
              onClick={() => setActiveTab("cart")}
              className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
            >
              Material cart ({Object.keys(cart).length})
            </button>
          </div>

          <TubeRack
            selectedCategory={catFilter}
            onSelectCategory={setCatFilter}
          />

          <div className="mt-5 mb-3 max-w-[360px]">
            <label className="grid gap-1 text-sm font-semibold">
              Search
              <input
                type="search"
                value={shopQ}
                onChange={(e) => setShopQ(e.target.value)}
                placeholder="Tubes, kits, gloves…"
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
              />
            </label>
          </div>

          {(() => {
            const list = mats.filter(
              (m) =>
                m.on &&
                (!catFilter || m.c === catFilter) &&
                matchesQuery(m.n + getCategory(m.c).name, shopQ)
            );
            return (
              <>
                <div className="mb-3 flex items-center justify-between text-sm">
                  <span>
                    {catFilter ? `${getCategory(catFilter).name}, ` : ""}
                    {list.length} item{list.length === 1 ? "" : "s"}
                  </span>
                  {catFilter && (
                    <button
                      type="button"
                      onClick={() => setCatFilter("")}
                      className="rounded-lg border border-[var(--main)] px-3 py-1 text-xs font-semibold text-[var(--main)] cursor-pointer"
                    >
                      Show all categories
                    </button>
                  )}
                </div>

                {list.length === 0 ? (
                  <p className="text-sm text-[var(--soft)]">
                    No materials match. Try another word.
                  </p>
                ) : (
                  <div
                    key={catFilter || "all"}
                    className="grid grid-cols-2 gap-2.5 sm:gap-3.5 md:grid-cols-3 lg:grid-cols-4"
                  >
                    {list.map((m, idx) => {
                      const cat = getCategory(m.c);
                      const inCart = cart[m.id] || 0;
                      return (
                        <article
                          key={m.id}
                          style={{
                            borderTopColor: cat.color,
                            animationDelay: `${Math.min(idx, 10) * 35}ms`,
                          }}
                          className="vmart-mat-card vmart-slide-card flex min-w-0 flex-col gap-1.5 rounded-2xl border border-[var(--line)] border-t-[4px] bg-white p-2.5 shadow-[var(--shadow-card)] sm:border-t-[5px] sm:p-3.5"
                        >
                          <MaterialThumb
                            materialId={m.id}
                            categoryId={m.c}
                            photos={pics[m.id]}
                            size="l"
                            onClick={() => setPhotoModal({ mat: m, index: 0 })}
                            label={`View photos of ${m.n}`}
                          />
                          <h3 className="line-clamp-2 min-h-[2.6em] text-[13px] font-bold leading-snug text-[var(--ink)] sm:text-[15px]">
                            {m.n}
                          </h3>
                          <span className="truncate text-[11.5px] text-[var(--soft)] sm:text-[13px]">
                            {m.pk}
                          </span>
                          <div>
                            {m.st === 0 ? (
                              <span className="inline-block rounded-md bg-red-50 px-2 py-0.5 text-[10.5px] font-semibold text-[var(--bad)] sm:text-xs">
                                Out of stock
                              </span>
                            ) : m.st < 20 ? (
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
                            <span className="block text-[16px] font-bold leading-tight tracking-[-0.015em] text-[var(--ink)] tabular-nums sm:inline sm:text-[19px]">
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
                                  className="h-9 rounded-lg border border-[var(--main)] text-base font-bold text-[var(--main)] hover:bg-[var(--tint)] cursor-pointer sm:h-10"
                                >
                                  −
                                </button>
                                <b className="min-w-[28px] text-center text-sm tabular-nums">
                                  {inCart}
                                </b>
                                <button
                                  type="button"
                                  onClick={() => updateCart(m.id, 1)}
                                  className="h-9 rounded-lg border border-[var(--main)] text-base font-bold text-[var(--main)] hover:bg-[var(--tint)] cursor-pointer sm:h-10"
                                >
                                  +
                                </button>
                              </div>
                            ) : m.st > 0 ? (
                              <button
                                type="button"
                                onClick={() => updateCart(m.id, 1)}
                                className="h-9 w-full rounded-lg bg-[var(--sun)] px-2 text-[12.5px] font-bold text-[var(--onsun)] shadow-xs transition hover:brightness-95 cursor-pointer sm:h-10 sm:px-3 sm:text-sm"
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
                    })}
                  </div>
                )}
              </>
            );
          })()}
        </div>
      )}

      {/* MATERIAL CART */}
      {activeTab === "cart" && (
        <div>
          {cartItems.length === 0 ? (
            <div>
              <h1 className="mb-4 text-[28px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
                Your material cart is empty
              </h1>
              <button
                type="button"
                onClick={() => setActiveTab("shop")}
                className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
              >
                Browse materials
              </button>
            </div>
          ) : (
            <div>
              <h1 className="mb-5 text-[28px] font-semibold tracking-[-0.02em] text-[var(--ink)]">Material cart</h1>
              <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_360px]">
                <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-white px-4 shadow-xs">
                  {cartItems.map((i) => {
                    const m = mats.find((x) => x.id === i.id)!;
                    return (
                      <div
                        key={i.id}
                        className="flex flex-wrap items-center gap-3 py-3"
                      >
                        <MaterialThumb
                          materialId={i.id}
                          categoryId={m.c}
                          photos={pics[i.id]}
                          label={i.n}
                        />
                        <div className="min-w-[200px] flex-1">
                          <h3 className="font-bold">{i.n}</h3>
                          <span className="text-sm text-[var(--soft)]">
                            {i.pk}, {inr(i.p)} + {i.g}% GST
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => updateCart(i.id, -1)}
                            className="h-10 w-10 rounded-lg border border-[var(--main)] font-bold text-[var(--main)] cursor-pointer"
                          >
                            −
                          </button>
                          <b className="min-w-[30px] text-center">{i.q}</b>
                          <button
                            type="button"
                            onClick={() => updateCart(i.id, 1)}
                            className="h-10 w-10 rounded-lg border border-[var(--main)] font-bold text-[var(--main)] cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                        <b className="min-w-[90px] text-right">
                          {inr(i.p * i.q)}
                        </b>
                        <button
                          type="button"
                          onClick={() => removeFromCart(i.id)}
                          className="rounded-lg border border-[var(--line)] px-3 py-1.5 text-sm cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    );
                  })}
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const createdId = await placeMaterialOrder(poNumber, matPayMode);
                    if (createdId) {
                      setPoNumber("");
                      if (matPayMode === "now") {
                        setPayModalIds([createdId]);
                      }
                    }
                  }}
                  className="grid gap-3 rounded-xl bg-[var(--tint)] p-5"
                >
                  <h2 className="text-xl font-semibold tracking-[-0.015em]">Place order</h2>
                  <p className="text-sm text-[var(--soft)]">
                    Deliver to {currentLab.n}, {currentLab.city},{" "}
                    {currentLab.state}
                  </p>
                  <label className="grid gap-1 text-sm font-semibold">
                    PO number (optional)
                    <input
                      value={poNumber}
                      onChange={(e) => setPoNumber(e.target.value)}
                      className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                    />
                  </label>
                  <label className="grid gap-1 text-sm font-semibold">
                    Payment
                    <select
                      value={matPayMode}
                      onChange={(e) =>
                        setMatPayMode(e.target.value as "now" | "credit")
                      }
                      className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                    >
                      <option value="now">Pay now</option>
                      {currentLab.lim > 0 && (
                        <option value="credit">Add to credit account</option>
                      )}
                    </select>
                  </label>
                  <small className="text-xs text-[var(--soft)]">
                    {currentLab.lim > 0
                      ? `Credit left: ${inr(creditLeft)} of ${inr(currentLab.lim)}`
                      : "This lab has no credit limit, so orders are paid now."}
                  </small>

                  <div className="space-y-1 border-t border-[var(--line)] pt-3 text-sm">
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span>{inr(cartTotals.subtotal)}</span>
                    </div>
                    {isIntraState ? (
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
                      <span>Total</span>
                      <span>{inr(cartTotals.total)}</span>
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="min-h-[44px] w-full rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
                  >
                    Place material order
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MATERIAL ORDERS */}
      {activeTab === "material-orders" && (
        <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[var(--ink)]">Material orders</h1>
            <button
              type="button"
              onClick={() => setActiveTab("shop")}
              className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
            >
              Order materials
            </button>
          </div>

          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 md:max-w-[520px]">
            <label className="grid gap-1 text-sm font-semibold">
              Search
              <input
                type="search"
                value={moQ}
                onChange={(e) => setMoQ(e.target.value)}
                placeholder="Order or material"
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
              />
            </label>
            <label className="grid gap-1 text-sm font-semibold">
              Status
              <select
                value={moSt}
                onChange={(e) => setMoSt(e.target.value)}
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
              >
                <option value="">All statuses</option>
                {ORDER_STATUSES.map((s, idx) => (
                  <option key={s} value={String(idx)}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-white px-4 shadow-xs">
            {myOrders
              .filter((o): o is Extract<Order, { k: "m" }> => o.k === "m")
              .filter(
                (o) =>
                  (!moSt || String(o.s) === moSt) &&
                  matchesQuery(o.id + o.it.map((i) => i.n).join(" "), moQ)
              )
              .map((o) => {
                const t = getOrderTotals(o);
                return (
                  <div
                    key={o.id}
                    className="flex flex-wrap items-center justify-between gap-4 py-4"
                  >
                    <div className="min-w-[240px] flex-1">
                      <h3 className="font-bold">
                        {o.id}, {formatDate(o.on)}
                      </h3>
                      <div className="mt-2 flex flex-wrap gap-3">
                        {o.it.map((i) => {
                          const m = mats.find((x) => x.id === i.id);
                          return (
                            <div key={i.id} className="flex items-center gap-2">
                              <MaterialThumb
                                materialId={i.id}
                                categoryId={m?.c || "blood"}
                                photos={pics[i.id]}
                                label={i.n}
                              />
                              <span className="text-sm text-[var(--soft)]">
                                {i.q} × {i.n}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="text-right">
                      <b className="text-lg">{inr(t.total)}</b>
                      <div className="mt-1 flex justify-end gap-1.5">
                        <span className="rounded bg-[var(--tint)] px-2 py-0.5 text-xs font-semibold">
                          {getOrderStatusLabel(o)}
                        </span>
                        <span
                          className={`rounded bg-[var(--tint)] px-2 py-0.5 text-xs font-semibold ${
                            o.paid ? "" : "text-[var(--bad)]"
                          }`}
                        >
                          {o.paid ? "Paid" : "Payment due"}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setViewOrder(o)}
                        className="rounded-lg border border-[var(--main)] px-3 py-1.5 text-sm font-semibold text-[var(--main)] cursor-pointer"
                      >
                        View order
                      </button>
                      {!o.paid && (
                        <button
                          type="button"
                          onClick={() => setPayModalIds([o.id])}
                          className="rounded-lg bg-[var(--sun)] px-3 py-1.5 text-sm font-bold text-[var(--onsun)] cursor-pointer"
                        >
                          Pay now
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => downloadGstInvoicePdf(o, currentLab)}
                        className="rounded-lg border border-[var(--line)] px-3 py-1.5 text-sm font-semibold cursor-pointer"
                      >
                        Invoice
                      </button>
                      {o.s === 0 && !o.paid && (
                        <button
                          type="button"
                          onClick={() => cancelOrder(o.id)}
                          className="rounded-lg border border-[var(--line)] px-3 py-1.5 text-sm font-semibold text-[var(--bad)] cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => reorderMaterials(o.id)}
                        className="rounded-lg border border-[var(--main)] px-3 py-1.5 text-sm font-semibold text-[var(--main)] cursor-pointer"
                      >
                        Order again
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* ORDER TESTS / SERVICES */}
      {activeTab === "tests" && (
        <div>
          <h1 className="mb-5 text-[28px] font-semibold tracking-[-0.02em] text-[var(--ink)]">Order tests/services</h1>
          <div className="grid grid-cols-1 items-start gap-7 lg:grid-cols-[1fr_360px]">
            <div>
              <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-sm font-semibold">
                  Search
                  <input
                    type="search"
                    value={testQ}
                    onChange={(e) => setTestQ(e.target.value)}
                    placeholder="Test or department"
                    className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
                  />
                </label>
                <label className="grid gap-1 text-sm font-semibold">
                  Outlab
                  <select
                    value={testOl}
                    onChange={(e) => setTestOl(e.target.value)}
                    className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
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
                </label>
              </div>

              <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-white px-4 shadow-xs">
                {tests
                  .filter(
                    (t) =>
                      t.on &&
                      t.p != null &&
                      getOutlab(t.ol)?.on &&
                      matchesQuery(t.n + t.d, testQ) &&
                      (!testOl || t.ol === testOl)
                  )
                  .sort((a, b) => a.n.localeCompare(b.n) || (a.p || 0) - (b.p || 0))
                  .map((t) => {
                    const ol = getOutlab(t.ol);
                    const checked = selectedTestIds.includes(t.id);
                    return (
                      <label
                        key={t.id}
                        className="flex cursor-pointer items-center gap-3 py-3"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleTestSelection(t.id)}
                          className="h-5 w-5 accent-[var(--main)]"
                        />
                        <span className="flex-1">
                          <b className="block">{t.n}</b>
                          <small className="text-xs text-[var(--soft)]">
                            {ol?.n}, {ol?.city} · {t.sm} · Report in {t.days}{" "}
                            {t.days === 1 ? "day" : "days"}
                          </small>
                        </span>
                        <div className="text-right">
                          <b className="block">{inr(t.p || 0)}</b>
                          <small className="text-xs text-[var(--soft)]">
                            + {t.g}% GST
                          </small>
                        </div>
                      </label>
                    );
                  })}
              </div>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const createdId = await placeTestOrder(
                  selectedTestIds,
                  {
                    n: patient.n,
                    age: Number(patient.age),
                    sex: patient.sex,
                    ph: patient.ph,
                    ref: patient.ref,
                    dr: patient.dr,
                    ok: patient.ok,
                  },
                  testPayMode
                );
                if (createdId) {
                  setSelectedTestIds([]);
                  setPatient({
                    n: "",
                    age: "",
                    sex: "Female",
                    ph: "",
                    ref: "",
                    dr: "",
                    ok: false,
                  });
                  if (testPayMode === "now") {
                    setPayModalIds([createdId]);
                  }
                }
              }}
              className="grid gap-3 rounded-xl bg-[var(--tint)] p-5"
            >
              <h2 className="text-xl font-semibold tracking-[-0.015em]">Patient and payment</h2>

              <div className="space-y-1 border-b border-[var(--line)] pb-3 text-sm">
                {selectedTestIds.length === 0 ? (
                  <p className="text-[var(--soft)]">Select one or more tests.</p>
                ) : (
                  selectedTestIds.map((tid) => {
                    const t = tests.find((x) => x.id === tid)!;
                    return (
                      <div key={tid} className="flex justify-between">
                        <span>{t.n}</span>
                        <span>{inr(t.p || 0)}</span>
                      </div>
                    );
                  })
                )}
                <div className="flex justify-between pt-2">
                  <span>Subtotal</span>
                  <span>{inr(testTotals.subtotal)}</span>
                </div>
                {(() => {
                  const uniqueRates = [...new Set(selectedSamplesPreview.map((x) => x.g))];
                  const rateLabel = uniqueRates.length === 1 ? `${uniqueRates[0]}%` : "";
                  const halfLabel = uniqueRates.length === 1 ? `${uniqueRates[0] / 2}%` : "";
                  return isIntraState ? (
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
                  <span>Total</span>
                  <span>{inr(testTotals.total)}</span>
                </div>
              </div>

              <label className="grid gap-1 text-sm font-semibold">
                Patient name
                <input
                  required
                  value={patient.n}
                  onChange={(e) => setPatient({ ...patient, n: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="grid gap-1 text-sm font-semibold">
                  Age in years
                  <input
                    required
                    type="number"
                    min="0"
                    max="120"
                    value={patient.age}
                    onChange={(e) =>
                      setPatient({ ...patient, age: e.target.value })
                    }
                    className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                  />
                </label>
                <label className="grid gap-1 text-sm font-semibold">
                  Sex
                  <select
                    value={patient.sex}
                    onChange={(e) =>
                      setPatient({ ...patient, sex: e.target.value })
                    }
                    className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                  >
                    <option value="Female">Female</option>
                    <option value="Male">Male</option>
                    <option value="Other">Other</option>
                  </select>
                </label>
              </div>
              <label className="grid gap-1 text-sm font-semibold">
                Patient mobile
                <input
                  type="tel"
                  value={patient.ph}
                  onChange={(e) => setPatient({ ...patient, ph: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                />
              </label>
              <label className="grid gap-1 text-sm font-semibold">
                Your sample reference
                <input
                  required
                  value={patient.ref}
                  onChange={(e) =>
                    setPatient({ ...patient, ref: e.target.value })
                  }
                  className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                />
              </label>
              <label className="grid gap-1 text-sm font-semibold">
                Referring doctor (optional)
                <input
                  value={patient.dr}
                  onChange={(e) => setPatient({ ...patient, dr: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                />
              </label>

              <label className="flex cursor-pointer items-center gap-2.5 py-1 text-sm">
                <input
                  required
                  type="checkbox"
                  checked={patient.ok}
                  onChange={(e) =>
                    setPatient({ ...patient, ok: e.target.checked })
                  }
                  className="h-5 w-5 accent-[var(--main)]"
                />
                <span>
                  The patient agrees to share these details with the outlab
                </span>
              </label>

              <label className="grid gap-1 text-sm font-semibold">
                Payment
                <select
                  value={testPayMode}
                  onChange={(e) =>
                    setTestPayMode(e.target.value as "now" | "credit")
                  }
                  className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-normal"
                >
                  <option value="now">Pay now</option>
                  {currentLab.lim > 0 && (
                    <option value="credit">Add to credit account</option>
                  )}
                </select>
              </label>
              <small className="text-xs text-[var(--soft)]">
                {currentLab.lim > 0
                  ? `Credit left: ${inr(creditLeft)} of ${inr(currentLab.lim)}`
                  : "This lab has no credit limit, so orders are paid now."}
              </small>

              <button
                type="submit"
                disabled={selectedTestIds.length === 0}
                className="min-h-[44px] w-full rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] disabled:opacity-45 cursor-pointer"
              >
                Place test/service order
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TEST ORDERS */}
      {activeTab === "test-orders" && (
        <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[var(--ink)]">Test/service orders</h1>
            <button
              type="button"
              onClick={() => setActiveTab("tests")}
              className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
            >
              Order tests/services
            </button>
          </div>

          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 md:max-w-[520px]">
            <label className="grid gap-1 text-sm font-semibold">
              Search
              <input
                type="search"
                value={toQ}
                onChange={(e) => setToQ(e.target.value)}
                placeholder="Order, patient, sample or test"
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
              />
            </label>
            <label className="grid gap-1 text-sm font-semibold">
              Status
              <select
                value={toSt}
                onChange={(e) => setToSt(e.target.value)}
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
              >
                <option value="">All statuses</option>
                {SAMPLE_STATUSES.map((s, idx) => (
                  <option key={s} value={String(idx)}>
                    {s}
                  </option>
                ))}
                <option value="-1">Rejected</option>
              </select>
            </label>
          </div>

          <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-white px-4 shadow-xs">
            {myOrders
              .filter((o): o is Extract<Order, { k: "t" }> => o.k === "t")
              .filter(
                (o) =>
                  (!toSt || o.sm.some((s) => String(s.s) === toSt)) &&
                  matchesQuery(
                    o.id +
                      o.pat.n +
                      o.pat.ref +
                      o.sm.map((s) => s.n + s.sid).join(" "),
                    toQ
                  )
              )
              .map((o) => {
                const t = getOrderTotals(o);
                return (
                  <div
                    key={o.id}
                    className="flex flex-wrap items-start justify-between gap-4 py-4"
                  >
                    <div className="min-w-0 flex-1">
                      <h3 className="font-bold">
                        {o.id} · <span className="whitespace-nowrap">{formatDate(o.on)}</span>
                      </h3>
                      <span className="text-sm text-[var(--soft)]">
                        {o.pat.n}, {o.pat.age}, {o.pat.sex} ·{" "}
                        <span className="whitespace-nowrap">Ref {o.pat.ref}</span>
                      </span>
                      <div className="mt-2 space-y-1.5">
                        {o.sm.map((s) => (
                          <div
                            key={s.sid}
                            className="flex flex-wrap items-center gap-2 text-sm"
                          >
                            <span>
                              {s.sid}: {s.n}
                            </span>
                            <span
                              className={`rounded px-2 py-0.5 text-xs font-semibold ${
                                s.s < 0
                                  ? "bg-[var(--tint)] text-[var(--bad)]"
                                  : s.s === 4
                                  ? "bg-[var(--sun)] text-[var(--onsun)]"
                                  : "bg-[var(--tint)]"
                              }`}
                            >
                              {getSampleStatusLabel(s)}
                            </span>
                            {s.s < 0 && s.why && (
                              <small className="text-[var(--soft)]">
                                {s.why}
                              </small>
                            )}
                            {s.s === 4 && (
                              <button
                                type="button"
                                onClick={() =>
                                  downloadSampleReport(
                                    s,
                                    o,
                                    getOutlab(s.ol),
                                    reportFiles[s.sid]
                                  )
                                }
                                className="rounded-lg border border-[var(--main)] px-2.5 py-1 text-xs font-semibold text-[var(--main)] cursor-pointer"
                              >
                                Download report
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="text-right">
                      <b className="text-lg">{inr(t.total)}</b>
                      <div className="mt-1 flex justify-end gap-1.5">
                        <span className="rounded bg-[var(--tint)] px-2 py-0.5 text-xs font-semibold">
                          {getOrderStatusLabel(o)}
                        </span>
                        <span
                          className={`rounded bg-[var(--tint)] px-2 py-0.5 text-xs font-semibold ${
                            o.paid ? "" : "text-[var(--bad)]"
                          }`}
                        >
                          {o.paid ? "Paid" : "Payment due"}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setViewOrder(o)}
                        className="rounded-lg border border-[var(--main)] px-3 py-1.5 text-sm font-semibold text-[var(--main)] cursor-pointer"
                      >
                        View order
                      </button>
                      {!o.paid && (
                        <button
                          type="button"
                          onClick={() => setPayModalIds([o.id])}
                          className="rounded-lg bg-[var(--sun)] px-3 py-1.5 text-sm font-bold text-[var(--onsun)] cursor-pointer"
                        >
                          Pay now
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => downloadGstInvoicePdf(o, currentLab)}
                        className="rounded-lg border border-[var(--line)] px-3 py-1.5 text-sm font-semibold cursor-pointer"
                      >
                        Invoice
                      </button>
                      {o.sm.every((s) => s.s === 0) && !o.paid && (
                        <button
                          type="button"
                          onClick={() => cancelOrder(o.id)}
                          className="rounded-lg border border-[var(--line)] px-3 py-1.5 text-sm font-semibold text-[var(--bad)] cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* PAYMENTS & INVOICES */}
      {activeTab === "payments" && (
        <div>
          {(() => {
            const unpaid = myOrders.filter((o) => !o.paid);
            const paidTotal = myOrders
              .filter((o) => o.paid)
              .reduce((a, o) => a + getOrderTotals(o).total, 0);
            return (
              <>
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                  <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
                    Payments and invoices
                  </h1>
                  {unpaid.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setPayModalIds(unpaid.map((o) => o.id))}
                      className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
                    >
                      Pay all due, {inr(dueAmount)}
                    </button>
                  )}
                </div>

                <KpiRow
                  items={[
                    { value: inr(dueAmount), label: "Due now" },
                    {
                      value: currentLab.lim ? inr(currentLab.lim) : "None",
                      label: "Credit limit",
                    },
                    { value: inr(paidTotal), label: "Paid so far" },
                  ]}
                />

                {(
                  [
                    ["m", "Material invoices"],
                    ["t", "Test/service invoices"],
                  ] as const
                ).map(([kind, heading]) => (
                  <div key={kind} className="mb-7">
                    <h2 className="mb-3 text-xl font-semibold tracking-[-0.015em]">{heading}</h2>
                    <div className="vmart-table-wrap">
                      <table className="vmart-table">
                        <thead>
                          <tr className="border-b border-[var(--line)] text-left text-[var(--soft)]">
                            <th className="py-2.5 pr-3">Invoice</th>
                            <th className="py-2.5 pr-3">Amount (incl. GST)</th>
                            <th className="py-2.5 pr-3">Payment</th>
                            <th className="py-2.5">Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {myOrders
                            .filter((o) => o.k === kind)
                            .map((o) => (
                              <tr
                                key={o.id}
                                className="border-b border-[var(--line)]"
                              >
                                <td className="py-2.5 pr-3 whitespace-nowrap">
                                  <b className="block">INV-{o.id}</b>
                                  <small className="block text-[var(--soft)]">
                                    {formatDate(o.on)}
                                  </small>
                                </td>
                                <td className="py-2.5 pr-3 whitespace-nowrap font-bold">
                                  {inr(getOrderTotals(o).total)}
                                </td>
                                <td className="py-2.5 pr-3">
                                  <span
                                    className={`rounded bg-[var(--tint)] px-2 py-0.5 text-xs font-semibold ${
                                      o.paid ? "" : "text-[var(--bad)]"
                                    }`}
                                  >
                                    {o.paid ? "Paid" : "Payment due"}
                                  </span>
                                  {o.how && (
                                    <div className="text-xs text-[var(--soft)]">
                                      {o.how}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5">
                                  <div className="flex flex-wrap gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setViewOrder(o)}
                                      className="rounded-lg border border-[var(--main)] px-3 py-1.5 font-semibold text-[var(--main)] cursor-pointer"
                                    >
                                      View order
                                    </button>
                                    {!o.paid && (
                                      <button
                                        type="button"
                                        onClick={() => setPayModalIds([o.id])}
                                        className="rounded-lg bg-[var(--sun)] px-3 py-1.5 font-bold text-[var(--onsun)] cursor-pointer"
                                      >
                                        Pay now
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        downloadGstInvoicePdf(o, currentLab)
                                      }
                                      className="rounded-lg border border-[var(--line)] px-3 py-1.5 font-semibold cursor-pointer"
                                    >
                                      Invoice
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </>
            );
          })()}
        </div>
      )}

      {/* MODALS */}
      <OrderDetailModal
        order={viewOrder}
        onClose={() => setViewOrder(null)}
        onPayNow={(id) => setPayModalIds([id])}
      />

      {/* Photo Preview Modal */}
      <Modal
        open={!!photoModal}
        onClose={() => setPhotoModal(null)}
        title={photoModal?.mat.n || ""}
      >
        {photoModal && (
          <div>
            <MaterialThumb
              materialId={photoModal.mat.id}
              categoryId={photoModal.mat.c}
              photos={
                pics[photoModal.mat.id]?.[photoModal.index]
                  ? [pics[photoModal.mat.id][photoModal.index]]
                  : undefined
              }
              size="xl"
              label={photoModal.mat.n}
            />
            {(pics[photoModal.mat.id]?.length || 0) > 1 && (
              <div className="my-3 flex flex-wrap gap-2">
                {pics[photoModal.mat.id].map((url, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() =>
                      setPhotoModal({ mat: photoModal.mat, index: idx })
                    }
                    className={`h-14 w-14 overflow-hidden rounded-lg border p-0.5 cursor-pointer ${
                      idx === photoModal.index
                        ? "ring-2 ring-[var(--sun)]"
                        : "border-[var(--line)]"
                    }`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={url}
                      alt=""
                      className="h-full w-full object-contain"
                    />
                  </button>
                ))}
              </div>
            )}
            <p className="mt-3 text-sm">
              {photoModal.mat.pk} · {getCategory(photoModal.mat.c).name} ·{" "}
              <b>{inr(photoModal.mat.p)}</b> + {photoModal.mat.g}% GST
            </p>
            <div className="mt-4 flex gap-2">
              {photoModal.mat.on && photoModal.mat.st > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    updateCart(photoModal.mat.id, 1);
                    setPhotoModal(null);
                  }}
                  className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
                >
                  {cart[photoModal.mat.id]
                    ? `Add one more (${cart[photoModal.mat.id]} in cart)`
                    : "Add to cart"}
                </button>
              )}
              <button
                type="button"
                onClick={() => setPhotoModal(null)}
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-4 py-2 text-sm font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Payment Modal */}
      <Modal
        open={!!payModalIds}
        onClose={() => setPayModalIds(null)}
        title={
          payModalIds
            ? `Pay ${inr(
                payModalIds.reduce((sum, id) => {
                  const o = orders.find((x) => x.id === id);
                  return o ? sum + getOrderTotals(o).total : sum;
                }, 0)
              )}`
            : ""
        }
      >
        {payModalIds && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              payOrders(payModalIds, payMethod);
              setPayModalIds(null);
            }}
            className="grid gap-3"
          >
            <label className="grid gap-1 text-sm font-semibold">
              Method for {payModalIds.length} invoice
              {payModalIds.length > 1 ? "s" : ""}
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
              >
                <option value="UPI">UPI</option>
                <option value="Card">Card</option>
                <option value="Net banking">Net banking</option>
              </select>
            </label>
            <div className="flex gap-2">
              <button
                type="submit"
                className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
              >
                Simulate successful payment
              </button>
              <button
                type="button"
                onClick={() => setPayModalIds(null)}
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-4 py-2 text-sm font-semibold cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </Modal>
    </section>
  );
}
