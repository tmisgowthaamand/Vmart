using System;
using System.IO;
using System.Threading.Tasks;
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
    bool VerifyWebhookSignature(string gatewayOrderId, string gatewayPaymentId, string status, decimal? amount, string? signature);
}

public interface IOtpSender
{
    Task SendOtpAsync(string userCode, string? phoneOrEmail, string otpCode);
}

public interface IClientMasterSync
{
    Task<int> SyncB2BClientsAsync();
}

public interface IAuditService
{
    Task LogAsync(string userId, string role, string action, string entityType, string entityId, string? details = null, string? ipAddress = null);
}
