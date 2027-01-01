using System;
using System.Collections.Generic;

namespace VMart.Core.Entities;

public static class UserRoles
{
    public const string Admin = "Admin";
    public const string Lab = "Lab";
    public const string Outlab = "Outlab";
}

public static class VMartConstants
{
    public const string DefaultSellerName = "AVMLabs";
    public const string DefaultSellerState = "Telangana";
    public const string DefaultSellerGstin = "";
    public const string DefaultSellerAddress = "Hyderabad, Telangana";
    public const string DefaultLogoUrl = "https://vsoft.avmlabs.com/CDN/images/Vsoft_Logo.png";
    public const string TestDefaultSac = "999312";
    public const decimal TestDefaultGst = 18m;

    public static readonly int[] MaterialGstSlabs = { 0, 5, 12, 18, 28 };
    public static readonly string[] MaterialOrderStatuses = { "Placed", "Approved", "Packed", "Dispatched", "Delivered" };
    public static readonly string[] SampleStatuses = { "Ordered", "Collected", "Received", "In testing", "Report ready" };
    public static readonly string[] RejectionReasons =
    {
        "Haemolysed sample",
        "Insufficient volume",
        "Wrong tube",
        "Temperature not kept",
        "Label does not match"
    };
}

public class AppUser
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string UserCode { get; set; } = string.Empty; // Login ID: email, client code, or outlab code
    public string PasswordHash { get; set; } = string.Empty;
    public string Role { get; set; } = UserRoles.Lab; // Admin | Lab | Outlab
    public string DisplayName { get; set; } = string.Empty;
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public string? LabId { get; set; }
    public string? OutlabId { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;

    /// <summary>Consecutive failed password/OTP attempts since the last lockout or successful sign-in.</summary>
    public int FailedLoginCount { get; set; }
    /// <summary>Sign-in is refused until this time (UTC). Null = not locked.</summary>
    public DateTime? LockoutEndUtc { get; set; }
    /// <summary>Number of lockouts since the last successful sign-in. Drives the doubling lockout duration.</summary>
    public int LockoutCount { get; set; }
    /// <summary>Incremented on logout and password change. Access tokens carry it as the "tv" claim and are rejected when it differs.</summary>
    public int TokenVersion { get; set; }
    /// <summary>When the user last set their own password (null = never set; only a random unusable hash exists).</summary>
    public DateTime? PasswordChangedAtUtc { get; set; }

    /// <summary>Canonical form of a login ID: trimmed and upper-cased (invariant culture).</summary>
    public static string NormalizeUserCode(string? userCode) => (userCode ?? string.Empty).Trim().ToUpperInvariant();
}

public static class MfaTicketPurposes
{
    public const string Login = "login";
    public const string PasswordReset = "reset";
}

