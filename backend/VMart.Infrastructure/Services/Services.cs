using System;
using System.Collections.Generic;
using System.Globalization;
using System.IdentityModel.Tokens.Jwt;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using VMart.Core.DTOs;
using Microsoft.Extensions.Logging;
using Microsoft.IdentityModel.Tokens;
using VMart.Core.Entities;
using VMart.Core.Interfaces;
using VMart.Infrastructure.Data;

namespace VMart.Infrastructure.Services;

/// <summary>Helpers for random URL-safe tokens.</summary>
public static class SecureTokens
{
    public static string NewUrlToken(int byteCount = 32)
    {
        var bytes = RandomNumberGenerator.GetBytes(byteCount);
        return Convert.ToBase64String(bytes).Replace('+', '-').Replace('/', '_').TrimEnd('=');
    }
}

/// <summary>
/// Single source of all signing/HMAC keys and the one validator for their strength (BA-19, BA-27).
/// Jwt:Secret signs access tokens. OTP hashes, report links, MFA tickets and password-setup tokens each use
/// their own key: Security:OtpHashKey, Security:ReportLinkKey, Security:MfaTicketKey. When one of these is not set,
/// a subkey is derived from Jwt:Secret with HKDF-SHA256 and a purpose-specific label (no hard-coded key material).
/// </summary>
public sealed class SecurityKeyProvider : ISecretHasher
{
    public const int MinSecretBytes = 32;
    private static readonly string[] PlaceholderMarkers = { "DEV_ONLY", "GENERATE_AT_LEAST", "YOUR_", "CHANGE_ME", "REPLACE_ME", "PLACEHOLDER" };
    private static readonly byte[] HkdfSalt = Encoding.UTF8.GetBytes("vmart/key-derivation/v1");
    private readonly Dictionary<SecretPurpose, byte[]> _keys;

    /// <summary>Raw key used for JWT HMAC-SHA256 signing.</summary>
    public byte[] JwtSigningKey { get; }
    /// <summary>True when Development had no Jwt:Secret and a random per-process key is used (tokens die on restart).</summary>
    public bool UsingEphemeralDevKey { get; }

    public SecurityKeyProvider(IConfiguration config, IHostEnvironment env)
    {
        var errors = Validate(config, env);
        if (errors.Count > 0)
            throw new InvalidOperationException("Security configuration is invalid: " + string.Join(" ", errors));

        var jwtSecret = config["Jwt:Secret"];
        if (string.IsNullOrWhiteSpace(jwtSecret))
        {
            // Only reachable in Development (Validate requires the secret elsewhere).
            JwtSigningKey = RandomNumberGenerator.GetBytes(64);
            UsingEphemeralDevKey = true;
        }
        else
        {
            JwtSigningKey = Encoding.UTF8.GetBytes(jwtSecret);
        }

        var mfaKey = Resolve(config["Security:MfaTicketKey"], "vmart/mfa-ticket/v1");
        _keys = new Dictionary<SecretPurpose, byte[]>
        {
            [SecretPurpose.OtpHash] = Resolve(config["Security:OtpHashKey"], "vmart/otp-hash/v1"),
            [SecretPurpose.ReportLink] = Resolve(config["Security:ReportLinkKey"], "vmart/report-link/v1"),
            [SecretPurpose.MfaTicket] = mfaKey,
            [SecretPurpose.PasswordSetup] = HKDF.DeriveKey(HashAlgorithmName.SHA256, mfaKey, 32, HkdfSalt, Encoding.UTF8.GetBytes("vmart/password-setup/v1"))
        };
    }

    private byte[] Resolve(string? configured, string label) =>
        !string.IsNullOrWhiteSpace(configured)
            ? Encoding.UTF8.GetBytes(configured)
            : HKDF.DeriveKey(HashAlgorithmName.SHA256, JwtSigningKey, 32, HkdfSalt, Encoding.UTF8.GetBytes(label));

