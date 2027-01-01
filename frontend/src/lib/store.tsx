"use client";

import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from "react";
import {
  Lab,
  LabTest,
  Material,
  MaterialOrder,
  Order,
  Outlab,
  TestOrder,
  TestSample,
  UserRole,
  UserSession,
} from "@/types/vmart";
import { NAV_ITEMS, VSOFT_LOGO_URL } from "./constants";
import { calculateTotals } from "./format";
import {
  apiLogin,
  apiRefreshSession,
  apiRequest,
  apiVerifyOtp,
  getLastActiveAt,
  getRefreshToken,
  getStoredActiveTab,
  getStoredSessionMeta,
  isAccessTokenValid,
  mapApiRole,
  setAccessToken,
  setStoredActiveTab,
  setStoredSessionMeta,
  setUnauthorizedHandler,
  touchLastActive,
} from "./api";

interface VMartContextValue {
  user: UserSession | null;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  logoUrl: string;
  setLogoUrl: (url: string) => void;
  defaultTestGstRate: number;
  defaultTestSacCode: string;
  mats: Material[];
  labs: Lab[];
  outs: Outlab[];
  tests: LabTest[];
  orders: Order[];
  pics: Record<string, string[]>;
  reportFiles: Record<string, File>;
  cart: Record<string, number>;
  toastMsg: string | null;
  showToast: (msg: string) => void;

  // Auth
  authReady: boolean;
  apiConnected: boolean;
  signIn: (role: UserRole, entityId?: string) => void;
  signInWithApi: (userCode: string, password: string, expectedRole?: UserRole) => Promise<{ ok: boolean; error?: string }>;
  verifyOtpWithApi: (userCode: string, otpCode: string, expectedRole?: UserRole) => Promise<{ ok: boolean; error?: string }>;
  signOut: () => void;

  // Helpers
  getLab: (id: string) => Lab | undefined;
  getOutlab: (id: string) => Outlab | undefined;
  getLabDue: (labId: string) => number;
  getOrderTotals: (order: Order) => ReturnType<typeof calculateTotals>;

  // Admin actions
  saveMaterial: (id: string | null, data: Omit<Material, "id" | "on">, photos: string[]) => void;
  toggleMaterial: (id: string) => void;
  importMaterials: (rows: Omit<Material, "id" | "on">[]) => number;
  importMaterialsCsv: (file: File) => Promise<{ imported: number; skipped: number } | null>;
  saveLab: (id: string | null, data: Omit<Lab, "id" | "on" | "src" | "code">) => void;
  toggleLab: (id: string) => void;
  saveOutlab: (id: string | null, data: Omit<Outlab, "id" | "on">) => string;
  toggleOutlab: (id: string) => void;
  saveTest: (id: string | null, data: Partial<LabTest>) => void;
  setLabPrice: (testId: string, price: number) => void;
  toggleTest: (id: string) => void;
  importTests: (outlabId: string, rows: Partial<LabTest>[], isAdmin: boolean) => number;
  importTestsCsv: (outlabId: string, file: File, isAdmin: boolean) => Promise<{ imported: number; skipped: number } | null>;
  advanceMaterialOrder: (orderId: string) => void;
  recordMaterialPayment: (orderId: string, method: string) => void;

  // Lab actions
  updateCart: (matId: string, delta: number) => void;
  removeFromCart: (matId: string) => void;
  reorderMaterials: (orderId: string) => void;
  placeMaterialOrder: (po: string, mode: "now" | "credit") => Promise<string | null>;
  placeTestOrder: (
    testIds: string[],
    patient: TestOrder["pat"],
    mode: "now" | "credit"
  ) => Promise<string | null>;
  cancelOrder: (orderId: string) => void;
  payOrders: (orderIds: string[], method: string) => void;

  // Outlab actions
  updateSampleStatus: (sampleId: string, status: number, rejectionReason?: string) => void;
  uploadSampleReport: (sampleId: string, summary: string, file?: File) => void;
}

const VMartContext = createContext<VMartContextValue | null>(null);

