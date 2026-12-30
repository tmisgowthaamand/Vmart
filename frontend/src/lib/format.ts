import { Lab, MaterialOrderItem, Order, OrderTotals, Outlab, TestSample } from "@/types/vmart";
import { ORDER_STATUSES, SAMPLE_STATUSES, SELLER } from "./constants";

export const r2 = (x: number) => Math.round(x * 100) / 100;

export const inr = (x: number) =>
  "₹" +
  x.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export const formatNum = (x: number) =>
  x.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export const formatDate = (ts: number) =>
  new Date(ts).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

export const formatIsoDate = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export const matchesQuery = (haystack: string, query?: string) =>
  haystack.toLowerCase().includes((query || "").trim().toLowerCase());

/**
 * Calculates subtotal, CGST/SGST (intra-state Telangana) or IGST (inter-state),
 * and grand total for both Material Orders and Test/Service Orders (dynamic GST from API).
 */
export function calculateTotals(
  order: { k: "m"; it: MaterialOrderItem[] } | { k: "t"; sm: Pick<TestSample, "p" | "g" | "s">[] },
  buyerState?: string
): OrderTotals {
  const isIntraState =
    (buyerState || SELLER.state).trim().toLowerCase() ===
    SELLER.state.trim().toLowerCase();

  let subtotal = 0;
  let tax = 0;

  if (order.k === "m") {
    subtotal = r2(order.it.reduce((acc, item) => acc + item.p * item.q, 0));
    tax = r2(order.it.reduce((acc, item) => acc + (item.p * item.q * item.g) / 100, 0));
  } else {
    const activeSamples = order.sm.filter((s) => s.s >= 0);
    subtotal = r2(activeSamples.reduce((acc, s) => acc + s.p, 0));
    tax = r2(activeSamples.reduce((acc, s) => acc + (s.p * s.g) / 100, 0));
  }

  const cgst = isIntraState ? r2(tax / 2) : 0;
  const sgst = isIntraState ? r2(tax - cgst) : 0;
  const igst = isIntraState ? 0 : tax;

  return {
    subtotal,
    tax,
    cgst,
    sgst,
    igst,
    total: r2(subtotal + tax),
    isIntraState,
  };
}

export function getOrderStatusLabel(o: Order): string {
  if (o.k === "m") return ORDER_STATUSES[o.s] || "Placed";
  const active = o.sm.filter((x) => x.s >= 0);
  if (!active.length) return "Rejected";
  if (active.every((x) => x.s === 4)) return "Reports ready";
  return SAMPLE_STATUSES[Math.min(...active.map((x) => x.s))] || "Ordered";
}

export function getSampleStatusLabel(s: Pick<TestSample, "s">): string {
  return s.s < 0 ? "Rejected" : SAMPLE_STATUSES[s.s] || "Ordered";
}

// ---------- CSV Helpers ----------
export function buildCsvBlob(rows: (string | number | undefined)[][]): Blob {
  const csvText =
    "\ufeff" +
    rows
      .map((row) =>
        row
          .map((cell) => {
            let val = String(cell ?? "");
            if (/^\s*[=+\-@\t\r\n]/.test(val)) val = "'" + val;
            return `"${val.replace(/"/g, '""')}"`;
          })
          .join(",")
      )
      .join("\r\n");
  return new Blob([csvText], { type: "text/csv;charset=utf-8;" });
}

export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\ufeff/, "");
  const out: string[][] = [[]];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out[out.length - 1].push(cur);
      cur = "";
    } else if (ch === "\n") {
      out[out.length - 1].push(cur.replace(/\r$/, ""));
      cur = "";
      out.push([]);
    } else {
      cur += ch;
    }
  }
  out[out.length - 1].push(cur);
  return out;
}

export function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ---------- Lightweight PDF Generator (GST Invoices & Reports) ----------
type PdfItem =
  | ["line", number]
  | [number, number, number, string, boolean?, boolean?];