/// <summary>
/// Short-lived, single-use ticket issued after step 1 (password verified, or forgot-password requested).
/// The raw ticket is returned to the client once; only an HMAC of it is stored.
/// </summary>
public class MfaTicket
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string UserId { get; set; } = string.Empty;
    public string TicketHash { get; set; } = string.Empty;
    public string Purpose { get; set; } = MfaTicketPurposes.Login;
    public int AttemptCount { get; set; }
    public DateTime ExpiresAtUtc { get; set; }
    public DateTime? UsedAtUtc { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

/// <summary>One-time invite token that lets a user set their first password (created by Admin or the bootstrap command).</summary>
public class PasswordSetupToken
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string UserId { get; set; } = string.Empty;
    public string TokenHash { get; set; } = string.Empty;
    public string? CreatedByUserId { get; set; }
    public DateTime ExpiresAtUtc { get; set; }
    public DateTime? UsedAtUtc { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class RefreshToken
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string UserId { get; set; } = string.Empty;
    public string TokenHash { get; set; } = string.Empty;
    public DateTime ExpiresAtUtc { get; set; }
    public bool IsRevoked { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class OtpCode
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string UserId { get; set; } = string.Empty;
    public string CodeHash { get; set; } = string.Empty;
    /// <summary>The MFA ticket this OTP belongs to. An OTP is only valid together with its ticket.</summary>
    public string? TicketId { get; set; }
    public string Purpose { get; set; } = MfaTicketPurposes.Login;
    /// <summary>Failed guesses against this code. Summed over 24 h for the daily failed-OTP cap.</summary>
    public int AttemptCount { get; set; }
    public DateTime ExpiresAtUtc { get; set; }
    public bool Used { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class Category
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Color { get; set; } = "#a987e0";
}

public class Material
{
    public string Id { get; set; } = string.Empty;
    public string CategoryId { get; set; } = "blood";
    public string Name { get; set; } = string.Empty;
    public string PackSize { get; set; } = string.Empty;
    public string HsnCode { get; set; } = string.Empty;
    public decimal GstRate { get; set; } = 5m;
    public decimal PriceExclGst { get; set; }
    public int Stock { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
    public List<MaterialPhoto> Photos { get; set; } = new();
}

public class MaterialPhoto
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string MaterialId { get; set; } = string.Empty;
    public string StorageKey { get; set; } = string.Empty;
    public string ContentType { get; set; } = "image/jpeg";
    public int SortOrder { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class Lab
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string City { get; set; } = string.Empty;
    public string State { get; set; } = "Telangana";
    public string Source { get; set; } = "admin"; // b2b | admin
    public string ClientCode { get; set; } = string.Empty;
    public string Phone { get; set; } = string.Empty;
    public string Gstin { get; set; } = string.Empty;
    public decimal CreditLimit { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class Outlab
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string City { get; set; } = string.Empty;
    public string State { get; set; } = "Telangana";
    public string Accreditation { get; set; } = "NABL";
    public string Phone { get; set; } = string.Empty;
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class LabTest
{
    public string Id { get; set; } = string.Empty;
    public string OutlabId { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Department { get; set; } = string.Empty;
    public string SampleAndStorage { get; set; } = string.Empty;
    public string SacCode { get; set; } = VMartConstants.TestDefaultSac;
    public decimal GstRate { get; set; } = VMartConstants.TestDefaultGst;
    public int TatDays { get; set; } = 3;
    /// <summary>What AVMLabs pays the Outlab. NEVER expose to Lab (client) role.</summary>
    public decimal OutlabRate { get; set; }
    /// <summary>What the ordering Lab pays AVMLabs. Null = awaiting Admin pricing. NEVER expose to Outlab role.</summary>
    public decimal? LabPrice { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class MaterialOrder
{
    public string Id { get; set; } = string.Empty; // MT-2013
    public string LabId { get; set; } = string.Empty;
    public DateTime OrderedAtUtc { get; set; } = DateTime.UtcNow;
    public int Status { get; set; } // 0..4
    public bool Paid { get; set; }
    public string? PaymentMethod { get; set; }
    public string? PoNumber { get; set; }
    public string BuyerState { get; set; } = "Telangana";
    public decimal Subtotal { get; set; }
    public decimal Cgst { get; set; }
    public decimal Sgst { get; set; }
    public decimal Igst { get; set; }
    public decimal Total { get; set; }
    public List<MaterialOrderItem> Items { get; set; } = new();
}

public class MaterialOrderItem
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string OrderId { get; set; } = string.Empty;
    public string MaterialId { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string PackSize { get; set; } = string.Empty;
    public string HsnCode { get; set; } = string.Empty;
    public int Quantity { get; set; }
    public decimal UnitPrice { get; set; }
    public decimal GstRate { get; set; }
    public decimal TaxAmount { get; set; }
    public decimal LineTotal { get; set; }
}

public class TestOrder
{
    public string Id { get; set; } = string.Empty; // TS-2014
    public string LabId { get; set; } = string.Empty;
    public DateTime OrderedAtUtc { get; set; } = DateTime.UtcNow;
    public bool Paid { get; set; }
    public string? PaymentMethod { get; set; }
    public string BuyerState { get; set; } = "Telangana";
    public string PatientName { get; set; } = string.Empty;
    public int PatientAge { get; set; }
    public string PatientSex { get; set; } = "Female";
    public string PatientPhone { get; set; } = string.Empty;
    public string SampleReference { get; set; } = string.Empty;
    public string ReferringDoctor { get; set; } = string.Empty;
    public bool PatientConsentGiven { get; set; }
    public decimal Subtotal { get; set; }
    public decimal Cgst { get; set; }
    public decimal Sgst { get; set; }
    public decimal Igst { get; set; }
    public decimal Total { get; set; }
    public List<TestSample> Samples { get; set; } = new();
}

public class TestSample
{
    public string SampleId { get; set; } = string.Empty; // S2014-1
    public string OrderId { get; set; } = string.Empty;
    public string TestId { get; set; } = string.Empty;
    public string OutlabId { get; set; } = string.Empty;
    public string TestName { get; set; } = string.Empty;
    public string SampleAndStorage { get; set; } = string.Empty;
    public string SacCode { get; set; } = VMartConstants.TestDefaultSac;
    public decimal GstRate { get; set; } = VMartConstants.TestDefaultGst;
    /// <summary>Snapshot Lab price. NEVER expose to Outlab role.</summary>
    public decimal LabPrice { get; set; }
    /// <summary>Snapshot Outlab rate. NEVER expose to Lab (client) role.</summary>
    public decimal OutlabRate { get; set; }
    public int Status { get; set; } // -1 Rejected, 0..4
    public string? RejectionReason { get; set; }
    public string ResultSummary { get; set; } = string.Empty;
    public string? ReportStorageKey { get; set; }
    public string? ReportFileName { get; set; }
    public string? ReportContentType { get; set; }
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class Invoice
{
    public string Id { get; set; } = string.Empty; // INV-MT-2013 or INV-TS-2014
    public string OrderKind { get; set; } = "m"; // m | t
    public string OrderId { get; set; } = string.Empty;
    public string LabId { get; set; } = string.Empty;
    public string SellerState { get; set; } = VMartConstants.DefaultSellerState;
    public string BuyerState { get; set; } = string.Empty;
    public decimal Subtotal { get; set; }
    public decimal Cgst { get; set; }
    public decimal Sgst { get; set; }
    public decimal Igst { get; set; }
    public decimal Total { get; set; }
    public bool Paid { get; set; }
    public string? PaymentMethod { get; set; }
    public DateTime IssuedAtUtc { get; set; } = DateTime.UtcNow;
}

public class Payment
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string LabId { get; set; } = string.Empty;
    public string OrderIdsCsv { get; set; } = string.Empty;
    public decimal Amount { get; set; }
    public string Currency { get; set; } = "INR";
    public string GatewayOrderId { get; set; } = string.Empty;
    public string? GatewayPaymentId { get; set; }
    public string Status { get; set; } = "Created"; // Created | Paid | Failed
    public string? Method { get; set; }
    public string? RawWebhookPayload { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime? ConfirmedAtUtc { get; set; }
}

public class AuditLog
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string UserId { get; set; } = string.Empty;
    public string UserRole { get; set; } = string.Empty;
    public string Action { get; set; } = string.Empty; // VIEW_PATIENT, EXPORT_ORDERS_CSV, DOWNLOAD_REPORT, UPLOAD_REPORT, PAYMENT_WEBHOOK, etc.
    public string EntityType { get; set; } = string.Empty;
    public string EntityId { get; set; } = string.Empty;
    public string? Details { get; set; }
    public string? IpAddress { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class AppSetting
{
    public string Key { get; set; } = string.Empty;
    public string Value { get; set; } = string.Empty;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}