    /// <summary>The one validator for secret presence and strength. Returns human-readable errors (never secret values).</summary>
    public static List<string> Validate(IConfiguration config, IHostEnvironment env)
    {
        var errors = new List<string>();
        var isDev = env.IsDevelopment();
        var jwt = config["Jwt:Secret"];

        if (string.IsNullOrWhiteSpace(jwt))
        {
            if (!isDev) errors.Add("Jwt:Secret is required outside Development.");
        }
        else if (Encoding.UTF8.GetByteCount(jwt) < MinSecretBytes)
        {
            errors.Add($"Jwt:Secret must be at least {MinSecretBytes} bytes.");
        }
        else if (!isDev && IsPlaceholder(jwt))
        {
            errors.Add("Jwt:Secret is a placeholder; generate a strong random secret.");
        }

        foreach (var name in new[] { "Security:OtpHashKey", "Security:ReportLinkKey", "Security:MfaTicketKey" })
        {
            var v = config[name];
            if (string.IsNullOrWhiteSpace(v)) continue;
            if (Encoding.UTF8.GetByteCount(v) < MinSecretBytes)
                errors.Add($"{name} must be at least {MinSecretBytes} bytes when set.");
            else if (!isDev && IsPlaceholder(v))
                errors.Add($"{name} is a placeholder; generate a strong random secret.");
            else if (!string.IsNullOrEmpty(jwt) && string.Equals(v, jwt, StringComparison.Ordinal))
                errors.Add($"{name} must differ from Jwt:Secret.");
        }
        return errors;
    }

    private static bool IsPlaceholder(string value) =>
        PlaceholderMarkers.Any(m => value.Contains(m, StringComparison.OrdinalIgnoreCase));

    public string ComputeHmacHex(SecretPurpose purpose, string data)
    {
        using var hmac = new HMACSHA256(_keys[purpose]);
        return Convert.ToHexString(hmac.ComputeHash(Encoding.UTF8.GetBytes(data)));
    }

    public bool FixedTimeEqualsHex(string a, string b) =>
        CryptographicOperations.FixedTimeEquals(
            Encoding.ASCII.GetBytes((a ?? string.Empty).ToUpperInvariant()),
            Encoding.ASCII.GetBytes((b ?? string.Empty).ToUpperInvariant()));
}

/// <summary>Password rules (BA-02, BA-26): 12+ characters, at most 72 UTF-8 bytes (bcrypt limit), not the user ID, not a common password.</summary>
public static class PasswordPolicy
{
    public const int MinLength = 12;
    public const int MaxBytes = 72;
    public const int BcryptWorkFactor = 12;

    private static readonly HashSet<string> CommonPasswords = new(StringComparer.OrdinalIgnoreCase)
    {
        "password1234", "password12345", "password123456", "password@123", "password@1234", "passw0rd1234",
        "p@ssw0rd1234", "p@ssword1234", "123456789012", "1234567890123", "12345678901234", "123123123123",
        "111111111111", "000000000000", "qwertyuiop12", "qwerty123456", "qwerty@12345", "1q2w3e4r5t6y",
        "iloveyou1234", "admin1234567", "admin@123456", "administrator", "administrator1", "welcome12345",
        "welcome@1234", "letmein12345", "changeme1234", "abcdefghijkl", "abc123456789", "abcd12345678",
        "football1234", "baseball1234", "sunshine1234", "princess1234", "monkey123456", "dragon123456",
        "master123456", "india1234567", "india@123456", "vmart1234567", "vmart@123456", "avmlabs12345",
        "avmlabs@1234", "avmlabs@12345", "hyderabad123", "telangana123"
    };

    /// <summary>Returns null when the password is acceptable, otherwise a user-facing reason.</summary>
    public static string? Validate(string? password, string? userCode)
    {
        if (string.IsNullOrEmpty(password) || password.Length < MinLength)
            return $"Password must be at least {MinLength} characters.";
        if (Encoding.UTF8.GetByteCount(password) > MaxBytes)
            return $"Password must be at most {MaxBytes} bytes.";
        if (!string.IsNullOrWhiteSpace(userCode) &&
            string.Equals(password.Trim(), userCode.Trim(), StringComparison.OrdinalIgnoreCase))
            return "Password must not be the same as your user ID.";
        if (CommonPasswords.Contains(password) || password.Distinct().Count() < 4)
            return "This password is too common. Choose a less predictable password.";
        return null;
    }

