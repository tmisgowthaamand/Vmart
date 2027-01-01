using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using VMart.Core.Validation;

namespace VMart.Core.DTOs;

// ---------- Auth ----------
/// <summary>Password sign-in: user ID + password. Role is an optional portal filter (Admin | Lab | Outlab).</summary>
public record LoginRequest(
    [Required, MaxLength(100)] string UserCode,
    [Required, MaxLength(128)] string Password,
    [MaxLength(32)] string? Role = null
);

/// <summary>Returned by POST /api/auth/login when Auth:LoginMode = PasswordAndOtp. No tokens are issued until the OTP is verified.</summary>
public record MfaChallengeResponse(
    bool MfaRequired,
    string MfaTicket,
    string? OtpSentTo,
    DateTime ExpiresAtUtc
);

/// <summary>OTP sign-in (Auth:LoginMode = PasswordOrOtp): user ID only. Role is an optional portal filter (Admin | Lab | Outlab).</summary>
public record OtpLoginRequest(
    [Required, MaxLength(100)] string UserCode,
    [MaxLength(32)] string? Role = null
);

/// <summary>
/// Returned by POST /api/auth/otp/request. Same shape whether or not the account exists (a decoy ticket otherwise).
/// OtpSentTo is always null here so the response does not reveal whether the user ID exists.
/// </summary>
public record OtpLoginChallengeResponse(
    string Message,
    string MfaTicket,
    string? OtpSentTo,
    DateTime ExpiresAtUtc
);

/// <summary>Resend the OTP for an existing MFA ticket (login or password reset).</summary>
public record OtpSendRequest(
    [Required, MaxLength(128)] string MfaTicket
);

/// <summary>Finish an OTP sign-in: MFA ticket from /login (PasswordAndOtp) or /otp/request (PasswordOrOtp) + the 6-digit OTP.</summary>
public record OtpVerifyRequest(
    [Required, MaxLength(128)] string MfaTicket,
    [Required, MaxLength(12)] string Otp
);

/// <summary>Set the first password using a one-time invite token.</summary>
public record PasswordSetupRequest(
    [Required, MaxLength(128)] string Token,
    [Required, MaxLength(128)] string NewPassword
);

/// <summary>Start a password reset. The response is identical whether or not the account exists.</summary>
public record PasswordForgotRequest(
    [Required, MaxLength(100)] string UserCode,
    [MaxLength(32)] string? Role = null
);

public record PasswordForgotResponse(
    string Message,
    string ResetTicket,
    DateTime ExpiresAtUtc
);

/// <summary>Finish a password reset with the reset ticket + OTP sent by SMS.</summary>
public record PasswordResetRequest(
    [Required, MaxLength(128)] string ResetTicket,
    [Required, MaxLength(12)] string Otp,
    [Required, MaxLength(128)] string NewPassword
);

/// <summary>Change password while signed in.</summary>
public record PasswordChangeRequest(
    [Required, MaxLength(128)] string CurrentPassword,
    [Required, MaxLength(128)] string NewPassword
);

public record MessageResponse(string Message);

/// <summary>Raw invite token is returned once and never stored.</summary>
public record PasswordInviteResult(
    string UserId,
    string UserCode,
    string Token,
    DateTime ExpiresAtUtc
);

/// <summary>FC-04: RefreshToken may be omitted (or the body left empty) when the browser sends the vmart_rt cookie.</summary>
public record RefreshRequest([MaxLength(256)] string? RefreshToken = null);

public record UserProfileDto(
    string Id,
    string UserCode,
    string Role,
    string DisplayName,
    string? LabId,
    string? OutlabId
);

/// <summary>
/// Signed in. Returned by /api/auth/otp/verify, /api/auth/refresh and (Auth:LoginMode = PasswordOrOtp) /api/auth/login.
/// MfaRequired is always false here; /login returns MfaChallengeResponse (MfaRequired = true) when an OTP is still needed,
/// so clients can branch on mfaRequired for both shapes.
/// </summary>
/// <param name="AccessToken">JWT access token.</param>
/// <param name="RefreshToken">FC-04: null unless Auth:ReturnRefreshTokenInBody is true; browsers get it as the HttpOnly vmart_rt cookie.</param>
/// <param name="ExpiresAtUtc">Access token expiry.</param>
/// <param name="User">Signed-in user.</param>
/// <param name="MfaRequired">Always false (tokens issued).</param>
public record LoginResponse(
    string AccessToken,
    string? RefreshToken,
    DateTime ExpiresAtUtc,
    UserProfileDto User,
    bool MfaRequired = false
);

