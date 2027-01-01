// ============================================================================
// VMart frontend types.
//
// Two layers:
//   1. View models (Material, Lab, Outlab, LabTest, MaterialOrder, TestOrder...)
//      that the portals render. Short field names are kept for compatibility.
//   2. API DTO types (suffix "Dto" or named after the API object) that mirror
//      backend/VMart.Core/DTOs/Dtos.cs in camelCase. Role-specific DTOs are kept
//      apart on purpose (FC-17): TestForLabDto has no outlabRate, and
//      TestForOutlabDto / TestSampleForOutlabDto have no labPrice.
// ============================================================================

export type UserRole = "admin" | "client" | "outlab";

/** Route segment used by role-scoped endpoints: /admin/..., /lab/..., /outlab/... */
export type PortalRole = "admin" | "lab" | "outlab";

export interface UserSession {
  role: UserRole;
  id: string; // empty for admin, labId for client, outlabId for outlab
  userCode?: string;
  displayName?: string;
}

export interface Category {
  id: string;
  name: string;
  color: string;
}

export type PaymentMode = "now" | "credit";
export type PaymentStatus = "Paid" | "Pending" | "Due" | "Expired" | "Cancelled";

/** Result returned by every store mutation. Portals keep modals open while ok === false. */
export interface StoreResult<T = void> {
  ok: boolean;
  /** User-facing message (already mapped; 401/429/503 get fixed wording). */
  error?: string;
  /** HTTP status of the failed call (0 = network error / timeout). */
  status?: number;
  data?: T;
  /** Set on 409 "requiresConfirmation" (lab price below outlab rate). Ask the user, then resend with confirmBelowCost = true. */
  confirmation?: BelowCostConfirmation;
}

export interface BelowCostConfirmation {
  message: string;
  labPrice: number;
  outlabRate: number;
  margin: number;
}

// ---------------------------------------------------------------------------
// View models
// ---------------------------------------------------------------------------

export interface Material {
  id: string;
  c: string; // category id
  n: string; // name
  pk: string; // pack size
  hsn: string;
  g: number; // GST %
  p: number; // price excl GST
  st: number; // stock
  on: boolean;
  /** Server photo IDs (max 5). Bytes need the Bearer header: use authedImageUrl / pics. */
  photoIds?: string[];
  /** Row version from GET (Admin only). Sent back on PUT; stale edits get 409. */
  version?: number;
}

/** Fields the Admin material form sends. */
export interface MaterialInput {
  n: string;
  c: string;
  pk: string;
  hsn: string;
  p: number;
  g: number;
  st: number;
}

export interface Lab {
  id: string;
  n: string;
  city: string;
  state: string;
  src: "b2b" | "admin";
  code: string;
  ph: string;
  gst: string;
  lim: number; // credit limit, 0 = pay now only
  on: boolean;
  /** 2-digit GST state code (server-derived). */
  stateCode?: string;
  /** Credit due: unpaid credit-mode orders minus credit notes (server). Counts against lim. */
  due?: number;
  /** Credit owed to the lab from credit notes on paid orders (server). */
  creditBalance?: number;
  /** Unpaid pay-now orders waiting for online payment (server). */
  payNowPending?: number;
}

/** Fields the Admin lab form sends. */
export interface LabInput {
  n: string;
  ph: string;
  city: string;
  state: string;
  gst: string;
  lim: number;
  /** Optional 2-digit GST state code. */
  stateCode?: string;
}

export interface Outlab {
  id: string;
  n: string;
  city: string;
  state: string;
  ac: string; // accreditation
  ph: string;
  on: boolean;
  liveTests?: number;
  /** Admin only: report-ready released samples minus settlements. */
  payable?: number;
  bankAccountName?: string;
  /** Masked, e.g. "XXXXXX1234". The full number is never returned. */
  bankAccountMasked?: string;
  bankIfsc?: string;
  testsAwaitingReview?: number;
}

