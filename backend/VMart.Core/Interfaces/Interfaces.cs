using System;
using System.IO;
using System.Threading.Tasks;
using VMart.Core.DTOs;
using VMart.Core.Entities;

namespace VMart.Core.Interfaces;

public interface ITokenService
{
    (string Token, DateTime ExpiresAtUtc) CreateAccessToken(AppUser user);
    string GenerateRefreshToken();
    string HashToken(string rawToken);
    /// <summary>Signed report link token with a random id (jti). Single use is enforced by the download endpoint (BC-21).</summary>
    string CreateReportDownloadToken(string sampleId, string userId, string userRole, TimeSpan ttl);
    (bool Valid, string SampleId, string UserId, string UserRole, DateTime ExpiresAtUtc) ValidateReportDownloadToken(string token);
}

/// <summary>Purpose-separated HMAC keys (BA-19). Each purpose uses its own key.</summary>
public enum SecretPurpose
{
    OtpHash,
    ReportLink,
    MfaTicket,
    PasswordSetup
}

public interface ISecretHasher
{
    /// <summary>HMAC-SHA256 of <paramref name="data"/> with the key for <paramref name="purpose"/>, as upper-case hex.</summary>
    string ComputeHmacHex(SecretPurpose purpose, string data);
    /// <summary>Constant-time comparison of two hex strings (case-insensitive).</summary>
    bool FixedTimeEqualsHex(string a, string b);
}

/// <summary>Admin-callable invite flow: creates a one-time password-setup token for a user.</summary>
public interface IPasswordSetupService
{
    /// <summary>Invalidates earlier unused invites, creates a new one and returns the raw token ONCE (only its hash is stored).</summary>
    Task<PasswordInviteResult> CreateInviteAsync(string userId, string? createdByUserId = null);
}

/// <summary>
/// Private file storage (BA-05, BA-12). Provider chosen by Storage:Provider: Local (Development/Test, or Production
/// with Storage:AllowLocalInProduction=true on a persistent disk), S3 (AWS S3 or any S3-compatible API) or AzureBlob.
/// The registered instance wraps the provider with AES-256-GCM encryption; files are never publicly reachable.
/// </summary>
public interface IFileStorageService
{
    /// <summary>Stores the content and returns the storage key ("folder/guid.ext").</summary>
    Task<string> SavePrivateFileAsync(string folder, string fileName, Stream content);
    /// <summary>Opens a stored file (decrypted). Null when it does not exist.</summary>
    Task<(Stream Content, string FileName)?> OpenPrivateFileAsync(string storageKey);
    Task DeleteIfExistsAsync(string? storageKey);
}

/// <summary>Raw provider behind the encrypting wrapper (Local, S3, AzureBlob).</summary>
public interface IFileStorageProvider : IFileStorageService
{
    /// <summary>"Local" | "S3" | "AzureBlob".</summary>
    string ProviderName { get; }
}

/// <summary>Sends report-ready alerts by SMS/e-mail (BC-08). The default implementation is a no-op until a provider is configured.</summary>
public interface IExternalNotificationSender
{
    /// <summary>True when a real channel is configured.</summary>
    bool IsConfigured { get; }
    /// <summary>Best effort; must not throw for delivery failures. Never send prices or patient details.</summary>
    Task SendReportReadyAsync(string labId, string sampleId, string testName, CancellationToken ct = default);
}

/// <summary>Renders GST documents ONLY from their issued snapshot (BC-04, BC-14). Never reads live lab/settings rows.</summary>
public interface IInvoicePdfService
{
    /// <param name="creditNoted">Sum of credit notes against the invoice (printed as a note; the invoice itself is unchanged).</param>
    byte[] RenderInvoice(Invoice invoice, IReadOnlyList<InvoiceLine> lines, decimal creditNoted);
    byte[] RenderCreditNote(CreditNote creditNote, IReadOnlyList<CreditNoteLine> lines);
}

public sealed record GatewayOrderResult(string GatewayOrderId, long AmountPaise, string Currency);

