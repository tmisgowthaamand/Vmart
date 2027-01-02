"use client";

/* ============================================================================
 * VMart store: the ONLY place the portals talk to the API.
 *
 * Every mutation awaits the API, then updates state from the response or
 * re-syncs the role data, and returns Promise<StoreResult<T>>:
 *   { ok: true, data? }  |  { ok: false, error, status?, confirmation? }
 * A toast is also shown (success message or error) so older call sites keep
 * working; portals should keep a modal open while ok === false.
 *
 * Session / UI
 *   user, authReady, apiConnected, activeTab, setActiveTab(tab), toastMsg, showToast(msg)
 *   settings: PublicSettings, gstSlabs: number[], serviceGstRates: number[],
 *   defaultTestGstRate, defaultTestSacCode, logoUrl, setLogoUrl(url) (local preview only)
 *   refresh(): Promise<StoreResult>                         re-sync current role data
 *
 * Auth (FC-01; settings.loginMode = "PasswordOrOtp" | "PasswordAndOtp")
 *   startLogin(userCode, password, role) -> StoreResult<LoginStartResult>  (signed in, or MFA ticket)
 *   requestLoginOtp(userCode, role) -> StoreResult<OtpLoginChallenge>     (PasswordOrOtp: OTP-only sign-in)
 *   verifyLoginOtp(mfaTicket, otp, expectedRole?) -> StoreResult
 *   resendOtp(mfaTicket) -> StoreResult<{ message }>
 *   requestPasswordReset(userCode, role?) -> StoreResult<{ message, resetTicket, expiresAtUtc }>
 *   resetPassword(resetTicket, otp, newPassword) -> StoreResult<{ message }>
 *   changePassword(currentPassword, newPassword) -> StoreResult<{ message }>  (signs out on success)
 *   signOut(reason?)
 *
 * Data: mats, labs, outs, tests, orders, pics (materialId -> object URLs), cart,
 *   overview (Admin), notifications + unreadCount (Lab), orderInFlight (Lab)
 * Helpers: getLab(id), getOutlab(id), getLabDue(labId) (server credit due),
 *   getOrderTotals(order) (server totals; preview fallback for Admin test rows)
 *
 * Files (shared)
 *   downloadInvoicePdf(invoiceId), downloadCreditNotePdf(creditNoteId),
 *   downloadReport(sampleId, mode?) (single-use report link), downloadCsvTemplate(kind)
 *   listInvoices(filters?), listCreditNotes(filters?)        Admin or Lab
 *
 * Admin
 *   loadOverview(), saveMaterial(id, MaterialInput, opts?), uploadMaterialPhoto(materialId, file),
 *   deleteMaterialPhoto(materialId, photoId), toggleMaterial(id), importMaterialsCsv(file),
 *   saveLab(id, LabInput), toggleLab(id), inviteLabUser(labId), syncClientMaster(),
 *   saveOutlab(id, OutlabInput), toggleOutlab(id), inviteOutlabUser(outlabId),
 *   listOutlabDocuments(outlabId), uploadOutlabDocument(outlabId, input),
 *   deleteOutlabDocument(outlabId, docId), downloadOutlabDocument(outlabId, docId, fileName),
 *   recordOutlabSettlement(outlabId, input), listOutlabSettlements(outlabId),
 *   saveTest(id, Partial<LabTest>, { confirmBelowCost }?), setLabPrice(id, price, confirmBelowCost?),
 *   approveTest(id, labPrice?, confirmBelowCost?), toggleTest(id), importTestsCsv(outlabId, file, isAdmin),
 *   advanceMaterialOrder(orderId), cancelMaterialOrderAdmin(orderId, reason),
 *   recordPayment(kind, orderId, RecordPaymentInput),
 *   getSettings(), saveSettings(AppSettings), uploadLogo(file), deleteLogo(), listAuditLogs(filters)
 *
 * Lab
 *   updateCart, removeFromCart, reorderMaterials(orderId) (server reorder -> cart), placeMaterialOrder(po, mode),
 *   placeTestOrder(testIds, patient, mode), cancelOrder(orderId), payOrders(orderIds, method?),
 *   listPayableOrders(),
 *   devSimulateCapture(paymentId, amountPaise?), listPayments(),
 *   loadNotifications(), markNotificationRead(id), markAllNotificationsRead()
 *
 * Outlab
 *   updateSampleStatus(sampleId, status, reason?), uploadSampleReport(sampleId, summary, file?),
 *   exportSamplesCsv(filters?), revealPatientPhone(sampleId), saveTest / toggleTest / importTestsCsv (my tests)
 * ========================================================================== */

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  AdminCancelOrderResponse,
  AdminOverview,
  AppSettings,
  AuditLogEntry,
  AuditLogFilters,
  BelowCostConfirmation,
  ClientMasterSyncResult,
  CreditNoteDto,
  ImportResult,
  ImportRowError,
  InvoiceDto,
  InvoiceFilters,
  Lab,
  LabDto,
  LabInput,
  LabTest,
  Material,
  MaterialDto,
  MaterialInput,
  MaterialOrder,
  MaterialOrderDto,
  MfaChallenge,
  NotificationItem,
  OtpLoginChallenge,
  Order,
  OrderTotals,
  Outlab,
  OutlabDocument,
  OutlabDocumentInput,
  OutlabDto,
  OutlabInput,
  OutlabPublicDto,
  OutlabSampleFilters,
  OutlabSettlement,
  OutlabSettlementInput,
  Paged,
  PasswordInvite,
  PatientPhoneDto,
  PayableOrderDto,
  PaymentDto,
  PaymentInitiateResponse,
  PaymentMode,
  PublicSettings,
  RecordPaymentInput,
  RecordPaymentResponse,
  ReorderResultDto,
  SampleReportResult,
  SampleStatusResult,
  StoreResult,
  TestAdminDto,
  TestForLabDto,
  TestForOutlabDto,
  TestOrder,
  TestOrderForLabDto,
  TestPriceResult,
  TestSampleAdminDto,
  TestSampleForOutlabDto,
  UserRole,
  UserSession,
} from "@/types/vmart";
import {
  MATERIAL_GST_SLABS,
  NAV_ITEMS,
  SERVICE_GST_RATES,
  VSOFT_LOGO_URL,
  buildRejectionReason,
} from "./constants";
import { calculateTotals, formatIsoDate } from "./format";
import {
  API_ORIGIN,
  ApiError,
  ApiLoginResponse,
  GENERIC_AUTH_ERROR,
  apiChangePassword,
  apiForgotPassword,
  apiLogin,
  apiLogout,
  apiRefreshSession,
  apiRequest,
  apiRequestLoginOtp,
  apiRequestWithHeaders,
  apiResendOtp,
  apiResetPassword,
  apiVerifyOtp,
  clearSession,
  errorMessage,
  getAccessToken,
  getLastActiveAt,
  getStoredActiveTab,
  hasStoredSession,
  isLoginTokens,
  mapApiRole,
  setStoredActiveTab,
  setStoredSessionMeta,
  setUnauthorizedHandler,
  toQuery,
  touchLastActive,
} from "./api";
import {
  authedImageUrl,
  downloadAuthed,
  materialPhotoPath,
  openReportLink,
  portalRoleOf,
  releaseAuthedImage,
  revokeAllAuthedImages,
  setFileNoticeHandler,
  uploadMultipart,
  validateCsvFile,
  validateDocumentFile,
  validateLogoFile,
  validatePhotoFile,
  validateReportFile,
} from "./files";
import {
  groupAdminSamples,
  groupOutlabSamples,
  mapAdminTest,
  mapLab,
  mapLabCatalogTest,
  mapLabTestOrder,
  mapMaterial,
  mapMaterialOrder,
  mapOutlab,
  mapOutlabPublic,
  mapOutlabTest,
} from "./mappers";

// ---------------------------------------------------------------------------
// Types of the context
// ---------------------------------------------------------------------------
export interface SaveMaterialOptions {
  /** Row version from GET (defaults to the loaded material's version). Stale -> 409. */
  version?: number;
  /** +/- change applied to the CURRENT stock under a server row lock (update only). */
  stockAdjustment?: number;
}

export interface SaveTestOptions {
  /** Resend with true after the user confirms a lab price below the outlab rate. */
  confirmBelowCost?: boolean;
}

/** Result of the password step: signed in directly, or an MFA ticket for the OTP step. */
export type LoginStartResult = { signedIn: true } | { signedIn: false; challenge: MfaChallenge };

export type CsvTemplateKind = "materials" | "tests" | "outlab-tests";
export type PaymentKind = "materials" | "tests";

interface VMartContextValue {
  user: UserSession | null;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  logoUrl: string;
  /** Local preview only (https:, /api/..., data:image/png|jpeg, blob:). Persist with uploadLogo / saveSettings. */
  setLogoUrl: (url: string) => void;
  settings: PublicSettings;
  gstSlabs: number[];
  serviceGstRates: number[];
  defaultTestGstRate: number;
  defaultTestSacCode: string;
  mats: Material[];
  labs: Lab[];
  outs: Outlab[];
  tests: LabTest[];
  orders: Order[];
  /** materialId -> authed object URLs of its server photos (loaded in the background). */
  pics: Record<string, string[]>;
  cart: Record<string, number>;
  overview: AdminOverview | null;
  notifications: NotificationItem[];
  unreadCount: number;
  /** True while a Lab order placement is in flight (disable the submit button). */
  orderInFlight: boolean;
  toastMsg: string | null;
  showToast: (msg: string) => void;