/** Fields the Admin outlab form sends. */
export interface OutlabInput {
  n: string;
  ph: string;
  city: string;
  state: string;
  ac: string;
  bankAccountName?: string;
  /** 9-18 digits. undefined/null = keep stored number, "" = clear bank details. */
  bankAccountNumber?: string | null;
  bankIfsc?: string;
}

/**
 * Test view model. Role rules (FC-17):
 *  - Admin session: c = outlabRate, p = labPrice.
 *  - Lab session:   c is always 0 (the API never sends outlabRate), p = labPrice.
 *  - Outlab session: p is never a lab price. Deprecated marker: p = 1 when
 *    approvedByAdmin, else null. Prefer approvedByAdmin / isLive / reviewStatus.
 */
export interface LabTest {
  id: string;
  ol: string; // outlab id
  n: string; // test name
  d: string; // department
  sm: string; // sample & storage
  sac: string; // SAC code
  g: number; // GST %
  days: number;
  c: number; // outlab rate (Admin/Outlab only; 0 for Lab)
  p: number | null; // lab price (Admin/Lab); see note above for Outlab
  on: boolean; // Admin: isActive (live); Lab: true; Outlab: own switch
  olName?: string;
  /** Admin only. */
  margin?: number | null;
  awaitingReview?: boolean;
  /** Admin: the outlab's switch. */
  outlabActive?: boolean;
  /** Admin: Admin's switch (PATCH /admin/tests/{id}/toggle). */
  adminActive?: boolean;
  reviewRequestedAt?: number | null;
  /** Outlab only. */
  approvedByAdmin?: boolean;
  /** Outlab only: orderable by labs right now. */
  isLive?: boolean;
  /** Outlab only: "Waiting for AVMLabs pricing" | "Waiting for AVMLabs review" | "Live" | "Turned off by you" | "Not offered by AVMLabs". */
  reviewStatus?: string;
}

export interface MaterialOrderItem {
  id: string;
  n: string;
  pk: string;
  hsn: string;
  q: number;
  p: number;
  g: number;
  /** Server line tax and total (absent in cart previews). */
  tax?: number;
  lineTotal?: number;
}

/** Server billing fields shared by material and test orders (FL-04). */
export interface OrderBilling {
  /** Server totals. Absent only for Admin test-order rows (built from samples). */
  totals?: OrderTotals;
  paymentMode?: PaymentMode;
  paymentStatus?: PaymentStatus;
  invoiceId?: string | null;
  /** Legal GST invoice number, e.g. VM/26-27/000001. */
  invoiceNumber?: string | null;
  /** Invoice total minus credit notes; 0 when paid or cancelled. */
  amountDue?: number;
  creditNoted?: number;
  /** Pay-now orders: time the unpaid order is auto-cancelled (ms). */
  paymentExpiresAt?: number | null;
  cancelledAt?: number | null;
  statusLabel?: string;
  labName?: string;
}

export interface MaterialOrder extends OrderBilling {
  id: string;
  k: "m";
  lab: string;
  on: number; // timestamp
  s: number; // 0..4 (Placed..Delivered)
  paid: boolean;
  how?: string;
  po?: string;
  it: MaterialOrderItem[];
  cancelReason?: MaterialCancelReason | null;
  cancelNote?: string | null;
}

export interface PatientInfo {
  n: string;
  age: number | string;
  sex: string;
  ph: string;
  ref: string;
  dr: string;
  ok?: boolean;
  /** Outlab only (FO-09): ph is masked; reveal with revealPatientPhone(phSampleId). */
  phMasked?: boolean;
  /** Outlab only: a sample of this order to use for the phone reveal. */
  phSampleId?: string;
}

