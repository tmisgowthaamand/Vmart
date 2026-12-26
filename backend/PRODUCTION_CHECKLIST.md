# VMart Production Readiness Checklist

All local development items (Next.js frontend, .NET Web API + Swagger, Neon PostgreSQL `vmart` DB, API-driven 18% GST & `SAC 999312`, dynamic Lab/Outlab account selectors, EF Core `InitialCreate` migration, and Next.js production build) are complete and verified.

The remaining items below require **external company credentials, infrastructure, or manual console actions**.

---

## 1. Security & Database Hygiene
- [x] **Rotated Neon DB password** in Neon Console, updated `backend/.env` and `dotnet user-secrets`, and verified live API connectivity.
- [ ] Store rotated secrets in a secret manager (Azure Key Vault / AWS Secrets Manager / deployment env vars) — never commit `.env` or `.env.local`.
- [x] **Old Neon project cleaned:** All 17 lowercase VMart tables removed from the old restaurant project (confirmed via Neon SQL Editor history).
- [ ] Maintain **separate Test and Live environments** (separate Neon branches/databases, separate JWT secrets, separate storage buckets). **Never place real patient data in Test.**

## 2. Upgrade `.NET 6` → `.NET 8` (LTS) — COMPLETE
- [x] **.NET 8.0 SDK (`8.0.428`)** installed.
- [x] All three projects (`VMart.Core`, `VMart.Infrastructure`, `VMart.Api`) and `Dockerfile` upgraded to `net8.0` (`8.x` packages).
- [x] `dotnet build VMart.sln` succeeded with **0 Warnings, 0 Errors**.

## 3. Live Company Integrations (Provide Credentials via Env Vars)
| Integration | Required Env / Config | Backend Hook |
|---|---|---|
| **Client Master Sync** | API URL + API key/token | `ClientMasterSyncService` (`Services.cs`) |
| **Payment Gateway** | Merchant ID + API secret + Webhook HMAC secret | `PaymentGatewayService` (`PaymentsAndReportsController.cs`) |
| **OTP Delivery (SMS via 2Factor.in)** | `Sms__ApiKey` configured in `.env` + `user-secrets` (optional `Sms__OtpTemplate`) | `TwoFactorOtpSender` (`Services.cs`) + 2-step SMS OTP UI (`LoginView.tsx`) — **DONE** |
| **Private Report & Photo Storage** | Azure Blob / AWS S3 bucket + credentials | `IFileStorageService` (`LocalPrivateFileStorageService` → cloud) |

## 4. Production Runtime Configuration
- [ ] Set `ASPNETCORE_ENVIRONMENT=Production`.
- [ ] Set a strong random `Jwt__Secret` (minimum 32+ bytes).
- [ ] Set strict `Cors__AllowedOrigins__0=https://<your-production-domain>`.
- [ ] Enable HTTPS/TLS termination and automated encrypted PostgreSQL backups (point-in-time recovery enabled in Neon).
- [ ] Run EF Core migrations during CI/CD deploy (`dotnet ef database update`).
- [ ] Remove dev autofill env vars (`NEXT_PUBLIC_DEMO_ADMIN_USER`, `NEXT_PUBLIC_DEMO_PASSWORD`) from production frontend builds.

## 5. Business & Compliance Sign-Off
- [ ] **Accounts sign-off:** Confirm `SellerName`, `SellerState`, `SellerGstin`, `SellerAddress`, per-item material HSN/GST slabs, and **18% GST (`SAC 999312`)** on tests/services in `app_settings`.
- [ ] **DPDP Act & legal review:** Patient consent text, report retention policy, and audit log retention.
- [ ] **Outlab onboarding:** Collect signed agreements, NABL/CAP certificates (with expiry dates), and settlement bank details.
