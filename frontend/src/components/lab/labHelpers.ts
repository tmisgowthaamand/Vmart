// Lab portal helpers: patient form rules, payment state of an order, tax label split.
// Amounts shown for placed orders always come from the server (totals, amountDue).

import { Order, OrderTotals, PaymentDto, PaymentStatus, StoreResult } from "@/types/vmart";
import { getPaymentStatus, getPaymentStatusLabel, r2 } from "@/lib/format";

/** Same limits as the API (PatientInfoInput, PO number). */
export const LAB_LIMITS = { name: 200, ref: 100, doctor: 200, phone: 20, po: 50 } as const;

export const GATEWAY_UNAVAILABLE_MSG =
  "Online payment is not available yet. Use credit or contact AVMLabs.";

/** 503 = payment gateway not configured: show the fixed message, never mark anything paid. */
export function paymentErrorText(res: Pick<StoreResult<unknown>, "status" | "error">, fallback: string): string {
  if (res.status === 503) return GATEWAY_UNAVAILABLE_MSG;
  return res.error || fallback;
}

/**
 * Indian mobile like the API: spaces, dashes, dots and brackets removed, then a
 * leading +91, 91 (12 digits) or 0 (11 digits) stripped. Returns the 10-digit
 * number, or null when it is not 6-9 followed by 9 digits.
 */
export function normalizeIndianMobile(value: string): string | null {
  let s = value.trim().replace(/[\s\-.()]/g, "");
  if (!s) return null;
  if (s.startsWith("+91")) s = s.slice(3);
  else if (s.length === 12 && s.startsWith("91")) s = s.slice(2);
  else if (s.length === 11 && s.startsWith("0")) s = s.slice(1);
  return /^[6-9]\d{9}$/.test(s) ? s : null;
}

export interface PatientForm {
  n: string;
  age: string;
  sex: string;
  ph: string;
  ref: string;
  dr: string;
  ok: boolean;
}

export type PatientErrors = Partial<Record<keyof PatientForm, string>>;

export function validatePatient(p: PatientForm): PatientErrors {
  const errors: PatientErrors = {};
  const name = p.n.trim();
  if (!name) errors.n = "Enter the patient name.";
  else if (name.length > LAB_LIMITS.name) errors.n = `Use ${LAB_LIMITS.name} characters or fewer.`;

  const ageText = p.age.trim();
  const age = Number(ageText);
  if (!ageText) errors.age = "Enter the age in years.";
  else if (!/^\d{1,3}$/.test(ageText) || !Number.isInteger(age) || age < 0 || age > 120)
    errors.age = "Age must be a whole number from 0 to 120.";

  if (!["Female", "Male", "Other"].includes(p.sex)) errors.sex = "Choose Female, Male or Other.";

  if (p.ph.trim()) {
    if (p.ph.trim().length > LAB_LIMITS.phone || !normalizeIndianMobile(p.ph))
      errors.ph = "Enter a 10-digit Indian mobile number (starting 6-9; +91 or 0 allowed).";
  }

  const ref = p.ref.trim();
  if (!ref) errors.ref = "Enter your sample reference.";
  else if (ref.length > LAB_LIMITS.ref) errors.ref = `Use ${LAB_LIMITS.ref} characters or fewer.`;

  if (p.dr.trim().length > LAB_LIMITS.doctor) errors.dr = `Use ${LAB_LIMITS.doctor} characters or fewer.`;
  if (!p.ok) errors.ok = "The patient's consent is required.";
  return errors;
}

/** Re-labels a preview total as CGST+SGST or IGST (same rounding as the API). */
export function splitTax(t: OrderTotals, isIntraState: boolean): OrderTotals {
  const cgst = isIntraState ? r2(t.tax / 2) : 0;
  const sgst = isIntraState ? r2(t.tax - cgst) : 0;
  return { ...t, cgst, sgst, igst: isIntraState ? 0 : t.tax, isIntraState };
}

/** Open online payments (status Created) by order id. */
export function openPaymentsByOrder(payments: PaymentDto[]): Map<string, PaymentDto> {
  const map = new Map<string, PaymentDto>();
  for (const p of payments) {
    if (p.status !== "Created") continue;
    for (const id of p.orderIds || []) map.set(id, p);
  }
  return map;
}

export interface OrderPayInfo {
  status: PaymentStatus;
  label: string;
  cancelled: boolean;
  /** Server amount due (invoice total minus credit notes; 0 when paid or cancelled). */
  amountDue: number;
  /** An online payment was started and is still open. */
  inProgress: boolean;
  openPayment?: PaymentDto;
  /** Can be sent to POST /payments/initiate now. */
  payable: boolean;
}

export function orderPayInfo(o: Order, total: number, open: Map<string, PaymentDto>): OrderPayInfo {
  const status = getPaymentStatus(o);
  const cancelled = status === "Cancelled" || !!o.cancelledAt;
  const amountDue = o.amountDue ?? (o.paid || cancelled ? 0 : total);
  const openPayment = open.get(o.id);
  const inProgress = !!openPayment && !o.paid && !cancelled;
  const payable =
    !o.paid && !cancelled && status !== "Expired" && status !== "Paid" && amountDue > 0 && !inProgress;
  const label = inProgress ? "Payment in progress" : getPaymentStatusLabel(o);
  return { status: inProgress ? "Pending" : status, label, cancelled, amountDue, inProgress, openPayment, payable };
}
