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
    string CreateReportDownloadToken(string sampleId, string userId, string userRole, TimeSpan ttl);
    (bool Valid, string SampleId, string UserId, string UserRole) ValidateReportDownloadToken(string token);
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

public interface IFileStorageService
{
    Task<string> SavePrivateFileAsync(string folder, string fileName, Stream content);
    Task<(Stream Content, string FileName)?> OpenPrivateFileAsync(string storageKey);
    Task DeleteIfExistsAsync(string? storageKey);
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

public interface IClientMasterSync
{
    Task<int> SyncB2BClientsAsync();
}

public interface IAuditService
{
    Task LogAsync(string userId, string role, string action, string entityType, string entityId, string? details = null, string? ipAddress = null);
}
