import { MaterialOrderItem, Order, OrderTotals, Outlab, PaymentStatus, TestSample, Lab } from "@/types/vmart";
import { ORDER_STATUSES, PAYMENT_STATUS_LABELS, SAMPLE_STATUSES, SELLER } from "./constants";
import { getStoredSessionMeta } from "./api";
import { downloadAuthed, notifyFileError, openReportLink, portalRoleOf } from "./files";

export const r2 = (x: number) => Math.round(x * 100) / 100;

export const inr = (x: number) =>
  "₹" +
  (Number.isFinite(x) ? x : 0).toLocaleString("en-IN", {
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

export const formatDateTime = (ts: number) =>
  new Date(ts).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export const formatIsoDate = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** ms timestamp from an ISO string (null/invalid -> null). */
export const toTs = (iso?: string | null): number | null => {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : null;
};

export const matchesQuery = (haystack: string, query?: string) =>
  haystack.toLowerCase().includes((query || "").trim().toLowerCase());

/**
 * PREVIEW ONLY (cart / test selection before the order exists). Placed orders
 * use the server totals on the order (order.totals). Same rounding as the API:
 * line tax = round2(taxable x rate), intra CGST = round2(tax/2), SGST = tax - CGST.
 */
export function calculateTotals(
  order: { k: "m"; it: MaterialOrderItem[] } | { k: "t"; sm: Pick<TestSample, "p" | "g" | "s">[] },
  buyerState?: string
): OrderTotals {
  const isIntraState =
    (buyerState || SELLER.state).trim().toLowerCase() === SELLER.state.trim().toLowerCase();

  let subtotal = 0;
  let tax = 0;

  if (order.k === "m") {
    for (const item of order.it) {
      const taxable = r2(item.p * item.q);
      subtotal += taxable;
      tax += r2((taxable * item.g) / 100);
    }
  } else {
    for (const s of order.sm.filter((x) => x.s >= 0)) {
      const taxable = r2(s.p);
      subtotal += taxable;
      tax += r2((taxable * s.g) / 100);
    }
  }
  subtotal = r2(subtotal);
  tax = r2(tax);

  const cgst = isIntraState ? r2(tax / 2) : 0;
  const sgst = isIntraState ? r2(tax - cgst) : 0;
  const igst = isIntraState ? 0 : tax;

  return { subtotal, tax, cgst, sgst, igst, total: r2(subtotal + tax), isIntraState };
}

export function getOrderStatusLabel(o: Order): string {
  if (o.cancelledAt || o.paymentStatus === "Cancelled") return "Cancelled";
  if (o.k === "m") return ORDER_STATUSES[o.s] || "Placed";
  const active = o.sm.filter((x) => x.s >= 0);
  if (!active.length) return "Rejected";
  if (active.every((x) => x.s === 4)) return "Reports ready";
  return SAMPLE_STATUSES[Math.min(...active.map((x) => x.s))] || "Ordered";
}

export function getSampleStatusLabel(s: Pick<TestSample, "s">): string {
  return s.s < 0 ? "Rejected" : SAMPLE_STATUSES[s.s] || "Ordered";
}

/** Payment status of an order (server value; falls back to paid flag for legacy rows). */
export function getPaymentStatus(o: Order): PaymentStatus {
  if (o.paymentStatus) return o.paymentStatus;
  if (o.cancelledAt) return "Cancelled";
  return o.paid ? "Paid" : "Due";
}

export function getPaymentStatusLabel(o: Order): string {
  const s = getPaymentStatus(o);
  if (s === "Paid") return `Paid${o.how ? " via " + o.how : ""}`;
  return PAYMENT_STATUS_LABELS[s] || s;
}

/** Invoice route key. The API keeps INV-{orderId}; the legal number is invoiceNumber. */
export function invoiceIdOf(o: Order): string {
  return o.invoiceId || `INV-${o.id}`;
}

// ---------- CSV Helpers (non-patient data only; patient CSV comes from the API) ----------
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

// ---------- Legacy wrappers (FC-02, FC-03) ----------
// The browser no longer builds invoice or report PDFs. These keep the old
// names working for the portals and delegate to the server endpoints.
// Prefer the store functions downloadInvoicePdf / downloadReport, which return
// a StoreResult.

/** @deprecated Use store.downloadInvoicePdf(invoiceIdOf(order)). Downloads the SERVER invoice PDF. */
export function downloadGstInvoicePdf(order: Order, _lab?: Lab): void {
  void _lab;
  const meta = getStoredSessionMeta();
  const role = meta ? portalRoleOf(meta.role) : "lab";
  if (role === "outlab") return;
  const invoiceId = invoiceIdOf(order);
  downloadAuthed(`/${role}/invoices/${encodeURIComponent(invoiceId)}/pdf`, `${invoiceId}.pdf`).catch(notifyFileError);
}

/** @deprecated Use store.downloadReport(sampleId). Opens the server report via a single-use link. */
export function downloadSampleReport(
  sample: TestSample,
  _order?: Order,
  _outlab?: Outlab,
  _uploadedFile?: File
): void {
  void _order;
  void _outlab;
  void _uploadedFile;
  const meta = getStoredSessionMeta();
  const role = meta ? portalRoleOf(meta.role) : "lab";
  openReportLink(role, sample.sid).catch(notifyFileError);
}
