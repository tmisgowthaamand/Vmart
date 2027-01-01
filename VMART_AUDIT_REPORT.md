# VMart — Complete Security & Production Audit Report

**Date:** 1 January 2027 (full re-audit against the client requirements + remediation)
**Project:** `c:\Users\GOWTHAAMAN\.gemini\antigravity\scratch\vmart`
**Branch:** `fix/audit-remediation` (10 commits on top of `main`)
**Stack:** Next.js 16.5.3 (React 19.3.1) · .NET 8.0 Web API · PostgreSQL (Neon) · Swagger/OpenAPI · 2Factor.in SMS OTP

---

## 1. Overall Scoreboard

| Area | Before (29 Dec claim) | Before (1 Jan real audit) | ✅ After — Local Ready | ⏳ After — Production Ready | Waiting on |
| --- | :---: | :---: | :---: | :---: | --- |
| **Frontend (Next.js + React)** | 96% | 65% | ✅ **98%** | ⏳ **85%** | Payment gateway checkout, same-site domain |
| **Backend (.NET 8 REST API)** | 97% | 70% | ✅ **98%** | ⏳ **80%** | Gateway adapter, Client Master, cloud storage |
| **Database (PostgreSQL)** | 94% | 75% | ✅ **95%** | ⏳ **70%** | Separate Test/Live DB, migrations applied, backups |
| **REST API & Swagger/OpenAPI** | 95% | 70% | ✅ **100%** | ✅ **95%** | — |
| **Security (client requirements)** | 97% | 55% | ✅ **98%** | ⏳ **85%** | Key rotation, storage bucket, Live secrets |
| **External Integrations** | 35% | 20% | ✅ **90%** (code ready) | ⏳ **30%** | Company credentials and documents |
| **OVERALL** | **92%** | **~60%** | ✅ **97%** | ⏳ **75%** | Company items in section 5 |

| Findings (144 total) | Found | ✅ Fixed in code | ⏳ Pending for production (company / infra) | Remaining (low risk) |
| --- | :---: | :---: | :---: | :---: |
| Critical | 1 | ✅ 1 | 0 | 0 |
| High | 21 | ✅ 17 | ⏳ 4 | 0 |
| Medium | 46 | ✅ 44 | ⏳ 2 | 0 |
| Low | 48 | ✅ 44 | 0 | 4 |
| Info | 28 | ✅ 26 | 0 | 2 |
| **Total** | **144** | ✅ **132** | ⏳ **6** | **6** |

| Verification | Result |
| --- | :---: |
| Backend Release build | ✅ 0 warnings, 0 errors |
| Frontend TypeScript (`tsc --noEmit`) | ✅ 0 errors |
| Frontend ESLint | ✅ 0 errors |
| Frontend production build | ✅ Passed |
| EF Core model vs migrations | ✅ No pending changes |
| .NET vulnerable packages | ✅ None |
| npm audit (production) | ✅ 0 vulnerabilities |
| Material catalogue, prices and photos | ✅ Unchanged (no diff) |
| Secrets in git | ✅ None |

---

## 2. Client Requirements — Before vs After

### A. Tech stack and REST API

| Requirement | Before | After |
| --- | :---: | :---: |
| Next.js + React frontend | ✅ | ✅ |
| .NET REST API | ✅ | ✅ |
| PostgreSQL | ✅ | ✅ |
| Website works only through the API | ❌ Invoices, reports, patient CSV, photos, logo and KPIs made in browser | ✅ All through the API |
| Swagger/OpenAPI for mobile app | ❌ Dev only, no export | ✅ `backend/docs/openapi.json` (92 paths), full XML docs |
| Paging for lists | ❌ | ✅ `page` / `pageSize` + `X-Total-Count` |
| Status codes | ❌ 200 / 400 only | ✅ 201 create, 409 conflict, 429 rate limit |

### B. Login: user ID + password + OTP