    public static string Hash(string password) => BCrypt.Net.BCrypt.HashPassword(password, BcryptWorkFactor);
}

/// <summary>Creates one-time password-setup invites (Admin endpoints and the bootstrap command use this).</summary>
public class PasswordSetupService : IPasswordSetupService
{
    private readonly VMartDbContext _db;
    private readonly ISecretHasher _hasher;
    private readonly int _ttlHours;

    public PasswordSetupService(VMartDbContext db, ISecretHasher hasher, IConfiguration config)
    {
        _db = db;
        _hasher = hasher;
        _ttlHours = int.TryParse(config["Auth:InviteTokenHours"], out var h) ? Math.Clamp(h, 1, 168) : 72;
    }

    public static string HashInviteToken(ISecretHasher hasher, string rawToken) =>
        hasher.ComputeHmacHex(SecretPurpose.PasswordSetup, $"setup:{rawToken}");

    public async Task<PasswordInviteResult> CreateInviteAsync(string userId, string? createdByUserId = null)
    {
        var user = await _db.Users.FindAsync(userId)
                   ?? throw new InvalidOperationException("User not found.");
        var now = DateTime.UtcNow;
        var open = await _db.PasswordSetupTokens.Where(t => t.UserId == userId && t.UsedAtUtc == null).ToListAsync();
        foreach (var t in open) t.UsedAtUtc = now;

        var raw = SecureTokens.NewUrlToken(32);
        var expires = now.AddHours(_ttlHours);
        _db.PasswordSetupTokens.Add(new PasswordSetupToken
        {
            UserId = user.Id,
            TokenHash = HashInviteToken(_hasher, raw),
            CreatedByUserId = createdByUserId,
            ExpiresAtUtc = expires
        });
        await _db.SaveChangesAsync();
        return new PasswordInviteResult(user.Id, user.UserCode, raw, expires);
    }
}

public class JwtTokenService : ITokenService
{
    /// <summary>Claim carrying <see cref="AppUser.TokenVersion"/>; checked on every request.</summary>
    public const string TokenVersionClaim = "tv";
    private readonly SecurityKeyProvider _keys;
    private readonly string _issuer;
    private readonly string _audience;
    private readonly int _accessMinutes;

    public JwtTokenService(IConfiguration config, SecurityKeyProvider keys)
    {
        _keys = keys;
        _issuer = config["Jwt:Issuer"] ?? "VMart.Api";
        _audience = config["Jwt:Audience"] ?? "VMart.Client";
        // BA-18: short-lived access tokens (default 15 min, allowed 5-60).
        _accessMinutes = int.TryParse(config["Jwt:AccessTokenMinutes"], out var m) ? Math.Clamp(m, 5, 60) : 15;
    }

