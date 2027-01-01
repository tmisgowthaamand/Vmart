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


## Step 3 — Patient data, storage, audit, catalogue rules, Client Master

All JSON camelCase. List endpoints accept optional `page` + `pageSize` (max 200) and always return header `X-Total-Count` (exposed by CORS). Without page/pageSize the first 1000 rows are returned (old behaviour). Creates now return **201** with the same body as before.

### Storage and encryption (BA-05, BA-12)
- `Storage:Provider` = `Local` (default; Production needs `Storage:AllowLocalInProduction=true` on a persistent disk) | `S3` | `AzureBlob`. Every file is AES-256-GCM encrypted before storage (`Security:FileEncryptionKey`). Patient mobile and outlab bank account numbers are encrypted in the DB (`Security:PiiEncryptionKey`). Both keys required outside Development (32-byte base64). `dotnet VMart.Api.dll encrypt-pii` re-writes legacy plain values.
- Config key names: `Storage:Provider`, `Storage:PrivateRoot`, `Storage:AllowLocalInProduction`, `Storage:S3:BucketName`, `Storage:S3:Region`, `Storage:S3:ServiceUrl`, `Storage:S3:AccessKeyId`, `Storage:S3:SecretAccessKey`, `Storage:S3:ForcePathStyle`, `Storage:S3:ServerSideEncryption`, `Storage:S3:KeyPrefix`, `Storage:AzureBlob:ConnectionString`, `Storage:AzureBlob:ContainerName`, `Security:PiiEncryptionKey`, `Security:FileEncryptionKey`, `Reports:LinkMinutes` (1-15, default 5), `ClientMaster:Enabled`, `ClientMaster:BaseUrl`, `ClientMaster:ApiKey`, `ClientMaster:ApiKeyHeader`, `ClientMaster:ClientsPath`, `ClientMaster:SyncIntervalMinutes`.

### Reports (BC-08, BC-21, FC-02)
- `GET /api/{lab|outlab|admin}/samples/{sampleId}/report-link` → `{ sampleId, url: "/api/reports/download?token=...", expiresAtUtc }`. 404 when the sample has no report FILE (summary-only reports: show `resultSummary` from the order DTO). Link lifetime 5 min, **single use** (second use → 401 "already used"). Frontend: call report-link, then fetch `API_ORIGIN + url` (no auth header needed) and save the blob, or open it in a new tab.
- `POST /api/outlab/samples/{id}/report` (multipart `file`, `resultSummary` ≤ 4000): allowed only when status is Received (2), In testing (3) or Report ready (4, replacement). 400 "Mark the sample as Received before uploading the report." otherwise. Each file is a new version (old files kept). Response `{ sampleId, status, reportFileName, reportVersion }`. Creates a lab notification.
- `TestSampleForOutlabDto.hasReport` now means "a report FILE exists".

### Sample status (BC-23)
- `PATCH /api/outlab/samples/{id}/status` `{ status, rejectionReason }`: status must be exactly current+1 (0→1→2→3) or -1. 4 only via upload. Rejection reason: one of `Haemolysed sample`, `Insufficient volume`, `Wrong tube`, `Temperature not kept`, `Label does not match`, or `Other: <text ≤300>`.

### Outlab test review (BC-07)
- `TestForOutlabDto` adds `awaitingReview`, `isLive`, `reviewStatus` ("Waiting for AVMLabs pricing" | "Waiting for AVMLabs review" | "Live" | "Turned off by you" | "Not offered by AVMLabs"). `isActive` = the outlab's own switch.
- `PUT /api/outlab/my-tests/{id}` now returns 200 with `TestForOutlabDto`. Changing name/department/sample/rate of a priced test sets `awaitingReview` (not orderable until Admin approves).
- `PATCH /api/outlab/my-tests/{id}/toggle` → `{ id, isActive, isLive }`.
- `GET /api/outlab/templates/tests.csv` template.
- `TestAdminDto` adds `awaitingReview`, `outlabActive`, `adminActive`, `reviewRequestedAtUtc`. `PATCH /api/admin/tests/{id}/approve` body `{ labPrice?, confirmBelowCost }` → `{ id, labPrice, margin, isActive, awaitingReview }` (409 same as price rules / not waiting). `GET /api/admin/tests?awaiting=price|review`. `PATCH /api/admin/tests/{id}/toggle` flips Admin's switch → `{ id, isActive, adminActive }`. `AdminOverviewDto` adds `testsAwaitingReview[]`, `testsAwaitingReviewCount`.