// ---------- Tax & Totals ----------
public record OrderTotalsDto(
    decimal Subtotal,
    decimal Tax,
    decimal Cgst,
    decimal Sgst,
    decimal Igst,
    decimal Total,
    bool IsIntraState
);

// ---------- Shared Catalog ----------
public record CategoryDto(string Id, string Name, string Color);

public record MaterialDto(
    string Id,
    string CategoryId,
    string Name,
    string PackSize,
    string HsnCode,
    decimal GstRate,
    decimal PriceExclGst,
    int Stock,
    bool IsActive,
    List<string> PhotoIds,
    /// <summary>Row version (Postgres xmin). Send it back in PUT to get 409 on a stale edit (BC-15). 0 for Lab views.</summary>
    uint Version = 0
);

public record MaterialUpsertRequest(
    [Required, MaxLength(200)] string Name,
    [Required, MaxLength(50)] string CategoryId,
    [Required, MaxLength(100)] string PackSize,
    /// <summary>Optional HSN: 4, 6 or 8 digits.</summary>
    [MaxLength(8), RegularExpression(InputRules.HsnPattern, ErrorMessage = "HSN code must be 4, 6 or 8 digits.")] string? HsnCode,
    [Range(0, 100000000)] decimal PriceExclGst,
    [Range(0, 40)] decimal GstRate,
    /// <summary>Absolute stock. Ignored on update when StockAdjustment is sent.</summary>
    [Range(0, 10000000)] int Stock,
    /// <summary>Update only: +/- change applied to the CURRENT stock under a row lock (BC-15). Result must stay &gt;= 0.</summary>
    [Range(-10000000, 10000000)] int? StockAdjustment = null,
    /// <summary>Update: REQUIRED, the version from GET (409 when missing or stale, BC-15). Ignored on create.</summary>
    uint? Version = null
);

/// <summary>Admin cancel of a material order (BC-18).</summary>
public record AdminCancelOrderRequest([Required, MaxLength(300)] string Reason);

/// <summary>Result of an Admin material-order cancel.</summary>
public record AdminCancelOrderResponse(
    string Id,
    bool Cancelled,
    DateTime CancelledAtUtc,
    bool StockRestored,
    /// <summary>Set when the order was already paid: a LabCredit credit note was issued for the full invoice.</summary>
    string? CreditNoteId,
    string? CreditNoteNumber
);

/// <summary>One line of a reorder proposal (BC-18). No order is created.</summary>
public record ReorderItemDto(
    string MaterialId,
    string Name,
    string PackSize,
    int PreviousQuantity,
    /// <summary>Quantity that can be ordered now: min(previous quantity, current stock).</summary>
    int Quantity,
    int Stock,
    decimal PriceExclGst,
    decimal GstRate,
    bool Capped
);

/// <summary>Reorder proposal for a previous material order: orderable items with capped quantities and the ones left out.</summary>
public record ReorderResultDto(
    string SourceOrderId,
    List<ReorderItemDto> Items,
    /// <summary>Material IDs that are hidden, deleted or out of stock.</summary>
    List<string> Unavailable
);

/// <summary>An order of the lab that can be paid now (BC-18): unpaid, not cancelled, something due, pay-now window open, no open online payment.</summary>
public record PayableOrderDto(
    string Id,
    /// <summary>"m" material | "t" test.</summary>
    string OrderKind,
    string PaymentMode,
    decimal AmountDue,
    DateTime OrderedAtUtc,
    DateTime? PaymentExpiresAtUtc
);

