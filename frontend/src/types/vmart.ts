export type UserRole = "admin" | "client" | "outlab";

export interface UserSession {
  role: UserRole;
  id: string; // empty for admin, labId for client, outlabId for outlab
}

export interface Category {
  id: string;
  name: string;
  color: string;
}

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
}

export interface Outlab {
  id: string;
  n: string;
  city: string;
  state: string;
  ac: string; // accreditation
  ph: string;
  on: boolean;
}

export interface LabTest {
  id: string;
  ol: string; // outlab id
  n: string; // test name
  d: string; // department
  sm: string; // sample & storage
  sac: string; // SAC code
  g: number; // GST % (dynamic from API)
  days: number;
  c: number; // outlab rate (cost to AVMLabs)
  p: number | null; // lab price (null until Admin sets it)
  on: boolean;
}

export interface MaterialOrderItem {
  id: string;
  n: string;
  pk: string;
  hsn: string;
  q: number;
  p: number;
  g: number;
}

export interface MaterialOrder {
  id: string;
  k: "m";
  lab: string;
  on: number; // timestamp
  s: number; // 0..4 (Placed..Delivered)
  paid: boolean;
  how?: string;
  po?: string;
  it: MaterialOrderItem[];
}

export interface PatientInfo {
  n: string;
  age: number | string;
  sex: string;
  ph: string;
  ref: string;
  dr: string;
  ok?: boolean;
}

export interface TestSample {
  sid: string;
  n: string;
  sm: string;
  sac: string;
  g: number; // GST % (dynamic from API)
  ol: string;
  p: number; // lab price excl GST
  c: number; // outlab rate excl GST
  s: number; // -1 Rejected, 0..4 Ordered..Report ready
  why?: string;
  res: string;
  file: string;
}

export interface TestOrder {
  id: string;
  k: "t";
  lab: string;
  on: number;
  paid: boolean;
  how?: string;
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