### Admin additions
- `POST /api/admin/labs/{id}/invite`, `POST /api/admin/outlabs/{id}/invite` → `PasswordInviteResult { userId, userCode, token, expiresAtUtc }` (raw token once; frontend builds `${origin}/setup-password?token=...` for Admin to copy). New labs/outlabs have NO usable password until invited.
- `POST /api/admin/labs/sync-client-master` → `ClientMasterSyncResult { created, updated, deactivated, skipped, errors[], invites[] }`; 503 not configured; 502 unreachable.
- `PUT /api/admin/labs/{id}`: 409 when changing name/city/state/GSTIN of a b2b lab while Client Master is configured.
- Outlab bank details: `OutlabUpsertRequest` adds `bankAccountName`, `bankAccountNumber` (9-18 digits; null keep, "" clear), `bankIfsc`. `OutlabDto` adds `bankAccountName`, `bankAccountMasked`, `bankIfsc`, `testsAwaitingReview`.
- Outlab documents: `GET /api/admin/outlabs/{id}/documents` → `OutlabDocumentDto[] { id, outlabId, type, title, fileName, contentType, sizeBytes, expiresOnUtc, isExpired, uploadedAtUtc, uploadedByUserId }`; `POST` same route multipart `file`, `type` (Agreement|NablCertificate|CapCertificate|Other), `title?`, `expiresOn?` (yyyy-MM-dd) → 201; `GET .../documents/{docId}/file` (audited download); `DELETE .../documents/{docId}` → 204.
- Materials: `MaterialDto.version`; `PUT /api/admin/materials/{id}` accepts `stockAdjustment` (+/-) and `version` (409 when stale). HSN must be empty or 4/6/8 digits. Photos: `POST /api/admin/materials/{id}/photos` (multipart `file`, JPG/PNG ≤10 MB, max 5) → 201 `{ id }`; `GET /api/admin/materials/{id}/photos/{photoId}` (auth); `DELETE` same → 204. Labs: `GET /api/lab/materials/{id}/photos/{photoId}` (auth, active materials only). Photo bytes need the Bearer header: fetch as blob → object URL.
- CSV: `GET /api/admin/templates/materials.csv`, `GET /api/admin/templates/tests.csv`. `ImportResultDto` adds `errors[] { row, message }`. Cells starting with = + - @ are rejected (not repaired). Max 5000 rows.
- Logo: `POST /api/admin/settings/logo` (multipart `file`, PNG/JPG ≤1 MB) → `{ logoUrl: "/api/settings/logo" }`; `DELETE /api/admin/settings/logo` → 204. Public `GET /api/settings/logo` serves it. `GET /api/settings` unchanged shape (`sellerName, sellerState, logoUrl, defaultTestGstRate, defaultTestSacCode, gstSlabs, serviceGstRates`). A relative `logoUrl` must be prefixed with the API origin.
- Audit log: `GET /api/admin/audit-logs?action=&entityType=&entityId=&userId=&itemId=&from=&to=&page=&pageSize=` → `AuditLogDto { id, userId, userRole, action, entityType, entityId, details, ipAddress, createdAtUtc, userAgent, itemIds[], changes (JSON text) }`.
- `GET /api/admin/orders/tests?q=&status=&labId=&outlabId=&page=&pageSize=`, `GET /api/admin/orders/materials?q=&status=&labId=&page=&pageSize=`, `GET /api/admin/labs?q=&src=&page=&pageSize=`, `GET /api/admin/tests?q=&outlabId=&awaiting=&page=&pageSize=`.
- Mobile numbers (lab, outlab, patient) must be Indian mobiles (10 digits starting 6-9; +91/0 allowed) and are stored as 10 digits.

### Lab additions
- `GET /api/lab/notifications?unreadOnly=&take=` → `NotificationDto[] { id, kind, title, message, entityType, entityId, createdAtUtc, readAtUtc }` + header `X-Unread-Count`; `PATCH /api/lab/notifications/{id}/read` → 204; `POST /api/lab/notifications/read-all` → 204.
- `GET /api/lab/materials?q=&categoryId=&page=&pageSize=`, `GET /api/lab/tests?q=&outlabId=&page=&pageSize=`, order lists accept page/pageSize.