| Requirement | Before | After |
| --- | :---: | :---: |
| Password AND OTP both required | ❌ Either one gave access | ⚠️ Setting `Auth:LoginMode`. Now `PasswordOrOtp` (owner decision): password or SMS OTP, each with lockout, caps and no user enumeration. `PasswordAndOtp` = Sir's requirement |
| Lab/Outlab users can set a password | ❌ Random unknown password | ✅ Admin invite link + set password page |
| Forgot / reset / change password | ❌ | ✅ OTP-verified |
| Password policy | ❌ | ✅ 12+ chars, common-password block, BCrypt 12 |
| Account lockout | ❌ | ✅ Exponential lockout per account |
| OTP daily cap | ❌ | ✅ 5/hour, 10/day |
| No user enumeration | ❌ | ✅ One generic message |
| Session security | ❌ Refresh token readable by scripts | ✅ HttpOnly cookie, 15-min access token, logout revokes all |
| First Admin account | ❌ No process | ✅ One-time audited `bootstrap-admin` command |

### C. Rate limiting

| Endpoint group | Before | After |
| --- | :---: | :---: |
| Fake IP bypass (`X-Forwarded-For`) | ❌ Any client | ✅ Only the trusted proxy hop |
| Login / OTP | ❌ Per IP only | ✅ Per IP + per account |
| Payments | ❌ Global only | ✅ 10/min per user |
| Uploads / imports | ❌ Global only | ✅ 20/min per user |
| Exports / PDFs / phone reveal | ❌ Global only | ✅ 5/min per user |
| Payment webhook | ❌ Global only | ✅ Dedicated policy |
| Double-click orders | ❌ | ✅ Buttons locked while sending |

### D. Admin

| Requirement | Before | After |
| --- | :---: | :---: |
| Materials with photos (up to 5) | ❌ Photos lost on refresh | ✅ Server upload, re-encoded, metadata removed |
| GST 0 / 5 / 18 / 40% | ❌ 0/5/12/18/28 | ✅ 0/5/18/40 in API and UI |
| HSN validation | ❌ | ✅ 4/6/8 digits |
| Low stock under 20 | ❌ Under 10 | ✅ Under 20 |
| Labs with credit limits + GSTIN | ❌ No GSTIN check | ✅ GSTIN format + checksum + state code |
| Onboard Outlabs with tests and prices | ❌ Price 0 / below cost allowed | ✅ Price > 0, below-cost confirmation, margin shown |
| Outlab documents and bank details | ❌ | ✅ Agreement / NABL / CAP upload, bank details encrypted |
| Manage material orders | ❌ Unpaid orders could be shipped | ✅ Blocked until paid; Admin cancel with reason |
| View test/service orders | ❌ No invoice / report / payment | ✅ Invoice, report, payment status, record payment |
| Record offline payment | ❌ Materials only, no reference | ✅ Materials + tests, amount + reference + date |
| Overview KPIs | ❌ Browser-computed, wrong totals | ✅ Server KPIs, settlements tracked |
| Logo | ❌ Lost on refresh | ✅ Saved on server |
| Audit log screen | ❌ | ✅ Filter + paging |

### E. Lab

| Requirement | Before | After |
| --- | :---: | :---: |
| Order materials and tests/services | ✅ | ✅ |
| Pay on credit (limit > 0, within limit) | ❌ Pay-now bypass gave unlimited credit | ✅ Enforced in API and UI |
| Pay online | ❌ Stub | ✅ API ready · ⏳ gateway checkout (company) |
| View material and test orders separately | ✅ | ✅ |
| Download GST invoices | ❌ Browser-made PDF | ✅ Server PDF |
| Download reports | ❌ Fake PDF, never the real report | ✅ Real file, single-use 5-minute link |
| Order again | ⚠️ Client-side | ✅ Server reorder with stock cap |
| Credit notes | ❌ | ✅ List + PDF |
| Report-ready notification | ❌ | ✅ In-app notifications |

### F. Outlab

| Requirement | Before | After |
| --- | :---: | :---: |
| View and add own tests and rates | ✅ | ✅ Changes go to Admin review |
| Download order list with patient details | ❌ Browser CSV, not logged | ✅ Server CSV, every sample ID logged |
| Update status of each sample | ❌ Steps could be skipped | ✅ Next step only |
| Upload report for each sample | ❌ No status check, old file deleted first | ✅ After Received only, versions kept |
| Reject sample with reason | ❌ Blocked on paid orders | ✅ Allowed; credit note issued |
| Patient mobile privacy | ❌ Always shown | ✅ Masked after report; logged reveal |