export interface TestSample {
  sid: string;
  n: string;
  sm: string;
  sac: string;
  g: number; // GST %
  ol: string;
  olName?: string;
  p: number; // lab price excl GST (0 in Outlab sessions)
  c: number; // outlab rate excl GST (0 in Lab sessions)
  s: number; // -1 Rejected, 0..4 Ordered..Report ready
  why?: string;
  res: string;
  /** "report" when a report FILE exists (legacy flag); prefer hasReport. */
  file: string;
  hasReport?: boolean;
}

export interface TestOrder extends OrderBilling {
  id: string;
  k: "t";
  lab: string;
  on: number;
  paid: boolean;
  how?: string;
  /** Empty strings in Admin sessions (the Admin list has no patient data). */
  pat: PatientInfo;
  sm: TestSample[];
}

export type Order = MaterialOrder | TestOrder;

export interface OrderTotals {
  subtotal: number;
  tax: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  isIntraState: boolean;
}

// ---------------------------------------------------------------------------
// API DTOs (camelCase JSON)
// ---------------------------------------------------------------------------

export interface PublicSettings {
  sellerName: string;
  sellerState: string;
  logoUrl: string;
  defaultTestGstRate: number;
  defaultTestSacCode: string;
  gstSlabs: number[];
  serviceGstRates: number[];
  /** Sign-in methods (Auth:LoginMode on the API). */
  loginMode: LoginMode;
}

/** PasswordOrOtp: password OR SMS OTP (separate methods). PasswordAndOtp: password, then SMS OTP. */
export type LoginMode = "PasswordOrOtp" | "PasswordAndOtp";

/** GET/PUT /admin/settings */
export interface AppSettings {
  sellerName: string;
  sellerState: string;
  sellerGstin: string;
  sellerAddress: string;
  /** https:// URL or "/api/settings/logo". Empty = default logo. */
  logoUrl: string;
  sellerStateCode?: string | null;
}

export interface OrderTotalsDto {
  subtotal: number;
  tax: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  isIntraState: boolean;
}

export interface MaterialDto {
  id: string;
  categoryId: string;
  name: string;
  packSize: string;
  hsnCode: string;
  gstRate: number;
  priceExclGst: number;
  stock: number;
  isActive: boolean;
  photoIds?: string[];
  version?: number;
}

export interface LabDto {
  id: string;
  name: string;
  city: string;
  state: string;
  source: "b2b" | "admin";
  clientCode: string;
  phone: string;
  gstin: string;
  creditLimit: number;
  dueAmount: number;
  isActive: boolean;
  stateCode?: string;
  creditBalance?: number;
  payNowPendingAmount?: number;
}

export interface OutlabDto {
  id: string;
  name: string;
  city: string;
  state: string;
  accreditation: string;
  phone: string;
  liveTestsCount: number;
  payableAmount: number;
  isActive: boolean;
  bankAccountName?: string | null;
  bankAccountMasked?: string | null;
  bankIfsc?: string | null;
  testsAwaitingReview?: number;
}

export interface OutlabPublicDto {
  id: string;
  name: string;
  city: string;
  state: string;
  accreditation: string;
  isActive: boolean;
}

/** Admin only: both prices. */
export interface TestAdminDto {
  id: string;
  outlabId: string;
  outlabName: string;
  name: string;
  department: string;
  sampleAndStorage: string;
  sacCode: string;
  gstRate: number;
  tatDays: number;
  outlabRate: number;
  labPrice: number | null;
  margin: number | null;
  isActive: boolean;
  awaitingReview?: boolean;
  outlabActive?: boolean;
  adminActive?: boolean;
  reviewRequestedAtUtc?: string | null;
}

/** Lab only: NEVER has outlabRate. */
export interface TestForLabDto {
  id: string;
  outlabId: string;
  outlabName: string;
  name: string;
  department: string;
  sampleAndStorage: string;
  sacCode: string;
  gstRate: number;
  tatDays: number;
  labPrice: number;
}