export function VMartProvider({ children }: { children: React.ReactNode }) {
  const seqRef = useRef(3000);
  const syncGenRef = useRef(0);
  const didRestoreRef = useRef(false);
  const nextId = (prefix: string) => `${prefix}${++seqRef.current}`;

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<UserSession | null>(null);
  const [activeTab, setActiveTabState] = useState<string>("");

  const setActiveTab = useCallback((tab: string) => {
    setActiveTabState(tab);
    setStoredActiveTab(tab);
  }, []);
  const [logoUrl, setLogoUrl] = useState<string>(VSOFT_LOGO_URL);
  const [defaultTestGstRate, setDefaultTestGstRate] = useState<number>(0);
  const [defaultTestSacCode, setDefaultTestSacCode] = useState<string>("");

  useEffect(() => {
    apiRequest<{
      logoUrl?: string;
      defaultTestGstRate?: number;
      defaultTestSacCode?: string;
    }>("/settings")
      .then((s) => {
        if (s.logoUrl && !/vsoft[-_]logo\.png/i.test(s.logoUrl)) {
          setLogoUrl(s.logoUrl);
        }
        if (typeof s.defaultTestGstRate === "number") setDefaultTestGstRate(s.defaultTestGstRate);
        if (s.defaultTestSacCode) setDefaultTestSacCode(s.defaultTestSacCode);
      })
      .catch(() => {
        // Keep empty defaults if settings API is temporarily unreachable
      });
  }, []);

  const [mats, setMats] = useState<Material[]>([]);
  const [labs, setLabs] = useState<Lab[]>([]);
  const [outs, setOuts] = useState<Outlab[]>([]);
  const [tests, setTests] = useState<LabTest[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [pics, setPics] = useState<Record<string, string[]>>({});
  const [reportFiles, setReportFiles] = useState<Record<string, File>>({});
  const [cart, setCart] = useState<Record<string, number>>({});
  const cartLoadedKeyRef = useRef<string | null>(null);
  const [apiConnected, setApiConnected] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Persist Lab cart across page refreshes (scoped per Lab user in sessionStorage)
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (user?.role !== "client" || !user.id) {
      cartLoadedKeyRef.current = null;
      return;
    }
    const key = `vmart_cart_${user.id}`;
    if (cartLoadedKeyRef.current !== key) {
      try {
        const raw = sessionStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, number>;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            setCart(parsed);
          }
        }
      } catch {
        // Ignore malformed saved cart
      }
      cartLoadedKeyRef.current = key;
    }
  }, [user]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (user?.role !== "client" || !user.id) return;
    const key = `vmart_cart_${user.id}`;
    if (cartLoadedKeyRef.current !== key) return;
    try {
      if (Object.keys(cart).length > 0) {
        sessionStorage.setItem(key, JSON.stringify(cart));
      } else {
        sessionStorage.removeItem(key);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [cart, user]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 3200);
  }, []);

  const getLab = useCallback((id: string) => labs.find((l) => l.id === id), [labs]);
  const getOutlab = useCallback((id: string) => outs.find((o) => o.id === id), [outs]);

  const getOrderTotals = useCallback(
    (order: Order) => {
      const buyer = labs.find((l) => l.id === order.lab);
      return calculateTotals(order, buyer?.state);
    },
    [labs]
  );

  const getLabDue = useCallback(
    (labId: string) =>
      orders
        .filter((o) => o.lab === labId && !o.paid)
        .reduce((sum, o) => sum + getOrderTotals(o).total, 0),
    [orders, getOrderTotals]
  );

  const signIn = (role: UserRole, entityId = "") => {
    setUser({ role, id: role === "admin" ? "" : entityId });
    setCart({});
    if (role === "admin") setActiveTab("overview");
    else if (role === "client") setActiveTab("shop");
    else setActiveTab("samples");
  };

  const syncRoleDataFromApi = async (role: UserRole, entityId?: string, gen = syncGenRef.current) => {
    if (role === "admin") {
      const [matsApi, labsApi, outsApi, testsApi, moApi, toApi] = await Promise.all([
        apiRequest<any[]>("/admin/materials"),
        apiRequest<any[]>("/admin/labs"),
        apiRequest<any[]>("/admin/outlabs"),
        apiRequest<any[]>("/admin/tests"),
        apiRequest<any[]>("/admin/orders/materials"),
        apiRequest<any[]>("/admin/orders/tests"),
      ]);
      if (syncGenRef.current !== gen) return;
      setMats(matsApi.map((m) => ({ id: m.id, c: m.categoryId, n: m.name, pk: m.packSize, hsn: m.hsnCode, g: Number(m.gstRate), p: Number(m.priceExclGst), st: m.stock, on: m.isActive })));
      setLabs(labsApi.map((l) => ({ id: l.id, n: l.name, city: l.city, state: l.state, src: l.source, code: l.clientCode, ph: l.phone, gst: l.gstin, lim: Number(l.creditLimit), on: l.isActive })));
      setOuts(outsApi.map((o) => ({ id: o.id, n: o.name, city: o.city, state: o.state, ac: o.accreditation, ph: o.phone, on: o.isActive })));
      setTests(testsApi.map((t) => ({ id: t.id, ol: t.outlabId, n: t.name, d: t.department, sm: t.sampleAndStorage, sac: t.sacCode, g: Number(t.gstRate), days: t.tatDays, c: Number(t.outlabRate), p: t.labPrice == null ? null : Number(t.labPrice), on: t.isActive })));
      const matOrders: MaterialOrder[] = moApi.map((o) => ({
        id: o.id, k: "m", lab: o.labId, on: new Date(o.orderedAtUtc).getTime(), s: o.status, paid: o.paid, how: o.paymentMethod || undefined, po: o.poNumber || undefined,
        it: (o.items || []).map((i: any) => ({ id: i.materialId, n: i.name, pk: i.packSize, hsn: i.hsnCode, q: i.quantity, p: Number(i.unitPrice), g: Number(i.gstRate) })),
      }));
      const grouped = new Map<string, TestOrder>();
      for (const s of toApi) {
        if (!grouped.has(s.orderId)) {
          grouped.set(s.orderId, {
            id: s.orderId, k: "t", lab: s.labId, on: new Date(s.orderedAtUtc).getTime(), paid: !!s.paid,
            pat: { n: "Patient (redacted in list)", age: 0, sex: "-", ph: "", ref: s.orderId, dr: "" }, sm: [],
          });
        }
        grouped.get(s.orderId)!.sm.push({
          sid: s.sampleId, n: s.testName, sm: s.sampleAndStorage, sac: s.sacCode, g: Number(s.gstRate),
          ol: s.outlabId, p: Number(s.labPrice), c: Number(s.outlabRate), s: s.status, why: s.rejectionReason || undefined, res: s.resultSummary || "", file: s.reportFileName || "",
        });
      }
      setOrders([...matOrders, ...grouped.values()]);
    } else if (role === "client") {
      const [profile, outsApi, matsApi, testsApi, moApi, toApi] = await Promise.all([
        apiRequest<any>("/lab/profile"),
        apiRequest<any[]>("/lab/outlabs"),
        apiRequest<any[]>("/lab/materials"),
        apiRequest<any[]>("/lab/tests"),
        apiRequest<any[]>("/lab/orders/materials"),
        apiRequest<any[]>("/lab/orders/tests"),
      ]);
      if (syncGenRef.current !== gen) return;
      setLabs((prev) => {
        const mapped: Lab = { id: profile.id, n: profile.name, city: profile.city, state: profile.state, src: profile.source, code: profile.clientCode, ph: profile.phone, gst: profile.gstin, lim: Number(profile.creditLimit), on: profile.isActive };
        return [mapped, ...prev.filter((x) => x.id !== mapped.id)];
      });
      setOuts(outsApi.map((o) => ({ id: o.id, n: o.name, city: o.city, state: o.state, ac: o.accreditation, ph: "", on: o.isActive })));
      setMats(matsApi.map((m) => ({ id: m.id, c: m.categoryId, n: m.name, pk: m.packSize, hsn: m.hsnCode, g: Number(m.gstRate), p: Number(m.priceExclGst), st: m.stock, on: m.isActive })));
      setTests(testsApi.map((t) => ({ id: t.id, ol: t.outlabId, n: t.name, d: t.department, sm: t.sampleAndStorage, sac: t.sacCode, g: Number(t.gstRate), days: t.tatDays, c: 0, p: Number(t.labPrice), on: true })));
      const matOrders: MaterialOrder[] = moApi.map((o) => ({
        id: o.id, k: "m", lab: o.labId, on: new Date(o.orderedAtUtc).getTime(), s: o.status, paid: o.paid, how: o.paymentMethod || undefined, po: o.poNumber || undefined,
        it: (o.items || []).map((i: any) => ({ id: i.materialId, n: i.name, pk: i.packSize, hsn: i.hsnCode, q: i.quantity, p: Number(i.unitPrice), g: Number(i.gstRate) })),
      }));
      const testOrders: TestOrder[] = toApi.map((o) => ({
        id: o.id, k: "t", lab: o.labId, on: new Date(o.orderedAtUtc).getTime(), paid: o.paid, how: o.paymentMethod || undefined,
        pat: { n: o.patientName, age: o.patientAge, sex: o.patientSex, ph: o.patientPhone, ref: o.sampleReference, dr: o.referringDoctor },
        sm: (o.samples || []).map((s: any) => ({
          sid: s.sampleId, n: s.testName, sm: s.sampleAndStorage, sac: s.sacCode, g: Number(s.gstRate),
          ol: s.outlabId, p: Number(s.labPrice), c: 0, s: s.status, why: s.rejectionReason || undefined, res: s.resultSummary || "", file: s.hasReport ? "report" : "",
        })),
      }));
      setOrders([...matOrders, ...testOrders]);
    } else {
      const [profile, samplesApi, testsApi] = await Promise.all([
        apiRequest<any>("/outlab/profile"),
        apiRequest<any[]>("/outlab/samples"),
        apiRequest<any[]>("/outlab/my-tests"),
      ]);
      if (syncGenRef.current !== gen) return;
      const myOutlabId = entityId || profile.id;
      setOuts([{ id: profile.id, n: profile.name, city: profile.city, state: profile.state, ac: profile.accreditation, ph: "", on: profile.isActive }]);
      setTests(testsApi.map((t) => ({ id: t.id, ol: myOutlabId, n: t.name, d: t.department, sm: t.sampleAndStorage, sac: t.sacCode, g: Number(t.gstRate), days: t.tatDays, c: Number(t.outlabRate), p: t.isApprovedByAdmin ? 1 : null, on: t.isActive })));
      const grouped = new Map<string, TestOrder>();
      for (const s of samplesApi) {
        if (!grouped.has(s.orderId)) {
          grouped.set(s.orderId, {
            id: s.orderId, k: "t", lab: s.sentByLab, on: new Date(s.orderedAtUtc).getTime(), paid: false,
            pat: { n: s.patientName, age: s.patientAge, sex: s.patientSex, ph: s.patientPhone, ref: s.sampleReference, dr: s.referringDoctor }, sm: [],
          });
        }
        grouped.get(s.orderId)!.sm.push({
          sid: s.sampleId, n: s.testName, sm: s.sampleAndStorage, sac: s.sacCode, g: Number(s.gstRate),
          ol: myOutlabId, p: 0, c: Number(s.outlabRate), s: s.status, why: s.rejectionReason || undefined, res: s.resultSummary || "", file: s.hasReport ? "report" : "",
        });
      }
      setOrders([...grouped.values()]);
    }
  };

  const completeSignIn = (data: { user: { role: string; labId?: string | null; outlabId?: string | null } }) => {
    const role = mapApiRole(data.user.role);
    const entityId =
      role === "admin"
        ? ""
        : role === "client"
        ? data.user.labId || ""
        : data.user.outlabId || "";
    setStoredSessionMeta({ role, id: entityId });
    touchLastActive();
    setApiConnected(true);
    setUser({ role, id: entityId });
    setCart({});
    if (role === "admin") setActiveTab("overview");
    else if (role === "client") setActiveTab("shop");
    else setActiveTab("samples");
    const gen = ++syncGenRef.current;
    // Fire role data fetch non-blocking so login transition is instant
    void syncRoleDataFromApi(role, entityId, gen).catch((e: any) => {
      if (syncGenRef.current !== gen) return;
      showToast(e?.message || "Signed in, but failed to load live data.");
    });
  };

  const signInWithApi = async (
    userCode: string,
    password: string,
    expectedRole?: UserRole
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const data = await apiLogin(userCode, password, expectedRole);
      if (expectedRole && mapApiRole(data.user.role) !== expectedRole) {
        apiRequest("/auth/logout", { method: "POST" }).catch(() => {});
        setAccessToken(null);
        return { ok: false, error: "Invalid credentials or inactive account." };
      }
      completeSignIn(data);
      return { ok: true };
    } catch (e: any) {
      return { ok: false, error: e?.message || "Could not reach API server." };
    }
  };

  const verifyOtpWithApi = async (
    userCode: string,
    otpCode: string,
    expectedRole?: UserRole
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const data = await apiVerifyOtp(userCode, otpCode, expectedRole);
      if (expectedRole && mapApiRole(data.user.role) !== expectedRole) {
        apiRequest("/auth/logout", { method: "POST" }).catch(() => {});
        setAccessToken(null);
        return { ok: false, error: "Invalid credentials or inactive account." };
      }
      completeSignIn(data);
      return { ok: true };
    } catch (e: any) {
      return { ok: false, error: e?.message || "OTP verification failed." };
    }
  };

  const signOut = useCallback((reason?: string) => {
    syncGenRef.current += 1;
    if (apiConnected) {
      apiRequest("/auth/logout", { method: "POST" }).catch(() => {
        // Proceed with local sign-out even if token already expired
      });
    }
    setAccessToken(null);
    setApiConnected(false);
    setUser(null);
    setActiveTab("");
    // Wipe all sensitive in-memory patient/order/catalog data on logout
    setOrders([]);
    setMats([]);
    setLabs([]);
    setOuts([]);
    setTests([]);
    setPics({});
    setReportFiles({});
    if (typeof window !== "undefined" && user?.role === "client" && user.id) {
      sessionStorage.removeItem(`vmart_cart_${user.id}`);
    }
    cartLoadedKeyRef.current = null;
    setCart({});
    if (typeof reason === "string" && reason) showToast(reason);
  }, [apiConnected, showToast, user]);

  // Auto-logout on HTTP 401 (expired/revoked JWT)
  useEffect(() => {
    setUnauthorizedHandler(() => {
      signOut("Session expired. Please sign in again.");
    });
    return () => setUnauthorizedHandler(null);
  }, [signOut]);

  // Restore session on page refresh WITHOUT burning /auth/refresh rate limits
  useEffect(() => {
    if (didRestoreRef.current) return;
    didRestoreRef.current = true;

    const IDLE_MS = 15 * 60 * 1000;
    const defaultTabFor = (role: UserRole) =>
      role === "admin" ? "overview" : role === "client" ? "shop" : "samples";
    const pickSafeTab = (role: UserRole) => {
      const saved = getStoredActiveTab();
      const allowed = NAV_ITEMS[role].map((n) => n.id);
      return saved && allowed.includes(saved) ? saved : defaultTabFor(role);
    };

    const restore = async () => {
      const lastActive = getLastActiveAt();
      const hasAnyToken = isAccessTokenValid() || Boolean(getRefreshToken());
      if (!hasAnyToken) {
        setAuthReady(true);
        return;
      }

      // Strictly enforce the 15-minute idle timeout across refreshes
      if (lastActive > 0 && Date.now() - lastActive > IDLE_MS) {
        setAccessToken(null);
        setAuthReady(true);
        return;
      }

      // Fast path: access token is still valid — ZERO /auth/refresh network calls!
      const meta = getStoredSessionMeta();
      if (isAccessTokenValid(30) && meta) {
        touchLastActive();
        setApiConnected(true);
        setUser({ role: meta.role, id: meta.id });
        setActiveTab(pickSafeTab(meta.role));
        setAuthReady(true);
        const gen = ++syncGenRef.current;
        void syncRoleDataFromApi(meta.role, meta.id, gen).catch((e: any) => {
          if (syncGenRef.current !== gen) return;
          showToast(e?.message || "Failed to load live data.");
        });
        return;
      }

      // Fallback path: access token expired — call /auth/refresh ONCE
      if (getRefreshToken()) {
        const data = await apiRefreshSession();
        if (data?.user) {
          const role = mapApiRole(data.user.role);
          const entityId =
            role === "admin"
              ? ""
              : role === "client"
              ? data.user.labId || ""
              : data.user.outlabId || "";
          setStoredSessionMeta({ role, id: entityId });
          touchLastActive();
          setApiConnected(true);
          setUser({ role, id: entityId });
          setActiveTab(pickSafeTab(role));
          setAuthReady(true);
          const gen = ++syncGenRef.current;
          void syncRoleDataFromApi(role, entityId, gen).catch((e: any) => {
            if (syncGenRef.current !== gen) return;
            showToast(e?.message || "Failed to load live data.");
          });
          return;
        }
        setAccessToken(null);
      }

      setAuthReady(true);
    };

    void restore();
  }, [setActiveTab, showToast]);

  // Idle auto-logout after 15 minutes of inactivity
  useEffect(() => {
    if (!user) return;
    const IDLE_MS = 15 * 60 * 1000;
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

  // ---------- Admin ----------
  const saveMaterial = (
    id: string | null,
    data: Omit<Material, "id" | "on">,
    photos: string[]
  ) => {
    if (apiConnected) {
      const payload = {
        name: data.n,
        categoryId: data.c,
        packSize: data.pk,
        hsnCode: data.hsn,
        priceExclGst: data.p,
        gstRate: data.g,
        stock: data.st,
      };
      const req = id
        ? apiRequest(`/admin/materials/${id}`, { method: "PUT", body: JSON.stringify(payload) })
        : apiRequest<any>("/admin/materials", { method: "POST", body: JSON.stringify(payload) });
      req
        .then(async (res) => {
          const savedId = id || res?.id || "";
          if (savedId) setPics((prev) => ({ ...prev, [savedId]: photos }));
          if (user) await syncRoleDataFromApi(user.role);
          showToast("Saved");
        })
        .catch((e) => showToast(e?.message || "Failed to save material"));
      return;
    }
    showToast("Not connected to API.");
  };

  const toggleMaterial = (id: string) => {
    setMats((prev) => prev.map((m) => (m.id === id ? { ...m, on: !m.on } : m)));
    if (apiConnected) apiRequest(`/admin/materials/${id}/toggle`, { method: "PATCH" }).catch((e) => showToast(e.message));
  };

  const importMaterials = (rows: Omit<Material, "id" | "on">[]) => {
    const added = rows.map((r) => ({ id: nextId("m"), on: true, ...r }));
    setMats((prev) => [...added, ...prev]);
    return added.length;
  };

  const importMaterialsCsv = async (file: File) => {
    if (!apiConnected) {
      showToast("Not connected to API.");
      return null;
    }
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await apiRequest<{ imported: number; skipped: number; message?: string }>(
        "/admin/materials/import",
        { method: "POST", body: fd }
      );
      if (user) await syncRoleDataFromApi(user.role, user.id);
      showToast(res.message || `${res.imported} materials imported`);
      return { imported: res.imported, skipped: res.skipped };
    } catch (e: any) {
      showToast(e?.message || "Failed to import materials CSV");
      return null;
    }
  };

  const saveLab = (
    id: string | null,
    data: Omit<Lab, "id" | "on" | "src" | "code">
  ) => {
    if (apiConnected) {
      const payload = {
        name: data.n,
        phone: data.ph,
        city: data.city,
        state: data.state,
        gstin: data.gst,
        creditLimit: data.lim,
      };
      const req = id
        ? apiRequest(`/admin/labs/${id}`, { method: "PUT", body: JSON.stringify(payload) })
        : apiRequest("/admin/labs", { method: "POST", body: JSON.stringify(payload) });
      req
        .then(async () => {
          if (user) await syncRoleDataFromApi(user.role);
          showToast("Saved");
        })
        .catch((e) => showToast(e?.message || "Failed to save lab"));
      return;
    }
    showToast("Not connected to API.");
  };

  const toggleLab = (id: string) => {
    setLabs((prev) => prev.map((l) => (l.id === id ? { ...l, on: !l.on } : l)));
    if (apiConnected) apiRequest(`/admin/labs/${id}/toggle`, { method: "PATCH" }).catch((e) => showToast(e.message));
  };

  const saveOutlab = (id: string | null, data: Omit<Outlab, "id" | "on">) => {
    const targetId = id || "";
    if (apiConnected) {
      const payload = {
        name: data.n,
        phone: data.ph,
        city: data.city,
        state: data.state,
        accreditation: data.ac,
      };
      const req = id
        ? apiRequest(`/admin/outlabs/${id}`, { method: "PUT", body: JSON.stringify(payload) })
        : apiRequest("/admin/outlabs", { method: "POST", body: JSON.stringify(payload) });
      req
        .then(async () => {
          if (user) await syncRoleDataFromApi(user.role);
          showToast(id ? "Saved" : "Outlab added");
        })
        .catch((e) => showToast(e?.message || "Failed to save outlab"));
      return targetId;
    }
    showToast("Not connected to API.");
    return targetId;
  };

  const toggleOutlab = (id: string) => {
    setOuts((prev) => prev.map((o) => (o.id === id ? { ...o, on: !o.on } : o)));
    if (apiConnected) apiRequest(`/admin/outlabs/${id}/toggle`, { method: "PATCH" }).catch((e) => showToast(e.message));
  };

  const saveTest = (id: string | null, data: Partial<LabTest>) => {
    if (apiConnected) {
      const isOutlab = user?.role === "outlab";
      const path = isOutlab
        ? (id ? `/outlab/my-tests/${id}` : "/outlab/my-tests")
        : (id ? `/admin/tests/${id}` : "/admin/tests");
      const payload = isOutlab
        ? {
            name: data.n || "",
            department: data.d || "",
            sampleAndStorage: data.sm || "",
            tatDays: data.days || 3,
            outlabRate: data.c || 0,
          }
        : {
            outlabId: data.ol || outs[0]?.id || "",
            name: data.n || "",
            department: data.d || "",
            sampleAndStorage: data.sm || "",
            tatDays: data.days || 3,
            outlabRate: data.c || 0,
            labPrice: data.p ?? null,
            sacCode: data.sac || defaultTestSacCode || undefined,
            gstRate: data.g ?? (defaultTestGstRate || undefined),
          };
      apiRequest(path, { method: id ? "PUT" : "POST", body: JSON.stringify(payload) })
        .then(async () => {
          if (user) await syncRoleDataFromApi(user.role, user.id);
          showToast("Saved");
        })
        .catch((e) => showToast(e?.message || "Failed to save test"));
      return;
    }
    showToast("Not connected to API.");
  };

  const setLabPrice = (testId: string, price: number) => {
    setTests((prev) =>
      prev.map((t) => (t.id === testId ? { ...t, p: price } : t))
    );
    if (apiConnected) apiRequest(`/admin/tests/${testId}/price`, { method: "PATCH", body: JSON.stringify({ labPrice: price }) }).catch((e) => showToast(e.message));
    showToast("Lab price saved");
  };

  const toggleTest = (id: string) => {
    setTests((prev) => prev.map((t) => (t.id === id ? { ...t, on: !t.on } : t)));
    if (apiConnected) {
      const path = user?.role === "outlab" ? `/outlab/my-tests/${id}/toggle` : `/admin/tests/${id}/toggle`;
      apiRequest(path, { method: "PATCH" }).catch((e) => showToast(e.message));
    }
  };

  const importTests = (outlabId: string, rows: Partial<LabTest>[], isAdmin: boolean) => {
    const added: LabTest[] = rows.map((r) => ({
      id: nextId("t"),
      ol: outlabId,
      n: r.n || "",
      d: r.d || "",
      sm: r.sm || "",
      sac: r.sac || defaultTestSacCode,
      g: r.g ?? defaultTestGstRate,
      days: r.days || 3,
      c: r.c || 0,
      p: isAdmin && r.p != null ? r.p : null,
      on: true,
    }));
    setTests((prev) => [...added, ...prev]);
    return added.length;
  };

  const importTestsCsv = async (outlabId: string, file: File, isAdmin: boolean) => {
    if (!apiConnected) {
      showToast("Not connected to API.");
      return null;
    }
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (isAdmin) fd.append("outlabId", outlabId);
      const path = isAdmin ? `/admin/tests/import` : `/outlab/my-tests/import`;
      const res = await apiRequest<{ imported: number; skipped: number; message?: string }>(
        path,
        { method: "POST", body: fd }
      );
      if (user) await syncRoleDataFromApi(user.role, user.id);
      showToast(res.message || `${res.imported} tests imported`);
      return { imported: res.imported, skipped: res.skipped };
    } catch (e: any) {
      showToast(e?.message || "Failed to import tests CSV");
      return null;
    }
  };

  const advanceMaterialOrder = (orderId: string) => {
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId && o.k === "m" ? { ...o, s: Math.min(4, o.s + 1) } : o))
    );
    if (apiConnected) apiRequest(`/admin/orders/materials/${orderId}/advance`, { method: "PATCH" }).catch((e) => showToast(e.message));
  };

  const recordMaterialPayment = (orderId: string, method: string) => {
    const prevOrders = orders;
    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId && o.k === "m"
          ? { ...o, paid: true, how: method || "Bank transfer" }
          : o
      )
    );
    if (apiConnected) {
      apiRequest(`/admin/orders/materials/${orderId}/record-payment`, {
        method: "PATCH",
        body: JSON.stringify({ method: method || "Bank transfer" }),
      })
        .then(() => showToast(`Payment recorded for ${orderId}`))
        .catch((e) => {
          setOrders(prevOrders);
          showToast(e?.message || "Failed to record payment");
        });
    } else {
      showToast("Not connected to API.");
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

  const reorderMaterials = (orderId: string) => {
    const order = orders.find((o) => o.id === orderId && o.k === "m") as MaterialOrder | undefined;
    if (!order) return;
    let missed = 0;
    const nextCart = { ...cart };
    for (const item of order.it) {
      const mat = mats.find((m) => m.id === item.id);
      if (mat && mat.on && mat.st > 0) {
        nextCart[item.id] = Math.min(mat.st, (nextCart[item.id] || 0) + item.q);
      } else {
        missed++;
      }
    }
    setCart(nextCart);
    setActiveTab("cart");
    if (missed) showToast(`${missed} item(s) are no longer available`);
  };

  const placeMaterialOrder = async (po: string, mode: "now" | "credit"): Promise<string | null> => {
    if (!user || user.role !== "client") return null;
    const lab = getLab(user.id);
    if (!lab) return null;

    const items = Object.entries(cart)
      .map(([id, q]) => {
        const m = mats.find((x) => x.id === id);
        if (!m) return null;
        return { id: m.id, n: m.n, pk: m.pk, hsn: m.hsn, q, p: m.p, g: m.g };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    if (!items.length) return null;

    const totals = calculateTotals({ k: "m", it: items }, lab.state);
    if (mode === "credit" && lab.lim > 0 && getLabDue(lab.id) + totals.total > lab.lim) {
      showToast("This order goes over the credit limit. Choose Pay now");
      return null;
    }

    if (!apiConnected) {
      showToast("Not connected to API.");
      return null;
    }

    try {
      const created = await apiRequest<{ id: string }>("/lab/orders/materials", {
        method: "POST",
        body: JSON.stringify({
          items: items.map((i) => ({ materialId: i.id, quantity: i.q })),
          poNumber: po.trim() || null,
          paymentMode: mode,
        }),
      });
      await syncRoleDataFromApi("client", user.id);
      setCart({});
      setActiveTab("material-orders");
      showToast(mode === "credit" ? `${created.id} placed on credit` : `${created.id} placed`);
      return created.id;
    } catch (e: any) {
      showToast(e?.message || "Failed to place material order");
      return null;
    }
  };

  const placeTestOrder = async (
    testIds: string[],
    patient: TestOrder["pat"],
    mode: "now" | "credit"
  ): Promise<string | null> => {
    if (!user || user.role !== "client") return null;
    const lab = getLab(user.id);
    if (!lab || !testIds.length) return null;

    const previewSamples = testIds
      .map((tid) => tests.find((x) => x.id === tid))
      .filter((t): t is NonNullable<typeof t> => !!t)
      .map((t) => ({ p: t.p ?? 0, g: t.g, s: 0 }));

    const totals = calculateTotals({ k: "t", sm: previewSamples }, lab.state);
    if (mode === "credit" && lab.lim > 0 && getLabDue(lab.id) + totals.total > lab.lim) {
      showToast("This order goes over the credit limit. Choose Pay now");
      return null;
    }

    if (!apiConnected) {
      showToast("Not connected to API.");
      return null;
    }

    try {
      const created = await apiRequest<{ id: string }>("/lab/orders/tests", {
        method: "POST",
        body: JSON.stringify({
          testIds,
          patient: {
            name: patient.n,
            age: patient.age,
            sex: patient.sex,
            phone: patient.ph,
            sampleReference: patient.ref,
            referringDoctor: patient.dr,
            consentGiven: !!patient.ok,
          },
          paymentMode: mode,
        }),
      });
      await syncRoleDataFromApi("client", user.id);
      setActiveTab("test-orders");
      showToast(mode === "credit" ? `${created.id} placed on credit` : `${created.id} placed`);
      return created.id;
    } catch (e: any) {
      showToast(e?.message || "Failed to place test order");
      return null;
    }
  };

  const cancelOrder = (orderId: string) => {
    const order = orders.find((o) => o.id === orderId);
    if (!order) return;
    if (apiConnected) {
      const path = order.k === "m" ? `/lab/orders/materials/${orderId}/cancel` : `/lab/orders/tests/${orderId}/cancel`;
      apiRequest(path, { method: "POST" })
        .then(async () => {
          await syncRoleDataFromApi("client");
          showToast(`${orderId} cancelled`);
        })
        .catch((e) => showToast(e?.message || "Failed to cancel order"));
      return;
    }
    showToast("Not connected to API.");
  };

  const payOrders = (orderIds: string[], method: string) => {
    if (apiConnected) {
      apiRequest<{ gatewayOrderId?: string }>("/payments/initiate", {
        method: "POST",
        body: JSON.stringify({ orderIds, method }),
      })
        .then(async (res) => {
          showToast(
            res?.gatewayOrderId
              ? `Payment initiated (${res.gatewayOrderId}). Gateway webhook will confirm paid status.`
              : "Payment initiated. Awaiting gateway webhook confirmation."
          );
          if (user) await syncRoleDataFromApi(user.role, user.id);
        })
        .catch((e) => showToast(e?.message || "Failed to initiate payment"));
      return;
    }
    showToast("Not connected to API.");
  };

  // ---------- Outlab ----------
  const updateSampleStatus = (
    sampleId: string,
    status: number,
    rejectionReason?: string
  ) => {
    if (apiConnected) {
      apiRequest(`/outlab/samples/${sampleId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status, rejectionReason }),
      })
        .then(async () => {
          await syncRoleDataFromApi("outlab", user?.id);
          showToast(status < 0 ? `${sampleId}: Rejected` : `${sampleId} updated`);
        })
        .catch((e) => showToast(e?.message || "Failed to update sample status"));
      return;
    }
    showToast("Not connected to API.");
  };

  const uploadSampleReport = (sampleId: string, summary: string, file?: File) => {
    if (apiConnected) {
      const form = new FormData();
      form.append("resultSummary", summary.trim());
      if (file) form.append("file", file);
      apiRequest(`/outlab/samples/${sampleId}/report`, {
        method: "POST",
        body: form,
      })
        .then(async () => {
          if (file) {
            setReportFiles((prev) => ({ ...prev, [sampleId]: file }));
          }
          await syncRoleDataFromApi("outlab", user?.id);
          showToast(`Report uploaded for ${sampleId}`);
        })
        .catch((e) => showToast(e?.message || "Failed to upload report"));
      return;
    }
    showToast("Not connected to API.");
  };

  return (
    <VMartContext.Provider
      value={{
        user,
        activeTab,
        setActiveTab,
        logoUrl,
        setLogoUrl,
        defaultTestGstRate,
        defaultTestSacCode,
        mats,
        labs,
        outs,
        tests,
        orders,
        pics,
        reportFiles,
        cart,
        toastMsg,
        showToast,
        authReady,
        apiConnected,
        signIn,
        signInWithApi,
        verifyOtpWithApi,
        signOut,
        getLab,
        getOutlab,
        getLabDue,
        getOrderTotals,
        saveMaterial,
        toggleMaterial,
        importMaterials,
        importMaterialsCsv,
        saveLab,
        toggleLab,
        saveOutlab,
        toggleOutlab,
        saveTest,
        setLabPrice,
        toggleTest,
        importTests,
        importTestsCsv,
        advanceMaterialOrder,
        recordMaterialPayment,
        updateCart,
        removeFromCart,
        reorderMaterials,
        placeMaterialOrder,
        placeTestOrder,
        cancelOrder,
        payOrders,
        updateSampleStatus,
        uploadSampleReport,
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