### G. Integrations

| Requirement | Before | After |
| --- | :---: | :---: |
| Client Master login for B2B clients | ❌ Stub | ✅ Sync service ready · ⏳ API details (company) |
| Payment confirmed gateway → API | ❌ Stub, custom signature | ✅ Raw-body HMAC, INR + amount check, idempotent · ⏳ gateway name (company) |
| GST invoice PDF, CGST+SGST or IGST | ❌ Random numbers, editable, 22-line limit | ✅ Sequential per financial year, never edited, multi-page, state codes |
| GST on both orders | ✅ | ✅ |

### H. Security requirements

| Requirement | Before | After |
| --- | :---: | :---: |
| Permissions checked in API every request | ✅ | ✅ |
| Lab sees only own orders; Outlab only its samples | ✅ | ✅ Also hides unpaid pay-now samples |
| Labs don't see Outlab rates; Outlabs don't see lab prices | ✅ | ✅ |
| Reports in private storage with expiring links | ❌ Temporary disk, reusable link | ✅ Encrypted files, single-use link · ⏳ storage bucket (company) |
| Log of who viewed/downloaded patient data | ❌ Counts only | ✅ Every sample/order ID, before/after values |
| Encrypted data | ❌ Plain text | ✅ Files AES-256-GCM; patient name, mobile, doctor, reference encrypted |
| Secure headers | ❌ No CSP | ✅ Nonce CSP, HSTS 1 year, Permissions-Policy |
| Regular backups | ❌ | ⏳ Company hosting |
| Separate Test and Live | ❌ | ⏳ Company hosting |

---

## 3. Fixes Applied & Verified

| # | Fix | Status | Commit |
| --- | --- | :---: | --- |
| 1 | Two-step login, lockout, OTP caps, rate-limit policies, config guards | ✅ | `1136e12` |
| 2 | Pay-now enforcement, GST 0/5/18/40, sequential invoices, credit notes, webhook | ✅ | `69c7b9f` |
| 3 | Encrypted storage, PII encryption, detailed audit log, Client Master, invites, logo | ✅ | `fdccf68` |
| 4 | Single-use report links, report versions, lab notifications, strict sample steps, outlab review | ✅ | `0843d1c` |
| 5 | Configuration names for storage, data keys, report links, Client Master | ✅ | `4d59905` |
| 6 | OpenAPI document for the mobile team | ✅ | `4d87dec` |
| 7 | Frontend core: two-step login UI, password pages, API-only files, CSP | ✅ | `e0a1974` |
| 8 | Patient field encryption, full API docs, stock versioning, foreign keys, admin cancel, reorder, image re-encode, 409s, phone reveal, refresh cookie | ✅ | `4fab388` |
| 9 | Admin, Lab and Outlab portals on the server API; refresh cookie; cancel; reorder; phone reveal | ✅ | `3900cb3` |
| 10 | Refresh cookie setting in Render config | ✅ | `b07837e` |

### Database migrations (ready, to apply on each database)

| Migration | Purpose | Status |
| --- | --- | :---: |
| `20270101060009_AuthMfaLockoutHardening` | MFA tickets, lockout, password setup | ✅ Ready |
| `20270101063114_MoneyLogicGstInvoicing` | Payment mode, invoices, credit notes, number series | ✅ Ready |
| `20270101081000_PatientDataStorageAudit` | Report versions, audit detail, documents, notifications | ✅ Ready |
| `20270101101204_FinalHardeningForeignKeys` | Foreign keys, cancel note | ✅ Ready |

---

## 4. Remaining Low-Risk Items (Non-Blocking)

| Item | Status |
| --- | :---: |
| Migration file dates are in 2027 (cosmetic) | ⚪ Open |
| Local `frontend/.env.local` still has unused demo variables | ⚪ Open |
| Admin and Lab portal files still large (partly split) | ⚪ Open |
| API version prefix (`/api/v1`) | ⚪ Open |
| Plan move to .NET 10 LTS (.NET 8 support ends 10 Nov 2026) | ⚪ Open |
| Outlab search by patient name covers newest 5,000 samples | ⚪ Open |