    public (string Token, DateTime ExpiresAtUtc) CreateAccessToken(AppUser user)
    {
        var key = new SymmetricSecurityKey(_keys.JwtSigningKey);
        var creds = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);
        var expires = DateTime.UtcNow.AddMinutes(_accessMinutes);

        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, user.Id),
            new(ClaimTypes.NameIdentifier, user.Id),
            new(ClaimTypes.Role, user.Role),
            new("user_code", user.UserCode),
            new("display_name", user.DisplayName),
            new(TokenVersionClaim, user.TokenVersion.ToString(CultureInfo.InvariantCulture)),
            new(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString("N"))
        };
        if (!string.IsNullOrEmpty(user.LabId)) claims.Add(new Claim("lab_id", user.LabId));
        if (!string.IsNullOrEmpty(user.OutlabId)) claims.Add(new Claim("outlab_id", user.OutlabId));

        var token = new JwtSecurityToken(_issuer, _audience, claims, expires: expires, signingCredentials: creds);
        return (new JwtSecurityTokenHandler().WriteToken(token), expires);
    }

    public string GenerateRefreshToken()
    {
        var bytes = RandomNumberGenerator.GetBytes(48);
        return Convert.ToBase64String(bytes).Replace('+', '-').Replace('/', '_').TrimEnd('=');
    }

    public string HashToken(string rawToken)
    {
        using var sha = SHA256.Create();
        return Convert.ToHexString(sha.ComputeHash(Encoding.UTF8.GetBytes(rawToken)));
    }

    public string CreateReportDownloadToken(string sampleId, string userId, string userRole, TimeSpan ttl)
    {
        var exp = DateTimeOffset.UtcNow.Add(ttl).ToUnixTimeSeconds();
        var payload = $"{sampleId}|{userId}|{userRole}|{exp}";
        var payloadB64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(payload)).Replace('+', '-').Replace('/', '_').TrimEnd('=');
        var sig = Sign(payloadB64);
        return $"{payloadB64}.{sig}";
    }

    public (bool Valid, string SampleId, string UserId, string UserRole) ValidateReportDownloadToken(string token)
    {
        var parts = token.Split('.');
        if (parts.Length != 2) return (false, "", "", "");
        var expected = Sign(parts[0]);
        if (!_keys.FixedTimeEqualsHex(expected, parts[1]))
            return (false, "", "", "");

        try
        {
            var b64 = parts[0].Replace('-', '+').Replace('_', '/');
            switch (b64.Length % 4) { case 2: b64 += "=="; break; case 3: b64 += "="; break; }
            var decoded = Encoding.UTF8.GetString(Convert.FromBase64String(b64));
            var segs = decoded.Split('|');
            if (segs.Length != 4) return (false, "", "", "");
            if (!long.TryParse(segs[3], out var exp) || DateTimeOffset.UtcNow.ToUnixTimeSeconds() > exp)
                return (false, "", "", "");
            return (true, segs[0], segs[1], segs[2]);
        }
        catch { return (false, "", "", ""); }
    }

    private string Sign(string data) => _keys.ComputeHmacHex(SecretPurpose.ReportLink, $"report:{data}");
}

public class LocalPrivateFileStorageService : IFileStorageService
{
    private readonly string _root;

    public LocalPrivateFileStorageService(IConfiguration config, IHostEnvironment env)
    {
        var configured = config["Storage:PrivateRoot"];
        _root = string.IsNullOrWhiteSpace(configured)
            ? Path.GetFullPath(Path.Combine(env.ContentRootPath, "..", "private_storage"))
            : Path.GetFullPath(configured);
        Directory.CreateDirectory(_root);
    }

    public async Task<string> SavePrivateFileAsync(string folder, string fileName, Stream content)
    {
        var safeFolder = new string(folder.Where(c => char.IsLetterOrDigit(c) || c == '-' || c == '_').ToArray());
        var ext = Path.GetExtension(fileName).ToLowerInvariant();
        var key = $"{safeFolder}/{Guid.NewGuid():N}{ext}";
        var full = ResolveSafePath(key);
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        await using var fs = File.Create(full);
        await content.CopyToAsync(fs);
        return key;
    }

    public Task<(Stream Content, string FileName)?> OpenPrivateFileAsync(string storageKey)
    {
        var full = ResolveSafePath(storageKey);
        if (!File.Exists(full)) return Task.FromResult<(Stream, string)?>(null);
        Stream s = File.OpenRead(full);
        return Task.FromResult<(Stream, string)?>((s, Path.GetFileName(full)));
    }

    public Task DeleteIfExistsAsync(string? storageKey)
    {
        if (string.IsNullOrWhiteSpace(storageKey)) return Task.CompletedTask;
        var full = ResolveSafePath(storageKey);
        if (File.Exists(full)) File.Delete(full);
        return Task.CompletedTask;
    }

    private string ResolveSafePath(string key)
    {
        if (string.IsNullOrWhiteSpace(key) || Path.IsPathRooted(key) || key.Contains(".."))
            throw new UnauthorizedAccessException("Invalid storage path.");
        var rootWithSep = _root.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
        var full = Path.GetFullPath(Path.Combine(_root, key.Replace('/', Path.DirectorySeparatorChar)));
        if (!full.StartsWith(rootWithSep, StringComparison.OrdinalIgnoreCase))
            throw new UnauthorizedAccessException("Invalid storage path.");
        return full;
    }
}

public class PaymentGatewayService : IPaymentGatewayService
{
    private readonly string _webhookSecret;

