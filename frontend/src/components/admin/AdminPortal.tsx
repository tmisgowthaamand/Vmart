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
import { useVMart } from "@/lib/store";
import { Lab, LabTest, Material, Order, Outlab } from "@/types/vmart";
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
    showToast,
  } = useVMart();

  // Filters
  const [matQ, setMatQ] = useState("");
  const [matCat, setMatCat] = useState("");
  const [labQ, setLabQ] = useState("");
  const [labSrc, setLabSrc] = useState("");
  const [testQ, setTestQ] = useState("");
  const [testOl, setTestOl] = useState("");
  const [moQ, setMoQ] = useState("");
  const [moSt, setMoSt] = useState("");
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
    if (result) {
      setCsvModal({ ...csvModal, open: false });
    }
  };

  return (
    <section
      key={activeTab}
      className="vmart-fade-up mx-auto max-w-[1320px] px-3 py-5 pb-[max(28px,env(safe-area-inset-bottom))] sm:px-6 lg:px-8"
    >
      {/* OVERVIEW */}
      {activeTab === "overview" && (
        <div>
          <h1 className="mb-4 font-[var(--font-display)] text-[24px] font-bold uppercase tracking-[-0.03em] text-[var(--ink)] sm:mb-5 sm:text-[30px]">
            Admin <span className="vmart-highlight">Overview</span>
          </h1>
          <KpiRow
            items={[
              {
                value: orders.filter((o) => o.k === "m" && o.s === 0).length,
                label: "Material orders to approve",
              },
              {
                value: allSamples.filter((z) => z.sample.s >= 0 && z.sample.s < 4).length,
                label: "Samples in progress",
              },
              {
                value: inr(
                  orders
                    .filter((o) => !o.paid)
                    .reduce((a, o) => a + getOrderTotals(o).total, 0)
                ),
                label: "Due from labs",
              },
              {
                value: inr(
                  allSamples
                    .filter((z) => z.sample.s === 4)
                    .reduce((a, z) => a + z.sample.c, 0)
                ),
                label: "Payable to outlabs",
              },
            ]}
          />

          <h2 className="mb-2.5 text-[16px] font-bold tracking-[-0.015em] text-[var(--ink)] sm:mb-3 sm:text-xl">
            Outlab tests/services waiting for your price
          </h2>
          {tests.filter((t) => t.p == null).length === 0 ? (
            <p className="mb-7 text-sm text-[var(--soft)]">No tests are waiting.</p>
          ) : (
            <div className="vmart-table-wrap mb-6 sm:mb-7">
              <table className="vmart-table">
                <thead>
                  <tr>
                    <th>Test</th>
                    <th>Outlab</th>
                    <th>Outlab rate</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {tests
                    .filter((t) => t.p == null)
                    .map((t) => {
                      const ol = getOutlab(t.ol);
                      return (
                        <tr key={t.id}>
                          <td className="font-semibold text-[var(--ink)]">{t.n}</td>
                          <td className="whitespace-nowrap">
                            {ol?.n}, {ol?.city}
                          </td>
                          <td className="whitespace-nowrap font-semibold">{inr(t.c)}</td>
                          <td>
                            <button
                              type="button"
                              onClick={() => {
                                setPriceModal(t);
                                setPriceInput("");
                              }}
                              className="whitespace-nowrap rounded-lg bg-[var(--sun)] px-3 py-1.5 text-xs font-bold text-[var(--onsun)] shadow-xs transition hover:brightness-95 cursor-pointer sm:text-sm"
                            >
                              Set lab price
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}

          <h2 className="mb-2.5 text-[16px] font-bold tracking-[-0.015em] text-[var(--ink)] sm:mb-3 sm:text-xl">Low stock</h2>
          <div className="vmart-table-wrap">
            <table className="vmart-table">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-[var(--soft)]">
                  <th className="py-2.5 pr-3">Material</th>
                  <th className="py-2.5 pr-3">Stock</th>
                  <th className="py-2.5">Action</th>
                </tr>
              </thead>
              <tbody>
                {mats
                  .filter((m) => m.on && m.st < 20)
                  .sort((a, b) => a.st - b.st)
                  .map((m) => (
                    <tr key={m.id} className="border-b border-[var(--line)]">
                      <td className="py-2.5 pr-3 font-semibold">{m.n}</td>
                      <td className="py-2.5 pr-3 text-[var(--bad)] font-bold">{m.st}</td>
                      <td className="py-2.5">
                        <button
                          type="button"
                          onClick={() => openMaterialForm(m)}
                          className="rounded-lg border border-[var(--main)] px-3 py-1.5 font-semibold text-[var(--main)] cursor-pointer"
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MATERIALS */}
      {activeTab === "materials" && (
        <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[var(--ink)]">Materials</h1>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadBlob(
                    "materials-template.csv",
                    buildCsvBlob([
                      ["Material name", "Category", "Pack size", "HSN", "GST %", "Price without GST", "Stock"],
                      ["Sample item", "Blood collection", "100 tubes", "3926", 5, 480, 50],
                    ])
                  )
                }
                className="min-h-[42px] rounded-lg border border-[var(--main)] px-3.5 py-2 text-sm font-semibold text-[var(--main)] cursor-pointer"
              >
                CSV template
              </button>
              <button
                type="button"
                onClick={() => setCsvModal({ open: true, kind: "mat", outlabId: "" })}
                className="min-h-[42px] rounded-lg border border-[var(--main)] px-3.5 py-2 text-sm font-semibold text-[var(--main)] cursor-pointer"
              >
                Import CSV
              </button>
              <button
                type="button"
                onClick={() => openMaterialForm()}
                className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
              >
                Add material
              </button>
            </div>
          </div>

          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 md:max-w-[520px]">
            <label className="grid gap-1 text-sm font-semibold">
              Search
              <input
                type="search"
                value={matQ}
                onChange={(e) => setMatQ(e.target.value)}
                placeholder="Name or HSN"
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
              />
            </label>
            <label className="grid gap-1 text-sm font-semibold">
              Category
              <select
                value={matCat}
                onChange={(e) => setMatCat(e.target.value)}
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
              >
                <option value="">All categories</option>
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="vmart-table-wrap">
            <table className="vmart-table">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-[var(--soft)]">
                  <th className="py-2.5 pr-3">Photo</th>
                  <th className="py-2.5 pr-3">Material</th>
                  <th className="py-2.5 pr-3">Category</th>
                  <th className="py-2.5 pr-3">HSN, GST</th>
                  <th className="py-2.5 pr-3">Price</th>
                  <th className="py-2.5 pr-3">Stock</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5">Action</th>
                </tr>
              </thead>
              <tbody>
                {mats
                  .filter(
                    (m) =>
                      matchesQuery(m.n + m.hsn, matQ) && (!matCat || m.c === matCat)
                  )
                  .map((m) => (
                    <tr key={m.id} className="border-b border-[var(--line)]">
                      <td className="py-2.5 pr-3">
                        <MaterialThumb
                          materialId={m.id}
                          categoryId={m.c}
                          photos={pics[m.id]}
                          label={m.n}
                        />
                      </td>
                      <td className="py-2.5 pr-3">
                        <b>{m.n}</b>
                        <br />
                        <small className="text-[var(--soft)]">{m.pk}</small>
                      </td>
                      <td className="py-2.5 pr-3">{getCategory(m.c).name}</td>
                      <td className="py-2.5 pr-3">
                        {m.hsn || "No HSN"}, {m.g}%
                      </td>
                      <td className="py-2.5 pr-3">{inr(m.p)}</td>
                      <td className="py-2.5 pr-3">
                        {m.st < 20 ? (
                          <span className="rounded bg-[var(--tint)] px-2 py-0.5 font-semibold text-[var(--bad)]">
                            {m.st}
                          </span>
                        ) : (
                          m.st
                        )}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`rounded bg-[var(--tint)] px-2 py-0.5 text-xs font-semibold ${
                            m.on ? "" : "text-[var(--bad)]"
                          }`}
                        >
                          {m.on ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="py-2.5">
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => openMaterialForm(m)}
                            className="rounded-lg border border-[var(--main)] px-3 py-1.5 font-semibold text-[var(--main)] cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleMaterial(m.id)}
                            className="rounded-lg border border-[var(--line)] px-3 py-1.5 font-semibold cursor-pointer"
                          >
                            {m.on ? "Hide" : "Show"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ALL MATERIAL ORDERS */}
      {activeTab === "all-material-orders" && (
        <div>
          <h1 className="mb-4 text-[28px] font-semibold tracking-[-0.02em] text-[var(--ink)]">Material orders</h1>
          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 md:max-w-[520px]">
            <label className="grid gap-1 text-sm font-semibold">
              Search
              <input
                type="search"
                value={moQ}
                onChange={(e) => setMoQ(e.target.value)}
                placeholder="Order, lab or material"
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

          <div className="vmart-table-wrap">
            <table className="vmart-table">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-[var(--soft)]">
                  <th className="py-2.5 pr-3">Order</th>
                  <th className="py-2.5 pr-3">Lab</th>
                  <th className="py-2.5 pr-3">Materials</th>
                  <th className="py-2.5 pr-3">Total (incl. GST)</th>
                  <th className="py-2.5 pr-3">Payment</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5">Action</th>
                </tr>
              </thead>
              <tbody>
                {orders
                  .filter((o): o is Extract<Order, { k: "m" }> => o.k === "m")
                  .filter((o) => {
                    const l = getLab(o.lab);
                    return (
                      matchesQuery(
                        o.id + (l?.n || "") + o.it.map((i) => i.n).join(" "),
                        moQ
                      ) && (!moSt || String(o.s) === moSt)
                    );
                  })
                  .map((o) => {
                    const l = getLab(o.lab);
                    const t = getOrderTotals(o);
                    return (
                      <tr key={o.id} className="border-b border-[var(--line)]">
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <b className="block">{o.id}</b>
                          <small className="block text-[var(--soft)]">{formatDate(o.on)}</small>
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          {l?.n}, {l?.city}
                        </td>
                        <td className="py-2.5 pr-3">
                          {o.it.map((i) => (
                            <div key={i.id}>
                              {i.q} × {i.n}
                            </div>
                          ))}
                        </td>
                        <td className="py-2.5 pr-3 font-bold">{inr(t.total)}</td>
                        <td className="py-2.5 pr-3">
                          <span
                            className={`rounded bg-[var(--tint)] px-2 py-0.5 text-xs font-semibold ${
                              o.paid ? "" : "text-[var(--bad)]"
                            }`}
                          >
                            {o.paid ? "Paid" : "Payment due"}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3">{ORDER_STATUSES[o.s]}</td>
                        <td className="py-2.5">
                          <div className="flex flex-wrap gap-1.5">
                            {o.s < 4 && (
                              <button
                                type="button"
                                onClick={() => advanceMaterialOrder(o.id)}
                                className="rounded-lg bg-[var(--sun)] px-3 py-1.5 font-bold text-[var(--onsun)] cursor-pointer"
                              >
                                Mark {ORDER_STATUSES[o.s + 1].toLowerCase()}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setViewOrder(o)}
                              className="rounded-lg border border-[var(--main)] px-3 py-1.5 font-semibold text-[var(--main)] cursor-pointer"
                            >
                              View
                            </button>
                            {l && (
                              <button
                                type="button"
                                onClick={() => downloadGstInvoicePdf(o, l)}
                                className="rounded-lg border border-[var(--line)] px-3 py-1.5 font-semibold cursor-pointer"
                              >
                                Invoice
                              </button>
                            )}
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

      {/* TESTS & PRICES */}
      {activeTab === "prices" && (
        <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[var(--ink)]">Tests/services and prices</h1>
            <div className="flex flex-wrap gap-2">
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
                className="min-h-[42px] rounded-lg border border-[var(--main)] px-3.5 py-2 text-sm font-semibold text-[var(--main)] cursor-pointer"
              >
                CSV template
              </button>
              <button
                type="button"
                onClick={() =>
                  setCsvModal({
                    open: true,
                    kind: "test",
                    outlabId: testOl || outs[0]?.id || "o1",
                  })
                }
                className="min-h-[42px] rounded-lg border border-[var(--main)] px-3.5 py-2 text-sm font-semibold text-[var(--main)] cursor-pointer"
              >
                Import CSV
              </button>
              <button
                type="button"
                onClick={() => openTestForm()}
                className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
              >
                Add test/service
              </button>
            </div>
          </div>

          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 md:max-w-[520px]">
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
                {outs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.n}, {o.city}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="vmart-table-wrap">
            <table className="vmart-table">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-[var(--soft)]">
                  <th className="py-2.5 pr-3">Test</th>
                  <th className="py-2.5 pr-3">Outlab</th>
                  <th className="py-2.5 pr-3">SAC / GST</th>
                  <th className="py-2.5 pr-3">Report in</th>
                  <th className="py-2.5 pr-3">Outlab rate</th>
                  <th className="py-2.5 pr-3">Lab price</th>
                  <th className="py-2.5 pr-3">Margin</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5">Action</th>
                </tr>
              </thead>
              <tbody>
                {tests
                  .filter(
                    (t) =>
                      matchesQuery(t.n + t.d, testQ) && (!testOl || t.ol === testOl)
                  )
                  .map((t) => {
                    const ol = getOutlab(t.ol);
                    return (
                      <tr key={t.id} className="border-b border-[var(--line)]">
                        <td className="py-2.5 pr-3">
                          <b>{t.n}</b>
                          <br />
                          <small className="text-[var(--soft)]">{t.sm}</small>
                        </td>
                        <td className="py-2.5 pr-3">
                          {ol?.n}, {ol?.city}
                        </td>
                        <td className="py-2.5 pr-3">
                          {t.sac}, {t.g}%
                        </td>
                        <td className="py-2.5 pr-3">
                          {t.days} {t.days === 1 ? "day" : "days"}
                        </td>
                        <td className="py-2.5 pr-3">{inr(t.c)}</td>
                        <td className="py-2.5 pr-3">
                          {t.p == null ? "Not set" : inr(t.p)}
                        </td>
                        <td className="py-2.5 pr-3">
                          {t.p == null ? "—" : inr(t.p - t.c)}
                        </td>
                        <td className="py-2.5 pr-3">
                          {t.p == null ? (
                            <span className="rounded bg-[var(--sun)] px-2 py-0.5 text-xs font-bold text-[var(--onsun)]">
                              Needs price
                            </span>
                          ) : (
                            <span
                              className={`rounded bg-[var(--tint)] px-2 py-0.5 text-xs font-semibold ${
                                t.on ? "" : "text-[var(--bad)]"
                              }`}
                            >
                              {t.on ? "Active" : "Inactive"}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5">
                          <div className="flex gap-1.5">
                            {t.p == null ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setPriceModal(t);
                                  setPriceInput("");
                                }}
                                className="rounded-lg bg-[var(--sun)] px-3 py-1.5 font-bold text-[var(--onsun)] cursor-pointer"
                              >
                                Set lab price
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openTestForm(t)}
                                className="rounded-lg border border-[var(--main)] px-3 py-1.5 font-semibold text-[var(--main)] cursor-pointer"
                              >
                                Edit
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => toggleTest(t.id)}
                              className="rounded-lg border border-[var(--line)] px-3 py-1.5 font-semibold cursor-pointer"
                            >
                              {t.on ? "Hide" : "Show"}
                            </button>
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

      {/* ALL TEST ORDERS */}
      {activeTab === "all-test-orders" && (
        <div>
          <h1 className="mb-4 text-[28px] font-semibold tracking-[-0.02em] text-[var(--ink)]">Test/service orders</h1>
          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 md:max-w-[520px]">
            <label className="grid gap-1 text-sm font-semibold">
              Search
              <input
                type="search"
                value={toQ}
                onChange={(e) => setToQ(e.target.value)}
                placeholder="Sample, lab, outlab or test"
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

          <div className="vmart-table-wrap">
            <table className="vmart-table">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-[var(--soft)]">
                  <th className="py-2.5 pr-3">Sample</th>
                  <th className="py-2.5 pr-3">Lab</th>
                  <th className="py-2.5 pr-3">Test/service</th>
                  <th className="py-2.5 pr-3">Outlab</th>
                  <th className="py-2.5 pr-3">Lab price (+{defaultTestGstRate}% GST)</th>
                  <th className="py-2.5 pr-3">Outlab rate</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5">Action</th>
                </tr>
              </thead>
              <tbody>
                {allSamples
                  .filter(({ order, sample }) => {
                    const l = getLab(order.lab);
                    const o = getOutlab(sample.ol);
                    return (
                      matchesQuery(
                        sample.sid +
                          order.id +
                          (l?.n || "") +
                          (o?.n || "") +
                          sample.n,
                        toQ
                      ) && (!toSt || String(sample.s) === toSt)
                    );
                  })
                  .map(({ order, sample }) => {
                    const l = getLab(order.lab);
                    const o = getOutlab(sample.ol);
                    return (
                      <tr key={sample.sid} className="border-b border-[var(--line)]">
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <b className="block">{sample.sid}</b>
                          <small className="block text-[var(--soft)]">
                            {order.id} · {formatDate(order.on)}
                          </small>
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          {l?.n}, {l?.city}
                        </td>
                        <td className="py-2.5 pr-3">{sample.n}</td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          {o?.n}, {o?.city}
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">{inr(sample.p)}</td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">{inr(sample.c)}</td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">{getSampleStatusLabel(sample)}</td>
                        <td className="py-2.5">
                          <button
                            type="button"
                            onClick={() => setViewOrder(order)}
                            className="rounded-lg border border-[var(--main)] px-3 py-1.5 font-semibold text-[var(--main)] cursor-pointer"
                          >
                            View
                          </button>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* LABS */}
      {activeTab === "labs" && (
        <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[var(--ink)]">Labs</h1>
            <button
              type="button"
              onClick={() => openLabForm()}
              className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
            >
              Add lab
            </button>
          </div>

          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 md:max-w-[520px]">
            <label className="grid gap-1 text-sm font-semibold">
              Search
              <input
                type="search"
                value={labQ}
                onChange={(e) => setLabQ(e.target.value)}
                placeholder="Name, city or code"
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
              />
            </label>
            <label className="grid gap-1 text-sm font-semibold">
              Source
              <select
                value={labSrc}
                onChange={(e) => setLabSrc(e.target.value)}
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
              >
                <option value="">All labs</option>
                <option value="b2b">AVMLabs B2B clients</option>
                <option value="admin">Added by Admin</option>
              </select>
            </label>
          </div>

          <div className="vmart-table-wrap">
            <table className="vmart-table">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-[var(--soft)]">
                  <th className="py-2.5 pr-3">Lab</th>
                  <th className="py-2.5 pr-3">Source</th>
                  <th className="py-2.5 pr-3">GSTIN</th>
                  <th className="py-2.5 pr-3">Credit limit</th>
                  <th className="py-2.5 pr-3">Due</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5">Action</th>
                </tr>
              </thead>
              <tbody>
                {labs
                  .filter(
                    (l) =>
                      matchesQuery(l.n + l.city + l.code, labQ) &&
                      (!labSrc || l.src === labSrc)
                  )
                  .map((l) => (
                    <tr key={l.id} className="border-b border-[var(--line)]">
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <b className="block">{l.n}</b>
                        <small className="block text-[var(--soft)]">
                          {l.code} · {l.city} ({l.state})
                        </small>
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {l.src === "b2b" ? "AVMLabs B2B client" : "Added by Admin"}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap tabular-nums">{l.gst || "Not given"}</td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {l.lim ? inr(l.lim) : "Pay now only"}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">{inr(getLabDue(l.id))}</td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`rounded bg-[var(--tint)] px-2 py-0.5 text-xs font-semibold ${
                            l.on ? "" : "text-[var(--bad)]"
                          }`}
                        >
                          {l.on ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="py-2.5">
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => openLabForm(l)}
                            className="rounded-lg border border-[var(--main)] px-3 py-1.5 font-semibold text-[var(--main)] cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleLab(l.id)}
                            className="rounded-lg border border-[var(--line)] px-3 py-1.5 font-semibold cursor-pointer"
                          >
                            {l.on ? "Deactivate" : "Activate"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* OUTLABS */}
      {activeTab === "outlabs" && (
        <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[var(--ink)]">Outlabs</h1>
            <button
              type="button"
              onClick={() => openOutlabForm()}
              className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
            >
              Onboard outlab
            </button>
          </div>

          <div className="vmart-table-wrap">
            <table className="vmart-table">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-[var(--soft)]">
                  <th className="py-2.5 pr-3">Outlab</th>
                  <th className="py-2.5 pr-3">Accreditation</th>
                  <th className="py-2.5 pr-3">Tests</th>
                  <th className="py-2.5 pr-3">Payable</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5">Action</th>
                </tr>
              </thead>
              <tbody>
                {outs.map((o) => {
                  const liveCount = tests.filter(
                    (t) => t.ol === o.id && t.p != null && t.on
                  ).length;
                  const payable = allSamples
                    .filter((z) => z.sample.ol === o.id && z.sample.s === 4)
                    .reduce((a, z) => a + z.sample.c, 0);
                  return (
                    <tr key={o.id} className="border-b border-[var(--line)]">
                      <td className="py-2.5 pr-3">
                        <b>{o.n}</b>
                        <br />
                        <small className="text-[var(--soft)]">
                          {o.city}, {o.state}
                        </small>
                      </td>
                      <td className="py-2.5 pr-3">{o.ac}</td>
                      <td className="py-2.5 pr-3">{liveCount} live</td>
                      <td className="py-2.5 pr-3">{inr(payable)}</td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`rounded bg-[var(--tint)] px-2 py-0.5 text-xs font-semibold ${
                            o.on ? "" : "text-[var(--bad)]"
                          }`}
                        >
                          {o.on ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="py-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setTestOl(o.id);
                              setTestQ("");
                              setActiveTab("prices");
                            }}
                            className="rounded-lg border border-[var(--main)] px-3 py-1.5 font-semibold text-[var(--main)] cursor-pointer"
                          >
                            Tests and prices
                          </button>
                          <button
                            type="button"
                            onClick={() => openOutlabForm(o)}
                            className="rounded-lg border border-[var(--line)] px-3 py-1.5 font-semibold cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleOutlab(o.id)}
                            className="rounded-lg border border-[var(--line)] px-3 py-1.5 font-semibold cursor-pointer"
                          >
                            {o.on ? "Deactivate" : "Activate"}
                          </button>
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

      {/* BRAND / LOGO */}
      {activeTab === "brand" && (
        <div>
          <h1 className="mb-5 text-[28px] font-semibold tracking-[-0.02em] text-[var(--ink)]">Logo and colours</h1>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div className="grid gap-3 rounded-xl border border-[var(--line)] bg-white p-5 shadow-xs">
              <h2 className="text-lg font-semibold tracking-[-0.01em]">AVMLabs / VSoft Logo</h2>
              <div>
                <BrandLogo />
              </div>
              <label className="grid gap-1 text-sm font-semibold">
                Upload replacement logo (PNG, JPG or SVG)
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
                  className="rounded-lg border border-[var(--line)] bg-[var(--bg)] p-2 font-normal"
                />
              </label>
              <div>
                <button
                  type="button"
                  onClick={() => setLogoUrl(VSOFT_LOGO_URL)}
                  className="rounded-lg border border-[var(--main)] px-3.5 py-2 text-sm font-semibold text-[var(--main)] cursor-pointer"
                >
                  Reset to VSoft default logo
                </button>
              </div>
              <small className="text-xs text-[var(--soft)]">
                Current logo URL: {logoUrl.slice(0, 80)}
              </small>
            </div>

            <div className="grid gap-3 rounded-xl border border-[var(--line)] bg-white p-5 shadow-xs">
              <h2 className="text-lg font-semibold tracking-[-0.01em]">Brand Colours</h2>
              <div className="flex gap-3">
                <span className="h-16 w-16 rounded-lg bg-[var(--main)] shadow-sm" />
                <span className="h-16 w-16 rounded-lg bg-[var(--sun)] shadow-sm" />
              </div>
              <p className="text-sm text-[var(--soft)]">
                Primary purple (`#56358a`) styles the sign-in panel, links, and headings.
                Accent gold (`#f5bd1f`) highlights primary actions and active tabs.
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
            const id = saveOutlab(outModal.item?.id || null, outForm);
            setOutModal({ open: false });
            if (!outModal.item) {
              setTestOl(id);
              setActiveTab("prices");
            }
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
                className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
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