/** Outlab only: NEVER has labPrice or margin. */
export interface TestForOutlabDto {
  id: string;
  name: string;
  department: string;
  sampleAndStorage: string;
  sacCode: string;
  gstRate: number;
  tatDays: number;
  outlabRate: number;
  isApprovedByAdmin: boolean;
  isActive: boolean;
  awaitingReview?: boolean;
  isLive?: boolean;
  reviewStatus?: string;
}

export interface MaterialOrderItemDto {
  materialId: string;
  name: string;
  packSize: string;
  hsnCode: string;
  quantity: number;
  unitPrice: number;
  gstRate: number;
  taxAmount: number;
  lineTotal: number;
}

interface OrderBillingDto {
  paymentMode?: PaymentMode;
  paymentStatus?: PaymentStatus;
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  amountDue?: number;
  creditNoted?: number;
  paymentExpiresAtUtc?: string | null;
  cancelledAtUtc?: string | null;
}

export interface MaterialOrderDto extends OrderBillingDto {
  id: string;
  labId: string;
  labName: string;
  orderedAtUtc: string;
  status: number;
  statusLabel: string;
  paid: boolean;
  paymentMethod?: string | null;
  poNumber?: string | null;
  totals: OrderTotalsDto;
  items: MaterialOrderItemDto[];
  cancelReason?: MaterialCancelReason | null;
  /** Admin's reason text when cancelReason = CancelledByAdmin. */
  cancelNote?: string | null;
}

export type MaterialCancelReason = "CancelledByLab" | "CancelledByAdmin" | "PaymentExpired";

/** POST /admin/orders/materials/{id}/cancel */
export interface AdminCancelOrderResponse {
  id: string;
  cancelled: boolean;
  cancelledAtUtc: string;
  stockRestored: boolean;
  creditNoteId?: string | null;
  creditNoteNumber?: string | null;
}

/** POST /lab/orders/materials/{id}/reorder (creates nothing). */
export interface ReorderItemDto {
  materialId: string;
  name: string;
  packSize: string;
  previousQuantity: number;
  quantity: number;
  stock: number;
  priceExclGst: number;
  gstRate: number;
  /** quantity < previousQuantity because stock is lower. */
  capped: boolean;
}

export interface ReorderResultDto {
  sourceOrderId: string;
  items: ReorderItemDto[];
  /** Material ids that are hidden, deleted or out of stock. */
  unavailable: string[];
}

/** GET /lab/payable-orders */
export interface PayableOrderDto {
  id: string;
  orderKind: "m" | "t";
  paymentMode: PaymentMode;
  amountDue: number;
  orderedAtUtc: string;
  paymentExpiresAtUtc?: string | null;
}

/** GET /outlab/samples/{sampleId}/patient-phone */
export interface PatientPhoneDto {
  sampleId: string;
  patientPhone: string;
}

export interface TestSampleForLabDto {
  sampleId: string;
  testName: string;
  sampleAndStorage: string;
  sacCode: string;
  gstRate: number;
  outlabId: string;
  outlabName: string;
  labPrice: number;
  status: number;
  statusLabel: string;
  rejectionReason?: string | null;
  resultSummary: string;
  hasReport: boolean;
}

export interface TestOrderForLabDto extends OrderBillingDto {
  id: string;
  labId: string;
  labName: string;
  orderedAtUtc: string;
  paid: boolean;
  paymentMethod?: string | null;
  statusLabel: string;
  patientName: string;
  patientAge: number;
  patientSex: string;
  patientPhone: string;
  sampleReference: string;
  referringDoctor: string;
  totals: OrderTotalsDto;
  samples: TestSampleForLabDto[];
}

/** Admin sample row: both prices, NO patient data. */
export interface TestSampleAdminDto {
  sampleId: string;
  orderId: string;
  labId: string;
  labName: string;
  outlabId: string;
  outlabName: string;
  orderedAtUtc: string;
  testName: string;
  sampleAndStorage: string;
  sacCode: string;
  gstRate: number;
  labPrice: number;
  outlabRate: number;
  status: number;
  statusLabel: string;
  paid: boolean;
  rejectionReason?: string | null;
  resultSummary: string;
  reportFileName?: string | null;
  paymentMode?: PaymentMode;
  paymentStatus?: PaymentStatus;
}