    public PaymentGatewayService(IConfiguration config)
    {
        _webhookSecret = config["PaymentGateway:WebhookSecret"] ?? string.Empty;
    }

    public Task<string> CreateGatewayOrderAsync(decimal amountInr, string receiptId)
    {
        // Replace with real gateway API call (Razorpay / PayU / existing AVMLabs gateway)
        var orderId = $"gw_ord_{Guid.NewGuid():N}"[..18];
        return Task.FromResult(orderId);
    }

    public bool VerifyWebhookSignature(string gatewayOrderId, string gatewayPaymentId, string status, decimal? amount, string? signature)
    {
        // BA-10: never accept unsigned webhooks, in any environment. Development must configure its own dev secret.
        if (string.IsNullOrWhiteSpace(_webhookSecret)) return false;
        if (string.IsNullOrWhiteSpace(signature)) return false;

        var amtPart = amount.HasValue ? amount.Value.ToString("0.00", CultureInfo.InvariantCulture) : "";
        var payload = $"{gatewayOrderId}|{gatewayPaymentId}|{status.Trim().ToLowerInvariant()}|{amtPart}";
        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(_webhookSecret));
        var expected = Convert.ToHexString(hmac.ComputeHash(Encoding.UTF8.GetBytes(payload)));
        return CryptographicOperations.FixedTimeEquals(
            Encoding.UTF8.GetBytes(expected.ToLowerInvariant()),
            Encoding.UTF8.GetBytes(signature.Trim().ToLowerInvariant()));
    }
}

public class TwoFactorOtpSender : IOtpSender
{
    private readonly HttpClient _http;
    private readonly IConfiguration _config;
    private readonly IHostEnvironment _env;
    private readonly ILogger<TwoFactorOtpSender> _logger;

    public TwoFactorOtpSender(HttpClient http, IConfiguration config, IHostEnvironment env, ILogger<TwoFactorOtpSender> logger)
    {
        _http = http;
        _config = config;
        _env = env;
        _logger = logger;
    }

    /// <summary>Returns the configured SMS API key (Sms:ApiKey or legacy SMS_API_KEY), or null.</summary>
    public static string? GetApiKey(IConfiguration config)
    {
        var key = config["Sms:ApiKey"];
        if (string.IsNullOrWhiteSpace(key)) key = config["SMS_API_KEY"];
        return string.IsNullOrWhiteSpace(key) ? null : key;
    }

    public async Task<bool> SendOtpAsync(string userCode, string? phoneOrEmail, string otpCode)
    {
        var apiKey = GetApiKey(_config);
        var template = _config["Sms:OtpTemplate"] ?? _config["SMS_OTP_TEMPLATE"];

        if (string.IsNullOrWhiteSpace(apiKey))
        {
            if (!_env.IsDevelopment())
            {
                _logger.LogError("SMS API key is not configured; OTP for {UserCode} was not sent.", userCode);
                return false;
            }
            // BA-17: Development only, Debug level only. Never enabled outside Development.
            _logger.LogDebug("SMS API key not set; dev OTP for {UserCode}: {OtpCode}", userCode, otpCode);
            return true;
        }

        // Extract digits for Indian mobile number (supports 10-digit or 91XXXXXXXXXX)
        var digits = new string((phoneOrEmail ?? string.Empty).Where(char.IsDigit).ToArray());
        if (digits.Length < 10)
        {
            _logger.LogWarning("No valid mobile number for {UserCode}; OTP not sent via SMS.", userCode);
            return false;
        }
        var mobile = digits.Length == 10 ? $"91{digits}" : digits;

        var url = string.IsNullOrWhiteSpace(template)
            ? $"https://2factor.in/API/V1/{Uri.EscapeDataString(apiKey)}/SMS/{mobile}/{Uri.EscapeDataString(otpCode)}"
            : $"https://2factor.in/API/V1/{Uri.EscapeDataString(apiKey)}/SMS/{mobile}/{Uri.EscapeDataString(otpCode)}/{Uri.EscapeDataString(template.Trim())}";

        try
        {
            var res = await _http.GetAsync(url);
            if (res.IsSuccessStatusCode)
            {
                _logger.LogInformation("SMS OTP sent via 2Factor.in for {UserCode}", userCode);
                return true;
            }
            _logger.LogError("2Factor.in OTP failed with HTTP {StatusCode} for {UserCode}", (int)res.StatusCode, userCode);
            return false;
        }
        catch (Exception ex)
        {
            // Do not log the exception object: HttpRequestException messages can include the request URL (API key + OTP).
            _logger.LogError("2Factor.in OTP request error ({ErrorType}) for {UserCode}", ex.GetType().Name, userCode);
            return false;
        }
    }
}

