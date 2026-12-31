using System;
using System.Linq;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using VMart.Core.DTOs;
using VMart.Core.Entities;
using VMart.Core.Interfaces;
using VMart.Infrastructure.Data;

namespace VMart.Api.Controllers;

[ApiController]
[Route("api/auth")]
[EnableRateLimiting("auth")]
public class AuthController : ControllerBase
{
    private readonly VMartDbContext _db;
    private readonly ITokenService _tokens;
    private readonly IOtpSender _otp;
    private readonly IAuditService _audit;
    private readonly IWebHostEnvironment _env;
    private readonly IConfiguration _config;

    public AuthController(VMartDbContext db, ITokenService tokens, IOtpSender otp, IAuditService audit, IWebHostEnvironment env, IConfiguration config)
    {
        _db = db;
        _tokens = tokens;
        _otp = otp;
        _audit = audit;
        _env = env;
        _config = config;
    }

    /// <summary>Return active login account choices (userCode + displayName only, no secrets) in Development or when AUTH_ENABLE_ACCOUNT_SELECTOR=true.</summary>
    [AllowAnonymous]
    [EnableRateLimiting("accounts")]
    [HttpGet("accounts")]
    public async Task<IActionResult> GetAccounts([FromQuery] string role)
    {
        var enabled = _env.IsDevelopment() ||
                      string.Equals(_config["AUTH_ENABLE_ACCOUNT_SELECTOR"], "true", StringComparison.OrdinalIgnoreCase);
        if (!enabled)
            return NotFound();
        var normalized = (role ?? string.Empty).Trim();
        if (string.Equals(normalized, UserRoles.Lab, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(normalized, "client", StringComparison.OrdinalIgnoreCase))
        {
            var activeLabIds = await _db.Labs.Where(l => l.IsActive).Select(l => l.Id).ToListAsync();
            var list = await _db.Users
                .Where(u => u.Role == UserRoles.Lab && u.IsActive && u.LabId != null && activeLabIds.Contains(u.LabId))
                .OrderBy(u => u.LabId)
                .Select(u => new { userCode = u.UserCode, displayName = u.DisplayName })
                .ToListAsync();
            return Ok(list);
        }
        if (string.Equals(normalized, UserRoles.Outlab, StringComparison.OrdinalIgnoreCase))
        {
            var activeOutlabIds = await _db.Outlabs.Where(o => o.IsActive).Select(o => o.Id).ToListAsync();
            var list = await _db.Users
                .Where(u => u.Role == UserRoles.Outlab && u.IsActive && u.OutlabId != null && activeOutlabIds.Contains(u.OutlabId))
                .OrderBy(u => u.OutlabId)
                .Select(u => new { userCode = u.UserCode, displayName = u.DisplayName })
                .ToListAsync();
            return Ok(list);
        }
        return BadRequest(new { message = "Role must be 'Lab' or 'Outlab'." });
    }

    // Pre-computed dummy BCrypt hash to equalize login timing when a user does not exist or is inactive
    private static readonly string DummyPasswordHash = BCrypt.Net.BCrypt.HashPassword("dummy-timing-guard-value");

    private static string? NormalizePortalRole(string? role)
    {
        var r = (role ?? string.Empty).Trim().ToLowerInvariant();
        return r switch
        {
            "admin" => UserRoles.Admin,
            "lab" or "client" => UserRoles.Lab,
            "outlab" => UserRoles.Outlab,
            _ => null
        };
    }

    private string HashOtp(string userId, string otpCode)
    {
        var key = _config["Jwt:Secret"] ?? "DEV_ONLY_REPLACE_IN_PRODUCTION_VMART_SECRET_KEY_32CHARS!";
        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(key));
        var payload = Encoding.UTF8.GetBytes($"otp:{userId}:{otpCode}");
        return Convert.ToHexString(hmac.ComputeHash(payload));
    }

