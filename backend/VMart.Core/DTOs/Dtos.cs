using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;

namespace VMart.Core.DTOs;

// ---------- Auth ----------
/// <summary>Step 1 of sign-in: user ID + password. Role is an optional portal filter (Admin | Lab | Outlab).</summary>
public record LoginRequest(
    [Required, MaxLength(100)] string UserCode,
    [Required, MaxLength(128)] string Password,
    [MaxLength(32)] string? Role = null
);

/// <summary>Returned by step 1. No tokens are issued until the OTP is verified.</summary>
public record MfaChallengeResponse(
    bool MfaRequired,
    string MfaTicket,
    string? OtpSentTo,
    DateTime ExpiresAtUtc
);

/// <summary>Resend the OTP for an existing MFA ticket (login or password reset).</summary>
public record OtpSendRequest(
    [Required, MaxLength(128)] string MfaTicket
);

/// <summary>Step 2 of sign-in: MFA ticket from /login + the 6-digit OTP.</summary>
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

public record RefreshRequest([Required, MaxLength(256)] string RefreshToken);

public record UserProfileDto(
    string Id,
    string UserCode,
    string Role,
    string DisplayName,
    string? LabId,
    string? OutlabId
);

public record LoginResponse(
    string AccessToken,
    string RefreshToken,
    DateTime ExpiresAtUtc,
    UserProfileDto User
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
    List<string> PhotoIds
);

public record MaterialUpsertRequest(
    [Required] string Name,
    [Required] string CategoryId,
    [Required] string PackSize,
    string? HsnCode,
    [Range(0, 100000000)] decimal PriceExclGst,
    [Range(0, 40)] decimal GstRate,
    [Range(0, 10000000)] int Stock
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
    decimal DueAmount,
    bool IsActive
);

public record LabUpsertRequest(
    [Required] string Name,
    [Required] string Phone,
    [Required] string City,
    [Required] string State,
    [MaxLength(15)] string? Gstin,
    [Range(0, 100000000)] decimal CreditLimit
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
    bool IsActive
);

public record OutlabUpsertRequest(
    [Required] string Name,
    [Required] string Phone,
    [Required] string City,
    [Required] string State,
    [Required] string Accreditation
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
    bool IsActive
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
    bool IsApprovedByAdmin,
    bool IsActive
);

public record TestAdminUpsertRequest(
    [Required] string OutlabId,
    [Required] string Name,
    [Required] string Department,
    [Required] string SampleAndStorage,
    [Range(1, 180)] int TatDays,
    [Range(0, 10000000)] decimal OutlabRate,
    [Range(0, 10000000)] decimal? LabPrice,
    string? SacCode = null,
    [Range(0, 40)] decimal? GstRate = null
);

public record TestOutlabUpsertRequest(
    [Required] string Name,
    [Required] string Department,
    [Required] string SampleAndStorage,
    [Range(1, 180)] int TatDays,
    [Range(0, 10000000)] decimal OutlabRate
);

public record SetLabPriceRequest([Range(0, 10000000)] decimal LabPrice);

// ---------- Orders ----------
public record MaterialOrderItemInput(
    [Required] string MaterialId,
    [Range(1, 100000)] int Quantity
);

public record PlaceMaterialOrderRequest(
    [Required] List<MaterialOrderItemInput> Items,
    string? PoNumber,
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
    List<MaterialOrderItemDto> Items
);

public record PatientInfoInput(
    [Required] string Name,
    [Range(0, 120)] int Age,
    [Required] string Sex,
    string? Phone,
    [Required] string SampleReference,
    string? ReferringDoctor,
    [Required] bool ConsentGiven
);

public record PlaceTestOrderRequest(
    [Required] List<string> TestIds,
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
    string? ReportFileName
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
    List<TestSampleForLabDto> Samples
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
    bool HasReport
);

public record UpdateSampleStatusRequest(
    [Range(-1, 3)] int Status,
    string? RejectionReason
);

// ---------- Admin Overview & Settings ----------
public record AdminOverviewDto(
    int MaterialOrdersToApprove,
    int SamplesInProgress,
    decimal DueFromLabs,
    decimal PayableToOutlabs,
    List<TestAdminDto> TestsAwaitingPrice,
    List<MaterialDto> LowStockMaterials
);

public record AppSettingsDto(
    string SellerName,
    string SellerState,
    string SellerGstin,
    string SellerAddress,
    string LogoUrl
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
    DateTime CreatedAtUtc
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
    DateTime IssuedAtUtc
);

public record PaymentInitiateRequest(
    [Required] List<string> OrderIds,
    [MaxLength(40)] string? Method = null
);

public record PaymentInitiateResponse(
    string PaymentId,
    string GatewayOrderId,
    decimal Amount,
    string Currency,
    string Message
);

public record PaymentWebhookRequest(
    [Required] string GatewayOrderId,
    [Required] string GatewayPaymentId,
    [Required] string Status, // "paid" | "failed"
    decimal? Amount,
    string? Method,
    string? Signature
);

public record ReportLinkResponse(
    string SampleId,
    string Url,
    DateTime ExpiresAtUtc
);

public record ImportResultDto(int Imported, int Skipped, string Message);
