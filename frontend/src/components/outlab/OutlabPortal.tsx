"use client";

import React, { useState } from "react";
import {
  REJECTION_REASONS,
  SAMPLE_STATUSES,
} from "@/lib/constants";
import {
  buildCsvBlob,
  downloadBlob,
  downloadSampleReport,
  formatDate,
  formatIsoDate,
  getSampleStatusLabel,
  inr,
  matchesQuery,
  parseCsv,
} from "@/lib/format";
import { useVMart } from "@/lib/store";
import { LabTest, TestOrder, TestSample } from "@/types/vmart";
import { KpiRow, Modal } from "../SharedUI";

export function OutlabPortal() {
  const {
    user,
    activeTab,
    tests,
    orders,
    reportFiles,
    getLab,
    getOutlab,
    saveTest,
    toggleTest,
    importTestsCsv,
    updateSampleStatus,
    uploadSampleReport,
    showToast,
  } = useVMart();

  const currentOutlab = user ? getOutlab(user.id) : undefined;

  // Filters
  const [sq, setSq] = useState("");
  const [ss, setSs] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [mtQ, setMtQ] = useState("");

  // Modals
  const [rejSample, setRejSample] = useState<TestSample | null>(null);
  const [rejReason, setRejReason] = useState(REJECTION_REASONS[0]);

  const [repModal, setRepModal] = useState<TestSample | null>(null);
  const [repSummary, setRepSummary] = useState("");
  const [repFile, setRepFile] = useState<File | undefined>(undefined);
  const [repErr, setRepErr] = useState("");

  const [testModal, setTestModal] = useState<{ open: boolean; item?: LabTest }>({
    open: false,
  });
  const [testForm, setTestForm] = useState({
    n: "",
    d: "",
    sm: "",
    days: "3",
    c: "",
  });

  const [csvOpen, setCsvOpen] = useState(false);

  if (!currentOutlab) return null;

  const allMySamples = orders.flatMap((o) =>
    o.k === "t"
      ? o.sm
          .filter((x) => x.ol === currentOutlab.id)
          .map((x) => ({ order: o, sample: x }))
      : []
  );

  const filteredSamples = allMySamples.filter(({ order, sample }) => {
    const iso = formatIsoDate(order.on);
    return (
      matchesQuery(
        order.pat.n + sample.sid + sample.n + order.pat.ref,
        sq
      ) &&
      (!ss || String(sample.s) === ss) &&
      (!fromDate || iso >= fromDate) &&
      (!toDate || iso <= toDate)
    );
  });

  const handleDownloadOrderList = () => {
    if (!filteredSamples.length) {
      showToast("No samples to download");
      return;
    }
    const rows = [
      [
        "Sample ID",
        "Order",
        "Order date",
        "Patient name",
        "Age",
        "Sex",
        "Mobile",
        "Sample reference",
        "Referring doctor",
        "Test",
        "Sample and storage",
        "Sent by",
        "Status",
      ],
      ...filteredSamples.map(({ order, sample }) => {
        const l = getLab(order.lab);
        return [
          sample.sid,
          order.id,
          formatIsoDate(order.on),
          order.pat.n,
          order.pat.age,
          order.pat.sex,
          order.pat.ph,
          order.pat.ref,
          order.pat.dr,
          sample.n,
          sample.sm,
          l ? `${l.n}, ${l.city}` : order.lab,
          getSampleStatusLabel(sample),
        ];
      }),
    ];
    downloadBlob(
      `vmart-order-list-${formatIsoDate(Date.now())}.csv`,
      buildCsvBlob(rows)
    );
    showToast("Order list CSV downloaded");
  };

  const openTestForm = (t?: LabTest) => {
    setTestForm(
      t
        ? {
            n: t.n,
            d: t.d,
            sm: t.sm,
            days: String(t.days),
            c: String(t.c),
          }
        : { n: "", d: "", sm: "", days: "3", c: "" }
    );
    setTestModal({ open: true, item: t });
  };

  return (
    <section
      key={activeTab}
      className="vmart-fade-up mx-auto max-w-[1320px] px-3 py-5 pb-[max(28px,env(safe-area-inset-bottom))] sm:px-6 lg:px-8"
    >
      {/* SAMPLES QUEUE */}
      {activeTab === "samples" && (
        <div>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <h1 className="font-[var(--font-display)] text-[24px] font-bold uppercase tracking-[-0.03em] text-[var(--ink)] sm:text-[30px]">
              Test/service <span className="vmart-highlight">orders</span>
            </h1>
            <button
              type="button"
              onClick={handleDownloadOrderList}
              className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
            >
              Download order list
            </button>
          </div>

          <KpiRow
            items={[
              {
                value: allMySamples.filter((z) => z.sample.s === 0).length,
                label: "New",
              },
              {
                value: allMySamples.filter(
                  (z) => z.sample.s > 0 && z.sample.s < 4
                ).length,
                label: "In progress",
              },
              {
                value: allMySamples.filter((z) => z.sample.s === 4).length,
                label: "Reports uploaded",
              },
              {
                value: inr(
                  allMySamples
                    .filter((z) => z.sample.s === 4)
                    .reduce((a, z) => a + z.sample.c, 0)
                ),
                label: "Your earnings",
              },
            ]}
          />

          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="grid gap-1 text-sm font-semibold">
              Search
              <input
                type="search"
                value={sq}
                onChange={(e) => setSq(e.target.value)}
                placeholder="Patient, sample or test"
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
              />
            </label>
            <label className="grid gap-1 text-sm font-semibold">
              Status
              <select
                value={ss}
                onChange={(e) => setSs(e.target.value)}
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
            <label className="grid gap-1 text-sm font-semibold">
              Ordered from
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
              />
            </label>
            <label className="grid gap-1 text-sm font-semibold">
              Ordered to
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
              />
            </label>
          </div>

          {filteredSamples.length === 0 ? (
            <p className="text-sm text-[var(--soft)]">No samples match.</p>
          ) : (
            <div className="vmart-table-wrap">
              <table className="vmart-table">
                <thead>
                  <tr className="border-b border-[var(--line)] text-left text-[var(--soft)]">
                    <th className="py-2.5 pr-3">Sample</th>
                    <th className="py-2.5 pr-3">Patient</th>
                    <th className="py-2.5 pr-3">Test</th>
                    <th className="py-2.5 pr-3">Sent by</th>
                    <th className="py-2.5 pr-3">Status</th>
                    <th className="py-2.5">Report</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSamples.map(({ order, sample }) => {
                    const lab = getLab(order.lab);
                    return (
                      <tr
                        key={sample.sid}
                        className="border-b border-[var(--line)]"
                      >
                        <td data-label="Sample" className="py-2.5 pr-3 whitespace-nowrap">
                          <b className="block">{sample.sid}</b>
                          <small className="block text-[var(--soft)]">
                            {formatDate(order.on)}
                          </small>
                        </td>
                        <td data-label="Patient" className="py-2.5 pr-3">
                          <b className="block whitespace-nowrap text-[var(--ink)]">{order.pat.n}</b>
                          <small className="block whitespace-nowrap text-[var(--soft)]">
                            {order.pat.age}, {order.pat.sex}
                          </small>
                          {order.pat.ph && (
                            <small className="block whitespace-nowrap tabular-nums text-[var(--soft)]">
                              {order.pat.ph}
                            </small>
                          )}
                          <small className="block whitespace-nowrap text-[var(--soft)]">
                            Ref {order.pat.ref}
                          </small>
                        </td>
                        <td data-label="Test" className="py-2.5 pr-3">
                          {sample.n}
                          <br />
                          <small className="text-[var(--soft)]">
                            {sample.sm}
                          </small>
                        </td>
                        <td data-label="Sent by" className="py-2.5 pr-3">
                          {lab ? `${lab.n}, ${lab.city}` : order.lab}
                        </td>
                        <td data-label="Status" className="py-2.5 pr-3">
                          {sample.s < 0 ? (
                            <div>
                              <span className="rounded bg-[var(--tint)] px-2 py-0.5 text-xs font-semibold text-[var(--bad)]">
                                Rejected
                              </span>
                              <div className="mt-0.5 text-xs text-[var(--soft)]">
                                {sample.why}
                              </div>
                            </div>
                          ) : sample.s === 4 ? (
                            <span className="rounded bg-[var(--sun)] px-2 py-0.5 text-xs font-bold text-[var(--onsun)]">
                              Report ready
                            </span>
                          ) : (
                            <select
                              value={String(sample.s)}
                              onChange={(e) => {
                                if (e.target.value === "-1") {
                                  setRejSample(sample);
                                  setRejReason(REJECTION_REASONS[0]);
                                } else {
                                  updateSampleStatus(
                                    sample.sid,
                                    Number(e.target.value)
                                  );
                                }
                              }}
                              aria-label={`Status of ${sample.sid}`}
                              className="min-h-[38px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 text-sm"
                            >
                              {SAMPLE_STATUSES.slice(0, 4).map((st, idx) => (
                                <option key={st} value={String(idx)}>
                                  {st}
                                </option>
                              ))}
                              <option value="-1">Reject sample</option>
                            </select>
                          )}
                        </td>
                        <td data-label="Report" className="py-2.5">
                          {sample.s < 0 ? null : sample.s === 4 ? (
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  downloadSampleReport(
                                    sample,
                                    order as TestOrder,
                                    currentOutlab,
                                    reportFiles[sample.sid]
                                  )
                                }
                                className="rounded-lg border border-[var(--main)] px-3 py-1.5 font-semibold text-[var(--main)] cursor-pointer"
                              >
                                View
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRepModal(sample);
                                  setRepSummary(sample.res);
                                  setRepFile(undefined);
                                  setRepErr("");
                                }}
                                className="rounded-lg border border-[var(--line)] px-3 py-1.5 font-semibold cursor-pointer"
                              >
                                Replace
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setRepModal(sample);
                                setRepSummary(sample.res);
                                setRepFile(undefined);
                                setRepErr("");
                              }}
                              className={`rounded-lg px-3 py-1.5 font-semibold cursor-pointer ${
                                sample.s === 3
                                  ? "bg-[var(--sun)] font-bold text-[var(--onsun)]"
                                  : "border border-[var(--main)] text-[var(--main)]"
                              }`}
                            >
                              Upload report
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* MY TESTS / SERVICES */}
      {activeTab === "my-tests" && (
        <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h1 className="font-[var(--font-display)] text-[24px] font-bold uppercase tracking-[-0.03em] text-[var(--ink)] sm:text-[30px]">
              My tests/<span className="vmart-highlight">services</span>
            </h1>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadBlob(
                    "tests-template.csv",
                    buildCsvBlob([
                      [
                        "Test name",
                        "Department",
                        "Sample and storage",
                        "Report in days",
                        "Outlab rate",
                      ],
                      [
                        "Sample test",
                        "Molecular",
                        "EDTA blood 2-8 C",
                        3,
                        1000,
                      ],
                    ])
                  )
                }
                className="min-h-[42px] rounded-lg border border-[var(--main)] px-3.5 py-2 text-sm font-semibold text-[var(--main)] cursor-pointer"
              >
                CSV template
              </button>
              <button
                type="button"
                onClick={() => setCsvOpen(true)}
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

          {(() => {
            const outlabTests = tests.filter((t) => t.ol === currentOutlab.id);
            return (
              <KpiRow
                items={[
                  { label: "Total tests", value: outlabTests.length },
                  {
                    label: "Approved & live",
                    value: outlabTests.filter((t) => t.on && t.p !== null).length,
                  },
                  {
                    label: "Waiting price",
                    value: outlabTests.filter((t) => t.p === null).length,
                  },
                  {
                    label: "Hidden",
                    value: outlabTests.filter((t) => !t.on).length,
                  },
                ]}
              />
            );
          })()}

          <div className="mb-4 max-w-[360px]">
            <label className="grid gap-1 text-sm font-semibold">
              Search
              <input
                type="search"
                value={mtQ}
                onChange={(e) => setMtQ(e.target.value)}
                placeholder="Test or department"
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
              />
            </label>
          </div>

          <div className="vmart-table-wrap">
            <table className="vmart-table">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-[var(--soft)]">
                  <th className="py-2.5 pr-3">Test</th>
                  <th className="py-2.5 pr-3">Department</th>
                  <th className="py-2.5 pr-3">Sample</th>
                  <th className="py-2.5 pr-3">Report in</th>
                  <th className="py-2.5 pr-3">Your rate</th>
                  <th className="py-2.5 pr-3">GST</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5">Action</th>
                </tr>
              </thead>
              <tbody>
                {tests
                  .filter(
                    (t) =>
                      t.ol === currentOutlab.id &&
                      matchesQuery(t.n + t.d, mtQ)
                  )
                  .map((t) => (
                    <tr key={t.id} className="border-b border-[var(--line)]">
                      <td data-label="Test" className="py-2.5 pr-3 font-bold">{t.n}</td>
                      <td data-label="Department" className="py-2.5 pr-3">{t.d}</td>
                      <td data-label="Sample" className="py-2.5 pr-3">{t.sm}</td>
                      <td data-label="Report in" className="py-2.5 pr-3">
                        {t.days} {t.days === 1 ? "day" : "days"}
                      </td>
                      <td data-label="Your rate" className="py-2.5 pr-3">{inr(t.c)}</td>
                      <td data-label="GST" className="py-2.5 pr-3">{t.g}%</td>
                      <td data-label="Status" className="py-2.5 pr-3">
                        {t.p == null ? (
                          <span className="rounded bg-[var(--sun)] px-2 py-0.5 text-xs font-bold text-[var(--onsun)]">
                            Waiting for AVMLabs
                          </span>
                        ) : (
                          <span
                            className={`rounded bg-[var(--tint)] px-2 py-0.5 text-xs font-semibold ${
                              t.on ? "" : "text-[var(--bad)]"
                            }`}
                          >
                            {t.on ? "Live" : "Hidden"}
                          </span>
                        )}
                      </td>
                      <td data-label="Action" className="py-2.5">
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => openTestForm(t)}
                            className="rounded-lg border border-[var(--main)] px-3 py-1.5 font-semibold text-[var(--main)] cursor-pointer"
                          >
                            Edit
                          </button>
                          {t.p != null && (
                            <button
                              type="button"
                              onClick={() => toggleTest(t.id)}
                              className="rounded-lg border border-[var(--line)] px-3 py-1.5 font-semibold cursor-pointer"
                            >
                              {t.on ? "Hide" : "Show"}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* REJECT SAMPLE MODAL */}
      <Modal
        open={!!rejSample}
        onClose={() => setRejSample(null)}
        title={rejSample ? `Reject sample ${rejSample.sid}` : ""}
      >
        {rejSample && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              updateSampleStatus(rejSample.sid, -1, rejReason);
              setRejSample(null);
            }}
            className="grid gap-3"
          >
            <label className="grid gap-1 text-sm font-semibold">
              Reason
              <select
                value={rejReason}
                onChange={(e) => setRejReason(e.target.value)}
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
              >
                {REJECTION_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex gap-2">
              <button
                type="submit"
                className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
              >
                Confirm reject
              </button>
              <button
                type="button"
                onClick={() => setRejSample(null)}
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-4 py-2 text-sm font-semibold cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* UPLOAD REPORT MODAL */}
      <Modal
        open={!!repModal}
        onClose={() => setRepModal(null)}
        title={repModal ? `Report for ${repModal.sid}` : ""}
      >
        {repModal && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!repFile && !repSummary.trim()) {
                setRepErr("Add a result summary or a report file.");
                return;
              }
              if (repFile && !/\.(pdf|jpe?g|png)$/i.test(repFile.name)) {
                setRepErr("Use a PDF, JPG or PNG file.");
                return;
              }
              if (repFile && repFile.size > 10_000_000) {
                setRepErr("The file is over 10 MB.");
                return;
              }
              uploadSampleReport(repModal.sid, repSummary, repFile);
              setRepModal(null);
            }}
            className="grid gap-3"
          >
            <label className="grid gap-1 text-sm font-semibold">
              Result summary
              <textarea
                rows={3}
                value={repSummary}
                onChange={(e) => setRepSummary(e.target.value)}
                className="rounded-lg border border-[var(--line)] p-3 font-normal"
              />
            </label>
            <label className="grid gap-1 text-sm font-semibold">
              Report file (PDF, JPG or PNG, max 10 MB)
              <input
                type="file"
                accept=".pdf,.jpg,.jpeg,.png"
                onChange={(e) => setRepFile(e.target.files?.[0])}
                className="rounded-lg border border-[var(--line)] p-2 font-normal"
              />
            </label>
            {repErr && (
              <p className="rounded bg-[var(--tint)] px-3 py-2 text-sm font-semibold text-[var(--bad)]">
                {repErr}
              </p>
            )}
            <div className="flex gap-2">
              <button
                type="submit"
                className="min-h-[42px] rounded-lg bg-[var(--sun)] px-4 py-2 text-sm font-bold text-[var(--onsun)] cursor-pointer"
              >
                Save report
              </button>
              <button
                type="button"
                onClick={() => setRepModal(null)}
                className="min-h-[42px] rounded-lg border border-[var(--line)] px-4 py-2 text-sm font-semibold cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* ADD / EDIT OUTLAB TEST MODAL */}
      <Modal
        open={testModal.open}
        onClose={() => setTestModal({ open: false })}
        title={testModal.item ? "Edit test/service" : "Add test/service"}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveTest(testModal.item?.id || null, {
              ol: currentOutlab.id,
              n: testForm.n,
              d: testForm.d,
              sm: testForm.sm,
              sac: testModal.item?.sac,
              g: testModal.item?.g,
              days: Number(testForm.days),
              c: Number(testForm.c),
              p: testModal.item ? testModal.item.p : null,
            });
            setTestModal({ open: false });
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <label className="grid gap-1 text-sm font-semibold sm:col-span-2">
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
            Report in (days)
            <input
              required
              type="number"
              min="1"
              value={testForm.days}
              onChange={(e) =>
                setTestForm({ ...testForm, days: e.target.value })
              }
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold sm:col-span-2">
            Sample and storage
            <input
              required
              value={testForm.sm}
              onChange={(e) => setTestForm({ ...testForm, sm: e.target.value })}
              className="min-h-[42px] rounded-lg border border-[var(--line)] px-3 py-1.5 font-normal"
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold sm:col-span-2">
            Your rate (₹)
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

      {/* CSV IMPORT MODAL */}
      <Modal
        open={csvOpen}
        onClose={() => setCsvOpen(false)}
        title={`Import tests CSV (${currentOutlab.n})`}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const input = e.currentTarget.elements.namedItem(
              "csvFile"
            ) as HTMLInputElement;
            const file = input?.files?.[0];
            if (!file) return;
            const res = await importTestsCsv(currentOutlab.id, file, false);
            if (res) setCsvOpen(false);
          }}
          className="grid gap-3"
        >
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
              onClick={() => setCsvOpen(false)}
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
