"use client";

// Read-only audit log (FA-22): GET /admin/audit-logs with paging and simple filters.

import React, { useEffect, useState } from "react";
import { formatDateTime } from "@/lib/format";
import { useVMart } from "@/lib/store";
import { AuditLogEntry } from "@/types/vmart";
import { FormError, INPUT_CLS, OUTLINE_BTN_CLS } from "./adminUi";

const PAGE_SIZE = 50;

export function AuditLogSection() {
  const { listAuditLogs } = useVMart();
  const [page, setPage] = useState(1);
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [applied, setApplied] = useState({ action: "", entityType: "" });
  const [rows, setRows] = useState<AuditLogEntry[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // A request is in flight while the last finished key differs from the current one.
  const requestKey = `${page}|${applied.action}|${applied.entityType}|${reloadKey}`;
  const [doneKey, setDoneKey] = useState<string | null>(null);
  const busy = doneKey !== requestKey;
  const load = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const res = await listAuditLogs({
        page,
        pageSize: PAGE_SIZE,
        action: applied.action || undefined,
        entityType: applied.entityType || undefined,
      });
      if (!alive) return;
      if (res.ok && res.data) {
        setRows(res.data.items);
        setTotal(res.data.total);
        setError(null);
      } else {
        setRows([]);
        setTotal(0);
        setError(res.error || "The audit log could not be loaded.");
      }
      setDoneKey(requestKey);
    })();
    return () => {
      alive = false;
    };
    // listAuditLogs is recreated on every store render; requestKey covers page, filters and reloads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[#E5E7EC] bg-white p-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setApplied({ action: action.trim(), entityType: entityType.trim() });
        }}
        className="flex flex-wrap items-end gap-2"
      >
        <label className="grid gap-1 text-[13px] font-semibold text-[#0C1B42]">
          Action
          <input value={action} onChange={(e) => setAction(e.target.value)} placeholder="e.g. UPDATE_LAB" className={INPUT_CLS} />
        </label>
        <label className="grid gap-1 text-[13px] font-semibold text-[#0C1B42]">
          Record type
          <input value={entityType} onChange={(e) => setEntityType(e.target.value)} placeholder="e.g. Lab" className={INPUT_CLS} />
        </label>
        <button type="submit" disabled={busy} className={OUTLINE_BTN_CLS}>
          Apply
        </button>
        <button type="button" disabled={busy} onClick={load} className={OUTLINE_BTN_CLS}>
          Reload
        </button>
      </form>
      <FormError msg={error} />
      <div className="overflow-x-auto">
        <table style={{ width: "100%", minWidth: 860, borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ backgroundColor: "#1E3A6D", color: "#FFFFFF" }}>
              {["When", "User", "Action", "Record", "Details", "IP"].map((h) => (
                <th key={h} style={{ padding: "11px 12px", fontSize: 13, fontWeight: 600, textAlign: "left" }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows === null ? (
              <tr>
                <td colSpan={6} style={{ padding: "28px 16px", textAlign: "center", color: "#5F6678" }}>
                  Loading…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ padding: "28px 16px", textAlign: "center", color: "#5F6678" }}>
                  No audit entries found.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} style={{ borderBottom: "1px solid #E5E7EC" }} className="align-top text-[13px] text-[#0C1B42]">
                  <td style={{ padding: "10px 12px" }} className="whitespace-nowrap tabular-nums">
                    {formatDateTime(new Date(r.createdAtUtc).getTime())}
                  </td>
                  <td style={{ padding: "10px 12px" }}>
                    {r.userId || "—"}
                    <small className="block text-[#5F6678]">{r.userRole}</small>
                  </td>
                  <td style={{ padding: "10px 12px" }} className="font-mono text-[12px]">
                    {r.action}
                  </td>
                  <td style={{ padding: "10px 12px" }}>
                    {r.entityType} <span className="font-mono text-[12px]">{r.entityId}</span>
                  </td>
                  <td style={{ padding: "10px 12px" }} className="max-w-[320px] break-words text-[#4F5870]">
                    {r.details || ""}
                  </td>
                  <td style={{ padding: "10px 12px" }} className="font-mono text-[12px] text-[#5F6678]">
                    {r.ipAddress || ""}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between gap-2 text-[13px] text-[#5F6678]">
        <span className="tabular-nums">
          Page {page} of {pages} · {total} entries
        </span>
        <div className="flex gap-2">
          <button type="button" disabled={busy || page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className={OUTLINE_BTN_CLS}>
            Previous
          </button>
          <button type="button" disabled={busy || page >= pages} onClick={() => setPage((p) => p + 1)} className={OUTLINE_BTN_CLS}>
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
