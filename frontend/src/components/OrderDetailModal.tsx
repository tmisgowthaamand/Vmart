"use client";

import React, { useState } from "react";
import { ORDER_STATUSES, SAMPLE_STATUSES } from "@/lib/constants";
import { formatDate, formatDateTime, getPaymentStatus, getPaymentStatusLabel, inr, invoiceIdOf } from "@/lib/format";
import { useVMart } from "@/lib/store";
import { Order } from "@/types/vmart";
import { MaterialThumb, Modal, PaymentStatusBadge, StatusStepper } from "./SharedUI";

export function OrderDetailModal({
  order,
  onClose,
  onPayNow,
}: {
  order: Order | null;
  onClose: () => void;
  onPayNow?: (orderId: string) => void;
}) {
  const { user, mats, getLab, getOutlab, getOrderTotals, pics, downloadReport, downloadInvoicePdf } = useVMart();
  const [busy, setBusy] = useState<string | null>(null);

  if (!order) return null;

  const buyerLab = getLab(order.lab);
  const buyerText = buyerLab ? `${buyerLab.n}, ${buyerLab.city}` : order.labName || "";
  const totals = getOrderTotals(order);
  const serverTotals = !!order.totals;
  const isClient = user?.role === "client";
  const canSeeInvoice = user?.role === "admin" || user?.role === "client";
  const payStatus = getPaymentStatus(order);
  const cancelled = payStatus === "Cancelled" || !!order.cancelledAt;
  const canPay = isClient && !!onPayNow && !cancelled && (payStatus === "Pending" || payStatus === "Due") && (order.amountDue ?? 1) > 0;
  const hasPatient = order.k === "t" && !!order.pat.n;

  const withBusy = async (key: string, fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      open={!!order}
      onClose={onClose}
      title={`${order.k === "m" ? "Material order" : "Test/service order"} ${order.id}`}
    >
      <p className="mb-3 text-sm text-[var(--soft)]">
        {formatDate(order.on)}
        {buyerText ? ` · ${buyerText}` : ""}
        {order.k === "m" && order.po ? ` · PO ${order.po}` : ""}
        {order.invoiceNumber ? ` · Invoice ${order.invoiceNumber}` : ""}
      </p>

      {cancelled && (
        <p className="mb-3 rounded-lg bg-[var(--tint)] px-3 py-2 text-sm font-semibold text-[var(--bad)]">
          Cancelled
          {order.k === "m" && order.cancelReason === "CancelledByAdmin"
            ? " by AVMLabs"
            : order.k === "m" && order.cancelReason === "CancelledByLab"
            ? " by the lab"
            : order.k === "m" && order.cancelReason === "PaymentExpired"
            ? " (payment time ran out)"
            : ""}
          {order.cancelledAt ? ` on ${formatDateTime(order.cancelledAt)}` : ""}. The invoice number is kept and marked cancelled.
          {order.k === "m" && order.cancelNote && (
            <span className="mt-1 block font-normal text-[var(--ink)]">Reason: {order.cancelNote}</span>
          )}
        </p>
      )}

      {order.k === "m" ? (
        <div>
          {!cancelled && <StatusStepper steps={ORDER_STATUSES} currentStep={order.s} />}
          <div className="divide-y divide-[var(--line)]">
            {order.it.map((item) => {
              const mat = mats.find((m) => m.id === item.id);
              return (
                <div key={item.id} className="flex items-center gap-3 py-3">
                  <MaterialThumb
                    materialId={item.id}
                    categoryId={mat?.c || "blood"}
                    photos={pics[item.id]}
                    label={item.n}
                  />
                  <div className="min-w-0 flex-1">
                    <b className="block break-words text-sm">{item.n}</b>
                    <small className="text-xs text-[var(--soft)] tabular-nums">
                      {item.id} · {item.q} × {inr(item.p)} + {item.g}% GST
                    </small>
                  </div>
                  <b className="shrink-0 tabular-nums">{inr(item.p * item.q)}</b>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div>
          {hasPatient && (
            <div className="mb-3 rounded-lg bg-[var(--tint)] p-3 text-sm">
              <b>{order.pat.n}</b>, {order.pat.age}, {order.pat.sex}
              <br />
              <span className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-[var(--soft)]">
                <span className="whitespace-nowrap">Ref {order.pat.ref}</span>
                {order.pat.ph && <span className="whitespace-nowrap tabular-nums">· Mobile {order.pat.ph}</span>}
                {order.pat.dr && <span className="whitespace-nowrap">· Referred by {order.pat.dr}</span>}
              </span>
            </div>
          )}

          <div className="divide-y divide-[var(--line)]">
            {order.sm.map((s) => {
              const ol = getOutlab(s.ol);
              const olText = ol ? `${ol.n}, ${ol.city}` : s.olName || "";
              const showPrice = user?.role !== "outlab";
              const hasFile = s.hasReport ?? !!s.file;
              return (
                <div key={s.sid} className="py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <b className="min-w-0 flex-1 break-words text-sm">{s.n}</b>
                    {showPrice && (
                      <b className="shrink-0 text-sm tabular-nums">
                        {inr(s.p)} <small className="font-normal text-[var(--soft)]">+ {s.g}% GST</small>
                      </b>
                    )}
                  </div>
                  <small className="block text-xs text-[var(--soft)]">
                    {s.sid}
                    {olText ? ` · ${olText}` : ""} · {s.sm}
                  </small>
                  {s.s < 0 ? (
                    <p className="mt-1.5 text-sm">
                      <span className="mr-2 inline-block rounded bg-[var(--tint)] px-2 py-0.5 text-xs font-semibold text-[var(--bad)]">
                        Rejected
                      </span>
                      {s.why}. A credit note reverses this test.
                    </p>
                  ) : (
                    !cancelled && <StatusStepper steps={SAMPLE_STATUSES} currentStep={s.s} />
                  )}
                  {s.s === 4 && (
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      {s.res && <span className="text-sm">Result: {s.res}</span>}
                      {hasFile && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void withBusy(`r-${s.sid}`, () => downloadReport(s.sid))}
                          className="min-h-[38px] rounded-lg border border-[var(--main)] px-3.5 py-2 text-xs font-semibold text-[var(--main)] hover:bg-[var(--tint)] disabled:opacity-60 cursor-pointer"
                        >
                          {busy === `r-${s.sid}` ? "Preparing..." : "Download report"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Totals & GST breakdown (server values) */}
      {user?.role !== "outlab" && (
        <div className="mt-4 space-y-1 border-t border-[var(--line)] pt-3 text-sm">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span>{inr(totals.subtotal)}</span>
          </div>
          {totals.isIntraState ? (
            <>
              <div className="flex justify-between text-[var(--soft)]">
                <span>CGST</span>
                <span>{inr(totals.cgst)}</span>
              </div>
              <div className="flex justify-between text-[var(--soft)]">
                <span>SGST</span>
                <span>{inr(totals.sgst)}</span>
              </div>
            </>
          ) : (
            <div className="flex justify-between text-[var(--soft)]">
              <span>IGST</span>
              <span>{inr(totals.igst)}</span>
            </div>
          )}
          <div className="flex justify-between pt-1 text-lg font-extrabold">
            <span>Total</span>
            <span>{inr(totals.total)}</span>
          </div>
          {(order.creditNoted ?? 0) > 0 && (
            <div className="flex justify-between text-[var(--soft)]">
              <span>Credit notes</span>
              <span>− {inr(order.creditNoted ?? 0)}</span>
            </div>
          )}
          {serverTotals && payStatus !== "Paid" && !cancelled && (
            <div className="flex justify-between font-semibold">
              <span>Amount due</span>
              <span>{inr(order.amountDue ?? 0)}</span>
            </div>
          )}
          {!serverTotals && (
            <p className="text-xs text-[var(--soft)]">Estimate from the order lines. The invoice PDF has the final GST figures.</p>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <PaymentStatusBadge status={payStatus} label={getPaymentStatusLabel(order)} />
            {order.paymentMode && (
              <span className="text-xs text-[var(--soft)]">{order.paymentMode === "credit" ? "Credit order" : "Pay now order"}</span>
            )}
            {payStatus === "Pending" && order.paymentExpiresAt && (
              <span className="text-xs text-[var(--soft)]">Pay by {formatDateTime(order.paymentExpiresAt)} or the order is cancelled.</span>
            )}
          </div>
        </div>
      )}

      <div className="mt-5 grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
        {canPay && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onPayNow?.(order.id);
            }}
            className="min-h-[42px] w-full rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer sm:w-auto"
          >
            Pay now
          </button>
        )}
        {canSeeInvoice && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void withBusy("inv", () => downloadInvoicePdf(invoiceIdOf(order)))}
            className="min-h-[42px] w-full rounded-lg border border-[var(--main)] px-4 py-2 text-sm font-semibold text-[var(--main)] hover:bg-[var(--tint)] disabled:opacity-60 cursor-pointer sm:w-auto"
          >
            {busy === "inv" ? "Preparing..." : `Invoice (PDF)${order.invoiceNumber ? ` ${order.invoiceNumber}` : ""}`}
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="min-h-[42px] w-full rounded-lg border border-[var(--line)] px-4 py-2 text-sm font-semibold cursor-pointer sm:w-auto"
        >
          Close
        </button>
      </div>
    </Modal>
  );
}