  // Auth
  authReady: boolean;
  apiConnected: boolean;
  /** Password sign-in. signedIn=true: session entered (PasswordOrOtp). Otherwise challenge holds the MFA ticket. */
  startLogin: (userCode: string, password: string, role: UserRole) => Promise<StoreResult<LoginStartResult>>;
  /** OTP sign-in step 1 (PasswordOrOtp mode): sends the SMS code and returns the ticket for verifyLoginOtp. */
  requestLoginOtp: (userCode: string, role: UserRole) => Promise<StoreResult<OtpLoginChallenge>>;
  verifyLoginOtp: (mfaTicket: string, otp: string, expectedRole?: UserRole) => Promise<StoreResult>;
  resendOtp: (mfaTicket: string) => Promise<StoreResult<{ message: string }>>;
  requestPasswordReset: (
    userCode: string,
    role?: UserRole
  ) => Promise<StoreResult<{ message: string; resetTicket: string; expiresAtUtc: string }>>;
  resetPassword: (resetTicket: string, otp: string, newPassword: string) => Promise<StoreResult<{ message: string }>>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<StoreResult<{ message: string }>>;
  signOut: (reason?: string) => void;
  refresh: () => Promise<StoreResult>;

  // Helpers
  getLab: (id: string) => Lab | undefined;
  getOutlab: (id: string) => Outlab | undefined;
  getLabDue: (labId: string) => number;
  getOrderTotals: (order: Order) => OrderTotals;

  // Files / billing documents (Admin + Lab)
  downloadInvoicePdf: (invoiceId: string) => Promise<StoreResult>;
  downloadCreditNotePdf: (creditNoteId: string) => Promise<StoreResult>;
  downloadReport: (sampleId: string, mode?: "save" | "open") => Promise<StoreResult>;
  downloadCsvTemplate: (kind: CsvTemplateKind) => Promise<StoreResult>;
  listInvoices: (filters?: InvoiceFilters) => Promise<StoreResult<InvoiceDto[]>>;
  listCreditNotes: (filters?: { labId?: string; take?: number }) => Promise<StoreResult<CreditNoteDto[]>>;

  // Admin
  loadOverview: () => Promise<StoreResult<AdminOverview>>;
  saveMaterial: (
    id: string | null,
    data: MaterialInput,
    opts?: SaveMaterialOptions | string[]
  ) => Promise<StoreResult<{ id: string }>>;
  uploadMaterialPhoto: (materialId: string, file: File) => Promise<StoreResult<{ id: string }>>;
  deleteMaterialPhoto: (materialId: string, photoId: string) => Promise<StoreResult>;
  toggleMaterial: (id: string) => Promise<StoreResult<{ id: string; isActive: boolean }>>;
  importMaterialsCsv: (file: File) => Promise<StoreResult<ImportResult>>;
  saveLab: (id: string | null, data: LabInput) => Promise<StoreResult<{ id: string }>>;
  toggleLab: (id: string) => Promise<StoreResult<{ id: string; isActive: boolean }>>;
  inviteLabUser: (labId: string) => Promise<StoreResult<PasswordInvite>>;
  syncClientMaster: () => Promise<StoreResult<ClientMasterSyncResult>>;
  saveOutlab: (id: string | null, data: OutlabInput) => Promise<StoreResult<{ id: string }>>;
  toggleOutlab: (id: string) => Promise<StoreResult<{ id: string; isActive: boolean }>>;
  inviteOutlabUser: (outlabId: string) => Promise<StoreResult<PasswordInvite>>;
  listOutlabDocuments: (outlabId: string) => Promise<StoreResult<OutlabDocument[]>>;
  uploadOutlabDocument: (outlabId: string, input: OutlabDocumentInput) => Promise<StoreResult<OutlabDocument>>;
  deleteOutlabDocument: (outlabId: string, docId: string) => Promise<StoreResult>;
  downloadOutlabDocument: (outlabId: string, docId: string, fileName?: string) => Promise<StoreResult>;
  recordOutlabSettlement: (outlabId: string, input: OutlabSettlementInput) => Promise<StoreResult<OutlabSettlement>>;
  listOutlabSettlements: (outlabId: string) => Promise<StoreResult<OutlabSettlement[]>>;
  saveTest: (id: string | null, data: Partial<LabTest>, opts?: SaveTestOptions) => Promise<StoreResult<{ id: string }>>;
  setLabPrice: (testId: string, price: number, confirmBelowCost?: boolean) => Promise<StoreResult<TestPriceResult>>;
  approveTest: (testId: string, labPrice?: number | null, confirmBelowCost?: boolean) => Promise<StoreResult<TestPriceResult>>;
  toggleTest: (id: string) => Promise<StoreResult<{ id: string; isActive: boolean }>>;
  importTestsCsv: (outlabId: string, file: File, isAdmin: boolean) => Promise<StoreResult<ImportResult>>;
  advanceMaterialOrder: (orderId: string) => Promise<StoreResult<{ id: string; status: number; statusLabel: string }>>;
  /** Reason required, ≤ 300, no leading = + - @. Not for Dispatched/Delivered/cancelled orders (409). */
  cancelMaterialOrderAdmin: (orderId: string, reason: string) => Promise<StoreResult<AdminCancelOrderResponse>>;
  recordPayment: (kind: PaymentKind, orderId: string, input: RecordPaymentInput) => Promise<StoreResult<RecordPaymentResponse>>;
  getSettings: () => Promise<StoreResult<AppSettings>>;
  saveSettings: (settings: AppSettings) => Promise<StoreResult<AppSettings>>;
  uploadLogo: (file: File) => Promise<StoreResult<{ logoUrl: string }>>;
  deleteLogo: () => Promise<StoreResult>;
  listAuditLogs: (filters?: AuditLogFilters) => Promise<StoreResult<Paged<AuditLogEntry>>>;

  // Lab
  updateCart: (matId: string, delta: number) => void;
  removeFromCart: (matId: string) => void;
  /** POST /lab/orders/materials/{id}/reorder, then fills the cart (toast lists capped/unavailable items). */
  reorderMaterials: (orderId: string) => Promise<StoreResult<ReorderResultDto>>;
  placeMaterialOrder: (
    po: string,
    mode: PaymentMode
  ) => Promise<StoreResult<{ id: string; order: MaterialOrder; warning?: string }>>;
  placeTestOrder: (
    testIds: string[],
    patient: TestOrder["pat"],
    mode: PaymentMode
  ) => Promise<StoreResult<{ id: string; order: TestOrder; warning?: string }>>;
  cancelOrder: (orderId: string) => Promise<StoreResult>;
  payOrders: (orderIds: string[], method?: string) => Promise<StoreResult<PaymentInitiateResponse>>;
  listPayableOrders: () => Promise<StoreResult<PayableOrderDto[]>>;
  devSimulateCapture: (paymentId: string, amountPaise?: number) => Promise<StoreResult>;
  listPayments: () => Promise<StoreResult<PaymentDto[]>>;
  loadNotifications: () => Promise<StoreResult<NotificationItem[]>>;
  markNotificationRead: (id: string) => Promise<StoreResult>;
  markAllNotificationsRead: () => Promise<StoreResult>;

  // Outlab
  updateSampleStatus: (sampleId: string, status: number, rejectionReason?: string) => Promise<StoreResult<SampleStatusResult>>;
  uploadSampleReport: (sampleId: string, summary: string, file?: File) => Promise<StoreResult<SampleReportResult>>;
  exportSamplesCsv: (filters?: OutlabSampleFilters) => Promise<StoreResult>;
  /** FO-09: full number of a masked patient phone (429 after 5/min). Do not persist it. */
  revealPatientPhone: (sampleId: string) => Promise<StoreResult<string>>;
}

const VMartContext = createContext<VMartContextValue | null>(null);

const DEFAULT_SETTINGS: PublicSettings = {
  sellerName: "AVMLabs",
  sellerState: "Telangana",
  logoUrl: "",
  defaultTestGstRate: 18,
  defaultTestSacCode: "999312",
  gstSlabs: MATERIAL_GST_SLABS,
  serviceGstRates: SERVICE_GST_RATES,
  // Default to PasswordOrOtp until /settings loads (matches appsettings.json; still switches to PasswordAndOtp if API returns it).
  loginMode: "PasswordOrOtp",
};

const IDLE_MS = 15 * 60 * 1000;
const NOTIFICATION_POLL_MS = 60 * 1000;
const PHOTO_CONCURRENCY = 4;