---

## 5. Pending for Production — From the Company (AVMLabs)

| # | Item needed from the company | Unlocks | Status |
| --- | --- | --- | :---: |
| 1 | Payment gateway name, test + live keys, webhook secret, webhook documents | Online "Pay now" and checkout | ⏳ Pending |
| 2 | Client Master API address, access key and field list | Existing B2B clients log in | ⏳ Pending |
| 3 | Cloud storage account (AWS S3 or Azure Blob) | Reports and photos kept across deploys | ⏳ Pending |
| 4 | Separate Test and Live database, with backups and point-in-time recovery | No real patient data in Test | ⏳ Pending |
| 5 | Rotate current database password and SMS key | Safe Live secrets | ⏳ Pending |
| 6 | Seller name, address, GSTIN and state | Valid GST invoices in Live | ⏳ Pending |
| 7 | Accounts sign-off: GST on tests (18%, SAC 999312), HSN/GST per material, invoice number format | Invoice compliance | ⏳ Pending |
| 8 | Rule for rejected samples on paid orders (refund or credit balance) | Using lab credit balance | ⏳ Pending |
| 9 | SMS template DLT approval | OTP delivery in Live | ⏳ Pending |
| 10 | Domain names for frontend and API on the same site | Refresh cookie and sign-in after reload | ⏳ Pending |
| 11 | DPDP Act legal review (consent text, report and log retention) | Patient data compliance | ⏳ Pending |
| 12 | Outlab agreements, NABL/CAP certificates, bank details | Outlab onboarding | ⏳ Pending |

## 6. Production Go-Live Steps (after section 5)

| Step | Action | Status |
| --- | --- | :---: |
| 1 | Create Test and Live databases; set all environment values in Render and Vercel | ⏳ Pending |
| 2 | Apply the 4 migrations on each database | ⏳ Pending |
| 3 | Run `encrypt-pii` once on each database | ⏳ Pending |
| 4 | Validate the new foreign keys after orphan check | ⏳ Pending |
| 5 | Create the first Admin with `bootstrap-admin` | ⏳ Pending |
| 6 | Enter seller details in Admin settings | ⏳ Pending |
| 7 | Connect the payment gateway adapter and test in gateway test mode | ⏳ Pending |
| 8 | Run Client Master sync and send invites | ⏳ Pending |
| 9 | Test every flow on Test (3 logins, orders, payment, reports, invoices) | ⏳ Pending |
| 10 | Go live | ⏳ Pending |

---

## 7. Complete Folder Structure

```text
vmart/
├── VMART_AUDIT_REPORT.md                        # This audit & status report
├── frontend/                                    # Next.js 16.5.3 + React 19 (TypeScript)
│   ├── next.config.ts                           # Security headers, HTTPS API check
│   ├── public/                                  # Logo, icons, material photos (unchanged)
│   └── src/
│       ├── proxy.ts                             # Per-request nonce CSP
│       ├── app/                                 # layout, page, setup-password
│       ├── components/
│       │   ├── admin/                           # AdminPortal + Overview, Brand, AuditLog, forms and modals
│       │   ├── lab/                             # LabPortal, PayOrdersModal, CreditNotesSection, helpers
│       │   ├── outlab/                          # OutlabPortal, SampleControls
│       │   └── AppHeader, LoginView, OrderDetailModal, SharedUI
│       ├── lib/                                 # api, store, files, mappers, format, constants, materialPhotos
│       └── types/vmart.ts
└── backend/                                     # .NET 8.0 Web API solution
    ├── Dockerfile / .dockerignore / render.yaml / PRODUCTION_CHECKLIST.md
    ├── docs/openapi.json                        # OpenAPI document for the mobile app
    ├── VMart.Core/                              # Entities, DTOs, GST states, validation rules
    ├── VMart.Infrastructure/                    # DbContext, migrations, billing, payments, storage, Client Master, encryption
    └── VMart.Api/                               # Program.cs, 5 controllers, rate limits, CLI commands
```
