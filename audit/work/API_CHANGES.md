# API and DB changes made during remediation (working file, deleted at the end)

Each backend step appends its section here: new/changed endpoints (method, route, request, response), new entity fields, new config keys (names only, never values), finding IDs closed, finding IDs left pending and why.

## Step 1 — Auth & config

All JSON is camelCase. Every auth failure (401) returns exactly `{ "message": "Invalid credentials or the request has expired. Please try again." }`. Rate-limit rejections return 429 `{ "message": "Too many requests. Please wait a moment and try again." }` with `Retry-After: 60`.

### Sign-in (two steps, replaces OTP-only login)

1. `POST /api/auth/login` (anonymous)
   - Request: `{ "userCode": "V-1234", "password": "...", "role": "Lab" }` (`role` optional: `Admin` | `Lab` | `client` | `Outlab`; userCode max 100, password max 128)
   - 200: `{ "mfaRequired": true, "mfaTicket": "<opaque string>", "otpSentTo": "******1234", "expiresAtUtc": "2027-01-01T11:33:00Z" }` (`otpSentTo` may be null if the phone has < 4 digits). NO tokens.
   - 401 generic; 429 (rate limit, or OTP send cap 5/hour, 10/day); 503 `{ "message": "We could not send the verification code. Please try again later or contact support." }`.
   - The ticket is valid 5 minutes, single use, bound to the user. The OTP is sent by SMS in this call.
2. `POST /api/auth/otp/verify` (anonymous)
   - Request: `{ "mfaTicket": "<from login>", "otp": "123456" }`
   - 200 (unchanged LoginResponse): `{ "accessToken": "...", "refreshToken": "...", "expiresAtUtc": "...", "user": { "id", "userCode", "role", "displayName", "labId", "outlabId" } }`
   - 401 generic. After 5 wrong OTPs the ticket is dead: restart at `/login`.
3. `POST /api/auth/otp/send` (anonymous, resend)
   - Request CHANGED: `{ "mfaTicket": "<login ticket or reset ticket>" }` (no more `userCode`/`role`).
   - Always 200 `{ "message": "If the request is valid, a new code has been sent." }` (429 only from rate limit). 30 s cooldown; resend does not extend the 5-minute ticket.

`OtpVerifyRequest` fields changed: `userCode`, `otpCode`, `role` removed → `mfaTicket`, `otp`.

### Password flows (new)

- `POST /api/auth/password/setup` (anonymous): `{ "token": "<invite token>", "newPassword": "..." }` → 200 `{ "message": "Password set. Please sign in." }`; 400 `{ "message": "<policy reason>" }`; 401 generic.
- `POST /api/auth/password/forgot` (anonymous): `{ "userCode": "...", "role": "Lab" }` (role optional) → always 200 `{ "message": "If the account exists and has a registered mobile number, a verification code has been sent.", "resetTicket": "<opaque>", "expiresAtUtc": "..." }` (decoy ticket for unknown users); 429 rate limit. Resend with `/otp/send { mfaTicket: resetTicket }`.
- `POST /api/auth/password/reset` (anonymous): `{ "resetTicket": "...", "otp": "123456", "newPassword": "..." }` → 200 `{ "message": "Password updated. Please sign in." }`; 400 policy reason; 401 generic. Does NOT sign in; all sessions revoked.
- `POST /api/auth/password/change` (Bearer): `{ "currentPassword": "...", "newPassword": "..." }` → 200 `{ "message": "Password changed. Please sign in again." }` (current access token stops working immediately; frontend must clear tokens and go to login); 400 `{ "message": "Current password is incorrect." }` or policy reason.
- Password policy: 12+ characters, max 72 UTF-8 bytes, not equal to the user ID, not in a common-password list, at least 4 distinct characters. BCrypt work factor 12 (older hashes are upgraded on next login).

### Other auth endpoints

- `POST /api/auth/refresh` `{ "refreshToken": "..." }` → LoginResponse; all failures now the generic 401 message.
- `POST /api/auth/logout` (Bearer) → 204. Now also invalidates all access tokens of the user (token version bump).
- `GET /api/auth/me` unchanged.
- `GET /api/auth/accounts?role=` now works ONLY in Development (404 elsewhere); startup fails if `AUTH_ENABLE_ACCOUNT_SELECTOR=true` outside Development.
- Access tokens: 15 minutes (was 60); carry claim `tv` (token version) and a `jti`. Tokens issued before this change have no `tv` and are rejected (users sign in again).
- Lab/Outlab users without a linked lab/outlab are treated as inactive at login and on every request.
- UserCode is stored trimmed + upper-case; login compares on the normalised value (users can type any case).

