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

    /// <summary>
    /// GST slabs accepted for materials AND tests/services on create/update (BA-15, BC-12, BC-31): 0, 5, 18, 40 %.
    /// Existing rows with older rates (12/28) are not rewritten; they are only rejected when a new non-slab rate is submitted.
    /// </summary>
    public static readonly int[] GstSlabs = { 0, 5, 18, 40 };
    /// <summary>Kept for callers of the old name; same list as <see cref="GstSlabs"/>.</summary>
    public static readonly int[] MaterialGstSlabs = GstSlabs;
    /// <summary>User-facing message built from the slab list.</summary>
    public static string GstSlabMessage => $"GST rate must be one of: {string.Join(", ", GstSlabs)}%.";

    /// <summary>
    /// GST rates accepted for tests/services (SAC, default 18 % with SAC 999312). Kept separate from the material
    /// slabs so Accounts can change one without the other (pending sign-off E4).
    /// </summary>
    public static readonly int[] ServiceGstRates = { 0, 5, 18, 40 };
    public static string ServiceGstRateMessage => $"Test/service GST rate must be one of: {string.Join(", ", ServiceGstRates)}%.";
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
    /// <summary>Free-text rejection reasons must start with this prefix, followed by at most 300 characters (BC-12).</summary>
    public const string OtherRejectionPrefix = "Other:";
    public const int SampleStatusReportReady = 4;
    public const int SampleStatusReceived = 2;
    public const int SampleStatusRejected = -1;
}

/// <summary>How the lab chose to pay for an order (BC-01). Stored on the order.</summary>
public static class PaymentModes
{
    /// <summary>Pay online before the order is processed. Hidden from outlabs / not advanced until paid; expires if unpaid.</summary>
    public const string Now = "now";
    /// <summary>On the lab's credit limit (limit &gt; 0 and due + total &lt;= limit).</summary>
    public const string Credit = "credit";
}

/// <summary>Derived payment status returned in order DTOs.</summary>
public static class OrderPaymentStatuses
{
    public const string Paid = "Paid";
    /// <summary>Pay-now order waiting for the gateway confirmation.</summary>
    public const string Pending = "Pending";
    /// <summary>Credit order not yet paid.</summary>
    public const string Due = "Due";
    /// <summary>Pay-now order cancelled automatically because it was not paid in time.</summary>
    public const string Expired = "Expired";
    public const string Cancelled = "Cancelled";
}

public static class PaymentStatuses
{
    public const string Created = "Created";
    public const string Paid = "Paid";
    public const string Failed = "Failed";
    /// <summary>Created gateway payment older than PaymentGateway:PendingOrderMinutes (BC-19).</summary>
    public const string Expired = "Expired";
    /// <summary>Money may have been captured but could not be applied (amount/currency mismatch, orders already paid or cancelled). Needs manual action.</summary>
    public const string NeedsReconciliation = "NeedsReconciliation";
}

public static class PaymentProviders
{
    /// <summary>No gateway configured (default until the company names its gateway): online payment returns 503.</summary>
    public const string None = "None";
    /// <summary>Development-only fake gateway. Startup fails if selected outside Development.</summary>
    public const string Simulated = "Simulated";
    /// <summary>Payment recorded by Admin (bank transfer, cheque, ...).</summary>
    public const string Manual = "Manual";
    /// <summary>Payments created before the gateway abstraction (migration backfill).</summary>
    public const string Legacy = "Legacy";
}

public static class DocumentStatuses
{
    public const string Issued = "Issued";
    public const string Cancelled = "Cancelled";
}

public static class OrderKinds
{
    public const string Material = "m";
    public const string Test = "t";
}

/// <summary>How a credit note amount is settled (BC-05).</summary>
public static class CreditNoteApplications
{
    /// <summary>Order was unpaid: the credit reduces the amount due on that order.</summary>
    public const string ReducesDue = "ReducesDue";
    /// <summary>Order was already paid: the credit is added to <see cref="Lab.CreditBalance"/>.</summary>
    public const string LabCredit = "LabCredit";
}

