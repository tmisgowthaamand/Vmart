import { Category, UserRole } from "@/types/vmart";

export const VSOFT_LOGO_URL = "https://vsoft-cra.avmlabs.com/logos/avmlabs-logo.svg";

/**
 * Display defaults only. Invoices, GSTIN and tax split come from the server
 * (seller details live in Admin Settings). state is used for the cart preview
 * (CGST+SGST vs IGST) before the server returns its totals.
 */
export const SELLER = {
  name: "AVMLabs",
  state: "Telangana",
  gstin: "",
  address: "Hyderabad, Telangana",
};

/**
 * Fallback only (FC-07). The live lists come from GET /settings
 * (store: gstSlabs, serviceGstRates).
 */
export const MATERIAL_GST_SLABS = [0, 5, 18, 40];
export const SERVICE_GST_RATES = [0, 5, 18, 40];

/** Materials at or below this stock count as low stock (FA-03 / FL-12). */
export const LOW_STOCK_THRESHOLD = 20;

/** Seconds between OTP resends (FC-13). Matches the server cooldown. */
export const OTP_RESEND_COOLDOWN_SECONDS = 30;

export const CATEGORIES: Category[] = [
  { id: "blood", name: "Blood collection", color: "#a987e0" },
  { id: "reag", name: "Reagents and kits", color: "#ea4b4b" },
  { id: "equip", name: "Analysers and equipment", color: "#4c9be8" },
  { id: "rapid", name: "Rapid tests", color: "#f5bd1f" },
  { id: "qc", name: "Controls and calibrators", color: "#45b36b" },
  { id: "micro", name: "Microbiology", color: "#f08a3c" },
  { id: "plast", name: "Plastics and glassware", color: "#aeb6c2" },
  { id: "ppe", name: "PPE and safety", color: "#58c7d8" },
  { id: "cold", name: "Cold chain and transport", color: "#7db7ff" },
  { id: "waste", name: "Waste, labels, stationery", color: "#e87bb0" },
];

export const CATEGORY_ICONS: Record<string, string> = {
  blood: "M24 8h16v8H24zM26 16v30a6 6 0 0 0 12 0V16M26 32h12",
  reag: "M24 8h16v8H24zM22 16h20l4 10v28H18V26zM18 34h28",
  equip: "M8 14h48v32H8zM14 20h22v14H14zM42 22h8M42 30h8M20 54h24",
  rapid: "M22 6h20v52H22zM28 14h8v18h-8zM28 20h8M32 42a4 4 0 1 0 .1 0",
  qc: "M10 50V14M10 50h46M10 32h46M16 36l8-10 9 12 9-14 10 8",
  micro: "M32 8a24 24 0 1 0 .1 0M24 24a4 4 0 1 0 .1 0M40 30a3 3 0 1 0 .1 0M28 40a5 5 0 1 0 .1 0",
  plast: "M26 8h12M28 8v18L12 54h40L36 26V8M20 42h24",
  ppe: "M10 24c14-8 30-8 44 0v14c-14 14-30 14-44 0zM10 28H4M54 28h6M18 32h28",
  cold: "M10 22h44v32H10zM10 22l6-10h32l6 10M32 28v20M23 33l18 10M41 33L23 43",
  waste: "M14 18h36M26 18v-6h12v6M18 18l3 38h22l3-38M28 28v18M36 28v18",
};

export const ORDER_STATUSES = [
  "Placed",
  "Approved",
  "Packed",
  "Dispatched",
  "Delivered",
];

export const SAMPLE_STATUSES = [
  "Ordered",
  "Collected",
  "Received",
  "In testing",
  "Report ready",
];

/** Allowed rejection reasons. Anything else must be sent as `${REJECTION_OTHER_PREFIX}<text up to 300>`. */
export const REJECTION_REASONS = [
  "Haemolysed sample",
  "Insufficient volume",
  "Wrong tube",
  "Temperature not kept",
  "Label does not match",
];
export const REJECTION_OTHER_PREFIX = "Other: ";
export const REJECTION_OTHER_MAX = 300;

/** Build the rejection reason the API accepts. Returns null when invalid. */
export function buildRejectionReason(reason: string, otherText?: string): string | null {
  if (REJECTION_REASONS.includes(reason)) return reason;
  const text = (otherText ?? reason.replace(/^Other:\s*/i, "")).trim();
  if (!text || text.length > REJECTION_OTHER_MAX) return null;
  return `${REJECTION_OTHER_PREFIX}${text}`;
}

export const OUTLAB_DOCUMENT_TYPES = [
  { id: "Agreement", label: "Agreement" },
  { id: "NablCertificate", label: "NABL certificate" },
  { id: "CapCertificate", label: "CAP certificate" },
  { id: "Other", label: "Other" },
] as const;

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  Paid: "Paid",
  Pending: "Payment pending",
  Due: "Payment due",
  Expired: "Payment window expired",
  Cancelled: "Cancelled",
};

export const INDIAN_STATES = [
  "Andhra Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Delhi",
  "Goa",
  "Gujarat",
  "Haryana",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Madhya Pradesh",
  "Maharashtra",
  "Odisha",
  "Punjab",
  "Rajasthan",
  "Tamil Nadu",
  "Telangana",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
  "Other",
];

export const ROLES_META: Record<UserRole, { title: string; subtitle: string }> = {
  admin: {
    title: "Admin",
    subtitle: "AVMLabs team: materials, prices, labs and outlabs",
  },
  client: {
    title: "Lab",
    subtitle: "AVMLabs B2B clients and labs added by Admin",
  },
  outlab: {
    title: "Outlab",
    subtitle: "Partner labs that test the outsourced samples",
  },
};

export const NAV_ITEMS: Record<UserRole, { id: string; label: string }[]> = {
  admin: [
    { id: "overview", label: "Overview" },
    { id: "materials", label: "Materials" },
    { id: "all-material-orders", label: "Material orders" },
    { id: "prices", label: "Tests/services" },
    { id: "all-test-orders", label: "Test/service orders" },
    { id: "labs", label: "Labs" },
    { id: "outlabs", label: "Outlabs" },
    { id: "brand", label: "Logo" },
  ],
  client: [
    { id: "shop", label: "Order materials" },
    { id: "cart", label: "Material cart" },
    { id: "material-orders", label: "Material orders" },
    { id: "tests", label: "Order tests/services" },
    { id: "test-orders", label: "Test/service orders" },
    { id: "payments", label: "Payments and invoices" },
  ],
  outlab: [
    { id: "samples", label: "Test/service orders" },
    { id: "my-tests", label: "My tests/services" },
  ],
};

export const getCategory = (id: string) =>
  CATEGORIES.find((c) => c.id === id) || CATEGORIES[0];
