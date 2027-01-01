"use client";

import React, { useState } from "react";
import {
  CATEGORIES,
  getCategory,
  INDIAN_STATES,
  MATERIAL_GST_SLABS,
  ORDER_STATUSES,
  SAMPLE_STATUSES,
  VSOFT_LOGO_URL,
} from "@/lib/constants";
import {
  buildCsvBlob,
  downloadBlob,
  downloadGstInvoicePdf,
  formatDate,
  getSampleStatusLabel,
  inr,
  matchesQuery,
  parseCsv,
} from "@/lib/format";
import { resolveMaterialPhoto } from "@/lib/materialPhotos";
import { useVMart } from "@/lib/store";
import { Lab, LabTest, Material, Order, Outlab } from "@/types/vmart";
import {
  ArrowRight,
  CheckCircle2,
  CircleMinus,
  ClipboardCheck,
  CreditCard,
  Download,
  Eye,
  FileText,
  FlaskConical,
  IndianRupee,
  Minus,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Undo2,
  Wallet,
  X,
} from "lucide-react";
import { OrderDetailModal } from "../OrderDetailModal";
import { BrandLogo, KpiRow, MaterialThumb, Modal } from "../SharedUI";

async function resizeImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 900 / Math.max(img.width || 900, img.height || 900));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round((img.width || 900) * scale));
      canvas.height = Math.max(1, Math.round((img.height || 900) * scale));
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      }
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Invalid image"));
    };
    img.src = url;
  });
}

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
    logoUrl,
    setLogoUrl,
    defaultTestGstRate,
    defaultTestSacCode,
    getLab,
    getOutlab,
    getLabDue,
    getOrderTotals,
    saveMaterial,
    toggleMaterial,
    importMaterialsCsv,
    saveLab,
    toggleLab,
    saveOutlab,
    toggleOutlab,
    saveTest,
    setLabPrice,
    toggleTest,
    importTestsCsv,
    advanceMaterialOrder,
    recordMaterialPayment,
    showToast,
  } = useVMart();

  // Filters
  const [matQ, setMatQ] = useState("");
  const [matCat, setMatCat] = useState("");
  const [matStock, setMatStock] = useState<"all" | "in" | "low" | "out" | "hidden">("all");
  const [matGst, setMatGst] = useState<string>("all");
  const [matView, setMatView] = useState<"table" | "grid">("table");
  const [matCollapsed, setMatCollapsed] = useState<Record<string, boolean>>({});
  const [matSelected, setMatSelected] = useState<Set<string>>(new Set());
  const [bulkHsnOpen, setBulkHsnOpen] = useState(false);
  const [bulkHsnValue, setBulkHsnValue] = useState("");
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
  const [moMenuId, setMoMenuId] = useState<string | null>(null);
  const [payModalOrder, setPayModalOrder] = useState<Extract<Order, { k: "m" }> | null>(null);
  const [payMethod, setPayMethod] = useState("Bank transfer");
  const [toQ, setToQ] = useState("");
  const [toSt, setToSt] = useState("");

  // Modals
  const [viewOrder, setViewOrder] = useState<Order | null>(null);
  const [matModal, setMatModal] = useState<{ open: boolean; item?: Material }>({
    open: false,
  });
  const [matForm, setMatForm] = useState({
    n: "",
    c: "blood",
    pk: "",
    hsn: "",
    p: "",
    g: 5,
    st: "0",
  });
  const [matPhotos, setMatPhotos] = useState<string[]>([]);

  const [labModal, setLabModal] = useState<{ open: boolean; item?: Lab }>({
    open: false,
  });
  const [labForm, setLabForm] = useState({
    n: "",
    ph: "",
    city: "",
    state: "Telangana",
    gst: "",
    lim: "0",
  });

  const [outModal, setOutModal] = useState<{ open: boolean; item?: Outlab }>({
    open: false,
  });
  const [outForm, setOutForm] = useState({
    n: "",
    ph: "",
    city: "",
    state: "Telangana",
    ac: "NABL",
  });

  const [testModal, setTestModal] = useState<{ open: boolean; item?: LabTest }>({
    open: false,
  });
  const [testForm, setTestForm] = useState({
    ol: outs[0]?.id || "o1",
    n: "",
    d: "",
    sm: "",
    sac: defaultTestSacCode,
    g: defaultTestGstRate,
    days: "3",
    c: "",
    p: "",
  });

  const [priceModal, setPriceModal] = useState<LabTest | null>(null);
  const [priceInput, setPriceInput] = useState("");

  const [csvModal, setCsvModal] = useState<{
    open: boolean;
    kind: "mat" | "test";
    outlabId: string;
  }>({ open: false, kind: "mat", outlabId: outs[0]?.id || "o1" });

  // Derived samples
  const allSamples = orders.flatMap((o) =>
    o.k === "t" ? o.sm.map((x) => ({ order: o, sample: x })) : []
  );

  // Handlers
  const openMaterialForm = (m?: Material) => {
    setMatForm(
      m
        ? {
            n: m.n,
            c: m.c,
            pk: m.pk,
            hsn: m.hsn,
            p: String(m.p),
            g: m.g,
            st: String(m.st),
          }
        : { n: "", c: "blood", pk: "", hsn: "", p: "", g: 5, st: "0" }
    );
    setMatPhotos(m ? [...(pics[m.id] || [])] : []);
    setMatModal({ open: true, item: m });
  };

  const openLabForm = (l?: Lab) => {
    setLabForm(
      l
        ? {
            n: l.n,
            ph: l.ph,
            city: l.city,
            state: l.state,
            gst: l.gst,
            lim: String(l.lim),
          }
        : { n: "", ph: "", city: "", state: "Telangana", gst: "", lim: "0" }
    );
    setLabModal({ open: true, item: l });
  };

  const openOutlabForm = (o?: Outlab) => {
    setOutForm(
      o
        ? { n: o.n, ph: o.ph, city: o.city, state: o.state, ac: o.ac }
        : { n: "", ph: "", city: "", state: "Telangana", ac: "NABL" }
    );
    setOutModal({ open: true, item: o });
  };

  const openTestForm = (t?: LabTest) => {
    setTestForm(
      t
        ? {
            ol: t.ol,
            n: t.n,
            d: t.d,
            sm: t.sm,
            sac: t.sac,
            g: t.g,
            days: String(t.days),
            c: String(t.c),
            p: t.p != null ? String(t.p) : "",
          }
        : {
            ol: testOl || outs[0]?.id || "o1",
            n: "",
            d: "",
            sm: "",
            sac: defaultTestSacCode,
            g: defaultTestGstRate,
            days: "3",
            c: "",
            p: "",
          }
    );
    setTestModal({ open: true, item: t });
  };

  const handleCsvUpload = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const input = e.currentTarget.elements.namedItem("csvFile") as HTMLInputElement;
    const file = input?.files?.[0];
    if (!file) return;

    const result =
      csvModal.kind === "mat"
        ? await importMaterialsCsv(file)
        : await importTestsCsv(csvModal.outlabId, file, true);
    if (result.ok) {
      setCsvModal({ ...csvModal, open: false });
    }
  };

  return (
    <section
      key={activeTab}
      className="vmart-fade-up mx-auto max-w-[1320px] px-3 py-5 pb-[max(28px,env(safe-area-inset-bottom))] sm:px-6 lg:px-8"
    >
      {/* OVERVIEW */}
      {activeTab === "overview" && (() => {
        const pendingOrdersCount = orders.filter((o) => o.k === "m" && o.s === 0).length;
        const samplesInProgressCount = allSamples.filter((z) => z.sample.s >= 0 && z.sample.s < 4).length;
        const dueFromLabsAmount = orders
          .filter((o) => !o.paid)
          .reduce((a, o) => a + getOrderTotals(o).total, 0);
        const payableToOutlabsAmount = allSamples
          .filter((z) => z.sample.s === 4)
          .reduce((a, z) => a + z.sample.c, 0);
        const waitingTests = tests.filter((t) => t.p == null);
        const lowStockMats = mats
          .filter((m) => m.on && m.st < 10)
          .sort((a, b) => a.st - b.st);

        const overviewCards = [
          {
            icon: <ClipboardCheck className="h-[18px] w-[18px] text-[#5F6678]" />,
            label: "Material orders to approve",
            value: String(pendingOrdersCount),
            action: "Review orders",
            onClick: () => {
              setMoSt("0");
              setActiveTab("all-material-orders");
            },
          },
          {
            icon: <FlaskConical className="h-[18px] w-[18px] text-[#5F6678]" />,
            label: "Samples in progress",
            value: String(samplesInProgressCount),
            action: "Track samples",
            onClick: () => {
              setToSt("in-progress");
              setActiveTab("all-test-orders");
            },
          },
          {
            icon: <IndianRupee className="h-[18px] w-[18px] text-[#5F6678]" />,
            label: "Due from labs",
            value: inr(dueFromLabsAmount),
            action: "View lab dues",
            onClick: () => setActiveTab("labs"),
          },
          {
            icon: <Wallet className="h-[18px] w-[18px] text-[#5F6678]" />,
            label: "Payable to outlabs",
            value: inr(payableToOutlabsAmount),
            action: "View payouts",
            onClick: () => setActiveTab("outlabs"),
          },
        ];

        return (
          <div style={{ fontFamily: "var(--font-geist), var(--font-inter), sans-serif", paddingTop: 14 }}>
            {/* Title + exact 40 x 3px gold rule */}
            <div style={{ marginBottom: 28 }}>
              <h1
                style={{
                  fontSize: 32,
                  lineHeight: 1.15,
                  fontWeight: 700,
                  letterSpacing: "-0.025em",
                  color: "#0C1B42",
                  margin: 0,
                }}
              >
                Admin overview
              </h1>
              <div
                aria-hidden="true"
                style={{
                  marginTop: 10,
                  width: 40,
                  height: 3,
                  borderRadius: 2,
                  backgroundColor: "#BA8835",
                }}
              />
            </div>

            {/* 4 KPI Cards: 2x2 on mobile & tablet, 4-in-a-row on desktop */}
            <div
              className="mb-6 grid grid-cols-2 gap-2.5 sm:mb-8 sm:gap-4 lg:grid-cols-4 lg:gap-[18px]"
            >
              {overviewCards.map((card) => (
                <button
                  key={card.label}
                  type="button"
                  onClick={card.onClick}
                  style={{
                    backgroundColor: "#FFFFFF",
                    border: "1px solid #E5E7EC",
                    borderRadius: 12,
                    boxShadow: "0 1px 2px rgba(12, 27, 66, 0.04)",
                    textAlign: "left",
                  }}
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
                    style={{
                      display: "block",
                      lineHeight: 1.1,
                      fontWeight: 700,
                      letterSpacing: "-0.025em",
                      color: "#0C1B42",
                    }}
                    className="my-2.5 break-words text-[clamp(18px,4.8vw,32px)] tabular-nums sm:my-4"
                  >
                    {card.value}
                  </b>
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

            {/* Waiting for price section */}
            <h2
              style={{
                fontSize: 19,
                fontWeight: 700,
                letterSpacing: "-0.015em",
                color: "#0C1B42",
                marginBottom: 14,
              }}
            >
              Outlab tests/services waiting for your price ({waitingTests.length})
            </h2>
            {waitingTests.length === 0 ? (
              <p
                style={{
                  marginBottom: 32,
                  backgroundColor: "#FFFFFF",
                  border: "1px solid #E5E7EC",
                  borderRadius: 12,
                  padding: "20px 24px",
                  fontSize: 14.5,
                  color: "#5F6678",
                }}
              >
                No tests are waiting for pricing.
              </p>
            ) : (
              <>
                {/* Mobile / Foldable / Tablet compact cards (< 1024px) */}
                <div className="mb-8 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:hidden">
                  {waitingTests.map((t) => {
                    const ol = getOutlab(t.ol);
                    return (
                      <div
                        key={t.id}
                        style={{
                          backgroundColor: "#FFFFFF",
                          border: "1px solid #E5E7EC",
                          borderRadius: 12,
                          padding: "14px 16px",
                          boxShadow: "0 1px 2px rgba(12, 27, 66, 0.04)",
                        }}
                        className="flex flex-col gap-3"
                      >
                        <div className="min-w-0">
                          <b className="block break-words text-[15px] font-bold leading-snug text-[#0C1B42]">
                            {t.n}
                          </b>
                          <span className="mt-1 block text-[13px] text-[#5F6678]">
                            {ol ? `${ol.n}, ${ol.city}` : t.ol}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-3 border-t border-[#F1F2F6] pt-2.5">
                          <div>
                            <span className="block text-[11px] font-semibold uppercase tracking-[0.04em] text-[#5F6678]">
                              Outlab rate
                            </span>
                            <b className="text-[15.5px] font-bold text-[#0C1B42] tabular-nums">
                              {inr(t.c)}
                            </b>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setPriceModal(t);
                              setPriceInput("");
                            }}
                            style={{
                              minHeight: 38,
                              padding: "0 14px",
                              borderRadius: 8,
                              backgroundColor: "#1E3A6D",
                              color: "#FFFFFF",
                              fontSize: 13,
                              fontWeight: 600,
                            }}
                            className="shrink-0 whitespace-nowrap transition hover:bg-[#162C54] cursor-pointer"
                          >
                            Set lab price
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop table (>= 1024px) */}
                <div
                  style={{
                    marginBottom: 32,
                    backgroundColor: "#FFFFFF",
                    border: "1px solid #E5E7EC",
                    borderRadius: 12,
                    boxShadow: "0 1px 2px rgba(12, 27, 66, 0.04)",
                    overflow: "hidden",
                  }}
                  className="hidden lg:block"
                >
                  <table style={{ width: "100%", borderCollapse: "collapse" }}>
                    <thead>
                      <tr style={{ backgroundColor: "#FFFFFF", borderBottom: "1px solid #E5E7EC" }}>
                        <th style={{ padding: "14px 24px", textTransform: "none", fontSize: 13.5, fontWeight: 600, color: "#5F6678", letterSpacing: 0, textAlign: "left" }}>Test</th>
                        <th style={{ padding: "14px 24px", textTransform: "none", fontSize: 13.5, fontWeight: 600, color: "#5F6678", letterSpacing: 0, textAlign: "left" }}>Outlab</th>
                        <th style={{ padding: "14px 24px", textTransform: "none", fontSize: 13.5, fontWeight: 600, color: "#5F6678", letterSpacing: 0, textAlign: "right" }}>Outlab rate</th>
                        <th style={{ padding: "14px 24px", textTransform: "none", fontSize: 13.5, fontWeight: 600, color: "#5F6678", letterSpacing: 0, textAlign: "right" }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {waitingTests.map((t) => {
                        const ol = getOutlab(t.ol);
                        return (
                          <tr key={t.id} style={{ borderTop: "1px solid #F1F2F6" }}>
                            <td style={{ padding: "18px 24px", fontWeight: 700, fontSize: 15, color: "#0C1B42", textAlign: "left" }}>
                              {t.n}
                            </td>
                            <td style={{ padding: "18px 24px", fontSize: 14.5, color: "#4F5870", textAlign: "left" }}>
                              {ol?.n}, {ol?.city}
                            </td>
                            <td className="tabular-nums" style={{ padding: "18px 24px", fontSize: 15, fontWeight: 600, color: "#0C1B42", textAlign: "right" }}>
                              {inr(t.c)}
                            </td>
                            <td style={{ padding: "18px 24px", textAlign: "right" }}>
                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPriceModal(t);
                                    setPriceInput("");
                                  }}
                                  style={{
                                    minHeight: 42,
                                    padding: "0 20px",
                                    borderRadius: 8,
                                    backgroundColor: "#1E3A6D",
                                    color: "#FFFFFF",
                                    fontSize: 14,
                                    fontWeight: 600,
                                  }}
                                  className="transition hover:bg-[#162C54] cursor-pointer"
                                >
                                  Set lab price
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
            )}

            {/* Low and out of stock section */}
            <h2
              style={{
                fontSize: 19,
                fontWeight: 700,
                letterSpacing: "-0.015em",
                color: "#0C1B42",
                marginBottom: 14,
              }}
            >
              Low and out of stock
            </h2>
            {lowStockMats.length === 0 ? (
              <div
                style={{
                  backgroundColor: "#FFFFFF",
                  border: "1px solid #E5E7EC",
                  borderRadius: 12,
                  padding: "22px 24px",
                  fontSize: 15,
                  color: "#4F5870",
                  gap: 10,
                }}
                className="flex items-center"
              >
                <CheckCircle2 size={20} color="#5F6678" />
                <span>All active materials are in stock.</span>
              </div>
            ) : (
              <>
                {/* Mobile / Foldable / Tablet compact cards (< 1024px) */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:hidden">
                  {lowStockMats.map((m) => (
                    <div
                      key={m.id}
                      style={{
                        backgroundColor: "#FFFFFF",
                        border: "1px solid #E5E7EC",
                        borderRadius: 12,
                        padding: "12px 16px",
                        boxShadow: "0 1px 2px rgba(12, 27, 66, 0.04)",
                      }}
                      className="flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <b className="block truncate text-[14.5px] font-semibold text-[#0C1B42]">
                          {m.n}
                        </b>
                        <span
                          style={{
                            color: m.st === 0 ? "#B3202C" : "#9A6700",
                            backgroundColor: m.st === 0 ? "#FEECEC" : "#FFF4D6",
                          }}
                          className="mt-1 inline-block rounded-full px-2 py-0.5 text-[11.5px] font-semibold tabular-nums"
                        >
                          {m.st === 0 ? "Out of stock" : `${m.st} left`}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => openMaterialForm(m)}
                        style={{
                          minHeight: 38,
                          padding: "0 14px",
                          borderRadius: 8,
                          border: "1px solid #1E3A6D",
                          color: "#1E3A6D",
                          fontSize: 13,
                          fontWeight: 600,
                        }}
                        className="shrink-0 bg-white hover:bg-[#EEF2FA] cursor-pointer"
                      >
                        Edit
                      </button>
                    </div>
                  ))}
                </div>

                {/* Desktop table (>= 1024px) */}
                <div
                  style={{
                    backgroundColor: "#FFFFFF",
                    border: "1px solid #E5E7EC",
                    borderRadius: 12,
                    boxShadow: "0 1px 2px rgba(12, 27, 66, 0.04)",
                    overflow: "hidden",
                  }}
                  className="hidden lg:block"
                >
                  <table style={{ width: "100%", borderCollapse: "collapse" }}>
                    <thead>
                      <tr style={{ backgroundColor: "#FFFFFF", borderBottom: "1px solid #E5E7EC" }}>
                        <th style={{ padding: "14px 24px", textTransform: "none", fontSize: 13.5, fontWeight: 600, color: "#5F6678", letterSpacing: 0, textAlign: "left" }}>Material</th>
                        <th style={{ padding: "14px 24px", textTransform: "none", fontSize: 13.5, fontWeight: 600, color: "#5F6678", letterSpacing: 0, textAlign: "right" }}>Stock</th>
                        <th style={{ padding: "14px 24px", textTransform: "none", fontSize: 13.5, fontWeight: 600, color: "#5F6678", letterSpacing: 0, textAlign: "right" }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lowStockMats.map((m) => (
                        <tr key={m.id} style={{ borderTop: "1px solid #F1F2F6" }}>
                          <td style={{ padding: "16px 24px", fontWeight: 600, color: "#0C1B42", textAlign: "left" }}>{m.n}</td>
                          <td className="tabular-nums" style={{ padding: "16px 24px", fontWeight: 700, color: "#B3202C", textAlign: "right" }}>{m.st}</td>
                          <td style={{ padding: "16px 24px", textAlign: "right" }}>
                            <div className="flex justify-end">
                              <button
                                type="button"
                                onClick={() => openMaterialForm(m)}
                                style={{
                                  minHeight: 40,
                                  padding: "0 16px",
                                  borderRadius: 8,
                                  border: "1px solid #1E3A6D",
                                  color: "#1E3A6D",
                                  fontWeight: 600,
                                }}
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
      })()}

      {/* MATERIALS */}
      {activeTab === "materials" && (() => {
        const visibleMats = mats.filter((m) => m.on);
        const hiddenMats = mats.filter((m) => !m.on && !/^m\d{1,2}$/.test(m.id));
        const activeItemsCount = visibleMats.length;
        const hiddenCount = hiddenMats.length;
        const lowStockCount = visibleMats.filter((m) => m.st > 0 && m.st < 10).length;
        const outStockCount = visibleMats.filter((m) => m.st === 0).length;
        const isPlaceholderHsn = (hsn: string) => {
          const clean = (hsn || "").trim();
          return clean === "" || clean === "0000";
        };
        const gstSlabs = Array.from(
          new Set((matStock === "hidden" ? hiddenMats : visibleMats).map((m) => m.g))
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
          if (matStock === "in" && m.st < 10) return false;
          if (matStock === "low" && (m.st <= 0 || m.st >= 10)) return false;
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

        const applyBulkHsn = () => {
          const nextHsn = bulkHsnValue.trim();
          if (!nextHsn) {
            showToast("Enter an HSN code first.");
            return;
          }
          const targets = mats.filter((m) => matSelected.has(m.id));
          targets.forEach((m) => {
            saveMaterial(
              m.id,
              {
                n: m.n,
                c: m.c,
                pk: m.pk,
                hsn: nextHsn,
                p: m.p,
                g: m.g,
                st: m.st,
              },
              pics[m.id] || []
            );
          });
          setMatSelected(new Set());
          setBulkHsnOpen(false);
          setBulkHsnValue("");
          showToast(`Updated HSN to ${nextHsn} for ${targets.length} item(s).`);
        };

        const applyBulkGst = (rate: number) => {
          const targets = mats.filter((m) => matSelected.has(m.id));
          targets.forEach((m) => {
            saveMaterial(
              m.id,
              {
                n: m.n,
                c: m.c,
                pk: m.pk,
                hsn: m.hsn,
                p: m.p,
                g: rate,
                st: m.st,
              },
              pics[m.id] || []
            );
          });
          setMatSelected(new Set());
          showToast(`Updated GST to ${rate}% for ${targets.length} item(s).`);
        };

        const applyBulkHide = () => {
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
          targets.forEach((m) => toggleMaterial(m.id));
          setMatSelected(new Set());
          showToast(
            isHiddenTab
              ? `Restored ${targets.length} material(s).`
              : `Hidden ${targets.length} material(s).`
          );
        };

        const handleSingleHide = (m: Material) => {
          if (m.on) {
            if (
              !window.confirm(
                `Hide "${m.n}" (${m.id}) from the active catalog?\nYou can restore it anytime from the Hidden filter.`
              )
            ) {
              return;
            }
            toggleMaterial(m.id);
            setMatSelected((prev) => {
              const next = new Set(prev);
              next.delete(m.id);
              return next;
            });
            setUndoHide({ id: m.id, name: m.n });
          } else {
            toggleMaterial(m.id);
            setMatSelected((prev) => {
              const next = new Set(prev);
              next.delete(m.id);
              return next;
            });
            showToast(`Restored "${m.n}" (${m.id}) to active catalog.`);
          }
        };

        const handleUndoHide = () => {
          if (!undoHide) return;
          toggleMaterial(undoHide.id);
          setUndoHide(null);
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
                  onClick={() =>
                    downloadBlob(
                      "materials-template.csv",
                      buildCsvBlob([
                        [
                          "Material code",
                          "Material name",
                          "Category",
                          "Pack size",
                          "HSN",
                          "GST %",
                          "Price without GST",
                          "Stock",
                        ],
                        ["", "Sample item", "Blood collection", "1 unit", "", 5, 0, 0],
                      ])
                    )
                  }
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
                  onClick={() =>
                    setCsvModal({ open: true, kind: "mat", outlabId: "" })
                  }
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
                    {gstSlabs.map((g) => (
                      <option key={g} value={String(g)}>
                        {g}% GST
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
                        onClick={applyBulkHsn}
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
                  <button
                    type="button"
                    onClick={() => applyBulkGst(5)}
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
                    className="cursor-pointer hover:border-[#1E3A6D]"
                  >
                    GST 5%
                  </button>
                  <button
                    type="button"
                    onClick={() => applyBulkGst(18)}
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
                    className="cursor-pointer hover:border-[#1E3A6D]"
                  >
                    GST 18%
                  </button>
                  <button
                    type="button"
                    onClick={applyBulkHide}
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
                  No materials match
                </p>
                <p className="mt-1 text-[13.5px] text-[#5F6678]">
                  Try adjusting your search or filter selections.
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
                                  ) : m.st < 10 ? (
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
                                    <b style={{ color: m.st === 0 ? "#B3202C" : m.st < 10 ? "#9A6700" : "#0C1B42" }}>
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
                                    onClick={() => handleSingleHide(m)}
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
                                        fontWeight: m.st < 10 ? 700 : 500,
                                        color:
                                          m.st === 0
                                            ? "#B3202C"
                                            : m.st < 10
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
                                      ) : m.st < 10 ? (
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
                                          onClick={() => handleSingleHide(m)}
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
                  onClick={handleUndoHide}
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
            const dt = new Date(o.on);
            const day = isNaN(dt.getTime())
              ? ""
              : dt.toISOString().slice(0, 10);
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
                o.paid ? "Paid" : "Payment due",
                o.how || "",
                ORDER_STATUSES[o.s] || "",
              ];
            }),
          ];
          downloadBlob("material-orders.csv", buildCsvBlob(rows));
        };

        const handleAdvanceClick = (o: Extract<Order, { k: "m" }>) => {
          if (o.s >= 4) return;
          const nextLabel = ORDER_STATUSES[o.s + 1];
          const t = getOrderTotals(o);
          const msg = o.paid
            ? `Move ${o.id} to "${nextLabel}"?`
            : `Payment of ${inr(t.total)} is still due for ${o.id}.\nDo you still want to move this order to "${nextLabel}"?`;
          if (!window.confirm(msg)) return;
          advanceMaterialOrder(o.id);
          showToast(`${o.id} marked ${nextLabel.toLowerCase()}.`);
        };

        const getDaysAgo = (dateVal: number | string) => {
          const dt = new Date(dateVal);
          if (isNaN(dt.getTime())) return 0;
          const diffMs = Date.now() - dt.getTime();
          return Math.max(0, Math.floor(diffMs / 86400000));
        };

        const stageChips = [
          { id: "", label: "All", count: allMatOrders.length },
          { id: "0", label: "To approve", count: countByStatus(0) },
          { id: "1", label: "To pack", count: countByStatus(1) },
          { id: "2", label: "Packed", count: countByStatus(2) },
          { id: "3", label: "Dispatched", count: countByStatus(3) },
          { id: "4", label: "Delivered", count: countByStatus(4) },
        ];

        const PROGRESS_STEPS = ["Approved", "Packed", "Dispatched", "Delivered"];

        return (
          <div
            onClick={() => {
              if (moMenuId) setMoMenuId(null);
            }}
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
                  No orders match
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
                        const daysAgo = getDaysAgo(o.on);
                        const nextLabel =
                          o.s < 4
                            ? o.s === 0
                              ? "Approve"
                              : `Mark ${ORDER_STATUSES[o.s + 1].toLowerCase()}`
                            : "";
                        const menuOpen = moMenuId === o.id;
                        return (
                          <tr
                            key={o.id}
                            onClick={() => setViewOrder(o)}
                            style={{
                              borderBottom: "1px solid #E5E7EC",
                              backgroundColor: "#FFFFFF",
                            }}
                            className="transition-colors hover:bg-[#F7F9FC] cursor-pointer"
                          >
                            <td style={{ padding: "14px 14px", textAlign: "left" }}>
                              <b className="block text-[14px] font-bold text-[#0C1B42]">
                                {o.id}
                              </b>
                              <small className="block text-[12px] text-[#5F6678]">
                                {formatDate(o.on)}
                              </small>
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "left", fontSize: 13.5, color: "#0C1B42" }}>
                              {l ? `${l.n}, ${l.city}` : o.lab}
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
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "center" }}>
                              {o.paid ? (
                                <span
                                  style={{
                                    display: "inline-block",
                                    borderRadius: 999,
                                    padding: "4px 12px",
                                    fontSize: 12,
                                    fontWeight: 600,
                                    backgroundColor: "#E8F7EE",
                                    color: "#1B7A43",
                                  }}
                                >
                                  Paid
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPayMethod("Bank transfer");
                                    setPayModalOrder(o);
                                  }}
                                  title="Click to record payment"
                                  style={{
                                    display: "inline-block",
                                    borderRadius: 999,
                                    padding: "4px 12px",
                                    fontSize: 12,
                                    fontWeight: 600,
                                    backgroundColor: "#FEECEC",
                                    color: "#B3202C",
                                  }}
                                  className="transition hover:brightness-95 cursor-pointer"
                                >
                                  Payment due
                                </button>
                              )}
                            </td>
                            <td
                              style={{
                                padding: "14px 12px",
                                textAlign: "center",
                                fontSize: 13.5,
                                fontWeight: 500,
                                color: "#0C1B42",
                              }}
                            >
                              {ORDER_STATUSES[o.s]}
                            </td>
                            <td
                              style={{ padding: "14px 12px", textAlign: "center" }}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {/* Aligned fixed-slot Action buttons matching wireframe: [Next Step] [View] [Invoice] */}
                              <div className="inline-flex items-center justify-center gap-1.5">
                                <div style={{ width: 124 }} className="shrink-0">
                                  {o.s < 4 ? (
                                    <button
                                      type="button"
                                      onClick={() => handleAdvanceClick(o)}
                                      style={{
                                        height: 36,
                                        width: "100%",
                                        borderRadius: 8,
                                        backgroundColor: "#1E3A6D",
                                        color: "#FFFFFF",
                                        fontSize: 12.5,
                                        fontWeight: 600,
                                      }}
                                      className="px-2 transition hover:bg-[#162C54] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 cursor-pointer whitespace-nowrap"
                                    >
                                      {nextLabel}
                                    </button>
                                  ) : (
                                    <span aria-hidden="true" className="block h-[36px] w-full" />
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setViewOrder(o)}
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
                                  {l && (
                                    <button
                                      type="button"
                                      onClick={() => downloadGstInvoicePdf(o, l)}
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
                                      className="transition hover:border-[#1E3A6D] hover:bg-[#F7F8FA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 cursor-pointer"
                                    >
                                      Invoice
                                    </button>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Record Payment Modal */}
            {payModalOrder && (
              <Modal
                open={Boolean(payModalOrder)}
                title={`Record payment · ${payModalOrder.id}`}
                onClose={() => setPayModalOrder(null)}
              >
                <div className="grid gap-4">
                  <p className="text-sm text-[#4F5870]">
                    Confirm manual payment received for{" "}
                    <b className="text-[#0C1B42]">{payModalOrder.id}</b> (
                    <b className="text-[#0C1B42] tabular-nums">
                      {inr(getOrderTotals(payModalOrder).total)}
                    </b>
                    ).
                  </p>
                  <label className="grid gap-1.5 text-sm font-semibold text-[#0C1B42]">
                    Payment method
                    <select
                      value={payMethod}
                      onChange={(e) => setPayMethod(e.target.value)}
                      style={{
                        height: 42,
                        border: "1px solid #D0D5DD",
                        borderRadius: 8,
                        padding: "0 12px",
                        fontSize: 14,
                      }}
                      className="bg-white font-normal text-[#0C1B42]"
                    >
                      <option value="Bank transfer">Bank transfer</option>
                      <option value="UPI">UPI</option>
                      <option value="NEFT / RTGS">NEFT / RTGS</option>
                      <option value="Cheque">Cheque</option>
                      <option value="Cash">Cash</option>
                    </select>
                  </label>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setPayModalOrder(null)}
                      style={{
                        minHeight: 40,
                        border: "1px solid #D5DAE3",
                        borderRadius: 8,
                        padding: "0 16px",
                        fontSize: 13.5,
                        fontWeight: 600,
                        color: "#0C1B42",
                      }}
                      className="bg-white hover:bg-[#F1F2F6] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        recordMaterialPayment(payModalOrder.id, payMethod);
                        setPayModalOrder(null);
                      }}
                      style={{
                        minHeight: 40,
                        backgroundColor: "#1E3A6D",
                        color: "#FFFFFF",
                        borderRadius: 8,
                        padding: "0 18px",
                        fontSize: 13.5,
                        fontWeight: 600,
                      }}
                      className="hover:bg-[#162C54] cursor-pointer"
                    >
                      Confirm paid
                    </button>
                  </div>
                </div>
              </Modal>
            )}
          </div>
        );
      })()}

      {/* TESTS & PRICES */}
      {/* TESTS & PRICES */}
      {activeTab === "prices" && (() => {
        const filteredTests = tests.filter(
          (t) => matchesQuery(t.n + " " + t.d + " " + t.sm, testQ) && (!testOl || t.ol === testOl)
        );
        const liveCount = tests.filter((t) => t.on && t.p !== null).length;
        const needsPriceCount = tests.filter((t) => t.p === null).length;
        const hiddenCount = tests.filter((t) => !t.on).length;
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
                  onClick={() =>
                    downloadBlob(
                      "tests-template.csv",
                      buildCsvBlob([
                        ["Test name", "Department", "Sample and storage", "Report in days", "Outlab rate", "Lab price"],
                        ["Sample test", "Molecular", "EDTA blood 2-8 C", 3, 1000, 1400],
                      ])
                    )
                  }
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
                  onClick={() =>
                    setCsvModal({
                      open: true,
                      kind: "test",
                      outlabId: testOl || outs[0]?.id || "",
                    })
                  }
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
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "right", whiteSpace: "nowrap" }}>Lab price</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "right" }}>Margin</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "center" }}>Status</th>
                      <th style={{ padding: "13px 16px", fontSize: 13, fontWeight: 600, textAlign: "right", width: 128 }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTests.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ padding: "40px 24px", textAlign: "center", color: "#5F6678" }}>
                          No tests/services match your current filters.
                        </td>
                      </tr>
                    ) : (
                      filteredTests.map((t) => {
                        const ol = getOutlab(t.ol);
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
                            <td style={{ padding: "14px 12px", textAlign: "right", fontSize: 13.5, color: t.p == null ? "#5F6678" : "#1B7A43", fontWeight: 600 }} className="tabular-nums whitespace-nowrap">
                              {t.p == null ? "—" : inr(t.p - t.c)}
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "center" }}>
                              {t.p == null ? (
                                <span style={{ display: "inline-block", borderRadius: 999, padding: "4px 11px", fontSize: 12, fontWeight: 600, backgroundColor: "#FFF4D6", color: "#9A6700" }} className="whitespace-nowrap">
                                  Needs price
                                </span>
                              ) : t.on ? (
                                <span style={{ display: "inline-block", borderRadius: 999, padding: "4px 11px", fontSize: 12, fontWeight: 600, backgroundColor: "#E8F7EE", color: "#1B7A43" }}>
                                  Active
                                </span>
                              ) : (
                                <span style={{ display: "inline-block", borderRadius: 999, padding: "4px 11px", fontSize: 12, fontWeight: 600, backgroundColor: "#F1F2F6", color: "#5F6678" }}>
                                  Hidden
                                </span>
                              )}
                            </td>
                            <td style={{ padding: "14px 16px", textAlign: "right" }}>
                              <div className="inline-flex items-center justify-end gap-2">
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
                                  onClick={() => {
                                    if (t.on && !window.confirm(`Hide "${t.n}" from labs?`)) return;
                                    toggleTest(t.id);
                                  }}
                                  aria-label={t.on ? `Hide ${t.n}` : `Show ${t.n}`}
                                  title={t.on ? "Hide test/service" : "Show test/service"}
                                  style={{
                                    width: 40,
                                    height: 40,
                                    borderRadius: 999,
                                    border: t.on ? "1px solid #D5DAE3" : "1px solid #1E3A6D",
                                    backgroundColor: t.on ? "#FFFFFF" : "#EEF2FA",
                                    color: t.on ? "#0C1B42" : "#1E3A6D",
                                  }}
                                  className={`grid place-items-center transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#BA8835] focus-visible:outline-offset-2 cursor-pointer ${
                                    t.on
                                      ? "hover:border-[#B3202C] hover:bg-red-50 hover:text-[#B3202C]"
                                      : "hover:bg-[#1E3A6D] hover:text-white"
                                  }`}
                                >
                                  {t.on ? <CircleMinus size={16} /> : <Eye size={16} />}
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
                <table style={{ width: "100%", minWidth: 1020, borderCollapse: "collapse" }}>
                  <thead>
                    <tr style={{ backgroundColor: "#1E3A6D", color: "#FFFFFF" }}>
                      <th style={{ padding: "13px 14px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>Sample</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>Lab</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>Test/service</th>
                      <th style={{ padding: "13px 12px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>Outlab</th>
                      <th style={{ padding: "13px 10px", fontSize: 13, fontWeight: 600, textAlign: "right", whiteSpace: "nowrap" }}>
                        Lab price (+{defaultTestGstRate}% GST)
                      </th>
                      <th style={{ padding: "13px 10px", fontSize: 13, fontWeight: 600, textAlign: "right", whiteSpace: "nowrap" }}>Outlab rate</th>
                      <th style={{ padding: "13px 10px", fontSize: 13, fontWeight: 600, textAlign: "center" }}>Status</th>
                      <th style={{ padding: "13px 14px", fontSize: 13, fontWeight: 600, textAlign: "right", width: 96 }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSamples.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ padding: "40px 24px", textAlign: "center", color: "#5F6678" }}>
                          No test/service orders match.
                        </td>
                      </tr>
                    ) : (
                      filteredSamples.map(({ order, sample }) => {
                        const l = getLab(order.lab);
                        const o = getOutlab(sample.ol);
                        return (
                          <tr
                            key={sample.sid}
                            onClick={() => setViewOrder(order)}
                            style={{ borderBottom: "1px solid #E5E7EC", backgroundColor: "#FFFFFF" }}
                            className="transition-colors hover:bg-[#F7F9FC] cursor-pointer"
                          >
                            <td style={{ padding: "14px 14px", textAlign: "left" }}>
                              <b className="block text-[14px] font-bold text-[#0C1B42]">{sample.sid}</b>
                              <small className="block text-[12px] text-[#5F6678]">
                                {order.id} · {formatDate(order.on)}
                              </small>
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "left", fontSize: 13.5, color: "#0C1B42" }}>
                              {l ? `${l.n}, ${l.city}` : order.lab}
                            </td>
                            <td style={{ padding: "14px 12px", fontSize: 13.5, fontWeight: 500, color: "#0C1B42" }}>
                              {sample.n}
                            </td>
                            <td style={{ padding: "14px 12px", textAlign: "left", fontSize: 13.5, color: "#0C1B42" }}>
                              {o ? `${o.n}, ${o.city}` : sample.ol}
                            </td>
                            <td style={{ padding: "14px 10px", textAlign: "right", fontSize: 14, fontWeight: 700, color: "#0C1B42" }} className="tabular-nums whitespace-nowrap">
                              {inr(sample.p)}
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
                            </td>
                            <td style={{ padding: "14px 14px", textAlign: "right" }} onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                onClick={() => setViewOrder(order)}
                                style={{ height: 36, width: 64, borderRadius: 8, border: "1px solid #1E3A6D", backgroundColor: "#FFFFFF", color: "#1E3A6D", fontSize: 12.5, fontWeight: 600 }}
                                className="transition hover:bg-[#EEF2FA] cursor-pointer"
                              >
                                View
                              </button>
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
                      <th style={{ padding: "13px 14px", fontSize: 13, fontWeight: 600, textAlign: "right", width: 124 }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLabs.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ padding: "40px 24px", textAlign: "center", color: "#5F6678" }}>
                          No labs match your current filters.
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
                                  onClick={() => {
                                    if (l.on && !window.confirm(`Deactivate "${l.n}"? It will not be able to sign in until reactivated.`)) return;
                                    toggleLab(l.id);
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
                    <th style={{ padding: "13px 14px", fontSize: 13, fontWeight: 600, textAlign: "right", width: 256 }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {outs.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ padding: "40px 24px", textAlign: "center", color: "#5F6678" }}>
                        No outlabs onboarded yet.
                      </td>
                    </tr>
                  ) : (
                    outs.map((o) => {
                      const liveCount = tests.filter((t) => t.ol === o.id && t.p != null && t.on).length;
                      const payable = allSamples
                        .filter((z) => z.sample.ol === o.id && z.sample.s === 4)
                        .reduce((a, z) => a + z.sample.c, 0);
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
                                onClick={() => {
                                  if (o.on && !window.confirm(`Deactivate "${o.n}"? It will not be able to sign in and its tests will disappear for labs.`)) return;
                                  toggleOutlab(o.id);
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
      {activeTab === "brand" && (
        <div
          style={{
            maxWidth: 1280,
            margin: "0 auto",
            fontFamily: "var(--font-geist), var(--font-inter), sans-serif",
          }}
          className="flex flex-col gap-5"
        >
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
              Logo and colours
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

          <div className="grid grid-cols-1 items-stretch gap-5 md:grid-cols-2">
            <div className="flex flex-col gap-3.5 rounded-xl border border-[#E5E7EC] bg-white p-5 sm:p-6">
              <h2 className="text-[18px] font-bold tracking-[-0.015em] text-[#0C1B42]">
                AVMLabs logo
              </h2>
              <div>
                <BrandLogo />
              </div>
              <label className="grid gap-1.5 text-sm font-semibold text-[#0C1B42]">
                Choose the logo file (PNG, JPG or SVG)
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const r = new FileReader();
                    r.onload = () => {
                      if (typeof r.result === "string") setLogoUrl(r.result);
                    };
                    r.readAsDataURL(f);
                  }}
                  className="min-h-[44px] w-full rounded-lg border border-[#7F8BA3] bg-white p-2 text-sm font-normal text-[#0C1B42] file:mr-3 file:rounded-md file:border file:border-[#E5E7EC] file:bg-[#F1F2F6] file:px-3 file:py-1 file:text-xs file:font-semibold file:text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835]"
                />
              </label>
              <div>
                <button
                  type="button"
                  onClick={() => setLogoUrl(VSOFT_LOGO_URL)}
                  className="inline-flex min-h-[42px] items-center rounded-lg border border-[#1E3A6D] bg-white px-4 py-2 text-sm font-semibold text-[#1E3A6D] transition-colors hover:bg-[#EEF2FA] cursor-pointer"
                >
                  Remove logo
                </button>
              </div>
              <small className="mt-auto text-xs text-[#5F6678]">
                Current logo:{" "}
                {logoUrl.startsWith("data:")
                  ? "Custom uploaded image"
                  : logoUrl.slice(0, 80)}
              </small>
            </div>

            <div className="flex flex-col gap-3.5 rounded-xl border border-[#E5E7EC] bg-white p-5 sm:p-6">
              <h2 className="text-[18px] font-bold tracking-[-0.015em] text-[#0C1B42]">
                Colours taken from the logo
              </h2>
              <div className="flex items-center gap-3.5">
                <div className="flex flex-col items-center gap-1.5">
                  <span
                    className="h-[72px] w-[72px] rounded-[10px] border border-[#E5E7EC]"
                    style={{ backgroundColor: "#1E3A6D" }}
                  />
                  <span className="text-[11px] font-semibold tabular-nums text-[#5F6678]">
                    #1E3A6D
                  </span>
                </div>
                <div className="flex flex-col items-center gap-1.5">
                  <span
                    className="h-[72px] w-[72px] rounded-[10px] border border-[#E5E7EC]"
                    style={{ backgroundColor: "#BA8835" }}
                  />
                  <span className="text-[11px] font-semibold tabular-nums text-[#5F6678]">
                    #BA8835
                  </span>
                </div>
              </div>
              <p className="text-sm leading-relaxed text-[#4F5870]">
                The first colours the primary buttons, table headers, active
                filter chips, and links. The second highlights active tab
                underlines, page title rules, and key accents across Admin, Lab,
                and Outlab portals.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* MODALS */}
      <OrderDetailModal order={viewOrder} onClose={() => setViewOrder(null)} />

      {/* Material Add/Edit Modal */}
      <Modal
        open={matModal.open}
        onClose={() => setMatModal({ open: false })}
        title={matModal.item ? "Edit material" : "Add material"}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMaterial(
              matModal.item?.id || null,
              {
                n: matForm.n,
                c: matForm.c,
                pk: matForm.pk,
                hsn: matForm.hsn,
                p: Number(matForm.p),
                g: Number(matForm.g),
                st: Number(matForm.st),
              },
              matPhotos
            );
            setMatModal({ open: false });
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          {matModal.item?.id && (
            <label className="grid gap-1 text-sm font-semibold sm:col-span-2">
              Material code
              <input
                readOnly
                value={matModal.item.id}
                className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-[var(--font-mono)] text-sm font-semibold text-[var(--soft)]"
              />
            </label>
          )}
          <label className="grid gap-1 text-sm font-semibold">
            Material name
            <input
              required
              value={matForm.n}
              onChange={(e) => setMatForm({ ...matForm, n: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            Category
            <select
              value={matForm.c}
              onChange={(e) => setMatForm({ ...matForm, c: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            >
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            Pack size
            <input
              required
              value={matForm.pk}
              onChange={(e) => setMatForm({ ...matForm, pk: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            HSN code
            <input
              value={matForm.hsn}
              onChange={(e) => setMatForm({ ...matForm, hsn: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            Price without GST (₹)
            <input
              required
              type="number"
              min="0"
              step="0.01"
              value={matForm.p}
              onChange={(e) => setMatForm({ ...matForm, p: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            GST rate
            <select
              value={matForm.g}
              onChange={(e) => setMatForm({ ...matForm, g: Number(e.target.value) })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            >
              {MATERIAL_GST_SLABS.map((g) => (
                <option key={g} value={g}>
                  {g}%
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            Stock
            <input
              required
              type="number"
              min="0"
              value={matForm.st}
              onChange={(e) => setMatForm({ ...matForm, st: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold sm:col-span-2">
            Photos (up to 5, JPG or PNG)
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={async (e) => {
                const files = Array.from(e.target.files || []);
                const next = [...matPhotos];
                for (const f of files) {
                  if (next.length >= 5) {
                    showToast("Up to 5 photos per material");
                    break;
                  }
                  try {
                    next.push(await resizeImageToDataUrl(f));
                  } catch {
                    showToast("Could not read " + f.name);
                  }
                }
                setMatPhotos(next);
                e.target.value = "";
              }}
              className="rounded-lg border border-[var(--line)] p-2 font-normal"
            />
          </label>
          {matPhotos.length > 0 && (
            <div className="flex flex-wrap gap-3 sm:col-span-2">
              {matPhotos.map((src, idx) => (
                <div key={idx} className="grid justify-items-center gap-1">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={src}
                    alt={`Photo ${idx + 1}`}
                    className="h-14 w-14 rounded-lg border border-[var(--line)] object-contain"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setMatPhotos((p) => p.filter((_, i) => i !== idx))
                    }
                    className="text-xs text-[var(--bad)] cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="mt-2 flex gap-2 sm:col-span-2">
            <button
              type="submit"
              className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setMatModal({ open: false })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-4 py-2 text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      </Modal>

      {/* Lab Add/Edit Modal */}
      <Modal
        open={labModal.open}
        onClose={() => setLabModal({ open: false })}
        title={labModal.item ? "Edit lab" : "Add lab"}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveLab(labModal.item?.id || null, {
              n: labForm.n,
              ph: labForm.ph,
              city: labForm.city,
              state: labForm.state,
              gst: labForm.gst,
              lim: Number(labForm.lim),
            });
            setLabModal({ open: false });
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <label className="grid gap-1 text-sm font-semibold">
            Lab name
            <input
              required
              value={labForm.n}
              onChange={(e) => setLabForm({ ...labForm, n: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            Mobile
            <input
              required
              value={labForm.ph}
              onChange={(e) => setLabForm({ ...labForm, ph: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            City
            <input
              required
              value={labForm.city}
              onChange={(e) => setLabForm({ ...labForm, city: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            State
            <select
              value={labForm.state}
              onChange={(e) => setLabForm({ ...labForm, state: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            >
              {INDIAN_STATES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            GSTIN (optional)
            <input
              maxLength={15}
              value={labForm.gst}
              onChange={(e) => setLabForm({ ...labForm, gst: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            Credit limit (₹), 0 for pay now only
            <input
              required
              type="number"
              min="0"
              value={labForm.lim}
              onChange={(e) => setLabForm({ ...labForm, lim: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <div className="mt-2 flex gap-2 sm:col-span-2">
            <button
              type="submit"
              className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setLabModal({ open: false })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-4 py-2 text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      </Modal>

      {/* Outlab Add/Edit Modal */}
      <Modal
        open={outModal.open}
        onClose={() => setOutModal({ open: false })}
        title={outModal.item ? "Edit outlab" : "Onboard outlab"}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const isNew = !outModal.item;
            void saveOutlab(outModal.item?.id || null, outForm).then((res) => {
              if (!res.ok) return;
              setOutModal({ open: false });
              if (isNew && res.data?.id) {
                setTestOl(res.data.id);
                setActiveTab("prices");
              }
            });
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <label className="grid gap-1 text-sm font-semibold">
            Outlab name
            <input
              required
              value={outForm.n}
              onChange={(e) => setOutForm({ ...outForm, n: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            Mobile
            <input
              required
              value={outForm.ph}
              onChange={(e) => setOutForm({ ...outForm, ph: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            City
            <input
              required
              value={outForm.city}
              onChange={(e) => setOutForm({ ...outForm, city: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            State
            <select
              value={outForm.state}
              onChange={(e) => setOutForm({ ...outForm, state: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            >
              {INDIAN_STATES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-semibold sm:col-span-2">
            Accreditation
            <input
              required
              value={outForm.ac}
              onChange={(e) => setOutForm({ ...outForm, ac: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <div className="mt-2 flex gap-2 sm:col-span-2">
            <button
              type="submit"
              className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setOutModal({ open: false })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-4 py-2 text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      </Modal>

      {/* Test Add/Edit Modal */}
      <Modal
        open={testModal.open}
        onClose={() => setTestModal({ open: false })}
        title={testModal.item ? "Edit test/service" : "Add test/service"}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveTest(testModal.item?.id || null, {
              ol: testForm.ol,
              n: testForm.n,
              d: testForm.d,
              sm: testForm.sm,
              sac: testForm.sac,
              g: Number(testForm.g),
              days: Number(testForm.days),
              c: Number(testForm.c),
              p: Number(testForm.p),
            });
            setTestModal({ open: false });
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <label className="grid gap-1 text-sm font-semibold">
            Outlab
            <select
              value={testForm.ol}
              onChange={(e) => setTestForm({ ...testForm, ol: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            >
              {outs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.n}, {o.city}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            Test/service name
            <input
              required
              value={testForm.n}
              onChange={(e) => setTestForm({ ...testForm, n: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            Department
            <input
              required
              value={testForm.d}
              onChange={(e) => setTestForm({ ...testForm, d: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            Sample and storage
            <input
              required
              value={testForm.sm}
              onChange={(e) => setTestForm({ ...testForm, sm: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            SAC code
            <input
              required
              value={testForm.sac}
              onChange={(e) => setTestForm({ ...testForm, sac: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            GST % (default {defaultTestGstRate}%)
            <input
              required
              type="number"
              value={testForm.g}
              onChange={(e) => setTestForm({ ...testForm, g: Number(e.target.value) })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            Report in (days)
            <input
              required
              type="number"
              min="1"
              value={testForm.days}
              onChange={(e) => setTestForm({ ...testForm, days: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            Outlab rate (₹)
            <input
              required
              type="number"
              min="0"
              step="0.01"
              value={testForm.c}
              onChange={(e) => setTestForm({ ...testForm, c: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold sm:col-span-2">
            Lab price excl. GST (₹)
            <input
              required
              type="number"
              min="0"
              step="0.01"
              value={testForm.p}
              onChange={(e) => setTestForm({ ...testForm, p: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <div className="mt-2 flex gap-2 sm:col-span-2">
            <button
              type="submit"
              className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setTestModal({ open: false })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-4 py-2 text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      </Modal>

      {/* Set Lab Price Modal */}
      <Modal
        open={!!priceModal}
        onClose={() => setPriceModal(null)}
        title={priceModal ? `Set lab price: ${priceModal.n}` : ""}
      >
        {priceModal && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setLabPrice(priceModal.id, Number(priceInput));
              setPriceModal(null);
            }}
            className="grid gap-3"
          >
            <label className="grid gap-1 text-sm font-semibold">
              Lab price excl. {defaultTestGstRate}% GST (₹). Outlab rate is {inr(priceModal.c)}
              <input
                required
                type="number"
                min="0"
                step="0.01"
                value={priceInput}
                onChange={(e) => setPriceInput(e.target.value)}
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
              />
            </label>
            <div className="flex gap-2">
              <button
                type="submit"
                className="min-h-[42px] rounded-lg bg-[#1E3A6D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#162C54] cursor-pointer"
              >
                Save price
              </button>
              <button
                type="button"
                onClick={() => setPriceModal(null)}
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-4 py-2 text-sm font-semibold cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* CSV Import Modal */}
      <Modal
        open={csvModal.open}
        onClose={() => setCsvModal({ ...csvModal, open: false })}
        title={
          csvModal.kind === "mat"
            ? "Import materials CSV"
            : `Import tests CSV (${getOutlab(csvModal.outlabId)?.n || ""})`
        }
      >
        <form onSubmit={handleCsvUpload} className="grid gap-3">
          <label className="grid gap-1 text-sm font-semibold">
            CSV file made from the template
            <input
              required
              name="csvFile"
              type="file"
              accept=".csv"
              className="rounded-lg border border-[var(--line)] p-2 font-normal"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
            >
              Import
            </button>
            <button
              type="button"
              onClick={() => setCsvModal({ ...csvModal, open: false })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-4 py-2 text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      </Modal>
    </section>
  );
}