### Outlab
- `GET /api/outlab/samples?q=&status=&from=&to=&page=&pageSize=` (dates are IST days). `GET /api/outlab/samples/export` same filters, max 10,000 rows, audited with every sample ID. The frontend MUST use this endpoint for the order-list CSV (FO-01).

### Audit (BC-09, BC-10)
- audit_logs gains `UserAgent`, `ItemIds text[]` (IDs of every record exposed/changed), `Changes jsonb` (before/after). Every Admin create/update/toggle/import/price/settings change and every patient-data list/export/report link/download is logged.

### Migration
- `20270101081000_PatientDataStorageAudit` (not applied). Adds columns/tables above; `lab_tests.AdminActive = IsActive`, `OutlabActive = true`; existing report files become version 1. Does not touch materials, material_photos or categories. xmin row versions use the Postgres system column (no schema change).

### Findings FIXED in Step 3
BA-05 (provider code; infra pending), BA-06 (code; contract assumed, credentials pending), BA-12, BA-14 (partial: docs + export command), BC-07, BC-08 (in-app notification; SMS/e-mail provider pending), BC-09, BC-10, BC-11, BC-12, BC-15, BC-17 (partial), BC-18 (documents, invites, templates), BC-21, BC-23, BC-24, BC-26, BC-27 (201s), BC-30, FA-27.

## Step 4 — Final backend hardening

All JSON camelCase. Business-rule errors keep the body `{ "message": "..." }`. New DTO fields are appended with defaults.

### Patient fields encrypted at rest (BA-12)
- `test_orders.PatientName`, `ReferringDoctor`, `SampleReference` now use the same AES-256-GCM EF converter as `PatientPhone` (`Security:PiiEncryptionKey`, stored as `enc:v1:...`; plain legacy rows still read). Columns were already `text`, so no schema change.
- Search: SQL can no longer match these columns. `GET /api/outlab/samples?q=` and `GET /api/outlab/samples/export?q=` now match (a) sample ID, order ID and test name in SQL over all of the outlab's released samples, and (b) patient name and sample reference in memory over the newest 5,000 samples that pass the other filters (status/from/to; already tenant-filtered). Older samples are found by ID. Response shapes unchanged.
- `dotnet VMart.Api.dll encrypt-pii [--dry-run]` now also re-writes `PatientName`, `ReferringDoctor`, `SampleReference` (plus `PatientPhone`, `outlabs.BankAccountNumber` as before). Output and the `ENCRYPT_PII` audit row list a count per column. Run it once per database after deploying.

### API docs (BA-14)
- `<NoWarn>1591</NoWarn>` removed from `VMart.Api.csproj`; every controller, constructor and action has XML docs and `[ProducesResponseType]`. Release build: 0 warnings.
- `backend/docs/openapi.json` regenerated with `dotnet VMart.Api.dll export-openapi ../docs/openapi.json` (run from `backend/VMart.Api` with the Release build): 92 paths.

### Materials (BC-15)
- `PUT /api/admin/materials/{id}`: `version` (from `GET /api/admin/materials`) is now REQUIRED. Missing → 409 `"The material version is missing. Reload the material and try again."`; stale → 409 (message unchanged). `stockAdjustment` (+/-) still preferred for stock changes.
- `POST /api/admin/materials/import`: the Stock column is applied ONLY to new materials. For existing materials stock is left unchanged (name, category, pack size, HSN, GST, price are still updated from the file as before). When stock differed, the result `message` ends with `"Stock in the file was not applied to N existing material(s); use Edit material > stock adjustment."`. If an order changes a material during the import, the whole import returns 409 and nothing is saved. Audit details add `StockIgnoredForExisting`.
- No material, photo, category or catalogue data was changed by code or migration.

### Foreign keys (BC-17)
- Migration `20270101101204_FinalHardeningForeignKeys` (not applied): `ON DELETE RESTRICT` FKs, added `NOT VALID` (legacy orphan rows do not fail the migration; new/changed values are checked):
  `FK_material_orders_labs_LabId`, `FK_test_orders_labs_LabId`, `FK_invoices_labs_LabId`, `FK_payments_labs_LabId`, `FK_lab_tests_outlabs_OutlabId`, `FK_test_samples_outlabs_OutlabId`, `FK_test_samples_lab_tests_TestId` (column `TestId`), `FK_users_labs_LabId`, `FK_users_outlabs_OutlabId`.
  `FK_test_samples_test_orders_OrderId` changed CASCADE → RESTRICT (validated; the old FK already guaranteed the data).
  New indexes `IX_users_LabId`, `IX_users_OutlabId`, `IX_test_samples_TestId`; new column `material_orders.CancelNote varchar(300)`.
