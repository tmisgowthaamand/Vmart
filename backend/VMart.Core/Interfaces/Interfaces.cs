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

public interface IInvoicePdfService
{
    byte[] GenerateInvoicePdf(Invoice invoice, Lab lab, string sellerName, string sellerAddress, string sellerGstin, MaterialOrder? matOrder, TestOrder? testOrder);
}

public interface IPaymentGatewayService
{
    Task<string> CreateGatewayOrderAsync(decimal amountInr, string receiptId);
    /// <summary>Returns false when the webhook secret is not configured or the signature is missing/invalid. Never accepts unsigned webhooks.</summary>
    bool VerifyWebhookSignature(string gatewayOrderId, string gatewayPaymentId, string status, decimal? amount, string? signature);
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