public class ClientMasterSyncService : IClientMasterSync
{
    private readonly ILogger<ClientMasterSyncService> _logger;
    public ClientMasterSyncService(ILogger<ClientMasterSyncService> logger) => _logger = logger;

    public Task<int> SyncB2BClientsAsync()
    {
        // Hook existing AVMLabs Client Master API/DB here
        _logger.LogInformation("Client Master sync invoked (placeholder implementation).");
        return Task.FromResult(0);
    }
}

public class AuditService : IAuditService
{
    private readonly VMartDbContext _db;
    public AuditService(VMartDbContext db) => _db = db;

    public async Task LogAsync(string userId, string role, string action, string entityType, string entityId, string? details = null, string? ipAddress = null)
    {
        _db.AuditLogs.Add(new AuditLog
        {
            UserId = userId,
            UserRole = role,
            Action = action,
            EntityType = entityType,
            EntityId = entityId,
            Details = details,
            IpAddress = ipAddress,
            CreatedAtUtc = DateTime.UtcNow
        });
        await _db.SaveChangesAsync();
    }
}

public class SimpleInvoicePdfService : IInvoicePdfService
{
    public byte[] GenerateInvoicePdf(Invoice invoice, Lab lab, string sellerName, string sellerAddress, string sellerGstin, MaterialOrder? matOrder, TestOrder? testOrder)
    {
        var lines = new List<(string Text, int X, int Y, int Size, bool Bold, bool Right)>
        {
            (sellerName, 40, 56, 20, true, false),
            (sellerAddress, 40, 74, 9, false, false),
            ($"GSTIN: {sellerGstin}", 40, 88, 9, false, false),
            ("Tax Invoice", 555, 56, 15, true, true),
            (invoice.Id, 555, 74, 10, false, true),
            ($"Date: {invoice.IssuedAtUtc:dd MMM yyyy}", 555, 88, 9, false, true),
            ("Bill To", 40, 122, 9, true, false),
            (lab.Name, 40, 136, 10, true, false),
            ($"{lab.City}, {lab.State}", 40, 150, 9, false, false),
            ($"GSTIN: {(string.IsNullOrWhiteSpace(lab.Gstin) ? "Not given" : lab.Gstin)}", 40, 164, 9, false, false),
            ($"Place of supply: {invoice.BuyerState}", 555, 136, 9, false, true),
            (invoice.Paid ? $"Paid{(invoice.PaymentMethod != null ? " via " + invoice.PaymentMethod : "")}" : "Payment due", 555, 150, 9, true, true)
        };

        var y = 200;
        lines.Add(("Item", 40, y, 9, true, false));
        lines.Add(("HSN/SAC", 300, y, 9, true, false));
        lines.Add(("Qty", 360, y, 9, true, false));
        lines.Add(("Rate (Rs.)", 440, y, 9, true, true));
        lines.Add(("GST", 475, y, 9, true, false));
        lines.Add(("Amount (Rs.)", 555, y, 9, true, true));
        y += 18;

        if (matOrder != null)
        {
            foreach (var it in matOrder.Items.Take(22))
            {
                lines.Add((Cut($"[{it.MaterialId}] {it.Name}, {it.PackSize}", 48), 40, y, 9, false, false));
                lines.Add((it.HsnCode, 300, y, 9, false, false));
                lines.Add((it.Quantity.ToString(), 360, y, 9, false, false));
                lines.Add((Num(it.UnitPrice), 440, y, 9, false, true));
                lines.Add(($"{it.GstRate:0}%", 475, y, 9, false, false));
                lines.Add((Num(it.UnitPrice * it.Quantity), 555, y, 9, false, true));
                y += 17;
            }
        }
        else if (testOrder != null)
        {
            foreach (var s in testOrder.Samples.Where(x => x.Status >= 0).Take(22))
            {
                lines.Add((Cut($"{s.TestName} ({s.SampleId})", 46), 40, y, 9, false, false));
                lines.Add((s.SacCode, 300, y, 9, false, false));
                lines.Add(("1", 360, y, 9, false, false));
                lines.Add((Num(s.LabPrice), 440, y, 9, false, true));
                lines.Add(($"{s.GstRate:0}%", 475, y, 9, false, false));
                lines.Add((Num(s.LabPrice), 555, y, 9, false, true));
                y += 17;
            }
        }

        y += 16;
        lines.Add(("Subtotal", 430, y, 10, false, false));
        lines.Add((Num(invoice.Subtotal), 555, y, 10, false, true));
        var isIntra = string.Equals(invoice.SellerState?.Trim(), invoice.BuyerState?.Trim(), StringComparison.OrdinalIgnoreCase);
        if (!isIntra)
        {
            y += 16;
            lines.Add(("IGST", 430, y, 10, false, false));
            lines.Add((Num(invoice.Igst), 555, y, 10, false, true));
        }
        else
        {
            y += 16;
            lines.Add(("CGST", 430, y, 10, false, false));
            lines.Add((Num(invoice.Cgst), 555, y, 10, false, true));
            y += 16;
            lines.Add(("SGST", 430, y, 10, false, false));
            lines.Add((Num(invoice.Sgst), 555, y, 10, false, true));
        }
        y += 20;
        lines.Add(("Total (Rs.)", 430, y, 12, true, false));
        lines.Add((Num(invoice.Total), 555, y, 12, true, true));

        lines.Add(("Computer-generated GST invoice from VMart API.", 40, 800, 8, false, false));
        return BuildSinglePagePdf(lines);
    }

