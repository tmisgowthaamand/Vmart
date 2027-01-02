"use client";

// Admin overview (FA-04): KPIs and lists come from GET /admin/overview
// (store `overview`, refreshed by loadOverview() and after every mutation).

import React from "react";
import { ArrowRight, CheckCircle2, ClipboardCheck, FlaskConical, IndianRupee, Wallet } from "lucide-react";
import { inr } from "@/lib/format";
import { mapAdminTest, mapMaterial } from "@/lib/mappers";
import { useVMart } from "@/lib/store";
import { LabTest, Material, TestAdminDto } from "@/types/vmart";
import { PriceTarget } from "./LabPriceModal";

const CARD_STYLE: React.CSSProperties = {
  backgroundColor: "#FFFFFF",
  border: "1px solid #E5E7EC",
  borderRadius: 12,
  boxShadow: "0 1px 2px rgba(12, 27, 66, 0.04)",
};
const TH_STYLE: React.CSSProperties = {
  padding: "14px 24px",
  textTransform: "none",
  fontSize: 13.5,
  fontWeight: 600,
  color: "#5F6678",
  letterSpacing: 0,
};
const H2_STYLE: React.CSSProperties = {
  fontSize: 19,
  fontWeight: 700,
  letterSpacing: "-0.015em",
  color: "#0C1B42",
  marginBottom: 14,
};
const EMPTY_STYLE: React.CSSProperties = {
  ...CARD_STYLE,
  marginBottom: 32,
  padding: "20px 24px",
  fontSize: 14.5,
  color: "#5F6678",
};