// ---------- Labs & Outlabs ----------
public record LabDto(
    string Id,
    string Name,
    string City,
    string State,
    string Source,
    string ClientCode,
    string Phone,
    string Gstin,
    decimal CreditLimit,
    /// <summary>Unpaid credit-mode orders minus credit notes (this is what counts against CreditLimit).</summary>
    decimal DueAmount,
    bool IsActive,
    /// <summary>2-digit GST state code.</summary>
    string StateCode = "",
    /// <summary>Credit owed to the lab from credit notes on paid orders.</summary>
    decimal CreditBalance = 0,
    /// <summary>Unpaid pay-now orders waiting for online payment.</summary>
    decimal PayNowPendingAmount = 0
);

public record LabUpsertRequest(
    [Required, MaxLength(200)] string Name,
    /// <summary>Indian mobile; stored as 10 digits (+91 / 0 prefix stripped).</summary>
    [Required, MaxLength(20), IndianMobile] string Phone,
    [Required, MaxLength(100)] string City,
    [Required, MaxLength(100)] string State,
    [MaxLength(15)] string? Gstin,
    [Range(0, 100000000)] decimal CreditLimit,
    /// <summary>Optional 2-digit GST state code. When a GSTIN is given the code comes from its first two digits and, if sent, must match (400 otherwise).</summary>
    [MaxLength(2)] string? StateCode = null
);

public record OutlabDto(
    string Id,
    string Name,
    string City,
    string State,
    string Accreditation,
    string Phone,
    int LiveTestsCount,
    decimal PayableAmount,
    bool IsActive,
    string? BankAccountName = null,
    /// <summary>Masked account number, e.g. "XXXXXX1234". The full number is never returned.</summary>
    string? BankAccountMasked = null,
    string? BankIfsc = null,
    /// <summary>Tests of this outlab waiting for Admin review after an outlab edit (BC-07).</summary>
    int TestsAwaitingReview = 0
);

public record OutlabUpsertRequest(
    [Required, MaxLength(200)] string Name,
    [Required, MaxLength(20), IndianMobile] string Phone,
    [Required, MaxLength(100)] string City,
    [Required, MaxLength(100)] string State,
    [Required, MaxLength(100)] string Accreditation,
    [MaxLength(200)] string? BankAccountName = null,
    /// <summary>9-18 digits. Omit (null) to keep the stored number; send "" to clear bank details.</summary>
    [MaxLength(18), RegularExpression(InputRules.BankAccountPattern, ErrorMessage = "Bank account number must be 9-18 digits.")] string? BankAccountNumber = null,
    [MaxLength(11), RegularExpression(InputRules.IfscPattern, ErrorMessage = "IFSC must look like ABCD0123456.")] string? BankIfsc = null
);

// ---------- Tests (STRICT ROLE SEPARATION!) ----------
/// <summary>Admin view: contains both OutlabRate and LabPrice + Margin.</summary>
public record TestAdminDto(
    string Id,
    string OutlabId,
    string OutlabName,
    string Name,
    string Department,
    string SampleAndStorage,
    string SacCode,
    decimal GstRate,
    int TatDays,
    decimal OutlabRate,
    decimal? LabPrice,
    decimal? Margin,
    /// <summary>Live flag = OutlabActive AND AdminActive AND NOT AwaitingReview (and a lab price is set for labs to see it).</summary>
    bool IsActive,
    /// <summary>True after the outlab changed name/department/sample/rate of a priced test; not live until PATCH tests/{id}/approve (BC-07).</summary>
    bool AwaitingReview = false,
    /// <summary>The outlab's own switch.</summary>
    bool OutlabActive = true,
    /// <summary>Admin's switch (PATCH tests/{id}/toggle).</summary>
    bool AdminActive = true,
    DateTime? ReviewRequestedAtUtc = null
);

/// <summary>Admin approval of an outlab change (BC-07). Optional new lab price (same rules as PATCH price).</summary>
public record ApproveTestRequest(
    [Range(0.01, 10000000)] decimal? LabPrice = null,
    bool ConfirmBelowCost = false
);

/// <summary>Lab (client) view: NEVER includes OutlabRate.</summary>
public record TestForLabDto(
    string Id,
    string OutlabId,
    string OutlabName,
    string Name,
    string Department,
    string SampleAndStorage,
    string SacCode,
    decimal GstRate,
    int TatDays,
    decimal LabPrice
);

