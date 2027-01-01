"use client";

import React, { useState } from "react";
import {
  CATEGORIES,
  getCategory,
  ORDER_STATUSES,
  SAMPLE_STATUSES,
  SELLER,
} from "@/lib/constants";
import { Search, SlidersHorizontal, X } from "lucide-react";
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
  const [stockFilter, setStockFilter] = useState<"all" | "in" | "low">("all");
  const [gstFilter, setGstFilter] = useState<string>("all");
  const [priceFilter, setPriceFilter] = useState<"all" | "u1k" | "1k10k" | "o10k">("all");
  const [sortBy, setSortBy] = useState<"cat" | "price-asc" | "price-desc" | "name">("cat");
  const [showFilters, setShowFilters] = useState(false);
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

  // Cart totals (guard against deactivated/removed items)
  const cartItems = Object.entries(cart).flatMap(([id, q]) => {
    const m = mats.find((x) => x.id === id);
    if (!m) return [];
    return [{ id: m.id, n: m.n, pk: m.pk, hsn: m.hsn, q, p: m.p, g: m.g }];
  });
  const cartTotals = calculateTotals(
    { k: "m", it: cartItems },
    currentLab.state
  );

  // Selected tests totals (dynamic GST from API)
  const selectedSamplesPreview = selectedTestIds.flatMap((tid) => {
    const t = tests.find((x) => x.id === tid);
    if (!t) return [];
    return [{ p: t.p ?? 0, g: t.g, s: 0 }];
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
                if (stockFilter === "low" && (m.st <= 0 || m.st >= 10)) return false;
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
                    ) : m.st < 10 ? (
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
                          aria-label={`Increase quantity of ${m.n}`}
                          className="min-h-[44px] rounded-lg border border-[var(--main)] text-base font-bold text-[var(--main)] hover:bg-[var(--tint)] cursor-pointer"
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
                          ["low", "Low stock (< 10)"],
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
                    const m = mats.find((x) => x.id === i.id)!;
                    return (
                      <div
                        key={i.id}
                        className="flex flex-col gap-3 rounded-xl border border-[#E5E7EC] bg-white p-4 sm:flex-row sm:items-stretch sm:justify-between"
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-3.5">
                          <MaterialThumb
                            materialId={i.id}
                            categoryId={m.c}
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
                                aria-label={`Increase quantity of ${i.n}`}
                                className="h-10 w-10 text-base font-semibold text-[#0C1B42] hover:bg-[#F1F2F6] cursor-pointer"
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
                    const createdId = (await placeMaterialOrder(poNumber, matPayMode)).data?.id;
                    if (createdId) {
                      setPoNumber("");
                      if (matPayMode === "now") {
                        setPayModalIds([createdId]);
                      }
                    }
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
                      <option value="credit">Add to credit account</option>
                    </select>
                  </label>
                  {currentLab.lim > 0 && (
                    <small className="text-xs text-[var(--soft)]">
                      Credit left: {inr(creditLeft)} of {inr(currentLab.lim)}
                    </small>
                  )}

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
                    className="min-h-[44px] w-full rounded-lg bg-[#1E3A6D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#162C54] cursor-pointer"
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
                        <div className="mt-1.5 flex flex-wrap gap-1.5 sm:hidden">
                          <span style={{ borderRadius: 999, padding: "2px 9px", fontSize: 11, fontWeight: 600, backgroundColor: "#F1F2F6", color: "#0C1B42" }}>
                            {getOrderStatusLabel(o)}
                          </span>
                          <span
                            style={{
                              borderRadius: 999,
                              padding: "2px 9px",
                              fontSize: 11,
                              fontWeight: 600,
                              backgroundColor: o.paid ? "#E8F7EE" : "#FEECEC",
                              color: o.paid ? "#1B7A43" : "#B3202C",
                            }}
                          >
                            {o.paid ? "Paid" : "Payment due"}
                          </span>
                        </div>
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
                        <div className="mt-1.5 flex justify-end gap-1.5">
                          <span
                            style={{ borderRadius: 999, padding: "3px 10px", fontSize: 11.5, fontWeight: 600, backgroundColor: "#F1F2F6", color: "#0C1B42" }}
                          >
                            {getOrderStatusLabel(o)}
                          </span>
                          <span
                            style={{
                              borderRadius: 999,
                              padding: "3px 10px",
                              fontSize: 11.5,
                              fontWeight: 600,
                              backgroundColor: o.paid ? "#E8F7EE" : "#FEECEC",
                              color: o.paid ? "#1B7A43" : "#B3202C",
                            }}
                          >
                            {o.paid ? "Paid" : "Payment due"}
                          </span>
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
                        {!o.paid && (
                          <button
                            type="button"
                            onClick={() => setPayModalIds([o.id])}
                            style={{ height: 36, borderRadius: 8, backgroundColor: "#1E3A6D", color: "#FFFFFF", padding: "0 14px", fontSize: 12.5, fontWeight: 600 }}
                            className="hover:bg-[#162C54] cursor-pointer"
                          >
                            Pay now
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => downloadGstInvoicePdf(o, currentLab)}
                          style={{ height: 36, borderRadius: 8, border: "1px solid #D5DAE3", color: "#0C1B42", padding: "0 12px", fontSize: 12.5, fontWeight: 600 }}
                          className="bg-white hover:border-[#1E3A6D] cursor-pointer"
                        >
                          Invoice
                        </button>
                        {o.s === 0 && !o.paid && (
                          <button
                            type="button"
                            onClick={() => cancelOrder(o.id)}
                            style={{ height: 36, borderRadius: 8, border: "1px solid #E5B8BC", color: "#B3202C", padding: "0 12px", fontSize: 12.5, fontWeight: 600 }}
                            className="bg-white hover:bg-red-50 cursor-pointer"
                          >
                            Cancel
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => reorderMaterials(o.id)}
                          style={{ height: 36, borderRadius: 8, border: "1px solid #1E3A6D", color: "#1E3A6D", padding: "0 12px", fontSize: 12.5, fontWeight: 600 }}
                          className="bg-white hover:bg-[#EEF2FA] cursor-pointer"
                        >
                          Order again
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
              onSubmit={async (e) => {
                e.preventDefault();
                const createdId = (await placeTestOrder(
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
                )).data?.id;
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
                  <option value="credit">Add to credit account</option>
                </select>
              </label>
              {currentLab.lim > 0 && (
                <small className="text-xs text-[var(--soft)]">
                  Credit left: {inr(creditLeft)} of {inr(currentLab.lim)}
                </small>
              )}

              <button
                type="submit"
                disabled={selectedTestIds.length === 0}
                style={{
                  minHeight: 44,
                  backgroundColor: "#1E3A6D",
                  color: "#FFFFFF",
                  borderRadius: 8,
                  fontSize: 14,
                  fontWeight: 600,
                }}
                className="w-full px-4 py-2 transition hover:bg-[#162C54] disabled:opacity-45 cursor-pointer"
              >
                Place test/service order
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
                        <div className="mt-1.5 flex flex-wrap gap-1.5 sm:hidden">
                          <span style={{ borderRadius: 999, padding: "2px 9px", fontSize: 11, fontWeight: 600, backgroundColor: "#F1F2F6", color: "#0C1B42" }}>
                            {getOrderStatusLabel(o)}
                          </span>
                          <span
                            style={{
                              borderRadius: 999,
                              padding: "2px 9px",
                              fontSize: 11,
                              fontWeight: 600,
                              backgroundColor: o.paid ? "#E8F7EE" : "#FEECEC",
                              color: o.paid ? "#1B7A43" : "#B3202C",
                            }}
                          >
                            {o.paid ? "Paid" : "Payment due"}
                          </span>
                        </div>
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
                                  style={{ border: "1px solid #1E3A6D", color: "#1E3A6D", borderRadius: 6, padding: "2px 10px", fontSize: 12, fontWeight: 600 }}
                                  className="hover:bg-[#EEF2FA] cursor-pointer"
                                >
                                  Download report
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="text-right">
                        <b className="text-[17px] font-bold text-[#0C1B42] tabular-nums">{inr(t.total)}</b>
                        <div className="mt-1.5 flex justify-end gap-1.5">
                          <span
                            style={{ borderRadius: 999, padding: "3px 10px", fontSize: 11.5, fontWeight: 600, backgroundColor: "#F1F2F6", color: "#0C1B42" }}
                          >
                            {getOrderStatusLabel(o)}
                          </span>
                          <span
                            style={{
                              borderRadius: 999,
                              padding: "3px 10px",
                              fontSize: 11.5,
                              fontWeight: 600,
                              backgroundColor: o.paid ? "#E8F7EE" : "#FEECEC",
                              color: o.paid ? "#1B7A43" : "#B3202C",
                            }}
                          >
                            {o.paid ? "Paid" : "Payment due"}
                          </span>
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
                        {!o.paid && (
                          <button
                            type="button"
                            onClick={() => setPayModalIds([o.id])}
                            style={{ height: 36, borderRadius: 8, backgroundColor: "#1E3A6D", color: "#FFFFFF", padding: "0 14px", fontSize: 12.5, fontWeight: 600 }}
                            className="hover:bg-[#162C54] cursor-pointer"
                          >
                            Pay now
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => downloadGstInvoicePdf(o, currentLab)}
                          style={{ height: 36, borderRadius: 8, border: "1px solid #D5DAE3", color: "#0C1B42", padding: "0 12px", fontSize: 12.5, fontWeight: 600 }}
                          className="bg-white hover:border-[#1E3A6D] cursor-pointer"
                        >
                          Invoice
                        </button>
                        {o.sm.every((s) => s.s === 0) && !o.paid && (
                          <button
                            type="button"
                            onClick={() => cancelOrder(o.id)}
                            style={{ height: 36, borderRadius: 8, border: "1px solid #E5B8BC", color: "#B3202C", padding: "0 12px", fontSize: 12.5, fontWeight: 600 }}
                            className="bg-white hover:bg-red-50 cursor-pointer"
                          >
                            Cancel
                          </button>
                        )}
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
        const unpaid = myOrders.filter((o) => !o.paid);
        const paidTotal = myOrders
          .filter((o) => o.paid)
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
              {unpaid.length > 0 && (
                <button
                  type="button"
                  onClick={() => setPayModalIds(unpaid.map((o) => o.id))}
                  style={{ minHeight: 42, backgroundColor: "#1E3A6D", color: "#FFFFFF", borderRadius: 8, padding: "0 18px", fontSize: 14, fontWeight: 600 }}
                  className="w-full shadow-xs transition hover:bg-[#162C54] sm:w-auto cursor-pointer"
                >
                  Pay all due, {inr(dueAmount)}
                </button>
              )}
            </div>

            {/* Clean Summary Row */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3">
              {[
                { label: "Due now", value: inr(dueAmount), warn: dueAmount > 0, wide: false },
                { label: "Credit limit", value: currentLab.lim ? inr(currentLab.lim) : "None", warn: false, wide: false },
                { label: "Paid so far", value: inr(paidTotal), warn: false, wide: true },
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
                              <div>
                                <b className="block text-[14.5px] font-bold text-[#0C1B42]">INV-{o.id}</b>
                                <small className="text-[12px] text-[#5F6678]">{formatDate(o.on)}</small>
                              </div>
                              <span
                                style={{
                                  borderRadius: 999,
                                  padding: "3px 10px",
                                  fontSize: 11.5,
                                  fontWeight: 600,
                                  backgroundColor: o.paid ? "#E8F7EE" : "#FEECEC",
                                  color: o.paid ? "#1B7A43" : "#B3202C",
                                }}
                              >
                                {o.paid ? "Paid" : "Payment due"}
                              </span>
                            </div>
                            <div className="flex items-center justify-between border-t border-[#F1F2F6] pt-2.5">
                              <b className="text-[16px] font-bold text-[#0C1B42] tabular-nums">{inr(getOrderTotals(o).total)}</b>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setViewOrder(o)}
                                  style={{ height: 36, borderRadius: 8, border: "1px solid #1E3A6D", color: "#1E3A6D", padding: "0 11px", fontSize: 12.5, fontWeight: 600 }}
                                  className="cursor-pointer"
                                >
                                  View
                                </button>
                                {!o.paid && (
                                  <button
                                    type="button"
                                    onClick={() => setPayModalIds([o.id])}
                                    style={{ height: 36, borderRadius: 8, backgroundColor: "#1E3A6D", color: "#FFFFFF", padding: "0 12px", fontSize: 12.5, fontWeight: 600 }}
                                    className="cursor-pointer"
                                  >
                                    Pay now
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => downloadGstInvoicePdf(o, currentLab)}
                                  style={{ height: 36, borderRadius: 8, border: "1px solid #D5DAE3", color: "#0C1B42", padding: "0 11px", fontSize: 12.5, fontWeight: 600 }}
                                  className="cursor-pointer"
                                >
                                  Invoice
                                </button>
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
                              <th style={{ padding: "13px 16px", fontSize: 13, fontWeight: 600, textAlign: "right", width: 290 }}>Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map((o) => (
                              <tr key={o.id} style={{ borderBottom: "1px solid #E5E7EC" }} className="hover:bg-[#F7F9FC]">
                                <td style={{ padding: "14px 16px" }}>
                                  <b className="block text-[14px] font-bold text-[#0C1B42]">INV-{o.id}</b>
                                  <small className="text-[12px] text-[#5F6678]">{formatDate(o.on)}</small>
                                </td>
                                <td style={{ padding: "14px 12px", textAlign: "right", fontSize: 15, fontWeight: 700, color: "#0C1B42" }} className="tabular-nums">
                                  {inr(getOrderTotals(o).total)}
                                </td>
                                <td style={{ padding: "14px 12px", textAlign: "center" }}>
                                  <span
                                    style={{
                                      display: "inline-block",
                                      borderRadius: 999,
                                      padding: "4px 12px",
                                      fontSize: 12,
                                      fontWeight: 600,
                                      backgroundColor: o.paid ? "#E8F7EE" : "#FEECEC",
                                      color: o.paid ? "#1B7A43" : "#B3202C",
                                    }}
                                  >
                                    {o.paid ? "Paid" : "Payment due"}
                                  </span>
                                  {o.how && <div className="mt-0.5 text-[11px] text-[#5F6678]">{o.how}</div>}
                                </td>
                                <td style={{ padding: "14px 16px", textAlign: "right" }}>
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setViewOrder(o)}
                                      style={{ height: 36, borderRadius: 8, border: "1px solid #1E3A6D", color: "#1E3A6D", padding: "0 12px", fontSize: 12.5, fontWeight: 600 }}
                                      className="bg-white hover:bg-[#EEF2FA] cursor-pointer"
                                    >
                                      View order
                                    </button>
                                    {!o.paid && (
                                      <button
                                        type="button"
                                        onClick={() => setPayModalIds([o.id])}
                                        style={{ height: 36, borderRadius: 8, backgroundColor: "#1E3A6D", color: "#FFFFFF", padding: "0 14px", fontSize: 12.5, fontWeight: 600 }}
                                        className="hover:bg-[#162C54] cursor-pointer"
                                      >
                                        Pay now
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => downloadGstInvoicePdf(o, currentLab)}
                                      style={{ height: 36, borderRadius: 8, border: "1px solid #D5DAE3", color: "#0C1B42", padding: "0 12px", fontSize: 12.5, fontWeight: 600 }}
                                      className="bg-white hover:border-[#1E3A6D] cursor-pointer"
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
                    </>
                  )}
                </div>
              );
            })}
          </div>
        );
      })()}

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
                  className="min-h-[44px] rounded-lg bg-[#1E3A6D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#162C54] cursor-pointer"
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
                className="min-h-[44px] rounded-lg bg-[#1E3A6D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#162C54] cursor-pointer"
              >
                Proceed to pay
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