public static class CancelReasons
{
    public const string ByLab = "CancelledByLab";
    /// <summary>Admin cancelled the order (BC-18); the reason text is in MaterialOrder.CancelNote.</summary>
    public const string ByAdmin = "CancelledByAdmin";
    public const string PaymentExpired = "PaymentExpired";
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
    /// <summary>Password verified, OTP pending (Auth:LoginMode = PasswordAndOtp).</summary>
    public const string Login = "login";
    /// <summary>OTP-only sign-in started by POST /api/auth/otp/request (Auth:LoginMode = PasswordOrOtp).</summary>
    public const string OtpLogin = "otplogin";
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
    /// <summary>Postgres xmin concurrency token (BC-15). Returned to Admin as "version".</summary>
    public uint Version { get; set; }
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
    /// <summary>2-digit GST state code (BC-13). From the GSTIN's first two digits when a GSTIN is present, else from the state name.</summary>
    public string StateCode { get; set; } = string.Empty;
    public decimal CreditLimit { get; set; }
    /// <summary>Credit owed to the lab from credit notes on paid orders (BC-05). Not yet usable for payment (see API_CHANGES pending).</summary>
    public decimal CreditBalance { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    /// <summary>Last time the Client Master sync created or checked this lab (b2b labs only, BA-06).</summary>
    public DateTime? ClientMasterSyncedAtUtc { get; set; }
    /// <summary>Postgres xmin concurrency token (BC-15).</summary>
    public uint Version { get; set; }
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
    /// <summary>Bank account holder name for outlab payouts (BC-18).</summary>
    public string? BankAccountName { get; set; }
    /// <summary>Full bank account number, encrypted at rest with PiiProtector (EF value converter). Only the last 4 digits are returned.</summary>
    public string? BankAccountNumber { get; set; }
    /// <summary>Last 4 digits of the account number, stored plain for display.</summary>
    public string? BankAccountLast4 { get; set; }
    /// <summary>IFSC code (^[A-Z]{4}0[A-Z0-9]{6}$).</summary>
    public string? BankIfsc { get; set; }
}

public static class OutlabDocumentTypes
{
    public const string Agreement = "Agreement";
    public const string NablCertificate = "NablCertificate";
    public const string CapCertificate = "CapCertificate";
    public const string Other = "Other";
    public static readonly string[] All = { Agreement, NablCertificate, CapCertificate, Other };
}

/// <summary>Outlab onboarding document (agreement, NABL/CAP certificate). File kept in private encrypted storage (BC-18).</summary>
public class OutlabDocument
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string OutlabId { get; set; } = string.Empty;
    /// <summary><see cref="OutlabDocumentTypes"/>.</summary>
    public string Type { get; set; } = OutlabDocumentTypes.Other;
    public string? Title { get; set; }
    public DateTime? ExpiresOnUtc { get; set; }
    public string StorageKey { get; set; } = string.Empty;
    public string FileName { get; set; } = string.Empty;
    public string ContentType { get; set; } = "application/pdf";
    public long SizeBytes { get; set; }
    public string UploadedByUserId { get; set; } = string.Empty;
    public DateTime UploadedAtUtc { get; set; } = DateTime.UtcNow;
}

/// <summary>Consumed report-download links (BC-21): one row per used token (SHA-256 of the token), so each link works once.</summary>
public class ReportLinkUse
{
    /// <summary>Upper-case hex SHA-256 of the raw token.</summary>
    public string TokenHash { get; set; } = string.Empty;
    public string SampleId { get; set; } = string.Empty;
    public string UserId { get; set; } = string.Empty;
    public DateTime ExpiresAtUtc { get; set; }
    public DateTime UsedAtUtc { get; set; } = DateTime.UtcNow;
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
    /// <summary>
    /// Stored "live" flag used by every lab query together with LabPrice != null (BC-07):
    /// always OutlabActive AND AdminActive AND NOT AwaitingReview. Set only through <see cref="RecomputeIsActive"/>.
    /// </summary>
    public bool IsActive { get; set; } = true;
    /// <summary>The outlab's own on/off switch (outlab toggle).</summary>
    public bool OutlabActive { get; set; } = true;
    /// <summary>Admin's on/off switch (admin toggle).</summary>
    public bool AdminActive { get; set; } = true;
    /// <summary>True after the outlab changed name, department, sample/storage or rate of an Admin-priced test. Not live until Admin approves.</summary>
    public bool AwaitingReview { get; set; }
    public DateTime? ReviewRequestedAtUtc { get; set; }
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;

    /// <summary>Live for labs = both switches on and not awaiting Admin review (LabPrice is checked separately).</summary>
    public void RecomputeIsActive() => IsActive = OutlabActive && AdminActive && !AwaitingReview;
}