### Admin-callable service (for the next step)

`IPasswordSetupService.CreateInviteAsync(string userId, string? createdByUserId = null)` → `PasswordInviteResult { userId, userCode, token, expiresAtUtc }`. Raw token returned once (only an HMAC is stored); earlier unused invites for that user are invalidated; lifetime `Auth:InviteTokenHours` (default 72). The frontend setup page should read the token (e.g. from a link the Admin shares) and call `/api/auth/password/setup`.

### Bootstrap

`dotnet VMart.Api.dll bootstrap-admin <USERCODE> <mobile>`: creates the first Admin only if no Admin exists, prints a one-time setup token, writes audit row `ADMIN_BOOTSTRAP`, exits (0 created, 1 refused, 2 bad args). Needs the same env vars as the API (startup guards apply).

### New entity fields / tables

- `users` (AppUser): `FailedLoginCount int`, `LockoutEndUtc timestamptz?`, `LockoutCount int`, `TokenVersion int`, `PasswordChangedAtUtc timestamptz?`; check constraint `CK_users_UserCode_normalized` (`UserCode = upper(btrim(UserCode))`), existing unique index on `UserCode` is now on the normalised value.
- `otp_codes`: `TicketId text?`, `Purpose varchar(16)`; indexes `(UserId, CreatedAtUtc)`, `TicketId`.
- New table `mfa_tickets` (Id, UserId, TicketHash unique, Purpose `login`|`reset`, AttemptCount, ExpiresAtUtc, UsedAtUtc, CreatedAtUtc).
- New table `password_setup_tokens` (Id, UserId, TokenHash unique, CreatedByUserId, ExpiresAtUtc, UsedAtUtc, CreatedAtUtc).
- Migration: `20270101060009_AuthMfaLockoutHardening` (not applied; it normalises existing UserCodes and marks old OTPs used; it fails if two users differ only by case). Apply to each database before deploying this code.

### New/changed config keys (names only)

`Security:OtpHashKey`, `Security:ReportLinkKey`, `Security:MfaTicketKey`, `Security:CrossOriginResourcePolicy`, `Auth:InviteTokenHours`, `ForwardedHeaders:KnownNetworks` (CIDR array), `AllowedHosts` (required, no `*`, outside Development), `Jwt:AccessTokenMinutes` (default 15, range 5-60). Now required outside Development: `PaymentGateway:WebhookSecret`, `Sms:ApiKey` (or `SMS_API_KEY`), `Cors:AllowedOrigins` (https only, no loopback), `AllowedHosts`. `appsettings.json` no longer lists `http://localhost:3000` (moved to `appsettings.Development.json`).

### Rate-limit policy names (registered in Program.cs; constants in `VMart.Api.Controllers.RateLimitPolicies`)

Partitioned by user id when authenticated, else IP; all per 1-minute fixed window: `auth` 20, `accounts` 120, `payments` 10, `uploads` 20, `exports` 5, `webhook` 120. AuthController also applies a per-user-code / per-user limiter (10/min). Global limiter 300/min per IP unchanged. `UseRateLimiter` now runs after `UseAuthentication`. Next step must add `[EnableRateLimiting("payments"|"uploads"|"exports"|"webhook")]` to the controllers.

### Other behaviour the next step relies on

- `IPaymentGatewayService.VerifyWebhookSignature` returns false when `PaymentGateway:WebhookSecret` is empty, in every environment (Development needs its own dev secret to test webhooks).
- `IOtpSender.SendOtpAsync` now returns `Task<bool>`.
- `ISecretHasher` (purposes `OtpHash`, `ReportLink`, `MfaTicket`, `PasswordSetup`) is the only place for HMAC keys. Report-link tokens are now signed with the report-link key, so links issued before deploy stop working (15-minute links anyway).
- Headers added: `Strict-Transport-Security: max-age=31536000; includeSubDomains` (outside Development), `Permissions-Policy`, `Cross-Origin-Resource-Policy: same-site` (configurable).

### Findings FIXED