/** FC-18: only https: URLs or API-relative /api/... paths (prefixed with the API origin). */
export function sanitizeLogoUrl(url: string | null | undefined, allowLocalPreview = false): string | null {
  const u = (url || "").trim();
  if (!u) return null;
  if (u.startsWith("/api/")) return `${API_ORIGIN}${u}`;
  if (allowLocalPreview && (/^data:image\/(png|jpeg);base64,/i.test(u) || u.startsWith("blob:"))) return u;
  try {
    const parsed = new URL(u);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** GET /settings (public). null when unreachable (defaults stay). */
async function fetchPublicSettings(): Promise<PublicSettings | null> {
  try {
    const s = await apiRequest<Partial<PublicSettings>>("/settings", { auth: false });
    return {
      sellerName: s.sellerName || DEFAULT_SETTINGS.sellerName,
      sellerState: s.sellerState || DEFAULT_SETTINGS.sellerState,
      logoUrl: s.logoUrl || "",
      defaultTestGstRate:
        typeof s.defaultTestGstRate === "number" ? s.defaultTestGstRate : DEFAULT_SETTINGS.defaultTestGstRate,
      defaultTestSacCode: s.defaultTestSacCode || DEFAULT_SETTINGS.defaultTestSacCode,
      gstSlabs: Array.isArray(s.gstSlabs) && s.gstSlabs.length ? s.gstSlabs.map(Number) : MATERIAL_GST_SLABS,
      serviceGstRates:
        Array.isArray(s.serviceGstRates) && s.serviceGstRates.length ? s.serviceGstRates.map(Number) : SERVICE_GST_RATES,
      loginMode: s.loginMode === "PasswordAndOtp" ? "PasswordAndOtp" : "PasswordOrOtp",
    };
  } catch {
    return null;
  }
}

function fail<T>(e: unknown, fallback?: string): StoreResult<T> {
  const status = e instanceof ApiError ? e.status : 0;
  let confirmation: BelowCostConfirmation | undefined;
  if (e instanceof ApiError && e.status === 409 && e.body && typeof e.body === "object") {
    const b = e.body as { requiresConfirmation?: boolean; message?: string; labPrice?: number; outlabRate?: number; margin?: number };
    if (b.requiresConfirmation) {
      confirmation = {
        message: b.message || "The lab price is below the outlab rate.",
        labPrice: Number(b.labPrice ?? 0),
        outlabRate: Number(b.outlabRate ?? 0),
        margin: Number(b.margin ?? 0),
      };
    }
  }
  return { ok: false, error: errorMessage(e, fallback), status, confirmation };
}

function toImportResult(raw: {
  imported?: number;
  skipped?: number;
  message?: string;
  errors?: ImportRowError[] | null;
}): ImportResult {
  return {
    imported: Number(raw?.imported ?? 0),
    skipped: Number(raw?.skipped ?? 0),
    message: raw?.message || "",
    errors: raw?.errors || [],
  };
}

export const CANCEL_REASON_MAX = 300;

/** Admin cancel reason: required, ≤ 300 characters, no leading = + - @ (CSV/formula safety). Returns an error or null. */
export function validateCancelReason(reason: string): string | null {
  const text = (reason || "").trim();
  if (!text) return "Enter the reason for cancelling.";
  if (text.length > CANCEL_REASON_MAX) return `The reason must be ${CANCEL_REASON_MAX} characters or fewer.`;
  if (/^[=+\-@]/.test(text)) return "The reason must not start with =, +, - or @.";
  return null;
}

function toInvite(raw: { userId: string; userCode: string; token: string; expiresAtUtc: string }): PasswordInvite {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return { ...raw, inviteUrl: `${origin}/setup-password?token=${encodeURIComponent(raw.token)}` };
}

function entityIdOf(data: ApiLoginResponse["user"], role: UserRole): string {
  return role === "admin" ? "" : role === "client" ? data.labId || "" : data.outlabId || "";
}

function defaultTabFor(role: UserRole) {
  return role === "admin" ? "overview" : role === "client" ? "shop" : "samples";
}

function readSavedCart(labId: string): Record<string, number> {
  if (typeof window === "undefined" || !labId) return {};
  try {
    const raw = sessionStorage.getItem(`vmart_cart_${labId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Math.floor(Number(v));
      if (k && Number.isFinite(n) && n > 0) clean[k] = n;
    }
    return clean;
  } catch {
    return {};
  }
}

export function VMartProvider({ children }: { children: React.ReactNode }) {
  const syncGenRef = useRef(0);
  const didRestoreRef = useRef(false);
  const userRef = useRef<UserSession | null>(null);
  const orderInFlightRef = useRef(false);

  const [authReady, setAuthReady] = useState(false);
  const [user, setUserState] = useState<UserSession | null>(null);
  const [activeTab, setActiveTabState] = useState<string>("");
  const [settings, setSettings] = useState<PublicSettings>(DEFAULT_SETTINGS);
  const [logoUrl, setLogoUrlState] = useState<string>(VSOFT_LOGO_URL);

  const [mats, setMats] = useState<Material[]>([]);
  const [labs, setLabs] = useState<Lab[]>([]);
  const [outs, setOuts] = useState<Outlab[]>([]);
  const [tests, setTests] = useState<LabTest[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [pics, setPics] = useState<Record<string, string[]>>({});
  const [cart, setCart] = useState<Record<string, number>>({});
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [orderInFlight, setOrderInFlight] = useState(false);
  const [apiConnected, setApiConnected] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setUser = useCallback((u: UserSession | null) => {
    userRef.current = u;
    setUserState(u);
  }, []);

  const setActiveTab = useCallback((tab: string) => {
    setActiveTabState(tab);
    setStoredActiveTab(tab);
  }, []);

  const setLogoUrl = useCallback((url: string) => {
    setLogoUrlState(sanitizeLogoUrl(url, true) || VSOFT_LOGO_URL);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 3600);
  }, []);

  useEffect(() => {
    setFileNoticeHandler(showToast);
    return () => setFileNoticeHandler(null);
  }, [showToast]);

  // ---------- Public settings (GST lists, logo) ----------
  const applySettings = useCallback((next: PublicSettings | null) => {
    if (!next) return;
    setSettings(next);
    const safe = !/vsoft[-_]logo\.png/i.test(next.logoUrl) ? sanitizeLogoUrl(next.logoUrl) : null;
    setLogoUrlState(safe || VSOFT_LOGO_URL);
  }, []);

  const loadPublicSettings = useCallback(async () => {
    applySettings(await fetchPublicSettings());
  }, [applySettings]);

  useEffect(() => {
    let alive = true;
    fetchPublicSettings().then((next) => {
      if (alive) applySettings(next);
    });
    return () => {
      alive = false;
    };
  }, [applySettings]);

  // ---------- Cart persistence (ids + quantities only) ----------
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (user?.role !== "client" || !user.id) return;
    const key = `vmart_cart_${user.id}`;
    try {
      if (Object.keys(cart).length > 0) sessionStorage.setItem(key, JSON.stringify(cart));
      else sessionStorage.removeItem(key);
    } catch {
      // Ignore storage quota errors
    }
  }, [cart, user]);

  // ---------- Role data sync (parallel + progressive streaming so dashboards render immediately) ----------
  const syncRoleDataFromApi = useCallback(
    async (role: UserRole, entityId?: string, gen = syncGenRef.current) => {
      if (role === "admin") {
        let matOrders: MaterialOrder[] = [];
        let testOrders: TestOrder[] = [];
        let matOrdersLoaded = false;
        let testOrdersLoaded = false;
        const mergeAdminOrders = () => {
          if (syncGenRef.current !== gen) return;
          if (matOrdersLoaded || testOrdersLoaded) {
            setOrders([...matOrders, ...testOrders]);
          }
        };

        const overviewTask = apiRequest<AdminOverview>("/admin/overview")
          .then((ov) => {
            if (syncGenRef.current === gen && ov) {
              setOverview({ ...ov, testsAwaitingReview: ov.testsAwaitingReview || [] });
            }
          })
          .catch(() => {
            // KPIs are optional for the rest of the portal
          });

        const matsTask = apiRequest<MaterialDto[]>("/admin/materials").then((matsApi) => {
          if (syncGenRef.current === gen) setMats((matsApi || []).map(mapMaterial));
        });
        const labsTask = apiRequest<LabDto[]>("/admin/labs").then((labsApi) => {
          if (syncGenRef.current === gen) setLabs((labsApi || []).map(mapLab));
        });
        const outsTask = apiRequest<OutlabDto[]>("/admin/outlabs").then((outsApi) => {
          if (syncGenRef.current === gen) setOuts((outsApi || []).map(mapOutlab));
        });
        const testsTask = apiRequest<TestAdminDto[]>("/admin/tests").then((testsApi) => {
          if (syncGenRef.current === gen) setTests((testsApi || []).map(mapAdminTest));
        });
        const moTask = apiRequest<MaterialOrderDto[]>("/admin/orders/materials").then((moApi) => {
          matOrders = (moApi || []).map(mapMaterialOrder);
          matOrdersLoaded = true;
          mergeAdminOrders();
        });
        const toTask = apiRequest<TestSampleAdminDto[]>("/admin/orders/tests").then((toApi) => {
          testOrders = groupAdminSamples(toApi || []);
          testOrdersLoaded = true;
          mergeAdminOrders();
        });

        await Promise.all([overviewTask, matsTask, labsTask, outsTask, testsTask, moTask, toTask]);
      } else if (role === "client") {
        let matOrders: MaterialOrder[] = [];
        let testOrders: TestOrder[] = [];
        let matOrdersLoaded = false;
        let testOrdersLoaded = false;
        const mergeLabOrders = () => {
          if (syncGenRef.current !== gen) return;
          if (matOrdersLoaded || testOrdersLoaded) {
            setOrders([...matOrders, ...testOrders]);
          }
        };

        const profileTask = apiRequest<LabDto>("/lab/profile").then((profile) => {
          if (syncGenRef.current === gen && profile) setLabs([mapLab(profile)]);
        });
        const outsTask = apiRequest<OutlabPublicDto[]>("/lab/outlabs").then((outsApi) => {
          if (syncGenRef.current === gen) setOuts((outsApi || []).map(mapOutlabPublic));
        });
        const matsTask = apiRequest<MaterialDto[]>("/lab/materials").then((matsApi) => {
          if (syncGenRef.current === gen) setMats((matsApi || []).map(mapMaterial));
        });
        const testsTask = apiRequest<TestForLabDto[]>("/lab/tests").then((testsApi) => {
          if (syncGenRef.current === gen) setTests((testsApi || []).map(mapLabCatalogTest));
        });
        const moTask = apiRequest<MaterialOrderDto[]>("/lab/orders/materials").then((moApi) => {
          matOrders = (moApi || []).map(mapMaterialOrder);
          matOrdersLoaded = true;
          mergeLabOrders();
        });
        const toTask = apiRequest<TestOrderForLabDto[]>("/lab/orders/tests").then((toApi) => {
          testOrders = (toApi || []).map(mapLabTestOrder);
          testOrdersLoaded = true;
          mergeLabOrders();
        });

        await Promise.all([profileTask, outsTask, matsTask, testsTask, moTask, toTask]);
      } else {
        const myOutlabIdRef = { id: entityId || "" };
        const profileTask = apiRequest<OutlabPublicDto>("/outlab/profile").then((profile) => {
          if (syncGenRef.current !== gen || !profile) return;
          if (!myOutlabIdRef.id) myOutlabIdRef.id = profile.id;
          setOuts([mapOutlabPublic(profile)]);
        });
        const testsTask = apiRequest<TestForOutlabDto[]>("/outlab/my-tests").then((testsApi) => {
          if (syncGenRef.current === gen) {
            const id = myOutlabIdRef.id || entityId || "";
            setTests((testsApi || []).map((t) => mapOutlabTest(t, id)));
          }
        });
        const samplesTask = apiRequest<TestSampleForOutlabDto[]>("/outlab/samples").then((samplesApi) => {
          if (syncGenRef.current === gen) {
            const id = myOutlabIdRef.id || entityId || "";
            setOrders(groupOutlabSamples(samplesApi || [], id));
          }
        });

        await Promise.all([profileTask, testsTask, samplesTask]);
      }
    },
    []
  );

  const resync = useCallback(async () => {
    const u = userRef.current;
    if (!u) return;
    try {
      await syncRoleDataFromApi(u.role, u.id);
    } catch (e) {
      showToast(errorMessage(e, "Saved, but the list could not be refreshed."));
    }
  }, [syncRoleDataFromApi, showToast]);

  const refresh = useCallback(async (): Promise<StoreResult> => {
    const u = userRef.current;
    if (!u) return { ok: false, error: "Not signed in." };
    try {
      await syncRoleDataFromApi(u.role, u.id);
      return { ok: true };
    } catch (e) {
      return fail(e);
    }
  }, [syncRoleDataFromApi]);

  // ---------- Notifications (Lab) ----------
  const loadNotifications = useCallback(async (): Promise<StoreResult<NotificationItem[]>> => {
    if (userRef.current?.role !== "client") return { ok: false, error: "Notifications are for lab users." };
    try {
      const { data, headers } = await apiRequestWithHeaders<NotificationItem[]>(
        `/lab/notifications${toQuery({ take: 50 })}`
      );
      const list = data || [];
      const header = Number(headers.get("X-Unread-Count"));
      setNotifications(list);
      setUnreadCount(Number.isFinite(header) && headers.has("X-Unread-Count") ? header : list.filter((n) => !n.readAtUtc).length);
      return { ok: true, data: list };
    } catch (e) {
      return fail(e);
    }
  }, []);

  useEffect(() => {
    if (user?.role !== "client") return;
    const first = setTimeout(() => void loadNotifications(), 0);
    const timer = setInterval(() => void loadNotifications(), NOTIFICATION_POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [user, loadNotifications]);

  // ---------- Material photos (authed blobs -> object URLs) ----------
  const acquiredPhotosRef = useRef<Set<string>>(new Set());
  const photoSlotsRef = useRef<Record<string, (string | undefined)[]>>({});
  useEffect(() => {
    const role = user?.role;
    if (!role || role === "outlab") return;
    const portal = portalRoleOf(role);
    const wanted = new Map<string, { matId: string; index: number }>();
    for (const m of mats) {
      (m.photoIds || []).slice(0, 5).forEach((pid, index) => {
        wanted.set(materialPhotoPath(portal, m.id, pid), { matId: m.id, index });
      });
    }
    // Release photos no longer referenced.
    for (const path of [...acquiredPhotosRef.current]) {
      if (!wanted.has(path)) {
        releaseAuthedImage(path);
        acquiredPhotosRef.current.delete(path);
      }
    }
    const slots = photoSlotsRef.current;
    for (const key of Object.keys(slots)) {
      if (!mats.some((m) => m.id === key)) delete slots[key];
    }
    const queue = [...wanted.entries()].filter(([path]) => !acquiredPhotosRef.current.has(path));
    let cancelled = false;
    const worker = async () => {
      while (!cancelled && queue.length) {
        const [path, ref] = queue.shift()!;
        acquiredPhotosRef.current.add(path);
        try {
          const url = await authedImageUrl(path);
          if (cancelled) return;
          const count = mats.find((m) => m.id === ref.matId)?.photoIds?.length || 0;
          const arr = (slots[ref.matId] ||= new Array<string | undefined>(count).fill(undefined));
          arr[ref.index] = url;
          const dense = arr.filter((x): x is string => !!x);
          setPics((prev) => ({ ...prev, [ref.matId]: dense }));
        } catch {
          acquiredPhotosRef.current.delete(path);
        }
      }
    };
    for (let i = 0; i < PHOTO_CONCURRENCY; i++) void worker();
    return () => {
      cancelled = true;
    };
  }, [mats, user]);

  // ---------- Session ----------
  const enterSession = useCallback(
    (data: ApiLoginResponse, tab?: string) => {
      const role = mapApiRole(data.user.role);
      const entityId = entityIdOf(data.user, role);
      setStoredSessionMeta({ role, id: entityId });
      touchLastActive();
      setApiConnected(true);
      setUser({ role, id: entityId, userCode: data.user.userCode, displayName: data.user.displayName });
      setCart(role === "client" ? readSavedCart(entityId) : {});
      const allowed = NAV_ITEMS[role].map((n) => n.id);
      setActiveTab(tab && allowed.includes(tab) ? tab : defaultTabFor(role));
      const gen = ++syncGenRef.current;
      void syncRoleDataFromApi(role, entityId, gen).catch((e: unknown) => {
        if (syncGenRef.current !== gen) return;
        showToast(errorMessage(e, "Signed in, but live data could not be loaded."));
      });
    },
    [setActiveTab, setUser, showToast, syncRoleDataFromApi]
  );

  const wipeState = useCallback(() => {
    syncGenRef.current += 1;
    setApiConnected(false);
    setUser(null);
    setActiveTab("");
    setOrders([]);
    setMats([]);
    setLabs([]);
    setOuts([]);
    setTests([]);
    setPics({});
    setOverview(null);
    setNotifications([]);
    setUnreadCount(0);
    setCart({});
    acquiredPhotosRef.current.clear();
    photoSlotsRef.current = {};
    revokeAllAuthedImages();
  }, [setActiveTab, setUser]);

  const signOut = useCallback(
    (reason?: string) => {
      const u = userRef.current;
      void apiLogout(); // reads the token synchronously before clearSession below
      clearSession();
      if (typeof window !== "undefined" && u?.role === "client" && u.id) {
        try {
          sessionStorage.removeItem(`vmart_cart_${u.id}`);
        } catch {
          // ignore
        }
      }
      wipeState();
      if (typeof reason === "string" && reason) showToast(reason);
    },
    [showToast, wipeState]
  );

  // Auto-logout on an unrecoverable 401 (expired/revoked session).
  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (userRef.current) {
        wipeState();
        showToast("Session expired. Please sign in again.");
      }
    });
    return () => setUnauthorizedHandler(null);
  }, [showToast, wipeState]);

  // Restore on reload: the access token lives in memory only. When this tab had a
  // session (meta in sessionStorage) refresh once from the HttpOnly cookie.
  useEffect(() => {
    if (didRestoreRef.current) return;
    didRestoreRef.current = true;
    const restore = async () => {
      await Promise.resolve();
      const lastActive = getLastActiveAt();
      if (!hasStoredSession() || getAccessToken()) {
        setAuthReady(true);
        return;
      }
      if (lastActive > 0 && Date.now() - lastActive > IDLE_MS) {
        void apiLogout(); // revokes the cookie session server-side
        clearSession();
        setAuthReady(true);
        return;
      }
      const data = await apiRefreshSession();
      if (data?.user) enterSession(data, getStoredActiveTab());
      else clearSession();
      setAuthReady(true);
    };
    void restore();
  }, [enterSession]);

  // Idle auto-logout after 15 minutes of inactivity.
  useEffect(() => {
    if (!user) return;
    let lastTouch = 0;
    let timer = setTimeout(() => signOut("Signed out due to inactivity."), IDLE_MS);
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => signOut("Signed out due to inactivity."), IDLE_MS);
      const now = Date.now();
      if (now - lastTouch > 30000) {
        lastTouch = now;
        touchLastActive();
      }
    };
    const events = ["mousemove", "keydown", "click", "scroll", "touchstart"];
    events.forEach((ev) => window.addEventListener(ev, reset, { passive: true }));
    return () => {
      clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, reset));
    };
  }, [user, signOut]);

  // ---------- Auth actions ----------
  /** Enters the session unless the signed-in role differs from the portal the user chose (then signs out again). */
  const completeSignIn = (data: ApiLoginResponse, expectedRole?: UserRole): StoreResult => {
    if (expectedRole && mapApiRole(data.user.role) !== expectedRole) {
      void apiLogout();
      clearSession();
      return { ok: false, error: GENERIC_AUTH_ERROR, status: 401 };
    }
    enterSession(data);
    return { ok: true };
  };

  const startLogin = async (userCode: string, password: string, role: UserRole): Promise<StoreResult<LoginStartResult>> => {
    try {
      const data = await apiLogin(userCode.trim(), password, role);
      if (isLoginTokens(data)) {
        const done = completeSignIn(data, role);
        return done.ok ? { ok: true, data: { signedIn: true } } : { ok: false, error: done.error, status: done.status };
      }
      if (!data?.mfaTicket) return { ok: false, error: "Sign-in could not start. Please try again." };
      return { ok: true, data: { signedIn: false, challenge: data } };
    } catch (e) {
      return fail(e);
    }
  };

  const requestLoginOtp = async (userCode: string, role: UserRole): Promise<StoreResult<OtpLoginChallenge>> => {
    try {
      const data = await apiRequestLoginOtp(userCode.trim(), role);
      if (!data?.mfaTicket) return { ok: false, error: "Could not send the code. Please try again." };
      return { ok: true, data };
    } catch (e) {
      return fail(e);
    }
  };

  const verifyLoginOtp = async (mfaTicket: string, otp: string, expectedRole?: UserRole): Promise<StoreResult> => {
    try {
      const data = await apiVerifyOtp(mfaTicket, otp.trim());
      return completeSignIn(data, expectedRole);
    } catch (e) {
      return fail(e);
    }
  };

  const resendOtp = async (mfaTicket: string): Promise<StoreResult<{ message: string }>> => {
    try {
      return { ok: true, data: await apiResendOtp(mfaTicket) };
    } catch (e) {
      return fail(e);
    }
  };

  const requestPasswordReset = async (userCode: string, role?: UserRole) => {
    try {
      return { ok: true, data: await apiForgotPassword(userCode.trim(), role) };
    } catch (e) {
      return fail<{ message: string; resetTicket: string; expiresAtUtc: string }>(e);
    }
  };

  const resetPassword = async (resetTicket: string, otp: string, newPassword: string) => {
    try {
      return { ok: true, data: await apiResetPassword(resetTicket, otp.trim(), newPassword) };
    } catch (e) {
      return fail<{ message: string }>(e);
    }
  };

  const changePassword = async (currentPassword: string, newPassword: string) => {
    try {
      const data = await apiChangePassword(currentPassword, newPassword);
      // The server invalidated every token of this user: clear locally and return to login.
      clearSession();
      wipeState();
      showToast(data?.message || "Password changed. Please sign in again.");
      return { ok: true, data };
    } catch (e) {
      return fail<{ message: string }>(e);
    }
  };

  // ---------- Helpers ----------
  const getLab = useCallback((id: string) => labs.find((l) => l.id === id), [labs]);
  const getOutlab = useCallback((id: string) => outs.find((o) => o.id === id), [outs]);

  const getOrderTotals = useCallback(
    (order: Order): OrderTotals => {
      if (order.totals) return order.totals;
      const buyer = labs.find((l) => l.id === order.lab);
      return calculateTotals(order, buyer?.state);
    },
    [labs]
  );

  const getLabDue = useCallback((labId: string) => labs.find((l) => l.id === labId)?.due ?? 0, [labs]);

  /** Runs an API call; on success optional resync + toast; on failure toast + failure result. */
  const run = async <T,>(
    fn: () => Promise<T>,
    opts: {
      success?: string | ((d: T) => string | null) | null;
      resync?: boolean;
      fallback?: string;
      /** Re-sync the lists after a 409 conflict (default true; the data on screen is stale). */
      resyncOnConflict?: boolean;
    } = {}
  ): Promise<StoreResult<T>> => {
    try {
      const data = await fn();
      if (opts.resync !== false) await resync();
      const msg = typeof opts.success === "function" ? opts.success(data) : opts.success;
      if (msg) showToast(msg);
      return { ok: true, data };
    } catch (e) {
      const r = fail<T>(e, opts.fallback);
      if (!r.confirmation) showToast(r.error || "Request failed.");
      if (r.status === 409 && !r.confirmation && opts.resyncOnConflict !== false && opts.resync !== false) {
        void resync();
      }
      return r;
    }
  };

  const invalid = <T,>(error: string): StoreResult<T> => {
    showToast(error);
    return { ok: false, error, status: 400 };
  };

  const portal = () => portalRoleOf(userRef.current?.role || "client");

  // ---------- Files / billing documents ----------
  const downloadInvoicePdf = (invoiceId: string) =>
    run(
      () => downloadAuthed(`/${portal()}/invoices/${encodeURIComponent(invoiceId)}/pdf`, `${invoiceId}.pdf`),
      { resync: false }
    );

  const downloadCreditNotePdf = (creditNoteId: string) =>
    run(
      () => downloadAuthed(`/${portal()}/credit-notes/${encodeURIComponent(creditNoteId)}/pdf`, `${creditNoteId}.pdf`),
      { resync: false }
    );

  const downloadReport = (sampleId: string, mode: "save" | "open" = "save") =>
    run(() => openReportLink(portal(), sampleId, mode), { resync: false });

  const downloadCsvTemplate = (kind: CsvTemplateKind) => {
    const path =
      kind === "materials"
        ? "/admin/templates/materials.csv"
        : kind === "tests"
        ? "/admin/templates/tests.csv"
        : "/outlab/templates/tests.csv";
    const name = kind === "materials" ? "materials-template.csv" : "tests-template.csv";
    return run(() => downloadAuthed(path, name), { resync: false });
  };

  const listInvoices = async (filters: InvoiceFilters = {}): Promise<StoreResult<InvoiceDto[]>> => {
    try {
      const path = portal() === "admin" ? `/admin/invoices${toQuery({ ...filters })}` : "/lab/invoices";
      return { ok: true, data: (await apiRequest<InvoiceDto[]>(path)) || [] };
    } catch (e) {
      return fail(e);
    }
  };

  const listCreditNotes = async (filters: { labId?: string; take?: number } = {}): Promise<StoreResult<CreditNoteDto[]>> => {
    try {
      const path = portal() === "admin" ? `/admin/credit-notes${toQuery({ ...filters })}` : "/lab/credit-notes";
      return { ok: true, data: (await apiRequest<CreditNoteDto[]>(path)) || [] };
    } catch (e) {
      return fail(e);
    }
  };

  // ---------- Admin ----------
  const loadOverview = async (): Promise<StoreResult<AdminOverview>> => {
    try {
      const ov = await apiRequest<AdminOverview>("/admin/overview");
      const normalized = { ...ov, testsAwaitingReview: ov.testsAwaitingReview || [] };
      setOverview(normalized);
      return { ok: true, data: normalized };
    } catch (e) {
      return fail(e);
    }
  };

  const saveMaterial = (id: string | null, data: MaterialInput, opts?: SaveMaterialOptions | string[]) => {
    const options: SaveMaterialOptions = Array.isArray(opts) ? {} : opts || {};
    const current = id ? mats.find((m) => m.id === id) : undefined;
    const version = options.version ?? current?.version;
    const payload: Record<string, unknown> = {
      name: data.n.trim(),
      categoryId: data.c,
      packSize: data.pk.trim(),
      hsnCode: data.hsn.trim() || null,
      priceExclGst: Number(data.p),
      gstRate: Number(data.g),
      stock: Math.max(0, Math.floor(Number(data.st) || 0)),
    };
    if (id && typeof options.stockAdjustment === "number" && options.stockAdjustment !== 0) {
      payload.stockAdjustment = Math.trunc(options.stockAdjustment);
    }
    if (id && typeof version === "number") payload.version = version;
    return run(
      async () => {
        if (id) {
          await apiRequest(`/admin/materials/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(payload) });
          return { id };
        }
        const created = await apiRequest<MaterialDto>("/admin/materials", { method: "POST", body: JSON.stringify(payload) });
        return { id: created?.id || "" };
      },
      // The form reloads itself on 409 (BC-15) and keeps the modal open.
      { success: id ? "Material saved" : "Material added", resyncOnConflict: false }
    );
  };

  const uploadMaterialPhoto = (materialId: string, file: File) => {
    const err = validatePhotoFile(file);
    if (err) return Promise.resolve(invalid<{ id: string }>(err));
    const current = mats.find((m) => m.id === materialId);
    if ((current?.photoIds?.length || 0) >= 5) return Promise.resolve(invalid<{ id: string }>("A material can have at most 5 photos."));
    const form = new FormData();
    form.append("file", file);
    return run(() => uploadMultipart<{ id: string }>(`/admin/materials/${encodeURIComponent(materialId)}/photos`, form), {
      success: "Photo uploaded",
    });
  };

  const deleteMaterialPhoto = (materialId: string, photoId: string) =>
    run<undefined>(
      async () => {
        await apiRequest(`/admin/materials/${encodeURIComponent(materialId)}/photos/${encodeURIComponent(photoId)}`, {
          method: "DELETE",
        });
        // Drop every cached photo of this material; the re-sync loads the remaining ones again.
        const prefix = materialPhotoPath("admin", materialId, photoId).replace(/[^/]+$/, "");
        for (const path of [...acquiredPhotosRef.current]) {
          if (path.startsWith(prefix)) {
            acquiredPhotosRef.current.delete(path);
            releaseAuthedImage(path);
          }
        }
        delete photoSlotsRef.current[materialId];
        setPics((prev) => ({ ...prev, [materialId]: [] }));
        return undefined;
      },
      { success: "Photo removed" }
    );

  const toggleMaterial = (id: string) =>
    run(
      async () => {
        const res = await apiRequest<{ id: string; isActive: boolean }>(`/admin/materials/${encodeURIComponent(id)}/toggle`, {
          method: "PATCH",
        });
        setMats((prev) => prev.map((m) => (m.id === id ? { ...m, on: !!res.isActive } : m)));
        return res;
      },
      { resync: false }
    );

  const importMaterialsCsv = (file: File) => {
    const err = validateCsvFile(file);
    if (err) return Promise.resolve(invalid<ImportResult>(err));
    const form = new FormData();
    form.append("file", file);
    return run(
      async () => toImportResult(await uploadMultipart("/admin/materials/import", form)),
      { success: (r) => r.message || `${r.imported} materials imported, ${r.skipped} skipped` }
    );
  };

  const saveLab = (id: string | null, data: LabInput) => {
    const payload = {
      name: data.n.trim(),
      phone: data.ph.trim(),
      city: data.city.trim(),
      state: data.state.trim(),
      gstin: data.gst.trim().toUpperCase() || null,
      creditLimit: Math.max(0, Number(data.lim) || 0),
      stateCode: data.stateCode?.trim() || null,
    };
    return run(
      async () => {
        if (id) {
          await apiRequest(`/admin/labs/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(payload) });
          return { id };
        }
        const created = await apiRequest<LabDto>("/admin/labs", { method: "POST", body: JSON.stringify(payload) });
        return { id: created?.id || "" };
      },
      { success: id ? "Lab saved" : "Lab added. Send the user an invite to set a password." }
    );
  };

  const toggleLab = (id: string) =>
    run(
      async () => {
        const res = await apiRequest<{ id: string; isActive: boolean }>(`/admin/labs/${encodeURIComponent(id)}/toggle`, {
          method: "PATCH",
        });
        setLabs((prev) => prev.map((l) => (l.id === id ? { ...l, on: !!res.isActive } : l)));
        return res;
      },
      { resync: false }
    );

  const inviteLabUser = (labId: string) =>
    run(
      async () =>
        toInvite(await apiRequest(`/admin/labs/${encodeURIComponent(labId)}/invite`, { method: "POST" })),
      { resync: false, success: "Invite created. Copy the link now; it is shown only once." }
    );

  const syncClientMaster = () =>
    run(
      async () => {
        const raw = await apiRequest<Omit<ClientMasterSyncResult, "invites"> & { invites?: PasswordInvite[] | null }>(
          "/admin/labs/sync-client-master",
          { method: "POST", timeoutMs: 120000 }
        );
        return {
          created: raw.created,
          updated: raw.updated,
          deactivated: raw.deactivated,
          skipped: raw.skipped,
          errors: raw.errors || [],
          invites: (raw.invites || []).map(toInvite),
        } as ClientMasterSyncResult;
      },
      { success: (r) => `Client Master sync: ${r.created} added, ${r.updated} updated, ${r.deactivated} turned off` }
    );

  const saveOutlab = (id: string | null, data: OutlabInput) => {
    const payload: Record<string, unknown> = {
      name: data.n.trim(),
      phone: data.ph.trim(),
      city: data.city.trim(),
      state: data.state.trim(),
      accreditation: data.ac.trim(),
      bankAccountName: data.bankAccountName?.trim() || null,
      bankIfsc: data.bankIfsc?.trim().toUpperCase() || null,
    };
    // null/undefined keeps the stored number; "" clears bank details.
    if (typeof data.bankAccountNumber === "string") payload.bankAccountNumber = data.bankAccountNumber.replace(/\s+/g, "");
    return run(
      async () => {
        if (id) {
          await apiRequest(`/admin/outlabs/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(payload) });
          return { id };
        }
        const created = await apiRequest<OutlabDto>("/admin/outlabs", { method: "POST", body: JSON.stringify(payload) });
        return { id: created?.id || "" };
      },
      { success: id ? "Outlab saved" : "Outlab added. Send the user an invite to set a password." }
    );
  };

  const toggleOutlab = (id: string) =>
    run(
      async () => {
        const res = await apiRequest<{ id: string; isActive: boolean }>(`/admin/outlabs/${encodeURIComponent(id)}/toggle`, {
          method: "PATCH",
        });
        setOuts((prev) => prev.map((o) => (o.id === id ? { ...o, on: !!res.isActive } : o)));
        return res;
      },
      { resync: false }
    );

  const inviteOutlabUser = (outlabId: string) =>
    run(
      async () =>
        toInvite(await apiRequest(`/admin/outlabs/${encodeURIComponent(outlabId)}/invite`, { method: "POST" })),
      { resync: false, success: "Invite created. Copy the link now; it is shown only once." }
    );

  const listOutlabDocuments = async (outlabId: string): Promise<StoreResult<OutlabDocument[]>> => {
    try {
      return { ok: true, data: (await apiRequest<OutlabDocument[]>(`/admin/outlabs/${encodeURIComponent(outlabId)}/documents`)) || [] };
    } catch (e) {
      return fail(e);
    }
  };

  const uploadOutlabDocument = (outlabId: string, input: OutlabDocumentInput) => {
    const err = validateDocumentFile(input.file);
    if (err) return Promise.resolve(invalid<OutlabDocument>(err));
    const form = new FormData();
    form.append("file", input.file);
    form.append("type", input.type);
    if (input.title?.trim()) form.append("title", input.title.trim());
    if (input.expiresOn) form.append("expiresOn", input.expiresOn);
    return run(
      () => uploadMultipart<OutlabDocument>(`/admin/outlabs/${encodeURIComponent(outlabId)}/documents`, form),
      { resync: false, success: "Document uploaded" }
    );
  };

  const deleteOutlabDocument = (outlabId: string, docId: string) =>
    run<undefined>(
      async () => {
        await apiRequest(`/admin/outlabs/${encodeURIComponent(outlabId)}/documents/${encodeURIComponent(docId)}`, {
          method: "DELETE",
        });
        return undefined;
      },
      { resync: false, success: "Document deleted" }
    );

  const downloadOutlabDocument = (outlabId: string, docId: string, fileName?: string) =>
    run(
      () =>
        downloadAuthed(
          `/admin/outlabs/${encodeURIComponent(outlabId)}/documents/${encodeURIComponent(docId)}/file`,
          fileName || `${docId}`
        ),
      { resync: false }
    );

  const recordOutlabSettlement = (outlabId: string, input: OutlabSettlementInput) => {
    if (!(Number(input.amount) > 0)) return Promise.resolve(invalid<OutlabSettlement>("Enter an amount above 0."));
    if (!input.reference.trim()) return Promise.resolve(invalid<OutlabSettlement>("Enter the payment reference."));
    return run(
      () =>
        apiRequest<OutlabSettlement>(`/admin/outlabs/${encodeURIComponent(outlabId)}/settlements`, {
          method: "POST",
          body: JSON.stringify({ amount: Number(input.amount), reference: input.reference.trim(), paidOnUtc: input.paidOnUtc }),
        }),
      { success: "Settlement recorded" }
    );
  };

  const listOutlabSettlements = async (outlabId: string): Promise<StoreResult<OutlabSettlement[]>> => {
    try {
      return { ok: true, data: (await apiRequest<OutlabSettlement[]>(`/admin/outlabs/${encodeURIComponent(outlabId)}/settlements`)) || [] };
    } catch (e) {
      return fail(e);
    }
  };

  const saveTest = (id: string | null, data: Partial<LabTest>, opts: SaveTestOptions = {}) => {
    const isOutlab = userRef.current?.role === "outlab";
    if (isOutlab) {
      const payload = {
        name: (data.n || "").trim(),
        department: (data.d || "").trim(),
        sampleAndStorage: (data.sm || "").trim(),
        tatDays: Number(data.days) || 3,
        outlabRate: Number(data.c) || 0,
      };
      return run(
        async () => {
          const path = id ? `/outlab/my-tests/${encodeURIComponent(id)}` : "/outlab/my-tests";
          const res = await apiRequest<TestForOutlabDto>(path, { method: id ? "PUT" : "POST", body: JSON.stringify(payload) });
          return { id: res?.id || id || "" };
        },
        {
          success: (r) => {
            const t = tests.find((x) => x.id === r.id);
            return id && t?.approvedByAdmin ? "Saved. AVMLabs will review the change before it goes live." : "Saved";
          },
        }
      );
    }
    // FC-16: an explicit outlab is required.
    if (!data.ol) return Promise.resolve(invalid<{ id: string }>("Choose the outlab for this test."));
    const labPrice = data.p === null || data.p === undefined || Number.isNaN(Number(data.p)) || Number(data.p) <= 0 ? null : Number(data.p);
    const payload = {
      outlabId: data.ol,
      name: (data.n || "").trim(),
      department: (data.d || "").trim(),
      sampleAndStorage: (data.sm || "").trim(),
      tatDays: Number(data.days) || 3,
      outlabRate: Number(data.c) || 0,
      labPrice,
      sacCode: data.sac?.trim() || settings.defaultTestSacCode || undefined,
      gstRate: data.g ?? settings.defaultTestGstRate,
      confirmBelowCost: !!opts.confirmBelowCost,
    };
    return run(
      async () => {
        const path = id ? `/admin/tests/${encodeURIComponent(id)}` : "/admin/tests";
        const res = await apiRequest<TestAdminDto>(path, { method: id ? "PUT" : "POST", body: JSON.stringify(payload) });
        return { id: res?.id || id || "" };
      },
      { success: "Test saved" }
    );
  };

  const setLabPrice = (testId: string, price: number, confirmBelowCost = false) => {
    if (!(Number(price) > 0)) return Promise.resolve(invalid<TestPriceResult>("Lab price must be more than 0."));
    return run(
      () =>
        apiRequest<TestPriceResult>(`/admin/tests/${encodeURIComponent(testId)}/price`, {
          method: "PATCH",
          body: JSON.stringify({ labPrice: Number(price), confirmBelowCost }),
        }),
      { success: "Lab price saved" }
    );
  };

  const approveTest = (testId: string, labPrice?: number | null, confirmBelowCost = false) => {
    if (labPrice !== undefined && labPrice !== null && !(Number(labPrice) > 0)) {
      return Promise.resolve(invalid<TestPriceResult>("Lab price must be more than 0."));
    }
    return run(
      () =>
        apiRequest<TestPriceResult>(`/admin/tests/${encodeURIComponent(testId)}/approve`, {
          method: "PATCH",
          body: JSON.stringify({ labPrice: labPrice ?? null, confirmBelowCost }),
        }),
      { success: "Change approved" }
    );
  };

  const toggleTest = (id: string) => {
    const isOutlab = userRef.current?.role === "outlab";
    const path = isOutlab ? `/outlab/my-tests/${encodeURIComponent(id)}/toggle` : `/admin/tests/${encodeURIComponent(id)}/toggle`;
    return run(
      async () => {
        const res = await apiRequest<{ id: string; isActive: boolean; isLive?: boolean; adminActive?: boolean }>(path, {
          method: "PATCH",
        });
        setTests((prev) =>
          prev.map((t) =>
            t.id === id
              ? isOutlab
                ? { ...t, on: !!res.isActive, isLive: !!res.isLive }
                : { ...t, on: !!res.isActive, adminActive: res.adminActive ?? t.adminActive }
              : t
          )
        );
        return res;
      },
      { resync: !isOutlab }
    );
  };

  const importTestsCsv = (outlabId: string, file: File, isAdmin: boolean) => {
    const err = validateCsvFile(file);
    if (err) return Promise.resolve(invalid<ImportResult>(err));
    if (isAdmin && !outlabId) return Promise.resolve(invalid<ImportResult>("Choose the outlab for the imported tests."));
    const form = new FormData();
    form.append("file", file);
    if (isAdmin) form.append("outlabId", outlabId);
    return run(
      async () => toImportResult(await uploadMultipart(isAdmin ? "/admin/tests/import" : "/outlab/my-tests/import", form)),
      { success: (r) => r.message || `${r.imported} tests imported, ${r.skipped} skipped` }
    );
  };

  const advanceMaterialOrder = (orderId: string) =>
    run(
      () =>
        apiRequest<{ id: string; status: number; statusLabel: string }>(
          `/admin/orders/materials/${encodeURIComponent(orderId)}/advance`,
          { method: "PATCH" }
        ),
      { success: (r) => `${orderId}: ${r.statusLabel}` }
    );

  /** BC-18: Admin soft cancel (stock restored; credit note when it was paid). */
  const cancelMaterialOrderAdmin = (orderId: string, reason: string) => {
    const text = (reason || "").trim();
    const err = validateCancelReason(text);
    if (err) return Promise.resolve(invalid<AdminCancelOrderResponse>(err));
    return run(
      () =>
        apiRequest<AdminCancelOrderResponse>(`/admin/orders/materials/${encodeURIComponent(orderId)}/cancel`, {
          method: "POST",
          body: JSON.stringify({ reason: text }),
        }),
      {
        success: (r) =>
          r.creditNoteNumber
            ? `${orderId} cancelled. Stock restored. Credit note ${r.creditNoteNumber} issued.`
            : `${orderId} cancelled. Stock restored.`,
      }
    );
  };

  const recordPayment = (kind: PaymentKind, orderId: string, input: RecordPaymentInput) => {
    if (!input.method.trim()) return Promise.resolve(invalid<RecordPaymentResponse>("Choose the payment method."));
    if (!input.reference.trim()) return Promise.resolve(invalid<RecordPaymentResponse>("Enter the payment reference (UTR, cheque no.)."));
    if (!(Number(input.amount) > 0)) return Promise.resolve(invalid<RecordPaymentResponse>("Enter the amount received."));
    return run(
      () =>
        apiRequest<RecordPaymentResponse>(`/admin/orders/${kind}/${encodeURIComponent(orderId)}/record-payment`, {
          method: "PATCH",
          body: JSON.stringify({
            method: input.method.trim(),
            amount: Number(input.amount),
            reference: input.reference.trim(),
            paidOnUtc: input.paidOnUtc,
          }),
        }),
      { success: `Payment recorded for ${orderId}` }
    );
  };

  const getSettings = async (): Promise<StoreResult<AppSettings>> => {
    try {
      return { ok: true, data: await apiRequest<AppSettings>("/admin/settings") };
    } catch (e) {
      return fail(e);
    }
  };

  const saveSettings = (s: AppSettings) => {
    const logo = (s.logoUrl || "").trim();
    if (logo && !logo.startsWith("/api/") && !/^https:\/\//i.test(logo)) {
      return Promise.resolve(invalid<AppSettings>("Logo URL must start with https:// (or upload a logo file)."));
    }
    return run(
      async () => {
        const saved = await apiRequest<AppSettings | undefined>("/admin/settings", {
          method: "PUT",
          body: JSON.stringify({ ...s, sellerGstin: (s.sellerGstin || "").trim().toUpperCase(), logoUrl: logo }),
        });
        await loadPublicSettings();
        return saved || s;
      },
      { resync: false, success: "Settings saved" }
    );
  };

  const uploadLogo = (file: File) => {
    const err = validateLogoFile(file);
    if (err) return Promise.resolve(invalid<{ logoUrl: string }>(err));
    const form = new FormData();
    form.append("file", file);
    return run(
      async () => {
        const res = await uploadMultipart<{ logoUrl: string }>("/admin/settings/logo", form);
        const safe = sanitizeLogoUrl(res.logoUrl);
        // The logo is cached for 1 hour: bust the cache for this session.
        if (safe) setLogoUrlState(`${safe}${safe.includes("?") ? "&" : "?"}v=${Date.now()}`);
        return res;
      },
      { resync: false, success: "Logo uploaded" }
    );
  };

  const deleteLogo = () =>
    run<undefined>(
      async () => {
        await apiRequest("/admin/settings/logo", { method: "DELETE" });
        setLogoUrlState(VSOFT_LOGO_URL);
        await loadPublicSettings();
        return undefined;
      },
      { resync: false, success: "Logo removed" }
    );

  const listAuditLogs = async (filters: AuditLogFilters = {}): Promise<StoreResult<Paged<AuditLogEntry>>> => {
    try {
      const query = { ...filters, pageSize: filters.pageSize ?? (filters.page ? 50 : undefined) };
      const { data, headers } = await apiRequestWithHeaders<AuditLogEntry[]>(`/admin/audit-logs${toQuery(query)}`);
      const items = data || [];
      const total = Number(headers.get("X-Total-Count"));
      return { ok: true, data: { items, total: Number.isFinite(total) && headers.has("X-Total-Count") ? total : items.length } };
    } catch (e) {
      return fail(e);
    }
  };

  // ---------- Lab ----------
  const updateCart = (matId: string, delta: number) => {
    const mat = mats.find((m) => m.id === matId);
    if (!mat) return;
    setCart((prev) => {
      const nextQty = (prev[matId] || 0) + delta;
      if (nextQty <= 0) {
        const copy = { ...prev };
        delete copy[matId];
        return copy;
      }
      if (nextQty > mat.st) {
        showToast(`Only ${mat.st} in stock`);
        return prev;
      }
      return { ...prev, [matId]: nextQty };
    });
  };

  const removeFromCart = (matId: string) => {
    setCart((prev) => {
      const copy = { ...prev };
      delete copy[matId];
      return copy;
    });
  };

  /**
   * BC-18: "Order again". The server returns the previous items with quantity =
   * min(previous, current stock) at current prices; nothing is created. The cart
   * gets those quantities; the order is placed with placeMaterialOrder as usual.
   */
  const reorderMaterials = (orderId: string) =>
    run(
      async () => {
        const res = await apiRequest<ReorderResultDto>(
          `/lab/orders/materials/${encodeURIComponent(orderId)}/reorder`,
          { method: "POST" }
        );
        const items = (res?.items || []).filter((i) => i.materialId && Math.floor(Number(i.quantity)) > 0);
        if (items.length) {
          setCart((prev) => {
            const next = { ...prev };
            for (const i of items) next[i.materialId] = Math.floor(Number(i.quantity));
            return next;
          });
          setActiveTab("cart");
        }
        return { sourceOrderId: res?.sourceOrderId || orderId, items: res?.items || [], unavailable: res?.unavailable || [] };
      },
      {
        success: (r) => {
          const added = r.items.filter((i) => i.quantity > 0).length;
          const capped = r.items.filter((i) => i.capped && i.quantity > 0);
          const parts: string[] = [];
          parts.push(added ? `${added} item(s) from ${r.sourceOrderId} added to the cart.` : "None of the items can be ordered right now.");
          if (capped.length) {
            parts.push(
              `Reduced to the stock available: ${capped.map((i) => `${i.name} (${i.quantity} of ${i.previousQuantity})`).join(", ")}.`
            );
          }
          if (r.unavailable.length) parts.push(`${r.unavailable.length} item(s) are no longer available.`);
          return parts.join(" ");
        },
      }
    );

  /** Lab orders that can be paid online now (unpaid, window open, no payment in progress). */
  const listPayableOrders = async (): Promise<StoreResult<PayableOrderDto[]>> => {
    try {
      return { ok: true, data: (await apiRequest<PayableOrderDto[]>("/lab/payable-orders")) || [] };
    } catch (e) {
      return fail(e);
    }
  };

  /** Client-side credit pre-check (server re-checks under a row lock). */
  const creditBlock = (lab: Lab | undefined, total: number): string | null => {
    if (!lab) return "Lab profile is not loaded yet.";
    if (lab.lim <= 0) return "This lab has no credit limit. Choose Pay now.";
    if ((lab.due ?? 0) + total > lab.lim) return "This order exceeds your available credit limit. Choose Pay now.";
    return null;
  };

  const withOrderGuard = async <T,>(fn: () => Promise<StoreResult<T>>): Promise<StoreResult<T>> => {
    if (orderInFlightRef.current) return { ok: false, error: "The order is already being placed.", status: 409 };
    orderInFlightRef.current = true;
    setOrderInFlight(true);
    try {
      return await fn();
    } finally {
      orderInFlightRef.current = false;
      setOrderInFlight(false);
    }
  };

  const placeMaterialOrder = (po: string, mode: PaymentMode) =>
    withOrderGuard(async () => {
      const u = userRef.current;
      if (!u || u.role !== "client") return invalid<{ id: string; order: MaterialOrder; warning?: string }>("Sign in as a lab to order.");
      if (mode !== "now" && mode !== "credit") return invalid<{ id: string; order: MaterialOrder; warning?: string }>("Choose Pay now or Credit.");
      const items = Object.entries(cart)
        .map(([id, q]) => {
          const m = mats.find((x) => x.id === id);
          return m ? { id: m.id, n: m.n, pk: m.pk, hsn: m.hsn, q, p: m.p, g: m.g } : null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      if (!items.length) return invalid<{ id: string; order: MaterialOrder; warning?: string }>("Your cart is empty.");
      const lab = getLab(u.id);
      if (mode === "credit") {
        const block = creditBlock(lab, calculateTotals({ k: "m", it: items }, lab?.state).total);
        if (block) return invalid<{ id: string; order: MaterialOrder; warning?: string }>(block);
      }
      return run(
        async () => {
          const { data, headers } = await apiRequestWithHeaders<MaterialOrderDto>("/lab/orders/materials", {
            method: "POST",
            body: JSON.stringify({
              items: items.map((i) => ({ materialId: i.id, quantity: i.q })),
              poNumber: po.trim() || null,
              paymentMode: mode,
            }),
          });
          const order = mapMaterialOrder(data);
          setCart({});
          setActiveTab("material-orders");
          return { id: order.id, order, warning: headers.get("X-VMart-Warning") || undefined };
        },
        {
          success: (r) =>
            mode === "credit" ? `${r.id} placed on credit` : `${r.id} placed. Complete the payment to release it.`,
        }
      );
    });

  const placeTestOrder = (testIds: string[], patient: TestOrder["pat"], mode: PaymentMode) =>
    withOrderGuard(async () => {
      type R = { id: string; order: TestOrder; warning?: string };
      const u = userRef.current;
      if (!u || u.role !== "client") return invalid<R>("Sign in as a lab to order.");
      if (!testIds.length) return invalid<R>("Choose at least one test.");
      if (mode !== "now" && mode !== "credit") return invalid<R>("Choose Pay now or Credit.");
      if (!patient.ok) return invalid<R>("Patient consent is required.");
      const lab = getLab(u.id);
      if (mode === "credit") {
        const preview = testIds
          .map((tid) => tests.find((x) => x.id === tid))
          .filter((t): t is LabTest => !!t)
          .map((t) => ({ p: t.p ?? 0, g: t.g, s: 0 }));
        const block = creditBlock(lab, calculateTotals({ k: "t", sm: preview }, lab?.state).total);
        if (block) return invalid<R>(block);
      }
      return run(
        async () => {
          const { data, headers } = await apiRequestWithHeaders<TestOrderForLabDto>("/lab/orders/tests", {
            method: "POST",
            body: JSON.stringify({
              testIds,
              patient: {
                name: patient.n.trim(),
                age: Number(patient.age) || 0,
                sex: patient.sex,
                phone: patient.ph.trim() || null,
                sampleReference: patient.ref.trim(),
                referringDoctor: patient.dr.trim() || null,
                consentGiven: !!patient.ok,
              },
              paymentMode: mode,
            }),
          });
          const order = mapLabTestOrder(data);
          setActiveTab("test-orders");
          return { id: order.id, order, warning: headers.get("X-VMart-Warning") || undefined };
        },
        {
          success: (r) =>
            mode === "credit" ? `${r.id} placed on credit` : `${r.id} placed. Complete the payment to release it.`,
        }
      );
    });

  const cancelOrder = (orderId: string) => {
    const order = orders.find((o) => o.id === orderId);
    if (!order) return Promise.resolve(invalid<undefined>("Order not found."));
    const path =
      order.k === "m"
        ? `/lab/orders/materials/${encodeURIComponent(orderId)}/cancel`
        : `/lab/orders/tests/${encodeURIComponent(orderId)}/cancel`;
    return run<undefined>(
      async () => {
        await apiRequest(path, { method: "POST" });
        return undefined;
      },
      { success: `${orderId} cancelled` }
    );
  };

  const payOrders = (orderIds: string[], method?: string) => {
    if (!orderIds.length) return Promise.resolve(invalid<PaymentInitiateResponse>("Choose the orders to pay."));
    return run(
      () =>
        apiRequest<PaymentInitiateResponse>("/payments/initiate", {
          method: "POST",
          body: JSON.stringify({ orderIds, method: method || null }),
        }),
      // The browser never marks orders paid: only the gateway webhook (or Admin) does.
      { success: (r) => r.message || "Payment started. The order is marked paid when the gateway confirms it." }
    );
  };

  const devSimulateCapture = (paymentId: string, amountPaise?: number) =>
    run<undefined>(
      async () => {
        await apiRequest(`/payments/dev/simulate-capture/${encodeURIComponent(paymentId)}${toQuery({ amountPaise })}`, {
          method: "POST",
        });
        return undefined;
      },
      { success: "Simulated payment sent (development only)." }
    );

  const listPayments = async (): Promise<StoreResult<PaymentDto[]>> => {
    try {
      return { ok: true, data: (await apiRequest<PaymentDto[]>("/lab/payments")) || [] };
    } catch (e) {
      return fail(e);
    }
  };

  const markNotificationRead = async (id: string): Promise<StoreResult> => {
    try {
      await apiRequest(`/lab/notifications/${encodeURIComponent(id)}/read`, { method: "PATCH" });
      const now = new Date().toISOString();
      setNotifications((prev) => prev.map((n) => (n.id === id && !n.readAtUtc ? { ...n, readAtUtc: now } : n)));
      setUnreadCount((c) => Math.max(0, c - (notifications.some((n) => n.id === id && !n.readAtUtc) ? 1 : 0)));
      return { ok: true };
    } catch (e) {
      return fail(e);
    }
  };

  const markAllNotificationsRead = async (): Promise<StoreResult> => {
    try {
      await apiRequest("/lab/notifications/read-all", { method: "POST" });
      const now = new Date().toISOString();
      setNotifications((prev) => prev.map((n) => (n.readAtUtc ? n : { ...n, readAtUtc: now })));
      setUnreadCount(0);
      return { ok: true };
    } catch (e) {
      return fail(e);
    }
  };

  // ---------- Outlab ----------
  const findSample = (sampleId: string) => {
    for (const o of orders) {
      if (o.k !== "t") continue;
      const s = o.sm.find((x) => x.sid === sampleId);
      if (s) return s;
    }
    return undefined;
  };

  const updateSampleStatus = (sampleId: string, status: number, rejectionReason?: string) => {
    const sample = findSample(sampleId);
    let reason: string | null = null;
    if (status < 0) {
      reason = buildRejectionReason(rejectionReason || "");
      if (!reason) return Promise.resolve(invalid<SampleStatusResult>("Choose a rejection reason (Other: up to 300 characters)."));
    } else {
      if (status > 3) return Promise.resolve(invalid<SampleStatusResult>("Upload the report to mark it Report ready."));
      if (sample && status !== sample.s + 1) return Promise.resolve(invalid<SampleStatusResult>("Move the sample one step at a time."));
    }
    return run(
      () =>
        apiRequest<SampleStatusResult>(`/outlab/samples/${encodeURIComponent(sampleId)}/status`, {
          method: "PATCH",
          body: JSON.stringify({ status: status < 0 ? -1 : status, rejectionReason: reason }),
        }),
      {
        success: (r) =>
          status < 0
            ? `${sampleId}: Rejected${r.creditNoteNumber ? ` (credit note ${r.creditNoteNumber})` : ""}`
            : `${sampleId}: ${r.statusLabel || "updated"}`,
      }
    );
  };

  const uploadSampleReport = (sampleId: string, summary: string, file?: File) => {
    const text = (summary || "").trim();
    if (text.length > 4000) return Promise.resolve(invalid<SampleReportResult>("The result summary must be 4000 characters or fewer."));
    if (file) {
      const err = validateReportFile(file);
      if (err) return Promise.resolve(invalid<SampleReportResult>(err));
    }
    if (!file && !text) return Promise.resolve(invalid<SampleReportResult>("Add the report file or a result summary."));
    const sample = findSample(sampleId);
    if (sample && sample.s >= 0 && sample.s < 2) {
      return Promise.resolve(invalid<SampleReportResult>("Mark the sample as Received before uploading the report."));
    }
    const form = new FormData();
    form.append("resultSummary", text);
    if (file) form.append("file", file);
    return run(() => uploadMultipart<SampleReportResult>(`/outlab/samples/${encodeURIComponent(sampleId)}/report`, form), {
      success: `Report uploaded for ${sampleId}`,
    });
  };

  const exportSamplesCsv = (filters: OutlabSampleFilters = {}) =>
    run(
      () =>
        downloadAuthed(
          `/outlab/samples/export${toQuery({ ...filters })}`,
          `vmart-order-list-${formatIsoDate(Date.now())}.csv`
        ),
      { resync: false }
    );

  /** FO-09: full patient phone for one released sample (audited, 5 per minute). Keep it in component memory only. */
  const revealPatientPhone = async (sampleId: string): Promise<StoreResult<string>> => {
    try {
      const res = await apiRequest<PatientPhoneDto>(`/outlab/samples/${encodeURIComponent(sampleId)}/patient-phone`, {
        cache: "no-store",
      });
      return { ok: true, data: res?.patientPhone || "" };
    } catch (e) {
      const r = fail<string>(e);
      if (r.status === 429) {
        r.error = "You can show up to 5 phone numbers a minute. Please wait a minute and try again.";
      } else if (r.status === 404) {
        r.error = "The phone number is not available for this sample.";
      }
      showToast(r.error || "The phone number could not be shown.");
      return r;
    }
  };

  return (
    <VMartContext.Provider
      value={{
        user,
        activeTab,
        setActiveTab,
        logoUrl,
        setLogoUrl,
        settings,
        gstSlabs: settings.gstSlabs,
        serviceGstRates: settings.serviceGstRates,
        defaultTestGstRate: settings.defaultTestGstRate,
        defaultTestSacCode: settings.defaultTestSacCode,
        mats,
        labs,
        outs,
        tests,
        orders,
        pics,
        cart,
        overview,
        notifications,
        unreadCount,
        orderInFlight,
        toastMsg,
        showToast,
        authReady,
        apiConnected,
        startLogin,
        requestLoginOtp,
        verifyLoginOtp,
        resendOtp,
        requestPasswordReset,
        resetPassword,
        changePassword,
        signOut,
        refresh,
        getLab,
        getOutlab,
        getLabDue,
        getOrderTotals,
        downloadInvoicePdf,
        downloadCreditNotePdf,
        downloadReport,
        downloadCsvTemplate,
        listInvoices,
        listCreditNotes,
        loadOverview,
        saveMaterial,
        uploadMaterialPhoto,
        deleteMaterialPhoto,
        toggleMaterial,
        importMaterialsCsv,
        saveLab,
        toggleLab,
        inviteLabUser,
        syncClientMaster,
        saveOutlab,
        toggleOutlab,
        inviteOutlabUser,
        listOutlabDocuments,
        uploadOutlabDocument,
        deleteOutlabDocument,
        downloadOutlabDocument,
        recordOutlabSettlement,
        listOutlabSettlements,
        saveTest,
        setLabPrice,
        approveTest,
        toggleTest,
        importTestsCsv,
        advanceMaterialOrder,
        cancelMaterialOrderAdmin,
        recordPayment,
        getSettings,
        saveSettings,
        uploadLogo,
        deleteLogo,
        listAuditLogs,
        updateCart,
        removeFromCart,
        reorderMaterials,
        placeMaterialOrder,
        placeTestOrder,
        cancelOrder,
        payOrders,
        listPayableOrders,
        devSimulateCapture,
        listPayments,
        loadNotifications,
        markNotificationRead,
        markAllNotificationsRead,
        updateSampleStatus,
        uploadSampleReport,
        exportSamplesCsv,
        revealPatientPhone,
      }}
    >
      {children}
    </VMartContext.Provider>
  );
}

export function useVMart() {
  const ctx = useContext(VMartContext);
  if (!ctx) throw new Error("useVMart must be used within VMartProvider");
  return ctx;
}
