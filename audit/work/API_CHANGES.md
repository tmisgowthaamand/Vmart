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