BA-01, BA-02 (API side; Admin invite endpoint wiring is next step), BA-03, BA-04, BA-07, BA-08, BA-10 (+C11 startup guard), BA-11 (`.env.example` only), BA-13, BA-16, BA-17, BA-18, BA-19, BA-20, BA-21 (policies registered; attaching is next step), BA-22, BA-23, BA-24, BA-25, BA-26, BA-27, BA-28, BA-30.

### Findings PENDING

- BA-05: storage move / persistent disk, out of this step's scope.
- BA-06: Client Master sync needs the real AVMLabs API/DB details.
- BA-09: separate test/live DB and key rotation are manual console work (local `backend/.env` untouched).
- BA-11 (local): `backend/.env` still has `Trust Server Certificate=true`; must be edited by hand (file not touched by design).
- BA-12: encryption at rest, out of scope.
- BA-14 (partial): AuthController has XML docs + ProducesResponseType on all actions; `NoWarn 1591` kept because about 80 CS1591 warnings remain in Admin/Lab/Outlab/Payments controllers (not in this step's scope). Swagger export not done.
- BA-15: GST slabs, next step.
- BA-29: .NET upgrade / vulnerability scan, out of scope.
- Needs verification on deploy: Render health checks and `AllowedHosts` (include the `*.onrender.com` host); Render's X-Forwarded-For behaviour with ForwardLimit 1.

## Step 2 — Money logic

All JSON is camelCase. Business-rule errors return `{ "message": "..." }`. New optional DTO fields are appended with defaults, so existing fields keep their position and meaning unless noted.

### Payment mode and "payment pending" (C4, BC-01, BC-19)

- `POST /api/lab/orders/materials` and `POST /api/lab/orders/tests`: `paymentMode` is now REQUIRED and must be `"now"` or `"credit"` (400 otherwise). It is stored on the order.
  - `credit`: 400 `"This lab has no credit limit. Choose Pay now."` when `CreditLimit <= 0`; 400 `"This order exceeds your available credit limit. Choose Pay now."` when credit due + order total > limit. The check runs under a `FOR UPDATE` lock on the lab row inside the order transaction. Credit due = unpaid, not-cancelled credit orders minus credit notes that reduce the due.
  - `now`: order is created unpaid with `paymentExpiresAtUtc = now + PaymentGateway:PendingOrderMinutes`. 503 `{ message }` when no payment gateway is configured (no unpayable order is created).
  - Other new responses: 409 when the lab's GST state or the seller GST state is not set, 409 in Production when the seller GSTIN is empty. Outside Production the order is issued and the response carries header `X-VMart-Warning: seller-gstin-missing` (and a server log warning).
- Until the webhook (or an Admin manual payment) marks a pay-now order paid:
  - `PATCH /api/admin/orders/materials/{id}/advance` → 409 `"Payment pending: ..."` (also 409 for cancelled orders).
  - Outlabs do not see its samples: `GET /api/outlab/samples`, `GET /api/outlab/samples/export`, `PATCH /api/outlab/samples/{id}/status`, `POST /api/outlab/samples/{id}/report`, `GET /api/outlab/samples/{id}/report-link` and `GET /api/reports/download` (outlab token) return 404 / omit the rows. Cancelled orders are hidden the same way.
  - Admin overview counts (orders to approve, samples in progress, outlab payable) use only released orders (credit or paid, not cancelled).
- Expiry: background job every minute. `Created` gateway payments older than `PaymentGateway:PendingOrderMinutes` become `Expired`; unpaid pay-now orders past `paymentExpiresAtUtc` are soft-cancelled (`cancelReason = PaymentExpired`, stock restored, invoice status `Cancelled`), audited as `PAYMENT_EXPIRED` / `EXPIRE_PAYNOW_ORDER`. An open payment younger than the window is never expired, and its order is not cancelled until the payment expires. The same age check is applied at request time (open payment = `Created` and younger than the window).
- Order DTOs (`MaterialOrderDto`, `TestOrderForLabDto`) new fields: `paymentMode` (`now`|`credit`), `paymentStatus` (`Paid`|`Pending`|`Due`|`Expired`|`Cancelled`), `invoiceId`, `invoiceNumber`, `amountDue` (invoice total minus credit notes; 0 when paid or cancelled), `creditNoted`, `paymentExpiresAtUtc`, `cancelledAtUtc`. `statusLabel` is `"Cancelled"` for cancelled orders. `TestSampleAdminDto` adds `paymentMode`, `paymentStatus`.
- `LabDto` adds `stateCode`, `creditBalance`, `payNowPendingAmount`; `creditDue` now counts credit-mode orders only. `AdminOverviewDto` adds `payNowPendingAmount`, `payNowPendingCount`; `dueFromLabs` = credit orders only; `payableToOutlabs` = report-ready released samples minus settlements.

### Cancel = soft cancel (BC-04)

- `POST /api/lab/orders/materials/{id}/cancel` and `POST /api/lab/orders/tests/{id}/cancel` → 204 (unchanged). Nothing is deleted any more: order gets `cancelledAtUtc` + `cancelReason = CancelledByLab`, material stock is restored, the invoice keeps its number and gets `status = Cancelled`. New 409 when already cancelled or while an online payment is open for the order.
- Cancelled orders still appear in the order lists (frontend should filter or badge them by `paymentStatus`/`cancelledAtUtc`).

### GST rates (C5, BA-15, BC-31, BC-12 part)

- Material GST slabs are exactly 0, 5, 18, 40 (`VMartConstants.GstSlabs`). `POST/PUT /api/admin/materials` and material CSV import reject other rates with `"GST rate must be one of: 0, 5, 18, 40%."` (message built from the list). An existing legacy rate (12/28) can be kept unchanged on update/import; no stored material rate is rewritten.
- Test/service GST rates: separate list `VMartConstants.ServiceGstRates` = 0, 5, 18, 40 (default 18, SAC default 999312). `POST/PUT /api/admin/tests` reject others with `"Test/service GST rate must be one of: 0, 5, 18, 40%."`.
- `GET /api/settings` adds `gstSlabs` and `serviceGstRates` (number arrays); `defaultTestGstRate` falls back to 18 unless it is a valid service rate. The frontend should build its dropdowns from these arrays.

### GST state codes (BC-13)

- CGST+SGST only when seller and buyer 2-digit GST state codes are equal, else IGST. Code source order: GSTIN first two digits, then explicit code, then state name/alias (`GstStates.cs`).
- `POST/PUT /api/admin/labs`: request adds optional `stateCode` (2 digits). GSTIN (when given) must pass format + check digit; 400 when the GSTIN, code and state name disagree or the state is unknown. Changes are audited (`UPDATE_LAB` with before/after).
- `GET/PUT /api/admin/settings`: `AppSettingsDto` adds optional `sellerStateCode` (derived when omitted; GET returns the derived code). Seller GSTIN validated the same way; change audited (`UPDATE_SETTINGS`). Affects NEW documents only.

### Invoices and credit notes (C6, BC-03, BC-04, BC-05, BC-14, BC-16, BC-25)

- Invoice number: server-side, consecutive per Indian financial year (1 Apr-31 Mar, IST), format `{Invoice:Prefix}/{yy-yy}/{000001}` (default `VM/26-27/000001`, max 16 characters enforced at startup). Counter table `number_series` incremented with `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` inside the order transaction, so a rolled-back order does not burn a number. Credit notes have their own series (`{Invoice:CreditNotePrefix}`, default `CN/26-27/000001`).
- The invoice `id` (route key) stays `INV-{orderId}`; the legal number is the new `invoiceNumber` field. Legacy invoices keep their old id as `invoiceNumber`.
- Order IDs come from Postgres sequences: `MT-000123`, `TS-000123`, sample IDs `S000123-1`. Lab login codes `V-000123`, outlab codes `OUT-000123` (BC-16); unique-violation → 409 instead of 500. Sequences start above the highest existing numeric ID.
- Invoices snapshot seller (name, address, GSTIN, state, state code), buyer (lab name, address, GSTIN, state, state code), intra/inter flag and every line (`invoice_lines`: HSN/SAC, qty, unit price, taxable value, rate, CGST/SGST/IGST, total) at issue. PDFs render only from the snapshot. Issued invoices are never deleted or edited (only `paid`/`paymentMethod` change, plus a one-time fill of an empty seller GSTIN when it is later configured and its state code matches).
- One rounding method (BC-25): taxable = round2(unit x qty); line tax = round2(taxable x rate); intra CGST = round2(tax/2), SGST = tax - CGST; header = sum of rounded lines (half away from zero).
- Sample rejection (`PATCH /api/outlab/samples/{id}/status` with `status < 0`): now allowed on PAID orders too. It issues a credit note reversing that sample's invoice line in the same transaction. Unpaid order → `appliedAs = ReducesDue` (reduces `amountDue`); paid order → `appliedAs = LabCredit` (added to `Lab.CreditBalance`). Response adds `creditNoteNumber`. 409 while an online payment is open, when the invoice is missing, or when a credit note already exists for the sample. Rejection reason max 300 characters. The response carries no amounts (price secrecy).
- PDF (QuestPDF, Community licence): multi-page table with repeating header, HSN/SAC, rate-wise tax summary, CGST/SGST or IGST columns, seller and buyer GSTIN and state codes, place of supply, amount in words (Indian numbering), "Reverse charge: No", signatory block, page x of y, CANCELLED marker and credit-note note. Outside Production an empty seller GSTIN prints "Seller GSTIN pending"; in Production the download returns 409 until it is set.

New/changed endpoints:

| Method | Route | Role | Request | Response | Status codes |
|---|---|---|---|---|---|
| GET | /api/lab/invoices | Lab | – | `InvoiceDto[]` + `invoiceNumber`, `status` (`Issued`\|`Cancelled`), `sellerStateCode`, `buyerStateCode`, `creditNoted`, `amountDue` | 200 |
| GET | /api/lab/invoices/{invoiceId}/pdf | Lab | – | PDF | 200, 404, 409, 429 |
| GET | /api/lab/credit-notes | Lab | – | `CreditNoteDto[]` (id, creditNoteNumber, invoiceId, invoiceNumber, orderKind, orderId, labId, labName, reason, appliedAs, isIntraState, subtotal, cgst, sgst, igst, total, issuedAtUtc, lines[]) | 200 |
| GET | /api/lab/credit-notes/{id}/pdf | Lab | – | PDF | 200, 404, 409, 429 |
| GET | /api/admin/invoices?labId=&status=&orderKind=&take= | Admin | – | `InvoiceDto[]` (take 1-500, default 200) | 200 |
| GET | /api/admin/invoices/{invoiceId}/pdf | Admin | – | PDF | 200, 404, 409, 429 |
| GET | /api/admin/credit-notes?labId=&take= | Admin | – | `CreditNoteDto[]` | 200 |
| GET | /api/admin/credit-notes/{id}/pdf | Admin | – | PDF | 200, 404, 409, 429 |

### Online payment (BC-02, BC-06)

- Provider abstraction `IPaymentGatewayService` (`CreateOrderAsync`, `VerifyWebhook`, `ParseWebhook`, `ProviderName`, `PublicKeyId`, `SignatureHeaderName`). `PaymentGateway:Provider`: `None` (default; every online-payment path returns 503 with `"Online payment is not available yet because the payment gateway is not configured. ..."`) or `Simulated` (Development only; startup fails elsewhere). No real gateway adapter ships.
- `POST /api/payments/initiate` (Lab, rate limit `payments`): request `{ "orderIds": ["MT-000001", ...], "method": "upi" }` (`orderIds` 1-100). Amount = sum of server-side amount due. 200 `{ paymentId, gatewayOrderId, amount, amountPaise, currency: "INR", provider, keyId, expiresAtUtc, message }` (shape CHANGED: was the old stub response). 400 invalid/cancelled/paid/foreign order or nothing due; 409 payment window closed (pay-now expired) or another open payment exists for any of the orders (one open payment per order; reject, not reuse); 502 gateway error; 503 not configured. Orders are locked `FOR UPDATE` while the payment is created; stale `Created` payments for the same orders are expired first.
- `POST /api/payments/webhook` (anonymous, rate limit `webhook`, body max 256 KB): signature = lower-case hex HMAC-SHA256 of the RAW body with `PaymentGateway:WebhookSecret`, header `PaymentGateway:SignatureHeader` (default `X-Webhook-Signature`), constant-time compare, checked before parsing (request buffering enabled). Body (reference format until the real gateway is known): `{ "event": "payment.captured"|"order.paid"|"payment.failed", "payload": { "payment": { "entity": { "id", "order_id", "amount" (paise), "currency", "method", "error_description" } } } }`. Responses: 401 bad/missing signature, 400 malformed JSON, 413 too large, otherwise always 200 (`status` `ignored`/`duplicate`, or `{ id, status }`). Idempotent by gateway payment id (unique index). Currency must be `INR` and amount in paise must equal the payment amount and the current amount due; any mismatch, unknown orders, or orders already paid/cancelled → payment `NeedsReconciliation` with raw payload and reason saved (a second capture for a settled gateway order is stored as its own `NeedsReconciliation` row). Success marks orders and invoices paid, audited `PAYMENT_CONFIRMED`.
- `POST /api/payments/dev/simulate-capture/{paymentId}?amountPaise=` (Lab, Development + `Simulated` only, 404 elsewhere): builds a signed capture for the lab's simulated payment and runs it through the same webhook code (pass a different `amountPaise` to test reconciliation).
- `GET /api/lab/payments`: `PaymentDto` CHANGED to `{ id, orderIds[], orderIdsCsv (deprecated), amount, currency, provider, gatewayOrderId, gatewayPaymentId, status, method, reference, createdAtUtc, confirmedAtUtc }`. Payment statuses: `Created`, `Paid`, `Failed`, `Expired`, `NeedsReconciliation`.

### Admin manual payment (BC-22, FA-11)

- `PATCH /api/admin/orders/{kind}/{id}/record-payment`, `kind` = `materials` | `tests` (old route `orders/materials/{id}/record-payment` still matches). Request CHANGED: `{ "method": "Bank transfer", "amount": 1180.00, "reference": "UTR123", "paidOnUtc": "2026-05-01T00:00:00Z" }` (all required; method ≤ 40, reference ≤ 100). 200 `{ id, paid: true, paymentMethod, paymentId, amount }`. 400 amount ≠ amount due or future date; 404 unknown kind/order; 409 cancelled, already paid, nothing due, or an online payment open. Creates a `Payment` row (`provider = Manual`), marks order + invoice paid, audited `RECORD_MANUAL_PAYMENT` with before/after.

### Lab price rules (BC-28)

- `PATCH /api/admin/tests/{id}/price` request `{ "labPrice": 450, "confirmBelowCost": false }`: `labPrice` must be > 0 (400). Below the outlab rate → 409 `{ message, requiresConfirmation: true, labPrice, outlabRate, margin }` unless `confirmBelowCost = true`. Same rule on `POST/PUT /api/admin/tests` (request adds `confirmBelowCost`). Test CSV import does not apply a lab price that is 0 or below the outlab rate. All audited with before/after.

### Outlab settlements (BC-20 part)

- `POST /api/admin/outlabs/{id}/settlements` `{ amount, reference, paidOnUtc }` → `OutlabSettlementDto`; `GET /api/admin/outlabs/{id}/settlements` → list. Reduces `payable` in `GET /api/admin/outlabs` and the overview.

### Rate-limit attachments

- `payments`: `POST /api/payments/initiate`, `POST /api/payments/dev/simulate-capture/{id}`.
- `webhook`: `POST /api/payments/webhook`.
- `uploads`: `POST /api/outlab/samples/{id}/report`, `POST /api/outlab/my-tests/import`, `POST /api/admin/materials/{id}/photos`, `POST /api/admin/materials/import`, `POST /api/admin/tests/import`.
- `exports`: `GET /api/outlab/samples/export`, `GET /api/lab/invoices/{id}/pdf`, `GET /api/lab/credit-notes/{id}/pdf`, `GET /api/admin/invoices/{id}/pdf`, `GET /api/admin/credit-notes/{id}/pdf` (5/min per user: bulk invoice downloads will hit 429).

### New entity fields / tables

- `material_orders`, `test_orders`: `PaymentMode varchar(10)` (default `credit`), `PaymentExpiresAtUtc`, `CancelledAtUtc`, `CancelReason varchar(40)`; index `(PaymentMode, Paid, CancelledAtUtc)`.
- `labs`: `StateCode varchar(2)`, `CreditBalance numeric(18,2)`.
- `invoices`: `InvoiceNumber` (unique), `FinancialYear`, `Status`, `CancelledAtUtc`, seller/buyer snapshot columns (`SellerName`, `SellerAddress`, `SellerGstin`, `SellerStateCode`, `BuyerName`, `BuyerAddress`, `BuyerGstin`, `BuyerStateCode`), `IsIntraState`.
- `payments`: `Provider`, `Reference`, `PaidOnUtc`, `RecordedByUserId`, `StatusReason`, `UpdatedAtUtc`; unique index on `GatewayPaymentId`; indexes `(Status, CreatedAtUtc)`, `LabId`. `OrderIdsCsv` REMOVED (data copied to `payment_orders`).
- New tables: `invoice_lines`, `credit_notes`, `credit_note_lines`, `number_series` (PK Series+FinancialYear), `payment_orders` (PK PaymentId+OrderId), `outlab_settlements`. FKs with `Restrict` from lines/credit notes/payment_orders.
- Sequences: `material_order_number_seq`, `test_order_number_seq`, `lab_code_seq`, `outlab_code_seq`.
- Migration `20270101063114_MoneyLogicGstInvoicing` (not applied). Backfill: lab `StateCode` from GSTIN/state name; payment CSV → `payment_orders`; legacy duplicate gateway payment ids flagged `NeedsReconciliation` (no row deleted); existing orders `PaymentMode` = `now` if paid else `credit` (in-flight orders are not blocked); existing invoices get `InvoiceNumber = Id`, FY, seller snapshot from current settings, buyer snapshot from the lab, and lines from stored order items/samples; sequences set above existing IDs. The migration does not read or write `materials`, `material_photos` or `categories` (checked in the generated SQL). Needs Postgres 13+ (`gen_random_uuid`). `dotnet ef migrations has-pending-model-changes` reports no changes.

### New/changed config keys (names only)

`PaymentGateway:Provider` (`None` default | `Simulated` Development only), `PaymentGateway:KeyId`, `PaymentGateway:KeySecret` (reserved for the real adapter; unused today), `PaymentGateway:SignatureHeader` (default `X-Webhook-Signature`), `PaymentGateway:PendingOrderMinutes` (5-1440, default 60), `Invoice:Prefix` (default `VM`), `Invoice:CreditNotePrefix` (default `CN`). Startup fails on an unknown provider, `Simulated` outside Development, an out-of-range TTL, or prefixes that make numbers longer than 16 characters. `PaymentGateway:WebhookSecret` still required outside Development (Step 1).

### Findings FIXED

BC-01, BC-03, BC-04, BC-05, BC-06, BC-13, BC-14, BC-16, BC-19, BC-22, BC-25, BC-28, BC-29 (policies attached; `GET /api/reports/download` stays on the global limiter), BC-31, BA-15, BA-21 (attachment part), BC-02 (API side: raw-body HMAC, INR + paise check, idempotency, provider abstraction, 503 when not configured), BC-20 (settlements tracked, pay-now excluded from due), BC-12 (partial: GSTIN format + checksum, state code, GST rate lists, reason/PO lengths), BC-17 (partial: FKs for new financial tables, `payment_orders` join table, soft delete, new indexes), BC-18 (partial: credit notes, Admin invoice list, record payment for test orders, outlab payout tracking).

### Findings PENDING

- BC-02 (gateway integration): the real gateway SDK/API call, its exact webhook body and signature header need the company's gateway name, keys and webhook docs (E1). Until then Production returns 503 for online payment and pay-now orders; labs need a credit limit or Admin manual payment.
- Refund / use of `Lab.CreditBalance`: recorded but not yet spendable or refundable; needs the company's refund or credit-balance rule (E5).
- Invoice number format and GST on tests (18 %, SAC 999312) and the service-rate list need Accounts sign-off (E4); both are config/constant changes.
- Seller GSTIN, address and state for invoices must be entered in Admin Settings (E3) before Production can issue documents.
- BC-15 (xmin concurrency tokens, stock as +/- adjustments on Admin edit), BC-11 (pagination), BC-23 (strict one-step sample transitions), BC-24, BC-26, BC-27, BC-30: not money-logic scope.
- BA-14 (partial): XML docs + `ProducesResponseType` added on the endpoints changed in this step; older untouched Admin/Outlab endpoints still lack them, so `NoWarn 1591` stays.
- Legacy invoices (issued before this migration) keep non-GST-format numbers (`INV-MT-...`) and may have an empty seller GSTIN snapshot; they get the GSTIN filled once on first download after it is configured.
- No automated test project exists. A throwaway console check (deleted) passed 27 checks: rounding (header = sum of lines), slabs, FY boundary at IST midnight 31 Mar/1 Apr, number format ≤ 16 chars, GSTIN checksum, state codes, amount in words, HMAC over raw body (tampered body rejected), provider validation, 120-line invoice renders 4 PDF pages. DB paths (row locks, number_series, webhook transaction) were not run against a database.