- The generated SQL was checked: it does not touch `materials`, `material_photos` or `categories`. `has-pending-model-changes`: no changes.
- After cleaning orphans (if any), the DBA can run `ALTER TABLE <table> VALIDATE CONSTRAINT "<name>";` per constraint.

### Admin cancel, reorder, payable orders (BC-18)

| Method | Route | Role | Request | Response | Status codes |
|---|---|---|---|---|---|
| POST | /api/admin/orders/materials/{id}/cancel | Admin | `{ "reason": "..." }` (required, 1-300, no leading = + - @) | `AdminCancelOrderResponse { id, cancelled: true, cancelledAtUtc, stockRestored: true, creditNoteId, creditNoteNumber }` | 200, 400, 404, 409 (Dispatched/Delivered, already cancelled, online payment open) |
| POST | /api/lab/orders/materials/{id}/reorder | Lab | – | `ReorderResultDto { sourceOrderId, items: [{ materialId, name, packSize, previousQuantity, quantity, stock, priceExclGst, gstRate, capped }], unavailable: [materialId] }` | 200, 404 |
| GET | /api/lab/payable-orders | Lab | – | `PayableOrderDto[] { id, orderKind ("m"\|"t"), paymentMode, amountDue, orderedAtUtc, paymentExpiresAtUtc }` | 200 |

- Admin cancel = soft cancel like the lab cancel: stock restored, invoice keeps its number with `status = Cancelled`, `cancelReason = "CancelledByAdmin"`, reason text saved in `cancelNote`. If the order was already paid, a GST credit note (`appliedAs = "LabCredit"`) reverses the invoice lines not yet credited and its total is added to `Lab.CreditBalance`. Audited `ADMIN_CANCEL_MATERIAL_ORDER` with before/after (order, invoice, credit note).
- Reorder creates nothing: quantity = min(previous quantity, current stock), current prices; hidden/deleted/zero-stock materials go to `unavailable`. The frontend fills the cart and places the order with the usual `POST /api/lab/orders/materials`.
- Payable orders: the lab's unpaid, not-cancelled orders with `amountDue > 0`, whose pay-now window is still open, and with no online payment in progress. Use the ids with `POST /api/payments/initiate`. Tenant = `lab_id` claim only.
- `MaterialOrderDto` adds `cancelReason` (`CancelledByLab` | `CancelledByAdmin` | `PaymentExpired` | null) and `cancelNote`.

### Image re-encode (BC-24)
- `POST /api/admin/materials/{id}/photos` and `POST /api/admin/settings/logo` now decode and re-encode the image with SkiaSharp (MIT licence; ImageSharp 3.x was not used because of the Six Labors Split License). EXIF/XMP/text chunks and trailing bytes are dropped; EXIF orientation is applied to the pixels; JPEG quality 90, PNG lossless; max 40 megapixels. Extension, magic-byte and size checks unchanged. New 400: `"The image could not be read or is too large (max 40 megapixels)."` (photos) / `"The logo image could not be read."` (logo). Packages: `SkiaSharp` 4.159.0 and `SkiaSharp.NativeAssets.Linux.NoDependencies` 4.159.0 (Debian container, no fontconfig needed). Existing stored photos are not rewritten.

### 409 for conflicts (BC-27, partial)
Changed from 400 to 409 (body still `{ message }`):
- `POST /api/lab/orders/materials/{id}/cancel`: "Only unpaid Placed orders can be cancelled."
- `POST /api/lab/orders/tests/{id}/cancel`: "Only unpaid orders with all samples in Ordered status can be cancelled."
- `PATCH /api/admin/orders/materials/{id}/advance`: "Order is already delivered."
- `POST /api/payments/initiate`: orders already paid or cancelled → 409 "One or more orders are already paid or cancelled." (unknown/foreign ids stay 400 "One or more orders are invalid or do not belong to your lab."); "Nothing is due on: ..." → 409.
- `POST /api/outlab/samples/{id}/report` on a rejected sample → 409.
- Global: any unhandled `DbUpdateConcurrencyException` → 409 `"This record was changed by someone else at the same time. Reload and try again."`; unhandled unique-key violation → 409 `"A record with the same identifier already exists."` (were 500).
- No API versioning.

