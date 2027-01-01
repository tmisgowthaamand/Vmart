"use client";

// FL-02: the lab's credit notes (issued by the server when a sample is
// rejected) with the server PDF.

import React, { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useVMart } from "@/lib/store";
import { formatDate, inr, toTs } from "@/lib/format";
import { CreditNoteDto } from "@/types/vmart";

const cardStyle: React.CSSProperties = {
  backgroundColor: "#FFFFFF",
  border: "1px solid #E5E7EC",
  borderRadius: 12,
  boxShadow: "0 1px 2px rgba(12,27,66,0.03)",
};

const btnStyle: React.CSSProperties = {
  height: 36,
  borderRadius: 8,
  border: "1px solid #D5DAE3",
  color: "#0C1B42",
  padding: "0 12px",
  fontSize: 12.5,
  fontWeight: 600,
};

export function CreditNotesSection() {
  const { listCreditNotes, downloadCreditNotePdf, orders } = useVMart();
  const [notes, setNotes] = useState<CreditNoteDto[] | null>(null);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState<string | null>(null);

  // Latest-ref pattern: the store function is not memoised.
  const listRef = useRef(listCreditNotes);
  useEffect(() => {
    listRef.current = listCreditNotes;
  });

  // Reload when the order list is re-synced (a rejection may have issued a note).
  useEffect(() => {
    let alive = true;
    listRef.current().then((r) => {
      if (!alive) return;
      if (r.ok) {
        setNotes(r.data || []);
        setError("");
      } else {
        setError(r.error || "Credit notes could not be loaded.");
      }
    });
    return () => {
      alive = false;
    };
  }, [orders]);

  const download = async (id: string) => {
    setDownloading(id);
    await downloadCreditNotePdf(id);
    setDownloading(null);
  };

  return (
    <div className="flex flex-col gap-2.5">
      <h2 style={{ fontSize: 19, fontWeight: 700, letterSpacing: "-0.015em", color: "#0C1B42" }}>Credit notes</h2>
      {notes === null && !error ? (
        <div style={{ ...cardStyle, padding: 24 }} className="flex items-center gap-2 text-sm text-[#5F6678]">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading credit notes…
        </div>
      ) : error && notes === null ? (
        <div style={{ ...cardStyle, padding: 24 }} className="text-sm text-[#B3202C]" role="alert">
          {error}
        </div>
      ) : !notes || notes.length === 0 ? (
        <div style={{ ...cardStyle, padding: 24, color: "#5F6678", fontSize: 14 }}>No credit notes yet.</div>
      ) : (
        <div style={cardStyle} className="divide-y divide-[#E5E7EC] px-4 sm:px-5">
          {notes.map((n) => {
            const ts = toTs(n.issuedAtUtc);
            return (
              <div key={n.id} className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <b className="block text-[14px] font-bold text-[#0C1B42]">{n.creditNoteNumber}</b>
                  <small className="block text-[12px] text-[#5F6678]">
                    {ts ? formatDate(ts) : ""} · Invoice {n.invoiceNumber} · Order {n.orderId}
                  </small>
                  <small className="block break-words text-[12px] text-[#5F6678]">
                    {n.appliedAs === "LabCredit" ? "Added to your credit balance" : "Reduces the amount due"}
                    {n.reason ? ` · ${n.reason}` : ""}
                  </small>
                </div>
                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  <b className="text-[15px] font-bold text-[#0C1B42] tabular-nums">{inr(n.total)}</b>
                  <button
                    type="button"
                    onClick={() => download(n.id)}
                    disabled={downloading === n.id}
                    style={btnStyle}
                    className="inline-flex items-center gap-1.5 bg-white hover:border-[#352999] disabled:opacity-60 cursor-pointer"
                  >
                    {downloading === n.id && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                    Credit note PDF
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