public class MaterialOrder
{
    public string Id { get; set; } = string.Empty; // MT-2013
    public string LabId { get; set; } = string.Empty;
    public DateTime OrderedAtUtc { get; set; } = DateTime.UtcNow;
    public int Status { get; set; } // 0..4
    public bool Paid { get; set; }
    public string? PaymentMethod { get; set; }
    /// <summary><see cref="PaymentModes"/>: "now" | "credit".</summary>
    public string PaymentMode { get; set; } = PaymentModes.Credit;
    /// <summary>Pay-now only: the order is cancelled automatically if still unpaid after this time.</summary>
    public DateTime? PaymentExpiresAtUtc { get; set; }
    /// <summary>Soft cancel (BC-04). Orders are never deleted.</summary>
    public DateTime? CancelledAtUtc { get; set; }
    public string? CancelReason { get; set; }
    /// <summary>Free-text reason of an Admin cancel (max 300, BC-18).</summary>
    public string? CancelNote { get; set; }
    public string? PoNumber { get; set; }
    public string BuyerState { get; set; } = "Telangana";
    public decimal Subtotal { get; set; }
    public decimal Cgst { get; set; }
    public decimal Sgst { get; set; }
    public decimal Igst { get; set; }
    public decimal Total { get; set; }
    /// <summary>Postgres xmin concurrency token (BC-15).</summary>
    public uint Version { get; set; }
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
    /// <summary><see cref="PaymentModes"/>: "now" | "credit".</summary>
    public string PaymentMode { get; set; } = PaymentModes.Credit;
    /// <summary>Pay-now only: the order is cancelled automatically if still unpaid after this time.</summary>
    public DateTime? PaymentExpiresAtUtc { get; set; }
    /// <summary>Soft cancel (BC-04). Orders are never deleted.</summary>
    public DateTime? CancelledAtUtc { get; set; }
    public string? CancelReason { get; set; }
    public string BuyerState { get; set; } = "Telangana";
    /// <summary>Encrypted at rest (BA-12, EF value converter). Not searchable in SQL; search runs in memory on a bounded, tenant-filtered set.</summary>
    public string PatientName { get; set; } = string.Empty;
    public int PatientAge { get; set; }
    public string PatientSex { get; set; } = "Female";
    /// <summary>Encrypted at rest with AES-256-GCM (Security:PiiEncryptionKey) by an EF value converter (BA-12). Plain legacy rows still read.</summary>
    public string PatientPhone { get; set; } = string.Empty;
    /// <summary>Encrypted at rest (BA-12, EF value converter).</summary>
    public string SampleReference { get; set; } = string.Empty;
    /// <summary>Encrypted at rest (BA-12, EF value converter).</summary>
    public string ReferringDoctor { get; set; } = string.Empty;
    public bool PatientConsentGiven { get; set; }
    public decimal Subtotal { get; set; }
    public decimal Cgst { get; set; }
    public decimal Sgst { get; set; }
    public decimal Igst { get; set; }
    public decimal Total { get; set; }
    /// <summary>Postgres xmin concurrency token (BC-15).</summary>
    public uint Version { get; set; }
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
    /// <summary>Number of the current report version in report_versions (0 = no file yet).</summary>
    public int ReportVersion { get; set; }
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
    /// <summary>Postgres xmin concurrency token (BC-15).</summary>
    public uint Version { get; set; }
}

/// <summary>Every uploaded report file is kept as a version (BC-08). Files are never overwritten or deleted on re-upload.</summary>
public class ReportVersion
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string SampleId { get; set; } = string.Empty;
    public int VersionNo { get; set; }
    public string StorageKey { get; set; } = string.Empty;
    public string FileName { get; set; } = string.Empty;
    public string ContentType { get; set; } = "application/pdf";
    public long SizeBytes { get; set; }
    /// <summary>SHA-256 (hex) of the plain file as uploaded.</summary>
    public string Sha256 { get; set; } = string.Empty;
    public string UploadedByUserId { get; set; } = string.Empty;
    public DateTime UploadedAtUtc { get; set; } = DateTime.UtcNow;
}

public static class NotificationKinds
{
    public const string ReportReady = "REPORT_READY";
}