    private static string Num(decimal v) => v.ToString("N2", CultureInfo.InvariantCulture);
    private static string Cut(string s, int n) => s.Length > n ? s[..(n - 3)] + "..." : s;
    private static string PdfEsc(string s) => new string(s.Select(c => c >= 32 && c <= 126 ? c : '?').ToArray()).Replace("\\", "\\\\").Replace("(", "\\(").Replace(")", "\\)");

    private static byte[] BuildSinglePagePdf(List<(string Text, int X, int Y, int Size, bool Bold, bool Right)> items)
    {
        var content = new StringBuilder();
        foreach (var it in items)
        {
            var txt = PdfEsc(it.Text);
            var estWidth = txt.Length * it.Size * 0.50;
            var x = it.Right ? it.X - estWidth : it.X;
            var y = 842 - it.Y;
            content.AppendLine($"BT /F{(it.Bold ? 2 : 1)} {it.Size} Tf {x:F1} {y} Td ({txt}) Tj ET");
        }
        var stream = content.ToString();
        var objs = new[]
        {
            "<</Type/Catalog/Pages 2 0 R>>",
            "<</Type/Pages/Kids[5 0 R]/Count 1>>",
            "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
            "<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold>>",
            "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>>>/Contents 6 0 R>>",
            $"<</Length {Encoding.ASCII.GetByteCount(stream)}>>stream\n{stream}\nendstream"
        };
        var sb = new StringBuilder("%PDF-1.4\n");
        var offsets = new List<int>();
        for (var i = 0; i < objs.Length; i++)
        {
            offsets.Add(sb.Length);
            sb.Append($"{i + 1} 0 obj\n{objs[i]}\nendobj\n");
        }
        var xref = sb.Length;
        sb.Append($"xref\n0 {objs.Length + 1}\n0000000000 65535 f \n");
        foreach (var off in offsets) sb.Append($"{off:D10} 00000 n \n");
        sb.Append($"trailer<</Size {objs.Length + 1}/Root 1 0 R>>\nstartxref\n{xref}\n%%EOF");
        return Encoding.ASCII.GetBytes(sb.ToString());
    }
}