### Outlab patient phone (FO-09)
- `TestSampleForOutlabDto` (`GET /api/outlab/samples`) and the CSV export: `patientPhone` is masked (`98******21`) when the sample status is Report ready (4) or Rejected (-1). New field `patientPhoneMasked` (bool).
- `GET /api/outlab/samples/{sampleId}/patient-phone` (Outlab, rate limit `exports` 5/min) → `PatientPhoneDto { sampleId, patientPhone }`; only the outlab's own released (credit or paid, not cancelled) samples, else 404. Audited `REVEAL_PATIENT_PHONE` with sample and order ids. `Cache-Control: no-store`.

### Refresh cookie (FC-04)
- `POST /api/auth/otp/verify` and `POST /api/auth/refresh` set cookie `vmart_rt` = refresh token: `HttpOnly; Secure; SameSite=<Auth:RefreshCookieSameSite>; Path=/api/auth; Expires=+14 days`.
- `LoginResponse.refreshToken` is now `null` unless `Auth:ReturnRefreshTokenInBody` is true (default true in Development, false elsewhere). Mobile app: set the config to true, or keep it false and use the cookie.
- `POST /api/auth/refresh`: body `{ "refreshToken": "..." }` still works; with an empty body or `{}` the API reads `vmart_rt`. A cookie refresh whose `Origin` header is not in `Cors:AllowedOrigins` is refused (401). A failed cookie refresh deletes the cookie. Every success rotates the token and re-sets the cookie.
- `POST /api/auth/logout` and `POST /api/auth/password/change` delete the cookie.
- CORS: `AllowCredentials` with the exact `Cors:AllowedOrigins` list (already set); startup now fails if an origin contains `*`.
- Browser calls to `/api/auth/otp/verify` and `/api/auth/refresh` must use `credentials: "include"` (fetch) / `withCredentials: true`, otherwise the cookie is neither stored nor sent.

### New/changed config keys (names only)
`Auth:RefreshCookieSameSite` (`Strict` default | `Lax` | `None`; use `None` only when frontend and API are on different sites), `Auth:ReturnRefreshTokenInBody` (bool). Startup fails on other values. Added to `appsettings.json` (`RefreshCookieSameSite`) and `.env.example`.

### Findings FIXED in Step 4
BA-12 (patient name, referring doctor, sample reference), BA-14, BC-15, BC-17, BC-18 (admin cancel, reorder, payable orders), BC-24, BC-27 (partial: conflicts → 409, no versioning), FO-09 (API side), FC-04 (API side).

### Findings PENDING after Step 4
- Run `encrypt-pii` on each database after deploy; until then legacy rows stay plain (still readable, but not searchable by patient name beyond the in-memory window rule either way).
- Validate the NOT VALID constraints after orphan clean-up (manual DBA step).
- Search by patient name/reference only covers the newest 5,000 samples per filter set; a keyed HMAC column for exact reference search can be added later if outlabs need it.
- Stored material photos/logo uploaded before this change keep their original metadata (not rewritten, by design: catalogue photos untouched).
- Other 400 validation messages (e.g. sample step rules) intentionally stay 400.

### What the frontend must change (Step 4)
1. Auth: call `/api/auth/otp/verify`, `/api/auth/refresh`, `/api/auth/logout` with `credentials: "include"`; stop storing `refreshToken` (it is null outside Development); call `/api/auth/refresh` with an empty body or `{}` to refresh from the cookie; after logout/password change just clear the access token.
2. Admin material edit: always send `version` from the last GET with `PUT /api/admin/materials/{id}`; on 409 reload the material and show the message.
3. Admin material CSV import: show the result `message` (stock is not applied to existing materials); stock changes go through Edit material → `stockAdjustment`.
4. Admin orders: add "Cancel order" (reason, max 300) → `POST /api/admin/orders/materials/{id}/cancel`; show `creditNoteNumber` when returned; show `cancelReason`/`cancelNote` on cancelled orders.
5. Lab: "Reorder" button → `POST /api/lab/orders/materials/{id}/reorder`, put `items` (with `quantity`) in the cart, show `capped` and `unavailable`; "Pay" list can use `GET /api/lab/payable-orders`.
6. Outlab: when `patientPhoneMasked` is true show the masked number with a "Show number" action → `GET /api/outlab/samples/{sampleId}/patient-phone` (handle 429).
7. Treat 409 like 400 for showing `message` (lab cancel, advance, payment initiate, report upload on rejected sample, concurrent edits).