function generatePdfBlob(pages: PdfItem[][]): Blob {
  const sanitize = (s: string) =>
    String(s)
      .replace(/₹/g, "Rs. ")
      .replace(/[–—]/g, "-")
      .replace(/×/g, "x")
      .replace(/µ/g, "u")
      .replace(/°/g, "deg ")
      .replace(/[^\x20-\x7e]/g, "?");

  const widthOf = (s: string, size: number) =>
    [...s].reduce((a, c) => a + (/[.,\s]/.test(c) ? 0.278 : 0.556), 0) * size;

  const objects: string[] = [];
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ");

  objects.push(
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Kids[${kids}]/Count ${pages.length}>>`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold>>"
  );

  pages.forEach((p, i) => {
    const stream = p
      .map((a) => {
        if (a[0] === "line") {
          return `0.7 G 40 ${842 - a[1]} m 555 ${842 - a[1]} l S`;
        }
        const txt = sanitize(a[3]);
        const x = a[5] ? a[0] - widthOf(txt, a[2]) : a[0];
        return `BT /F${a[4] ? 2 : 1} ${a[2]} Tf ${x.toFixed(1)} ${842 - a[1]} Td (${txt.replace(
          /[\\()]/g,
          "\\$&"
        )}) Tj ET`;
      })
      .join("\n");

    objects.push(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>>>/Contents ${
        6 + i * 2
      } 0 R>>`,
      `<</Length ${stream.length}>>stream\n${stream}\nendstream`
    );
  });

  let body = "%PDF-1.4\n";
  const offsets = objects.map((obj, idx) => {
    const pos = body.length;
    body += `${idx + 1} 0 obj\n${obj}\nendobj\n`;
    return pos;
  });
  const xrefPos = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
    .map((n) => String(n).padStart(10, "0") + " 00000 n \n")
    .join("")}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefPos}\n%%EOF`;

  return new Blob([body], { type: "application/pdf" });
}

const cutText = (s: string, max: number) =>
  s.length > max ? s.slice(0, max - 3) + "..." : s;

export function downloadGstInvoicePdf(order: Order, lab: Lab) {
  const totals = calculateTotals(order, lab.state);
  const rows: [string, string, number, number, number, number][] =
    order.k === "m"
      ? order.it.map((i) => [
          `[${i.id}] ${i.n}, ${i.pk}`,
          i.hsn,
          i.q,
          i.p,
          i.g,
          i.p * i.q,
        ])
      : order.sm
          .filter((x) => x.s >= 0)
          .map((x) => [`${x.n}, ${x.sid}`, x.sac, 1, x.p, x.g, x.p]);

  const pages: PdfItem[][] = [];
  let lastY = 250;

  do {
    const y0 = pages.length ? 70 : 250;
    const p: PdfItem[] = pages.length
      ? [[40, 45, 11, `INV-${order.id}, continued`, true]]
      : [
          [40, 60, 22, SELLER.name, true],
          [40, 78, 10, `${SELLER.address} | GSTIN: ${SELLER.gstin}`],
          [400, 60, 16, "Tax Invoice", true],
          [400, 78, 10, `INV-${order.id}`],
          [400, 92, 10, `Date: ${formatDate(order.on)}`],
          [40, 125, 10, "Bill to", true],
          [40, 140, 11, lab.n],
          [40, 155, 10, `${lab.city}, ${lab.state}`],
          [40, 170, 10, `GSTIN: ${lab.gst || "Not given"}`],
          [400, 140, 10, `Place of supply: ${lab.state}`],
          [
            400,
            155,
            10,
            order.paid
              ? `Paid${order.how ? " by " + order.how : ""}`
              : "Payment due",
          ],
          ...(order.k === "m" && order.po
            ? [[400, 170, 10, `PO: ${cutText(order.po, 22)}`] as PdfItem]
            : []),
          ...(order.k === "t"
            ? [
                [
                  40,
                  195,
                  10,
                  `Patient reference: ${cutText(order.pat.ref, 40)}`,
                ] as PdfItem,
              ]
            : []),
        ];

    p.push(
      ["line", y0 - 28],
      [40, y0 - 14, 9, "Item", true],
      [300, y0 - 14, 9, order.k === "m" ? "HSN" : "SAC", true],
      [345, y0 - 14, 9, "Qty", true],
      [385, y0 - 14, 9, "Rate (Rs.)", true],
      [450, y0 - 14, 9, "GST", true],
      [493, y0 - 14, 9, "Amount (Rs.)", true],
      ["line", y0 - 6]
    );

    rows.splice(0, 22).forEach((r, idx) => {
      const y = y0 + 12 + idx * 20;
      p.push(
        [40, y, 9, cutText(r[0], 50)],
        [300, y, 9, r[1]],
        [345, y, 9, String(r[2])],
        [432, y, 9, formatNum(r[3]), false, true],
        [450, y, 9, `${r[4]}%`],
        [555, y, 9, formatNum(r[5]), false, true]
      );
      lastY = y;
    });
    pages.push(p);
  } while (rows.length);

  const lastPage = pages[pages.length - 1];
  let y = lastY + 16;
  lastPage.push(["line", y]);

  const addTotalLine = (label: string, val: number, bold = false) => {
    y += 18;
    lastPage.push(
      [385, y, bold ? 12 : 10, label, bold],
      [555, y, bold ? 12 : 10, formatNum(val), bold, true]
    );
  };

  addTotalLine("Subtotal", totals.subtotal);
  if (totals.isIntraState) {
    addTotalLine("CGST", totals.cgst);
    addTotalLine("SGST", totals.sgst);
  } else {
    addTotalLine("IGST", totals.igst);
  }
  addTotalLine("Total (Rs.)", totals.total, true);

  lastPage.push([
    40,
    810,
    9,
    "Sample GST Tax Invoice from VMart (AVMLabs).",
  ]);

  downloadBlob(`INV-${order.id}.pdf`, generatePdfBlob(pages));
}

export function downloadSampleReport(
  sample: TestSample,
  order: Order & { k: "t" },
  outlab: Outlab | undefined,
  uploadedFile?: File
) {
  if (uploadedFile) {
    const ext = uploadedFile.name.match(/\.\w+$/)?.[0]?.toLowerCase() || ".pdf";
    downloadBlob(`${sample.sid}-report${ext}`, uploadedFile);
    return;
  }

  const lines = (sample.res || "No summary").match(/[\s\S]{1,85}(\s|$)|[\s\S]{1,85}/g) || [];
  const page: PdfItem[] = [
    [40, 60, 18, "Test Report", true],
    [40, 80, 10, outlab ? `${outlab.n}, ${outlab.city}` : "Outlab"],
    ["line", 95],
    [40, 120, 11, `Patient: ${order.pat.n}, ${order.pat.age}, ${order.pat.sex}`],
    [40, 138, 11, `Sample: ${sample.sid}   Reference: ${order.pat.ref}`],
    [40, 156, 11, `Test: ${sample.n}`],
    ["line", 172],
    [40, 198, 12, "Result", true],
    ...lines.slice(0, 30).map((s, k): PdfItem => [40, 218 + k * 15, 11, s.trim()]),
    [40, 810, 9, "Sample report from VMart. Not a certified clinical diagnostic result."],
  ];
  downloadBlob(`${sample.sid}-report.pdf`, generatePdfBlob([page]));
}