/// <summary>Outlab view: NEVER includes LabPrice or Margin.</summary>
public record TestForOutlabDto(
    string Id,
    string Name,
    string Department,
    string SampleAndStorage,
    string SacCode,
    decimal GstRate,
    int TatDays,
    decimal OutlabRate,
    /// <summary>True once Admin has set a lab price.</summary>
    bool IsApprovedByAdmin,
    /// <summary>The outlab's own on/off switch (what PATCH my-tests/{id}/toggle changes).</summary>
    bool IsActive,
    /// <summary>True while an outlab change waits for AVMLabs review (BC-07).</summary>
    bool AwaitingReview = false,
    /// <summary>True when labs can order it (priced, approved, both switches on).</summary>
    bool IsLive = false,
    /// <summary>"Waiting for AVMLabs pricing" | "Waiting for AVMLabs review" | "Live" | "Turned off by you" | "Not offered by AVMLabs".</summary>
    string ReviewStatus = ""
);

public record TestAdminUpsertRequest(
    [Required, MaxLength(50)] string OutlabId,
    [Required, MaxLength(200)] string Name,
    [Required, MaxLength(100)] string Department,
    [Required, MaxLength(300)] string SampleAndStorage,
    [Range(1, 180)] int TatDays,
    [Range(0, 10000000)] decimal OutlabRate,
    [Range(0, 10000000)] decimal? LabPrice,
    /// <summary>Optional SAC (99xxxx). Default 999312.</summary>
    [MaxLength(6), RegularExpression(InputRules.SacPattern, ErrorMessage = "SAC must be 6 digits starting with 99.")] string? SacCode = null,
    /// <summary>Must be one of the GST slabs 0/5/18/40. Default 18.</summary>
    [Range(0, 40)] decimal? GstRate = null,
    /// <summary>BC-28: required (true) when LabPrice is below OutlabRate.</summary>
    bool ConfirmBelowCost = false
);

public record TestOutlabUpsertRequest(
    [Required, MaxLength(200)] string Name,
    [Required, MaxLength(100)] string Department,
    [Required, MaxLength(300)] string SampleAndStorage,
    [Range(1, 180)] int TatDays,
    [Range(0, 10000000)] decimal OutlabRate
);

/// <summary>BC-28: LabPrice must be &gt; 0. Below the outlab rate (negative margin) needs ConfirmBelowCost = true.</summary>
public record SetLabPriceRequest(
    [Range(0.01, 10000000)] decimal LabPrice,
    bool ConfirmBelowCost = false
);

// ---------- Orders ----------
public record MaterialOrderItemInput(
    [Required, MaxLength(50)] string MaterialId,
    [Range(1, 100000)] int Quantity
);

public record PlaceMaterialOrderRequest(
    [Required, MaxLength(200)] List<MaterialOrderItemInput> Items,
    [MaxLength(50)] string? PoNumber,
    [Required, RegularExpression("^(now|credit)$", ErrorMessage = "PaymentMode must be 'now' or 'credit'.")] string PaymentMode
);

public record MaterialOrderItemDto(
    string MaterialId,
    string Name,
    string PackSize,
    string HsnCode,
    int Quantity,
    decimal UnitPrice,
    decimal GstRate,
    decimal TaxAmount,
    decimal LineTotal
);

public record MaterialOrderDto(
    string Id,
    string LabId,
    string LabName,
    DateTime OrderedAtUtc,
    int Status,
    string StatusLabel,
    bool Paid,
    string? PaymentMethod,
    string? PoNumber,
    OrderTotalsDto Totals,
    List<MaterialOrderItemDto> Items,
    /// <summary>"now" | "credit".</summary>
    string PaymentMode = "credit",
    /// <summary>"Paid" | "Pending" | "Due" | "Expired" | "Cancelled".</summary>
    string PaymentStatus = "Due",
    string? InvoiceId = null,
    string? InvoiceNumber = null,
    /// <summary>Invoice total minus credit notes; 0 when paid or cancelled.</summary>
    decimal AmountDue = 0,
    /// <summary>Sum of credit notes issued against this order.</summary>
    decimal CreditNoted = 0,
    DateTime? PaymentExpiresAtUtc = null,
    DateTime? CancelledAtUtc = null,
    /// <summary>"CancelledByLab" | "CancelledByAdmin" | "PaymentExpired" (null when not cancelled).</summary>
    string? CancelReason = null,
    /// <summary>Admin's cancellation reason text (BC-18).</summary>
    string? CancelNote = null
);