/// <summary>In-app notification for a lab (BC-08). Never contains prices.</summary>
public class Notification
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string LabId { get; set; } = string.Empty;
    public string Kind { get; set; } = NotificationKinds.ReportReady;
    public string Title { get; set; } = string.Empty;
    public string Message { get; set; } = string.Empty;
    public string EntityType { get; set; } = string.Empty;
    public string EntityId { get; set; } = string.Empty;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime? ReadAtUtc { get; set; }
    public string? ReadByUserId { get; set; }
}

/// <summary>
/// GST tax invoice. Immutable once issued (BC-04): seller, buyer and line items are snapshotted at issue and the PDF is
/// built only from this snapshot. Cancelling sets <see cref="Status"/> = Cancelled; rejections create credit notes.
/// Only <see cref="Paid"/>/<see cref="PaymentMethod"/> (settlement state) change later, plus a one-time fill of an empty
/// <see cref="SellerGstin"/> (see the PDF endpoint).
/// </summary>
public class Invoice
{
    /// <summary>Technical key used in routes: "INV-{orderId}".</summary>
    public string Id { get; set; } = string.Empty;
    /// <summary>Legal invoice number from the financial-year series, e.g. "VM/26-27/000001" (BC-03). Legacy rows keep their old Id.</summary>
    public string InvoiceNumber { get; set; } = string.Empty;
    /// <summary>Indian financial year label, e.g. "26-27".</summary>
    public string FinancialYear { get; set; } = string.Empty;
    public string OrderKind { get; set; } = OrderKinds.Material; // m | t
    public string OrderId { get; set; } = string.Empty;
    public string LabId { get; set; } = string.Empty;
    public string Status { get; set; } = DocumentStatuses.Issued;
    public DateTime? CancelledAtUtc { get; set; }

    public string SellerName { get; set; } = string.Empty;
    public string SellerAddress { get; set; } = string.Empty;
    public string SellerGstin { get; set; } = string.Empty;
    public string SellerState { get; set; } = VMartConstants.DefaultSellerState;
    public string SellerStateCode { get; set; } = string.Empty;

    public string BuyerName { get; set; } = string.Empty;
    public string BuyerAddress { get; set; } = string.Empty;
    public string BuyerGstin { get; set; } = string.Empty;
    public string BuyerState { get; set; } = string.Empty;
    public string BuyerStateCode { get; set; } = string.Empty;
    /// <summary>CGST+SGST when true, IGST when false. Decided once at issue from the state codes.</summary>
    public bool IsIntraState { get; set; }

    public decimal Subtotal { get; set; }
    public decimal Cgst { get; set; }
    public decimal Sgst { get; set; }
    public decimal Igst { get; set; }
    public decimal Total { get; set; }
    public bool Paid { get; set; }
    public string? PaymentMethod { get; set; }
    public DateTime IssuedAtUtc { get; set; } = DateTime.UtcNow;
    public List<InvoiceLine> Lines { get; set; } = new();
}

/// <summary>Snapshot line of an invoice (BC-04). Tax is rounded per line (BC-25).</summary>
public class InvoiceLine
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string InvoiceId { get; set; } = string.Empty;
    public int LineNo { get; set; }
    /// <summary>MaterialId for material orders, SampleId for test orders.</summary>
    public string SourceRef { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public string HsnSac { get; set; } = string.Empty;
    public decimal Quantity { get; set; }
    public decimal UnitPrice { get; set; }
    public decimal TaxableValue { get; set; }
    public decimal GstRate { get; set; }
    public decimal Cgst { get; set; }
    public decimal Sgst { get; set; }
    public decimal Igst { get; set; }
    public decimal TaxAmount { get; set; }
    public decimal LineTotal { get; set; }
}