export function OverviewScreen({
  onOpenMaterial,
  onPrice,
  onReviewOrders,
  onTrackSamples,
  onGoTab,
}: {
  onOpenMaterial: (m: Material) => void;
  onPrice: (target: PriceTarget) => void;
  onReviewOrders: () => void;
  onTrackSamples: () => void;
  onGoTab: (tab: string) => void;
}) {
  const { overview, tests, mats, getOutlab } = useVMart();

  // Prefer the loaded list item (same data, keeps edits consistent); fall back to the DTO.
  const toTest = (dto: TestAdminDto): LabTest => tests.find((t) => t.id === dto.id) || mapAdminTest(dto);
  const waitingTests = (overview?.testsAwaitingPrice || []).map(toTest);
  const reviewTests = (overview?.testsAwaitingReview || []).map(toTest);
  const lowStockMats = (overview?.lowStockMaterials || [])
    .map((dto) => mats.find((m) => m.id === dto.id) || mapMaterial(dto))
    .sort((a, b) => a.st - b.st);

  const dash = "—";
  const overviewCards = [
    {
      icon: <ClipboardCheck className="h-[18px] w-[18px] text-[#5F6678]" />,
      label: "Material orders to approve",
      value: overview ? String(overview.materialOrdersToApprove) : dash,
      action: "Review orders",
      onClick: onReviewOrders,
    },
    {
      icon: <FlaskConical className="h-[18px] w-[18px] text-[#5F6678]" />,
      label: "Samples in progress",
      value: overview ? String(overview.samplesInProgress) : dash,
      action: "Track samples",
      onClick: onTrackSamples,
    },
    {
      icon: <IndianRupee className="h-[18px] w-[18px] text-[#5F6678]" />,
      label: "Due from labs (credit)",
      value: overview ? inr(overview.dueFromLabs) : dash,
      note:
        overview && overview.payNowPendingCount > 0
          ? `+ ${inr(overview.payNowPendingAmount)} pay-now pending (${overview.payNowPendingCount})`
          : undefined,
      action: "View lab dues",
      onClick: () => onGoTab("labs"),
    },
    {
      icon: <Wallet className="h-[18px] w-[18px] text-[#5F6678]" />,
      label: "Payable to outlabs",
      value: overview ? inr(overview.payableToOutlabs) : dash,
      action: "View payouts",
      onClick: () => onGoTab("outlabs"),
    },
  ];

  const renderTestList = (list: LabTest[], mode: PriceTarget["mode"]) => (
    <>
      {/* Mobile / tablet cards (< 1024px) */}
      <div className="mb-8 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:hidden">
        {list.map((t) => {
          const ol = getOutlab(t.ol);
          return (
            <div key={t.id} style={{ ...CARD_STYLE, padding: "14px 16px" }} className="flex flex-col gap-3">
              <div className="min-w-0">
                <b className="block break-words text-[15px] font-bold leading-snug text-[#0C1B42]">{t.n}</b>
                <span className="mt-1 block text-[13px] text-[#5F6678]">{ol ? `${ol.n}, ${ol.city}` : t.olName || t.ol}</span>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-[#F1F2F6] pt-2.5">
                <div>
                  <span className="block text-[11px] font-semibold uppercase tracking-[0.04em] text-[#5F6678]">
                    Outlab rate
                  </span>
                  <b className="text-[15.5px] font-bold text-[#0C1B42] tabular-nums">{inr(t.c)}</b>
                  {mode === "approve" && (
                    <span className="block text-[12px] text-[#5F6678]">
                      Lab price {t.p == null ? "not set" : inr(t.p)}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onPrice({ test: t, mode })}
                  style={{ minHeight: 38, padding: "0 14px", borderRadius: 8, backgroundColor: "#1E3A6D", color: "#FFFFFF", fontSize: 13, fontWeight: 600 }}
                  className="shrink-0 whitespace-nowrap transition hover:bg-[#162C54] cursor-pointer"
                >
                  {mode === "approve" ? "Review" : "Set lab price"}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop table (>= 1024px) */}
      <div style={{ ...CARD_STYLE, marginBottom: 32, overflow: "hidden" }} className="hidden lg:block">
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ backgroundColor: "#FFFFFF", borderBottom: "1px solid #E5E7EC" }}>
              <th style={{ ...TH_STYLE, textAlign: "left" }}>Test</th>
              <th style={{ ...TH_STYLE, textAlign: "left" }}>Outlab</th>
              <th style={{ ...TH_STYLE, textAlign: "right" }}>Outlab rate</th>
              {mode === "approve" && <th style={{ ...TH_STYLE, textAlign: "right" }}>Lab price</th>}
              <th style={{ ...TH_STYLE, textAlign: "right" }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {list.map((t) => {
              const ol = getOutlab(t.ol);
              return (
                <tr key={t.id} style={{ borderTop: "1px solid #F1F2F6" }}>
                  <td style={{ padding: "18px 24px", fontWeight: 700, fontSize: 15, color: "#0C1B42", textAlign: "left" }}>{t.n}</td>
                  <td style={{ padding: "18px 24px", fontSize: 14.5, color: "#4F5870", textAlign: "left" }}>
                    {ol ? `${ol.n}, ${ol.city}` : t.olName || t.ol}
                  </td>
                  <td className="tabular-nums" style={{ padding: "18px 24px", fontSize: 15, fontWeight: 600, color: "#0C1B42", textAlign: "right" }}>
                    {inr(t.c)}
                  </td>
                  {mode === "approve" && (
                    <td className="tabular-nums" style={{ padding: "18px 24px", fontSize: 15, fontWeight: 600, color: "#0C1B42", textAlign: "right" }}>
                      {t.p == null ? "Not set" : inr(t.p)}
                    </td>
                  )}
                  <td style={{ padding: "18px 24px", textAlign: "right" }}>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => onPrice({ test: t, mode })}
                        style={{ minHeight: 42, padding: "0 20px", borderRadius: 8, backgroundColor: "#1E3A6D", color: "#FFFFFF", fontSize: 14, fontWeight: 600 }}
                        className="transition hover:bg-[#162C54] cursor-pointer"
                      >
                        {mode === "approve" ? "Review and approve" : "Set lab price"}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );

  return (
    <div style={{ fontFamily: "var(--font-geist), var(--font-inter), sans-serif", paddingTop: 14 }}>
      <div style={{ marginBottom: 28 }}>
        <h1 style={{ fontSize: 32, lineHeight: 1.15, fontWeight: 700, letterSpacing: "-0.025em", color: "#0C1B42", margin: 0 }}>
          Admin overview
        </h1>
        <div aria-hidden="true" style={{ marginTop: 10, width: 40, height: 3, borderRadius: 2, backgroundColor: "#BA8835" }} />
      </div>

      {/* KPI cards: 2x2 on mobile/tablet, 4 in a row on desktop */}
      <div className="mb-6 grid grid-cols-2 gap-2.5 sm:mb-8 sm:gap-4 lg:grid-cols-4 lg:gap-[18px]">
        {overviewCards.map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={card.onClick}
            style={{ ...CARD_STYLE, textAlign: "left" }}
            className="group flex min-w-0 flex-col justify-between p-3.5 transition hover:border-[#1E3A6D]/35 sm:p-5 lg:p-6 cursor-pointer"
          >
            <div
              style={{ color: "#5F6678", fontWeight: 500 }}
              className="flex items-start gap-1.5 text-[11.5px] leading-snug sm:items-center sm:gap-2 sm:text-[13.5px] lg:text-[14px]"
            >
              <span className="shrink-0 pt-0.5 sm:pt-0">{card.icon}</span>
              <span className="min-w-0 break-words">{card.label}</span>
            </div>
            <b
              style={{ display: "block", lineHeight: 1.1, fontWeight: 700, letterSpacing: "-0.025em", color: "#0C1B42" }}
              className="mt-2.5 break-words text-[clamp(18px,4.8vw,32px)] tabular-nums sm:mt-4"
            >
              {overview ? (
                card.value
              ) : (
                <span
                  aria-hidden="true"
                  className="inline-block h-[1em] w-24 animate-pulse rounded-md bg-[#E8ECF2] align-middle"
                />
              )}
            </b>
            <small className="mb-2.5 mt-1 block min-h-[16px] text-[11.5px] text-[#5F6678] sm:mb-4">{card.note || ""}</small>
            <span
              style={{ color: "#1E3A6D", fontWeight: 600 }}
              className="inline-flex items-center gap-1 text-[11.5px] transition-all group-hover:gap-2 sm:gap-1.5 sm:text-[13.5px] lg:text-[14px]"
            >
              <span className="truncate">{card.action}</span>
              <ArrowRight size={13} className="shrink-0 sm:h-[15px] sm:w-[15px]" />
            </span>
          </button>
        ))}
      </div>

      <h2 style={H2_STYLE}>Outlab tests/services waiting for your price ({overview ? waitingTests.length : dash})</h2>
      {!overview ? (
        <div style={{ ...CARD_STYLE, padding: "18px 22px" }} aria-busy="true" aria-label="Loading tests waiting for price">
          <div className="h-4 w-2/3 animate-pulse rounded bg-[#E8ECF2]" />
          <div className="mt-3 h-3.5 w-1/2 animate-pulse rounded bg-[#F0F2F6]" />
        </div>
      ) : waitingTests.length === 0 ? (
        <p style={EMPTY_STYLE}>No tests are waiting for pricing.</p>
      ) : (
        renderTestList(waitingTests, "price")
      )}

      <h2 style={H2_STYLE}>
        Outlab changes waiting for your review ({overview ? overview.testsAwaitingReviewCount ?? reviewTests.length : dash})
      </h2>
      {!overview ? (
        <div style={{ ...CARD_STYLE, padding: "18px 22px" }} aria-busy="true" aria-label="Loading outlab changes">
          <div className="h-4 w-1/2 animate-pulse rounded bg-[#E8ECF2]" />
        </div>
      ) : reviewTests.length === 0 ? (
        <p style={EMPTY_STYLE}>No outlab changes are waiting for review.</p>
      ) : (
        renderTestList(reviewTests, "approve")
      )}

      <h2 style={H2_STYLE}>Low and out of stock</h2>
      {!overview ? (
        <div style={{ ...CARD_STYLE, padding: "18px 22px" }} aria-busy="true" aria-label="Loading stock status">
          <div className="h-4 w-3/5 animate-pulse rounded bg-[#E8ECF2]" />
        </div>
      ) : lowStockMats.length === 0 ? (
        <div style={{ ...CARD_STYLE, padding: "22px 24px", fontSize: 15, color: "#4F5870", gap: 10 }} className="flex items-center">
          <CheckCircle2 size={20} color="#5F6678" />
          <span>All active materials are in stock.</span>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:hidden">
            {lowStockMats.map((m) => (
              <div key={m.id} style={{ ...CARD_STYLE, padding: "12px 16px" }} className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <b className="block truncate text-[14.5px] font-semibold text-[#0C1B42]">{m.n}</b>
                  <span
                    style={{ color: m.st === 0 ? "#B3202C" : "#9A6700", backgroundColor: m.st === 0 ? "#FEECEC" : "#FFF4D6" }}
                    className="mt-1 inline-block rounded-full px-2 py-0.5 text-[11.5px] font-semibold tabular-nums"
                  >
                    {m.st === 0 ? "Out of stock" : `${m.st} left`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenMaterial(m)}
                  style={{ minHeight: 38, padding: "0 14px", borderRadius: 8, border: "1px solid #1E3A6D", color: "#1E3A6D", fontSize: 13, fontWeight: 600 }}
                  className="shrink-0 bg-white hover:bg-[#EEF2FA] cursor-pointer"
                >
                  Edit
                </button>
              </div>
            ))}
          </div>

          <div style={{ ...CARD_STYLE, overflow: "hidden" }} className="hidden lg:block">
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ backgroundColor: "#FFFFFF", borderBottom: "1px solid #E5E7EC" }}>
                  <th style={{ ...TH_STYLE, textAlign: "left" }}>Material</th>
                  <th style={{ ...TH_STYLE, textAlign: "right" }}>Stock</th>
                  <th style={{ ...TH_STYLE, textAlign: "right" }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {lowStockMats.map((m) => (
                  <tr key={m.id} style={{ borderTop: "1px solid #F1F2F6" }}>
                    <td style={{ padding: "16px 24px", fontWeight: 600, color: "#0C1B42", textAlign: "left" }}>{m.n}</td>
                    <td className="tabular-nums" style={{ padding: "16px 24px", fontWeight: 700, color: m.st === 0 ? "#B3202C" : "#9A6700", textAlign: "right" }}>
                      {m.st}
                    </td>
                    <td style={{ padding: "16px 24px", textAlign: "right" }}>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => onOpenMaterial(m)}
                          style={{ minHeight: 40, padding: "0 16px", borderRadius: 8, border: "1px solid #1E3A6D", color: "#1E3A6D", fontWeight: 600 }}
                          className="hover:bg-[#F1F2F6] cursor-pointer"
                        >
                          Edit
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
}
