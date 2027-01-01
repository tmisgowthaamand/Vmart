// Pure DTO -> view-model mappers used by the store. No prices cross roles:
// Lab mappers never read outlabRate, Outlab mappers never read labPrice (FC-17).

import {
  Lab,
  LabDto,
  LabTest,
  Material,
  MaterialDto,
  MaterialOrder,
  MaterialOrderDto,
  OrderBilling,
  OrderTotals,
  OrderTotalsDto,
  Outlab,
  OutlabDto,
  OutlabPublicDto,
  PatientInfo,
  TestAdminDto,
  TestForLabDto,
  TestForOutlabDto,
  TestOrder,
  TestOrderForLabDto,
  TestSampleAdminDto,
  TestSampleForOutlabDto,
} from "@/types/vmart";
import { toTs } from "./format";

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function mapTotals(t?: OrderTotalsDto | null): OrderTotals | undefined {
  if (!t) return undefined;
  return {
    subtotal: num(t.subtotal),
    tax: num(t.tax),
    cgst: num(t.cgst),
    sgst: num(t.sgst),
    igst: num(t.igst),
    total: num(t.total),
    isIntraState: !!t.isIntraState,
  };
}

function mapBilling(o: {
  paymentMode?: OrderBilling["paymentMode"];
  paymentStatus?: OrderBilling["paymentStatus"];
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  amountDue?: number;
  creditNoted?: number;
  paymentExpiresAtUtc?: string | null;
  cancelledAtUtc?: string | null;
  statusLabel?: string;
  labName?: string;
  totals?: OrderTotalsDto;
}): OrderBilling {
  return {
    totals: mapTotals(o.totals),
    paymentMode: o.paymentMode,
    paymentStatus: o.paymentStatus,
    invoiceId: o.invoiceId ?? null,
    invoiceNumber: o.invoiceNumber ?? null,
    amountDue: num(o.amountDue),
    creditNoted: num(o.creditNoted),
    paymentExpiresAt: toTs(o.paymentExpiresAtUtc),
    cancelledAt: toTs(o.cancelledAtUtc),
    statusLabel: o.statusLabel,
    labName: o.labName,
  };
}

export function mapMaterial(m: MaterialDto): Material {
  return {
    id: m.id,
    c: m.categoryId,
    n: m.name,
    pk: m.packSize,
    hsn: m.hsnCode || "",
    g: num(m.gstRate),
    p: num(m.priceExclGst),
    st: num(m.stock),
    on: !!m.isActive,
    photoIds: m.photoIds || [],
    version: m.version,
  };
}

export function mapLab(l: LabDto): Lab {
  return {
    id: l.id,
    n: l.name,
    city: l.city,
    state: l.state,
    src: l.source,
    code: l.clientCode,
    ph: l.phone,
    gst: l.gstin || "",
    lim: num(l.creditLimit),
    on: !!l.isActive,
    stateCode: l.stateCode || "",
    due: num(l.dueAmount),
    creditBalance: num(l.creditBalance),
    payNowPending: num(l.payNowPendingAmount),
  };
}

export function mapOutlab(o: OutlabDto): Outlab {
  return {
    id: o.id,
    n: o.name,
    city: o.city,
    state: o.state,
    ac: o.accreditation,
    ph: o.phone,
    on: !!o.isActive,
    liveTests: num(o.liveTestsCount),
    payable: num(o.payableAmount),
    bankAccountName: o.bankAccountName || "",
    bankAccountMasked: o.bankAccountMasked || "",
    bankIfsc: o.bankIfsc || "",
    testsAwaitingReview: num(o.testsAwaitingReview),
  };
}

export function mapOutlabPublic(o: OutlabPublicDto): Outlab {
  return { id: o.id, n: o.name, city: o.city, state: o.state, ac: o.accreditation, ph: "", on: !!o.isActive };
}

export function mapAdminTest(t: TestAdminDto): LabTest {
  return {
    id: t.id,
    ol: t.outlabId,
    olName: t.outlabName,
    n: t.name,
    d: t.department,
    sm: t.sampleAndStorage,
    sac: t.sacCode,
    g: num(t.gstRate),
    days: num(t.tatDays),
    c: num(t.outlabRate),
    p: t.labPrice == null ? null : num(t.labPrice),
    margin: t.margin == null ? null : num(t.margin),
    on: !!t.isActive,
    awaitingReview: !!t.awaitingReview,
    outlabActive: t.outlabActive !== false,
    adminActive: t.adminActive !== false,
    reviewRequestedAt: toTs(t.reviewRequestedAtUtc),
  };
}

export function mapLabCatalogTest(t: TestForLabDto): LabTest {
  return {
    id: t.id,
    ol: t.outlabId,
    olName: t.outlabName,
    n: t.name,
    d: t.department,
    sm: t.sampleAndStorage,
    sac: t.sacCode,
    g: num(t.gstRate),
    days: num(t.tatDays),
    c: 0,
    p: num(t.labPrice),
    on: true,
  };
}

export function mapOutlabTest(t: TestForOutlabDto, outlabId: string): LabTest {
  return {
    id: t.id,
    ol: outlabId,
    n: t.name,
    d: t.department,
    sm: t.sampleAndStorage,
    sac: t.sacCode,
    g: num(t.gstRate),
    days: num(t.tatDays),
    c: num(t.outlabRate),
    // Deprecated marker (not a price): 1 = approved by Admin, null = waiting.
    p: t.isApprovedByAdmin ? 1 : null,
    on: !!t.isActive,
    approvedByAdmin: !!t.isApprovedByAdmin,
    awaitingReview: !!t.awaitingReview,
    isLive: !!t.isLive,
    reviewStatus: t.reviewStatus || "",
  };
}