public record PatientInfoInput(
    [Required, MaxLength(200)] string Name,
    [Range(0, 120)] int Age,
    /// <summary>Female | Male | Other.</summary>
    [Required, MaxLength(6), RegularExpression(InputRules.SexPattern, ErrorMessage = "Sex must be Female, Male or Other.")] string Sex,
    /// <summary>Optional Indian mobile; stored as 10 digits, encrypted at rest.</summary>
    [MaxLength(20), IndianMobile] string? Phone,
    [Required, MaxLength(100)] string SampleReference,
    [MaxLength(200)] string? ReferringDoctor,
    [Required] bool ConsentGiven
);

public record PlaceTestOrderRequest(
    [Required, MaxLength(50)] List<string> TestIds,
    [Required] PatientInfoInput Patient,
    [Required, RegularExpression("^(now|credit)$", ErrorMessage = "PaymentMode must be 'now' or 'credit'.")] string PaymentMode
);

/// <summary>Admin sample view: contains BOTH LabPrice and OutlabRate.</summary>
public record TestSampleAdminDto(
    string SampleId,
    string OrderId,
    string LabId,
    string LabName,
    string OutlabId,
    string OutlabName,
    DateTime OrderedAtUtc,
    string TestName,
    string SampleAndStorage,
    string SacCode,
    decimal GstRate,
    decimal LabPrice,
    decimal OutlabRate,
    int Status,
    string StatusLabel,
    bool Paid,
    string? RejectionReason,
    string ResultSummary,
    string? ReportFileName,
    string PaymentMode = "credit",
    /// <summary>"Paid" | "Pending" | "Due" | "Expired" | "Cancelled" (of the parent order).</summary>
    string PaymentStatus = "Due"
);

/// <summary>Lab sample view: NEVER includes OutlabRate.</summary>
public record TestSampleForLabDto(
    string SampleId,
    string TestName,
    string SampleAndStorage,
    string SacCode,
    decimal GstRate,
    string OutlabId,
    string OutlabName,
    decimal LabPrice,
    int Status,
    string StatusLabel,
    string? RejectionReason,
    string ResultSummary,
    bool HasReport
);

public record TestOrderForLabDto(
    string Id,
    string LabId,
    string LabName,
    DateTime OrderedAtUtc,
    bool Paid,
    string? PaymentMethod,
    string StatusLabel,
    string PatientName,
    int PatientAge,
    string PatientSex,
    string PatientPhone,
    string SampleReference,
    string ReferringDoctor,
    OrderTotalsDto Totals,
    List<TestSampleForLabDto> Samples,
    string PaymentMode = "credit",
    /// <summary>"Paid" | "Pending" | "Due" | "Expired" | "Cancelled".</summary>
    string PaymentStatus = "Due",
    string? InvoiceId = null,
    string? InvoiceNumber = null,
    decimal AmountDue = 0,
    decimal CreditNoted = 0,
    DateTime? PaymentExpiresAtUtc = null,
    DateTime? CancelledAtUtc = null
);

/// <summary>Public partner outlab info for Labs (NO phone, bank, or rates).</summary>
public record OutlabPublicDto(
    string Id,
    string Name,
    string City,
    string State,
    string Accreditation,
    bool IsActive
);

/// <summary>Outlab sample row: ONLY that outlab's own sample. NEVER includes LabPrice.</summary>
public record TestSampleForOutlabDto(
    string SampleId,
    string OrderId,
    DateTime OrderedAtUtc,
    string PatientName,
    int PatientAge,
    string PatientSex,
    string PatientPhone,
    string SampleReference,
    string ReferringDoctor,
    string TestName,
    string SampleAndStorage,
    string SacCode,
    decimal GstRate,
    string SentByLab,
    decimal OutlabRate,
    int Status,
    string StatusLabel,
    string? RejectionReason,
    string ResultSummary,
    bool HasReport,
    /// <summary>FO-09: true when PatientPhone is masked (98******21) because the sample is Report ready or Rejected.</summary>
    bool PatientPhoneMasked = false
);