    /// <summary>Sign in with User ID (email / client code / outlab code) and password.</summary>
    [HttpPost("login")]
    [ProducesResponseType(typeof(LoginResponse), 200)]
    [ProducesResponseType(401)]
    public async Task<ActionResult<LoginResponse>> Login([FromBody] LoginRequest req)
    {
        var code = req.UserCode.Trim();
        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserCode.ToLower() == code.ToLower());
        var passwordOk = BCrypt.Net.BCrypt.Verify(req.Password, user?.PasswordHash ?? DummyPasswordHash);
        var hasRoleFilter = !string.IsNullOrWhiteSpace(req.Role);
        var expectedRole = hasRoleFilter ? NormalizePortalRole(req.Role) : null;
        var roleOk = !hasRoleFilter || (expectedRole != null && user != null && string.Equals(user.Role, expectedRole, StringComparison.OrdinalIgnoreCase));
        if (user == null || !user.IsActive || !passwordOk || !roleOk)
        {
            var reason = (user != null && passwordOk && !roleOk) ? "RoleMismatch" : null;
            await _audit.LogAsync(user?.Id ?? "UNKNOWN", user?.Role ?? "Unknown", "LOGIN_FAILED", "User", code, reason, HttpContext.Connection.RemoteIpAddress?.ToString());
            return Unauthorized(new { message = "Invalid credentials or inactive account." });
        }

        // Ensure linked Lab or Outlab is still active
        if (user.Role == UserRoles.Lab && !string.IsNullOrEmpty(user.LabId))
        {
            var labActive = await _db.Labs.AnyAsync(l => l.Id == user.LabId && l.IsActive);
            if (!labActive) return Unauthorized(new { message = "This lab account is deactivated." });
        }
        if (user.Role == UserRoles.Outlab && !string.IsNullOrEmpty(user.OutlabId))
        {
            var olActive = await _db.Outlabs.AnyAsync(o => o.Id == user.OutlabId && o.IsActive);
            if (!olActive) return Unauthorized(new { message = "This outlab account is deactivated." });
        }

        var response = await IssueTokensAsync(user);
        await _audit.LogAsync(user.Id, user.Role, "LOGIN", "User", user.Id, $"UserCode={user.UserCode}", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(response);
    }

    /// <summary>Send a 6-digit OTP to the user's registered mobile via 2Factor.in SMS.</summary>
    [HttpPost("otp/send")]
    public async Task<IActionResult> SendOtp([FromBody] OtpSendRequest req)
    {
        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserCode.ToLower() == req.UserCode.Trim().ToLower() && u.IsActive);
        if (user == null) return Ok(new { message = "If the account exists, an OTP has been sent." });
        var hasRoleFilter = !string.IsNullOrWhiteSpace(req.Role);
        if (hasRoleFilter)
        {
            var expectedRole = NormalizePortalRole(req.Role);
            if (expectedRole == null || !string.Equals(user.Role, expectedRole, StringComparison.OrdinalIgnoreCase))
                return Ok(new { message = "If the account exists, an OTP has been sent." });
        }

        // 30-second cooldown per user prevents SMS pumping & lockout bypass
        var recentOtp = await _db.OtpCodes
            .Where(o => o.UserId == user.Id && o.CreatedAtUtc > DateTime.UtcNow.AddSeconds(-30))
            .AnyAsync();
        if (recentOtp)
            return Ok(new { message = "If the account exists, an OTP has been sent." });

        // Invalidate prior unused OTPs for this user
        var oldOtps = await _db.OtpCodes.Where(o => o.UserId == user.Id && !o.Used).ToListAsync();
        foreach (var old in oldOtps) old.Used = true;