export function mapMaterialOrder(o: MaterialOrderDto): MaterialOrder {
  return {
    ...mapBilling(o),
    id: o.id,
    k: "m",
    lab: o.labId,
    on: toTs(o.orderedAtUtc) ?? Date.now(),
    s: num(o.status),
    paid: !!o.paid,
    how: o.paymentMethod || undefined,
    po: o.poNumber || undefined,
    cancelReason: o.cancelReason ?? null,
    cancelNote: o.cancelNote ?? null,
    it: (o.items || []).map((i) => ({
      id: i.materialId,
      n: i.name,
      pk: i.packSize,
      hsn: i.hsnCode,
      q: num(i.quantity),
      p: num(i.unitPrice),
      g: num(i.gstRate),
      tax: num(i.taxAmount),
      lineTotal: num(i.lineTotal),
    })),
  };
}

export function mapLabTestOrder(o: TestOrderForLabDto): TestOrder {
  return {
    ...mapBilling(o),
    id: o.id,
    k: "t",
    lab: o.labId,
    on: toTs(o.orderedAtUtc) ?? Date.now(),
    paid: !!o.paid,
    how: o.paymentMethod || undefined,
    pat: {
      n: o.patientName,
      age: o.patientAge,
      sex: o.patientSex,
      ph: o.patientPhone || "",
      ref: o.sampleReference,
      dr: o.referringDoctor || "",
    },
    sm: (o.samples || []).map((s) => ({
      sid: s.sampleId,
      n: s.testName,
      sm: s.sampleAndStorage,
      sac: s.sacCode,
      g: num(s.gstRate),
      ol: s.outlabId,
      olName: s.outlabName,
      p: num(s.labPrice),
      c: 0,
      s: num(s.status),
      why: s.rejectionReason || undefined,
      res: s.resultSummary || "",
      file: s.hasReport ? "report" : "",
      hasReport: !!s.hasReport,
    })),
  };
}

const EMPTY_PATIENT: PatientInfo = { n: "", age: "", sex: "", ph: "", ref: "", dr: "" };

/** Admin sample rows -> orders. The Admin list has NO patient data and no server totals. */
export function groupAdminSamples(rows: TestSampleAdminDto[]): TestOrder[] {
  const grouped = new Map<string, TestOrder>();
  for (const s of rows) {
    let order = grouped.get(s.orderId);
    if (!order) {
      order = {
        id: s.orderId,
        k: "t",
        lab: s.labId,
        labName: s.labName,
        on: toTs(s.orderedAtUtc) ?? Date.now(),
        paid: !!s.paid,
        paymentMode: s.paymentMode,
        paymentStatus: s.paymentStatus,
        invoiceId: `INV-${s.orderId}`,
        // The Admin sample DTO has no cancel time; paymentStatus "Cancelled" marks it.
        cancelledAt: null,
        pat: { ...EMPTY_PATIENT },
        sm: [],
      };
      grouped.set(s.orderId, order);
    }
    order.sm.push({
      sid: s.sampleId,
      n: s.testName,
      sm: s.sampleAndStorage,
      sac: s.sacCode,
      g: num(s.gstRate),
      ol: s.outlabId,
      olName: s.outlabName,
      p: num(s.labPrice),
      c: num(s.outlabRate),
      s: num(s.status),
      why: s.rejectionReason || undefined,
      res: s.resultSummary || "",
      file: s.reportFileName ? "report" : "",
      hasReport: !!s.reportFileName,
    });
  }
  return [...grouped.values()];
}

/** Outlab sample rows -> orders (patient data, outlab rate only). */
export function groupOutlabSamples(rows: TestSampleForOutlabDto[], outlabId: string): TestOrder[] {
  const grouped = new Map<string, TestOrder>();
  for (const s of rows) {
    let order = grouped.get(s.orderId);
    if (!order) {
      order = {
        id: s.orderId,
        k: "t",
        lab: s.sentByLab,
        labName: s.sentByLab,
        on: toTs(s.orderedAtUtc) ?? Date.now(),
        paid: false,
        pat: {
          n: s.patientName,
          age: s.patientAge,
          sex: s.patientSex,
          ph: s.patientPhone || "",
          ref: s.sampleReference,
          dr: s.referringDoctor || "",
          phMasked: !!s.patientPhoneMasked,
          phSampleId: s.sampleId,
        },
        sm: [],
      };
      grouped.set(s.orderId, order);
    } else if (order.pat.phMasked && !s.patientPhoneMasked) {
      // FO-09: masking is per sample status; show the plain number when any sample of the order still has it.
      order.pat.ph = s.patientPhone || "";
      order.pat.phMasked = false;
      order.pat.phSampleId = s.sampleId;
    }
    order.sm.push({
      sid: s.sampleId,
      n: s.testName,
      sm: s.sampleAndStorage,
      sac: s.sacCode,
      g: num(s.gstRate),
      ol: outlabId,
      p: 0,
      c: num(s.outlabRate),
      s: num(s.status),
      why: s.rejectionReason || undefined,
      res: s.resultSummary || "",
      file: s.hasReport ? "report" : "",
      hasReport: !!s.hasReport,
    });
  }
  return [...grouped.values()];
}