/// <summary>Full patient mobile of one sample (FO-09, audited REVEAL_PATIENT_PHONE).</summary>
public record PatientPhoneDto(string SampleId, string PatientPhone);

/// <summary>
/// Status must be exactly current + 1 (0 Ordered -&gt; 1 Collected -&gt; 2 Received -&gt; 3 In testing), or -1 to reject.
/// Report ready (4) is set only by the report upload. Rejection reason: a listed reason or "Other: &lt;text up to 300&gt;".
/// </summary>
public record UpdateSampleStatusRequest(
    [Range(-1, 3)] int Status,
    [MaxLength(320)] string? RejectionReason
);

// ---------- Admin Overview & Settings ----------
public record AdminOverviewDto(
    int MaterialOrdersToApprove,
    int SamplesInProgress,
    /// <summary>Unpaid credit-mode orders minus credit notes.</summary>
    decimal DueFromLabs,
    /// <summary>OutlabRate of report-ready samples on paid or credit orders minus recorded outlab settlements.</summary>
    decimal PayableToOutlabs,
    List<TestAdminDto> TestsAwaitingPrice,
    List<MaterialDto> LowStockMaterials,
    /// <summary>Unpaid pay-now orders still waiting for online payment (not yet expired).</summary>
    decimal PayNowPendingAmount = 0,
    int PayNowPendingCount = 0,
    /// <summary>Priced tests changed by their outlab and waiting for Admin review (BC-07). Not in TestsAwaitingPrice.</summary>
    List<TestAdminDto>? TestsAwaitingReview = null,
    int TestsAwaitingReviewCount = 0
);

public record AppSettingsDto(
    [Required, MaxLength(200)] string SellerName,
    [Required, MaxLength(100)] string SellerState,
    [MaxLength(15)] string SellerGstin,
    [MaxLength(500)] string SellerAddress,
    /// <summary>https:// URL or "/api/settings/logo" (set by the logo upload). Empty = default logo.</summary>
    [MaxLength(500), LogoUrl] string LogoUrl,
    /// <summary>2-digit GST state code of the seller. Derived from SellerGstin (first two digits) or SellerState when omitted.</summary>
    [MaxLength(2)] string? SellerStateCode = null
);

public record AuditLogDto(
    string Id,
    string UserId,
    string UserRole,
    string Action,
    string EntityType,
    string EntityId,
    string? Details,
    string? IpAddress,
    DateTime CreatedAtUtc,
    string? UserAgent = null,
    /// <summary>IDs of the records exposed or changed (e.g. sample IDs of a CSV export).</summary>
    string[]? ItemIds = null,
    /// <summary>JSON text { "before": {...}, "after": {...} } for edits.</summary>
    string? Changes = null
);

/// <summary>In-app notification for a lab (report ready). Never contains prices or patient details.</summary>
public record NotificationDto(
    string Id,
    string Kind,
    string Title,
    string Message,
    string EntityType,
    string EntityId,
    DateTime CreatedAtUtc,
    DateTime? ReadAtUtc
);

/// <summary>Outlab onboarding document metadata (the file is downloaded through the audited file endpoint).</summary>
public record OutlabDocumentDto(
    string Id,
    string OutlabId,
    /// <summary>Agreement | NablCertificate | CapCertificate | Other.</summary>
    string Type,
    string? Title,
    string FileName,
    string ContentType,
    long SizeBytes,
    DateTime? ExpiresOnUtc,
    bool IsExpired,
    DateTime UploadedAtUtc,
    string UploadedByUserId
);

/// <summary>One record from the AVMLabs Client Master (assumed contract, to be confirmed with AVMLabs).</summary>
public record ClientMasterRecord(
    string ClientCode,
    string Name,
    string City,
    string State,
    string? StateCode = null,
    string? Gstin = null,
    string? Mobile = null,
    string? Email = null,
    /// <summary>Null = the feed does not manage credit; the lab's credit limit is never changed.</summary>
    decimal? CreditLimit = null,
    bool IsActive = true
);

/// <summary>Result of a Client Master sync run.</summary>
public record ClientMasterSyncResult(
    int Created,
    int Updated,
    int Deactivated,
    int Skipped,
    List<string> Errors,
    /// <summary>One-time password-setup invites for new lab users (raw tokens shown once; share with each lab securely).</summary>
    List<PasswordInviteResult>? Invites = null
);