        var code = RandomNumberGenerator.GetInt32(100000, 1000000).ToString();
        _db.OtpCodes.Add(new OtpCode
        {
            UserId = user.Id,
            CodeHash = HashOtp(user.Id, code),
            ExpiresAtUtc = DateTime.UtcNow.AddMinutes(5)
        });
        await _db.SaveChangesAsync();
        await _otp.SendOtpAsync(user.UserCode, user.Phone ?? user.Email, code);
        return Ok(new { message = "If the account exists, an OTP has been sent." });
    }

    /// <summary>Verify OTP and issue JWT + refresh token.</summary>
    [HttpPost("otp/verify")]
    public async Task<ActionResult<LoginResponse>> VerifyOtp([FromBody] OtpVerifyRequest req)
    {
        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserCode.ToLower() == req.UserCode.Trim().ToLower() && u.IsActive);
        if (user == null) return Unauthorized(new { message = "Invalid credentials or inactive account." });
        var hasRoleFilter = !string.IsNullOrWhiteSpace(req.Role);
        if (hasRoleFilter)
        {
            var expectedRole = NormalizePortalRole(req.Role);
            if (expectedRole == null || !string.Equals(user.Role, expectedRole, StringComparison.OrdinalIgnoreCase))
            {
                await _audit.LogAsync(user.Id, user.Role, "OTP_FAILED", "User", user.Id, "RoleMismatch", HttpContext.Connection.RemoteIpAddress?.ToString());
                return Unauthorized(new { message = "Invalid credentials or inactive account." });
            }
        }

        var activeOtp = await _db.OtpCodes
            .Where(o => o.UserId == user.Id && !o.Used && o.ExpiresAtUtc > DateTime.UtcNow)
            .OrderByDescending(o => o.CreatedAtUtc)
            .FirstOrDefaultAsync();
        if (activeOtp == null)
        {
            await _audit.LogAsync(user.Id, user.Role, "OTP_FAILED", "User", user.Id, "No active OTP", HttpContext.Connection.RemoteIpAddress?.ToString());
            return Unauthorized(new { message = "Invalid or expired OTP." });
        }

        var hash = HashOtp(user.Id, req.OtpCode.Trim());
        var hashMatch = CryptographicOperations.FixedTimeEquals(
            Encoding.UTF8.GetBytes(activeOtp.CodeHash),
            Encoding.UTF8.GetBytes(hash));
        if (!hashMatch)
        {
            await _db.OtpCodes
                .Where(o => o.Id == activeOtp.Id && !o.Used)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(o => o.AttemptCount, o => o.AttemptCount + 1)
                    .SetProperty(o => o.Used, o => o.AttemptCount + 1 >= 5));
            await _audit.LogAsync(user.Id, user.Role, "OTP_FAILED", "User", user.Id, "Invalid code", HttpContext.Connection.RemoteIpAddress?.ToString());
            return Unauthorized(new { message = "Invalid or expired OTP." });
        }
        if (!await IsEntityActiveAsync(user))
            return Unauthorized(new { message = "Linked lab/outlab account is deactivated." });

        // Atomically consume OTP so concurrent requests cannot replay it
        var consumed = await _db.OtpCodes
            .Where(o => o.Id == activeOtp.Id && !o.Used && o.AttemptCount < 5 && o.ExpiresAtUtc > DateTime.UtcNow)
            .ExecuteUpdateAsync(s => s.SetProperty(o => o.Used, true));
        if (consumed == 0)
            return Unauthorized(new { message = "Invalid or expired OTP." });

        var response = await IssueTokensAsync(user);
        await _audit.LogAsync(user.Id, user.Role, "OTP_LOGIN", "User", user.Id, null, HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(response);
    }

    /// <summary>Exchange a valid refresh token for a new access + refresh token pair.</summary>
    [HttpPost("refresh")]
    public async Task<ActionResult<LoginResponse>> Refresh([FromBody] RefreshRequest req)
    {
        var hash = _tokens.HashToken(req.RefreshToken);
        var stored = await _db.RefreshTokens.FirstOrDefaultAsync(t => t.TokenHash == hash);
        if (stored == null) return Unauthorized(new { message = "Invalid or expired refresh token." });
        if (stored.IsRevoked)
        {
            // Reuse detection: revoke all active tokens for this user
            var allActive = await _db.RefreshTokens.Where(t => t.UserId == stored.UserId && !t.IsRevoked).ToListAsync();
            foreach (var t in allActive) t.IsRevoked = true;
            await _db.SaveChangesAsync();
            await _audit.LogAsync(stored.UserId, "Unknown", "REFRESH_REUSE_DETECTED", "User", stored.UserId, $"Revoked={allActive.Count}", HttpContext.Connection.RemoteIpAddress?.ToString());
            return Unauthorized(new { message = "Refresh token revoked. Please sign in again." });
        }
        if (stored.ExpiresAtUtc <= DateTime.UtcNow)
            return Unauthorized(new { message = "Invalid or expired refresh token." });

        var user = await _db.Users.FindAsync(stored.UserId);
        if (user == null || !user.IsActive || !await IsEntityActiveAsync(user))
            return Unauthorized(new { message = "Account inactive." });

        var revoked = await _db.RefreshTokens
            .Where(t => t.Id == stored.Id && !t.IsRevoked)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.IsRevoked, true));
        if (revoked == 0)
            return Unauthorized(new { message = "Refresh token revoked. Please sign in again." });

        await _audit.LogAsync(user.Id, user.Role, "TOKEN_REFRESH", "User", user.Id, null, HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(await IssueTokensAsync(user));
    }

    /// <summary>Revoke all active refresh tokens for the signed-in user.</summary>
    [Authorize]
    [HttpPost("logout")]
    public async Task<IActionResult> Logout()
    {
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? string.Empty;
        var activeTokens = await _db.RefreshTokens.Where(t => t.UserId == userId && !t.IsRevoked).ToListAsync();
        foreach (var t in activeTokens) t.IsRevoked = true;
        await _db.SaveChangesAsync();
        await _audit.LogAsync(userId, User.FindFirstValue(ClaimTypes.Role) ?? "Unknown", "LOGOUT", "User", userId, $"Revoked={activeTokens.Count}", HttpContext.Connection.RemoteIpAddress?.ToString());
        return NoContent();
    }

    /// <summary>Return the currently authenticated user profile.</summary>
    [Authorize]
    [HttpGet("me")]
    public async Task<ActionResult<UserProfileDto>> Me()
    {
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? string.Empty;
        var user = await _db.Users.FindAsync(userId);
        if (user == null || !user.IsActive || !await IsEntityActiveAsync(user)) return Unauthorized();
        return Ok(new UserProfileDto(user.Id, user.UserCode, user.Role, user.DisplayName, user.LabId, user.OutlabId));
    }

    private async Task<bool> IsEntityActiveAsync(AppUser user)
    {
        if (user.Role == UserRoles.Lab && !string.IsNullOrEmpty(user.LabId))
            return await _db.Labs.AnyAsync(l => l.Id == user.LabId && l.IsActive);
        if (user.Role == UserRoles.Outlab && !string.IsNullOrEmpty(user.OutlabId))
            return await _db.Outlabs.AnyAsync(o => o.Id == user.OutlabId && o.IsActive);
        return true;
    }

    private async Task<LoginResponse> IssueTokensAsync(AppUser user)
    {
        var (access, exp) = _tokens.CreateAccessToken(user);
        var refresh = _tokens.GenerateRefreshToken();
        _db.RefreshTokens.Add(new RefreshToken
        {
            UserId = user.Id,
            TokenHash = _tokens.HashToken(refresh),
            ExpiresAtUtc = DateTime.UtcNow.AddDays(14)
        });
        await _db.SaveChangesAsync();
        return new LoginResponse(access, refresh, exp,
            new UserProfileDto(user.Id, user.UserCode, user.Role, user.DisplayName, user.LabId, user.OutlabId));
    }
}