/** Outlab sample row: patient data + outlab rate, NEVER labPrice. */
export interface TestSampleForOutlabDto {
  sampleId: string;
  orderId: string;
  orderedAtUtc: string;
  patientName: string;
  patientAge: number;
  patientSex: string;
  patientPhone: string;
  sampleReference: string;
  referringDoctor: string;
  testName: string;
  sampleAndStorage: string;
  sacCode: string;
  gstRate: number;
  sentByLab: string;
  /** FO-09: true when patientPhone is masked (Report ready / Rejected). Reveal with GET .../patient-phone. */
  patientPhoneMasked?: boolean;
  outlabRate: number;
  status: number;
  statusLabel: string;
  rejectionReason?: string | null;
  resultSummary: string;
  hasReport: boolean;
}

export interface AdminOverview {
  materialOrdersToApprove: number;
  samplesInProgress: number;
  /** Unpaid credit-mode orders minus credit notes. */
  dueFromLabs: number;
  payableToOutlabs: number;
  testsAwaitingPrice: TestAdminDto[];
  lowStockMaterials: MaterialDto[];
  payNowPendingAmount: number;
  payNowPendingCount: number;
  testsAwaitingReview: TestAdminDto[];
  testsAwaitingReviewCount: number;
}

export interface InvoiceDto {
  id: string;
  orderKind: string;
  orderId: string;
  labId: string;
  sellerState: string;
  buyerState: string;
  isIntraState: boolean;
  subtotal: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  paid: boolean;
  paymentMethod?: string | null;
  issuedAtUtc: string;
  invoiceNumber: string;
  status: "Issued" | "Cancelled";
  sellerStateCode: string;
  buyerStateCode: string;
  creditNoted: number;
  amountDue: number;
}

export interface InvoiceFilters {
  labId?: string;
  status?: string;
  orderKind?: string;
  take?: number;
}

export interface CreditNoteLineDto {
  lineNo: number;
  sourceRef: string;
  description: string;
  hsnSac: string;
  quantity: number;
  unitPrice: number;
  taxableValue: number;
  gstRate: number;
  cgst: number;
  sgst: number;
  igst: number;
  lineTotal: number;
}

export interface CreditNoteDto {
  id: string;
  creditNoteNumber: string;
  invoiceId: string;
  invoiceNumber: string;
  orderKind: string;
  orderId: string;
  labId: string;
  labName: string;
  reason: string;
  appliedAs: "ReducesDue" | "LabCredit";
  isIntraState: boolean;
  subtotal: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  issuedAtUtc: string;
  lines: CreditNoteLineDto[];
}

export interface PaymentInitiateResponse {
  paymentId: string;
  gatewayOrderId: string;
  amount: number;
  amountPaise: number;
  currency: string;
  /** "Simulated" in Development; a real gateway name once configured. */
  provider: string;
  keyId?: string | null;
  expiresAtUtc: string;
  message: string;
}

export interface PaymentDto {
  id: string;
  orderIds: string[];
  amount: number;
  currency: string;
  provider: string;
  gatewayOrderId: string;
  gatewayPaymentId?: string | null;
  status: "Created" | "Paid" | "Failed" | "Expired" | "NeedsReconciliation" | string;
  method?: string | null;
  reference?: string | null;
  createdAtUtc: string;
  confirmedAtUtc?: string | null;
}

/** Admin manual payment. amount must equal the order's amountDue. */
export interface RecordPaymentInput {
  method: string;
  amount: number;
  reference: string;
  /** ISO date-time (UTC). Not in the future. */
  paidOnUtc: string;
}

export interface RecordPaymentResponse {
  id: string;
  paid: boolean;
  paymentMethod: string;
  paymentId: string;
  amount: number;
}

