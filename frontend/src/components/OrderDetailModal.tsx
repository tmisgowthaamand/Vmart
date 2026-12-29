"use client";

import React from "react";
import { ORDER_STATUSES, SAMPLE_STATUSES } from "@/lib/constants";
import {
  downloadGstInvoicePdf,
  downloadSampleReport,
  formatDate,
  inr,
} from "@/lib/format";
import { useVMart } from "@/lib/store";
import { Order } from "@/types/vmart";
import { MaterialThumb, Modal, StatusStepper } from "./SharedUI";

export function OrderDetailModal({
  order,
  onClose,
  onPayNow,
}: {
  order: Order | null;
  onClose: () => void;
  onPayNow?: (orderId: string) => void;
}) {
  const { user, mats, getLab, getOutlab, getOrderTotals, pics, reportFiles } =
    useVMart();

  if (!order) return null;

  const buyerLab = getLab(order.lab);
  const totals = getOrderTotals(order);
  const isClient = user?.role === "client";

  return (
    <Modal
      open={!!order}
      onClose={onClose}
      title={`${order.k === "m" ? "Material order" : "Test/service order"} ${order.id}`}
    >
      <p className="mb-3 text-sm text-[var(--soft)]">
        {formatDate(order.on)} · {buyerLab?.n}, {buyerLab?.city}
        {order.k === "m" && order.po ? ` · PO ${order.po}` : ""}
      </p>

      {order.k === "m" ? (
        <div>
          <StatusStepper steps={ORDER_STATUSES} currentStep={order.s} />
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
          <div className="mb-3 rounded-lg bg-[var(--tint)] p-3 text-sm">
            <b>{order.pat.n}</b>, {order.pat.age}, {order.pat.sex}
            <br />
            <span className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-[var(--soft)]">
              <span className="whitespace-nowrap">Ref {order.pat.ref}</span>
              {order.pat.ph && (
                <span className="whitespace-nowrap tabular-nums">· Mobile {order.pat.ph}</span>
              )}
              {order.pat.dr && (
                <span className="whitespace-nowrap">· Referred by {order.pat.dr}</span>
              )}
            </span>
          </div>

          <div className="divide-y divide-[var(--line)]">
            {order.sm.map((s) => {
              const ol = getOutlab(s.ol);
              return (
                <div key={s.sid} className="py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <b className="min-w-0 flex-1 break-words text-sm">{s.n}</b>
                    <b className="shrink-0 text-sm tabular-nums">
                      {inr(s.p)} <small className="font-normal text-[var(--soft)]">+ {s.g}% GST</small>
                    </b>
                  </div>
                  <small className="block text-xs text-[var(--soft)]">
                    {s.sid} · {ol?.n}, {ol?.city} · {s.sm}
                  </small>
                  {s.s < 0 ? (
                    <p className="mt-1.5 text-sm">
                      <span className="mr-2 inline-block rounded bg-[var(--tint)] px-2 py-0.5 text-xs font-semibold text-[var(--bad)]">
                        Rejected
                      </span>
                      {s.why}. Not charged.
                    </p>
                  ) : (
                    <StatusStepper steps={SAMPLE_STATUSES} currentStep={s.s} />
                  )}
                  {s.s === 4 && (
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      {s.res && <span className="text-sm">Result: {s.res}</span>}
                      <button
                        type="button"
                        onClick={() =>
                          downloadSampleReport(s, order, ol, reportFiles[s.sid])
                        }
                        className="min-h-[38px] rounded-lg border border-[var(--main)] px-3.5 py-2 text-xs font-semibold text-[var(--main)] hover:bg-[var(--tint)] cursor-pointer"
                      >
                        Download report
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Totals & GST Breakdown */}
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
        <div className="pt-1">
          <span
            className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${
              order.paid
                ? "bg-[var(--tint)] text-[var(--ink)]"
                : "bg-[var(--tint)] text-[var(--bad)]"
            }`}
          >
            {order.paid ? `Paid${order.how ? " via " + order.how : ""}` : "Payment due"}
          </span>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
        {isClient && !order.paid && onPayNow && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onPayNow(order.id);
            }}
            className="min-h-[42px] w-full rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer sm:w-auto"
          >
            Pay now
          </button>
        )}
        {buyerLab && (
          <button
            type="button"
            onClick={() => downloadGstInvoicePdf(order, buyerLab)}
            className="min-h-[42px] w-full rounded-lg border border-[var(--main)] px-4 py-2 text-sm font-semibold text-[var(--main)] hover:bg-[var(--tint)] cursor-pointer sm:w-auto"
          >
            Invoice (PDF)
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