// ---------- Invoices, Payments & Reports ----------
public record InvoiceDto(
    string Id,
    string OrderKind,
    string OrderId,
    string LabId,
    string SellerState,
    string BuyerState,
    bool IsIntraState,
    decimal Subtotal,
    decimal Cgst,
    decimal Sgst,
    decimal Igst,
    decimal Total,
    bool Paid,
    string? PaymentMethod,
    DateTime IssuedAtUtc,
    string InvoiceNumber = "",
    /// <summary>"Issued" | "Cancelled".</summary>
    string Status = "Issued",
    string SellerStateCode = "",
    string BuyerStateCode = "",
    decimal CreditNoted = 0,
    decimal AmountDue = 0
);

public record CreditNoteLineDto(
    int LineNo,
    string SourceRef,
    string Description,
    string HsnSac,
    decimal Quantity,
    decimal UnitPrice,
    decimal TaxableValue,
    decimal GstRate,
    decimal Cgst,
    decimal Sgst,
    decimal Igst,
    decimal LineTotal
);

public record CreditNoteDto(
    string Id,
    string CreditNoteNumber,
    string InvoiceId,
    string InvoiceNumber,
    string OrderKind,
    string OrderId,
    string LabId,
    string LabName,
    string Reason,
    /// <summary>"ReducesDue" (order was unpaid) | "LabCredit" (order was paid; added to the lab's credit balance).</summary>
    string AppliedAs,
    bool IsIntraState,
    decimal Subtotal,
    decimal Cgst,
    decimal Sgst,
    decimal Igst,
    decimal Total,
    DateTime IssuedAtUtc,
    List<CreditNoteLineDto> Lines
);

public record PaymentInitiateRequest(
    [Required, MinLength(1), MaxLength(100)] List<string> OrderIds,
    [MaxLength(40)] string? Method = null
);

/// <summary>Everything the frontend needs to open the gateway checkout. The order is marked paid only by the webhook.</summary>
public record PaymentInitiateResponse(
    string PaymentId,
    string GatewayOrderId,
    decimal Amount,
    long AmountPaise,
    string Currency,
    /// <summary>Provider name, e.g. "Simulated" (Development only). A real gateway name once configured.</summary>
    string Provider,
    /// <summary>Public gateway key id for checkout (never the secret). Null for Simulated.</summary>
    string? KeyId,
    DateTime ExpiresAtUtc,
    string Message
);

public record PaymentDto(
    string Id,
    List<string> OrderIds,
    /// <summary>Deprecated: comma-joined OrderIds, kept for older clients.</summary>
    string OrderIdsCsv,
    decimal Amount,
    string Currency,
    string Provider,
    string GatewayOrderId,
    string? GatewayPaymentId,
    string Status,
    string? Method,
    string? Reference,
    DateTime CreatedAtUtc,
    DateTime? ConfirmedAtUtc
);

/// <summary>Admin manual payment (bank transfer, cheque, cash). Amount must equal the amount due on the order.</summary>
public record RecordPaymentRequest(
    [Required, MaxLength(40)] string Method,
    [Range(0.01, 100000000)] decimal Amount,
    [Required, MaxLength(100)] string Reference,
    [Required] DateTime? PaidOnUtc
);

public record OutlabSettlementRequest(
    [Range(0.01, 100000000)] decimal Amount,
    [Required, MaxLength(100)] string Reference,
    [Required] DateTime? PaidOnUtc
);

public record OutlabSettlementDto(
    string Id,
    string OutlabId,
    decimal Amount,
    string Reference,
    DateTime PaidOnUtc,
    string RecordedByUserId,
    DateTime CreatedAtUtc
);

public record ReportLinkResponse(
    string SampleId,
    string Url,
    DateTime ExpiresAtUtc
);

/// <summary>One skipped CSV row. Row is the 1-based line number in the file (header = row 1).</summary>
public record ImportRowError(int Row, string Message);

/// <summary>CSV import result. Errors lists at most 100 skipped rows.</summary>
public record ImportResultDto(int Imported, int Skipped, string Message, List<ImportRowError>? Errors = null);