export interface NotificationItem {
  id: string;
  kind: string;
  title: string;
  message: string;
  entityType: string;
  entityId: string;
  createdAtUtc: string;
  readAtUtc?: string | null;
}

export type OutlabDocumentType = "Agreement" | "NablCertificate" | "CapCertificate" | "Other";

export interface OutlabDocument {
  id: string;
  outlabId: string;
  type: OutlabDocumentType | string;
  title?: string | null;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  expiresOnUtc?: string | null;
  isExpired: boolean;
  uploadedAtUtc: string;
  uploadedByUserId: string;
}

export interface OutlabDocumentInput {
  type: OutlabDocumentType;
  title?: string;
  /** yyyy-MM-dd */
  expiresOn?: string;
  file: File;
}

export interface OutlabSettlementInput {
  amount: number;
  reference: string;
  /** ISO date-time (UTC). */
  paidOnUtc: string;
}

export interface OutlabSettlement {
  id: string;
  outlabId: string;
  amount: number;
  reference: string;
  paidOnUtc: string;
  recordedByUserId: string;
  createdAtUtc: string;
}

export interface AuditLogEntry {
  id: string;
  userId: string;
  userRole: string;
  action: string;
  entityType: string;
  entityId: string;
  details?: string | null;
  ipAddress?: string | null;
  createdAtUtc: string;
  userAgent?: string | null;
  itemIds?: string[] | null;
  /** JSON text { before, after }. */
  changes?: string | null;
}

export interface AuditLogFilters {
  action?: string;
  entityType?: string;
  entityId?: string;
  userId?: string;
  itemId?: string;
  /** ISO date-time (UTC). */
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface Paged<T> {
  items: T[];
  /** From X-Total-Count; equals items.length when the header is missing. */
  total: number;
}

export interface ImportRowError {
  row: number;
  message: string;
}

export interface ImportResult {
  imported: number;
  skipped: number;
  message: string;
  errors: ImportRowError[];
}

/** Raw invite token is returned once. inviteUrl = `${window.location.origin}/setup-password?token=...`. */
export interface PasswordInvite {
  userId: string;
  userCode: string;
  token: string;
  expiresAtUtc: string;
  inviteUrl: string;
}

export interface ClientMasterSyncResult {
  created: number;
  updated: number;
  deactivated: number;
  skipped: number;
  errors: string[];
  invites: PasswordInvite[];
}

export interface ReportLink {
  sampleId: string;
  /** Relative: "/api/reports/download?token=..." (single use, ~5 min). */
  url: string;
  expiresAtUtc: string;
}

/** PATCH /admin/tests/{id}/price and /approve response. */
export interface TestPriceResult {
  id: string;
  labPrice: number | null;
  margin: number | null;
  isActive: boolean;
  awaitingReview?: boolean;
}

export interface SampleStatusResult {
  sampleId: string;
  status: number;
  statusLabel: string;
  /** Set when a rejection issued a credit note. */
  creditNoteNumber?: string | null;
}

export interface SampleReportResult {
  sampleId: string;
  status: number;
  reportFileName: string;
  reportVersion: number;
}

export interface OutlabSampleFilters {
  q?: string;
  status?: number;
  /** yyyy-MM-dd (IST day) */
  from?: string;
  to?: string;
}

export interface MfaChallenge {
  mfaRequired: boolean;
  mfaTicket: string;
  /** e.g. "******1234"; null when the phone has fewer than 4 digits. */
  otpSentTo: string | null;
  expiresAtUtc: string;
}

/** POST /auth/otp/request (PasswordOrOtp mode). Same shape whether or not the account exists. */
export interface OtpLoginChallenge {
  message: string;
  mfaTicket: string;
  /** Masked mobile when the API provides one (currently always null to avoid revealing accounts). */
  otpSentTo: string | null;
  expiresAtUtc: string;
}