/// <summary>GST credit note linked to an invoice (BC-05). Own financial-year series "CN/26-27/000001".</summary>
public class CreditNote
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string CreditNoteNumber { get; set; } = string.Empty;
    public string FinancialYear { get; set; } = string.Empty;
    public string InvoiceId { get; set; } = string.Empty;
    public string InvoiceNumber { get; set; } = string.Empty;
    public string OrderKind { get; set; } = OrderKinds.Test;
    public string OrderId { get; set; } = string.Empty;
    public string LabId { get; set; } = string.Empty;
    public string Reason { get; set; } = string.Empty;
    /// <summary><see cref="CreditNoteApplications"/>.</summary>
    public string AppliedAs { get; set; } = CreditNoteApplications.ReducesDue;

    public string SellerName { get; set; } = string.Empty;
    public string SellerAddress { get; set; } = string.Empty;
    public string SellerGstin { get; set; } = string.Empty;
    public string SellerState { get; set; } = string.Empty;
    public string SellerStateCode { get; set; } = string.Empty;
    public string BuyerName { get; set; } = string.Empty;
    public string BuyerAddress { get; set; } = string.Empty;
    public string BuyerGstin { get; set; } = string.Empty;
    public string BuyerState { get; set; } = string.Empty;
    public string BuyerStateCode { get; set; } = string.Empty;
    public bool IsIntraState { get; set; }

    public decimal Subtotal { get; set; }
    public decimal Cgst { get; set; }
    public decimal Sgst { get; set; }
    public decimal Igst { get; set; }
    public decimal Total { get; set; }
    public string? CreatedByUserId { get; set; }
    public string? CreatedByRole { get; set; }
    public DateTime IssuedAtUtc { get; set; } = DateTime.UtcNow;
    public List<CreditNoteLine> Lines { get; set; } = new();
}

public class CreditNoteLine
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string CreditNoteId { get; set; } = string.Empty;
    public int LineNo { get; set; }
    public string SourceRef { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public string HsnSac { get; set; } = string.Empty;
    public decimal Quantity { get; set; }
    public decimal UnitPrice { get; set; }
    public decimal TaxableValue { get; set; }
    public decimal GstRate { get; set; }
    public decimal Cgst { get; set; }
    public decimal Sgst { get; set; }
    public decimal Igst { get; set; }
    public decimal TaxAmount { get; set; }
    public decimal LineTotal { get; set; }
}

/// <summary>Gapless per-financial-year counter (BC-03). Incremented with a row lock inside the issuing transaction.</summary>
public class NumberSeries
{
    public string Series { get; set; } = string.Empty; // INV | CN
    public string FinancialYear { get; set; } = string.Empty; // 26-27
    public long LastValue { get; set; }
}

public class Payment
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string LabId { get; set; } = string.Empty;
    public decimal Amount { get; set; }
    public string Currency { get; set; } = "INR";
    /// <summary><see cref="PaymentProviders"/>.</summary>
    public string Provider { get; set; } = PaymentProviders.None;
    public string GatewayOrderId { get; set; } = string.Empty;
    /// <summary>Unique when set: webhook idempotency key (BC-06).</summary>
    public string? GatewayPaymentId { get; set; }
    /// <summary><see cref="PaymentStatuses"/>.</summary>
    public string Status { get; set; } = PaymentStatuses.Created;
    public string? Method { get; set; }
    /// <summary>Manual payments: bank/UTR/cheque reference.</summary>
    public string? Reference { get; set; }
    /// <summary>Manual payments: date the money was received.</summary>
    public DateTime? PaidOnUtc { get; set; }
    public string? RecordedByUserId { get; set; }
    public string? StatusReason { get; set; }
    public string? RawWebhookPayload { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime? ConfirmedAtUtc { get; set; }
    public DateTime? UpdatedAtUtc { get; set; }
    public List<PaymentOrder> Orders { get; set; } = new();
}

/// <summary>Orders covered by a payment (replaces Payment.OrderIdsCsv, BC-06/BC-17).</summary>
public class PaymentOrder
{
    public string PaymentId { get; set; } = string.Empty;
    public string OrderId { get; set; } = string.Empty;
    public string OrderKind { get; set; } = OrderKinds.Material;
    /// <summary>Amount due on the order when the payment was created.</summary>
    public decimal Amount { get; set; }
}

/// <summary>Money paid by AVMLabs to an outlab (BC-20).</summary>
public class OutlabSettlement
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string OutlabId { get; set; } = string.Empty;
    public decimal Amount { get; set; }
    public string Reference { get; set; } = string.Empty;
    public DateTime PaidOnUtc { get; set; }
    public string RecordedByUserId { get; set; } = string.Empty;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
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
    /// <summary>Client User-Agent (max 512 characters).</summary>
    public string? UserAgent { get; set; }
    /// <summary>IDs of every record exposed or changed by the action (e.g. sample IDs in a patient list or CSV export). text[].</summary>
    public string[]? ItemIds { get; set; }
    /// <summary>jsonb: { "before": {...}, "after": {...} } for edits (BC-09). Never holds secrets or prices shown to the wrong role.</summary>
    public string? Changes { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class AppSetting
{
    public string Key { get; set; } = string.Empty;
    public string Value { get; set; } = string.Empty;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}