/// <summary>Normalised webhook event parsed from the raw gateway body.</summary>
public sealed record GatewayWebhookEvent(
    /// <summary>"paid" | "failed" | "ignored".</summary>
    string Kind,
    string EventName,
    string? GatewayOrderId,
    string? GatewayPaymentId,
    long? AmountPaise,
    string? Currency,
    string? Method,
    string? FailureReason);

/// <summary>
/// Payment gateway abstraction (BC-02). Provider chosen by PaymentGateway:Provider: "None" (default, no gateway
/// configured: order creation fails, API returns 503) or "Simulated" (Development only). The real gateway adapter
/// implements this interface once the company names its gateway.
/// </summary>
public interface IPaymentGatewayService
{
    string ProviderName { get; }
    /// <summary>Public key id for the browser checkout (never the secret). Null when the provider has none.</summary>
    string? PublicKeyId { get; }
    /// <summary>Header that carries the webhook signature (PaymentGateway:SignatureHeader, default X-Webhook-Signature).</summary>
    string SignatureHeaderName { get; }
    Task<GatewayOrderResult> CreateOrderAsync(long amountPaise, string currency, string receipt, CancellationToken ct = default);
    /// <summary>HMAC-SHA256 of the RAW body with PaymentGateway:WebhookSecret, constant-time compare. False when the secret or signature is missing.</summary>
    bool VerifyWebhook(ReadOnlySpan<byte> rawBody, string? signatureHeader);
    /// <summary>Parses a verified body. Returns null when the JSON is not understood.</summary>
    GatewayWebhookEvent? ParseWebhook(ReadOnlySpan<byte> rawBody);
}

public interface IOtpSender
{
    /// <summary>Sends the OTP. Returns false when it could not be delivered (no valid mobile, provider error).</summary>
    Task<bool> SendOtpAsync(string userCode, string? phoneOrEmail, string otpCode);
}

/// <summary>Thrown when ClientMaster:Enabled is false or ClientMaster:BaseUrl / ClientMaster:ApiKey is missing (API returns 503).</summary>
public sealed class ClientMasterNotConfiguredException : Exception
{
    public ClientMasterNotConfiguredException(string message) : base(message) { }
}

/// <summary>Thrown when the Client Master API fails or returns an unusable response (API returns 502). Nothing is changed.</summary>
public sealed class ClientMasterUnavailableException : Exception
{
    public ClientMasterUnavailableException(string message) : base(message) { }
}

/// <summary>Reads the AVMLabs Client Master (BA-06). Contract documented in API_CHANGES (Step 3).</summary>
public interface IClientMasterClient
{
    bool IsConfigured { get; }
    Task<IReadOnlyList<ClientMasterRecord>> FetchClientsAsync(CancellationToken ct = default);
}

public interface IClientMasterSync
{
    /// <summary>Upserts B2B labs and their Lab users by ClientCode and deactivates b2b labs missing from the feed.</summary>
    Task<ClientMasterSyncResult> SyncB2BClientsAsync(string actorUserId, CancellationToken ct = default);
}

/// <summary>Client IP (after forwarded-headers processing) and User-Agent of the current HTTP request; null outside a request.</summary>
public interface IRequestInfo
{
    string? IpAddress { get; }
    string? UserAgent { get; }
}

/// <summary>One audit row. Ip and UserAgent are filled from the current request when not given.</summary>
public sealed record AuditEntry(
    string UserId,
    string Role,
    string Action,
    string EntityType,
    string EntityId,
    string? Details = null,
    IReadOnlyCollection<string>? ItemIds = null,
    object? Before = null,
    object? After = null,
    string? IpAddress = null);

public interface IAuditService
{
    Task LogAsync(string userId, string role, string action, string entityType, string entityId, string? details = null, string? ipAddress = null);
    /// <summary>Detailed entry with item IDs and before/after (BC-09, BC-10).</summary>
    Task LogAsync(AuditEntry entry);
}
