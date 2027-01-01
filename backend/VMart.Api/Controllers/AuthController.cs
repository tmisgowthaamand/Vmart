using System;
using System.Diagnostics;
using System.Linq;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Threading.RateLimiting;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Hosting;
using VMart.Core.DTOs;
using VMart.Core.Entities;
using VMart.Core.Interfaces;
using VMart.Infrastructure.Data;
using VMart.Infrastructure.Services;

namespace VMart.Api.Controllers;

/// <summary>
/// Sign-in depends on Auth:LoginMode (also returned as loginMode by GET /api/settings).
/// PasswordOrOtp: two separate methods. POST /api/auth/login (user ID + password) issues the tokens, or
/// POST /api/auth/otp/request (user ID) sends an SMS OTP and returns an MFA ticket, then POST /api/auth/otp/verify issues the tokens.
/// PasswordAndOtp: POST /api/auth/login returns an MFA ticket and sends an SMS OTP; POST /api/auth/otp/verify issues the tokens.
/// Wrong passwords and wrong OTPs count toward the same per-account lockout. Password setup (invite), forgot/reset and change live here too.
/// </summary>
[ApiController]
[Route("api/auth")]
[EnableRateLimiting(RateLimitPolicies.Auth)]
[Produces("application/json")]
public class AuthController : ControllerBase
{
    /// <summary>The single message returned for every authentication failure (BA-16).</summary>
    public const string GenericAuthFailure = "Invalid credentials or the request has expired. Please try again.";
    private const string TooManyMessage = "Too many requests. Please wait a moment and try again.";
    private const string ResendMessage = "If the request is valid, a new code has been sent.";
    private const string OtpSendFailedMessage = "We could not send the verification code. Please try again later or contact support.";
    private const string ForgotMessage = "If the account exists and has a registered mobile number, a verification code has been sent.";

    private static readonly TimeSpan TicketTtl = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan OtpTtl = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan ResendCooldown = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan OtpRequestMinDuration = TimeSpan.FromSeconds(1);
    private const int MaxOtpAttemptsPerCode = 5;
    private const int MaxTicketAttempts = 5;
    private const int MaxOtpSendsPerHour = 5;
    private const int MaxOtpSendsPerDay = 10;
    private const int MaxFailedOtpsPerDay = 10;
    private const int LockoutThreshold = 5;
    private const double BaseLockoutMinutes = 15;
    private const double MaxLockoutMinutes = 24 * 60;

    private readonly VMartDbContext _db;
    private readonly ITokenService _tokens;
    private readonly IOtpSender _otp;
    private readonly IAuditService _audit;
    private readonly IHostEnvironment _env;
    private readonly ISecretHasher _hasher;
    private readonly AuthUserCodeRateLimiter _userLimiter;
    private readonly AuthCookieOptions _cookie;
    private readonly AuthLoginOptions _login;

    /// <summary>Creates the controller.</summary>
    public AuthController(VMartDbContext db, ITokenService tokens, IOtpSender otp, IAuditService audit, IHostEnvironment env,
        ISecretHasher hasher, AuthUserCodeRateLimiter userLimiter, AuthCookieOptions cookie, AuthLoginOptions login)
    {
        _cookie = cookie;
        _login = login;
        _db = db;
        _tokens = tokens;
        _otp = otp;
        _audit = audit;
        _env = env;
        _hasher = hasher;
        _userLimiter = userLimiter;
    }

    // Pre-computed dummy BCrypt hash to equalise timing when a user does not exist or is locked.
    private static readonly string DummyPasswordHash = BCrypt.Net.BCrypt.HashPassword("dummy-timing-guard-value", PasswordPolicy.BcryptWorkFactor);

    private string? Ip => HttpContext.Connection.RemoteIpAddress?.ToString();
    private UnauthorizedObjectResult AuthFailed() => Unauthorized(new MessageResponse(GenericAuthFailure));
    private ObjectResult TooMany()
    {
        Response.Headers["Retry-After"] = "60";
        return StatusCode(StatusCodes.Status429TooManyRequests, new MessageResponse(TooManyMessage));
    }

    /// <summary>
    /// Development-only helper: list active lab/outlab login IDs (userCode + displayName only).
    /// Startup fails if AUTH_ENABLE_ACCOUNT_SELECTOR=true outside Development.
    /// </summary>
    /// <param name="role">Lab (or client) | Outlab</param>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPolicies.Accounts)]
    [HttpGet("accounts")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetAccounts([FromQuery] string role)
    {
        if (!_env.IsDevelopment())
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
        return BadRequest(new MessageResponse("Role must be 'Lab' or 'Outlab'."));
    }

    /// <summary>
    /// Password sign-in (user ID + password). The result depends on Auth:LoginMode:
    /// PasswordOrOtp: signs in and returns LoginResponse { accessToken, refreshToken (null unless Auth:ReturnRefreshTokenInBody),
    /// expiresAtUtc, user, mfaRequired: false }; the refresh token is set as the HttpOnly vmart_rt cookie (Path /api/auth).
    /// Clients branch on mfaRequired: false = signed in, true = MFA challenge.
    /// PasswordAndOtp: sends an SMS OTP and returns MfaChallengeResponse { mfaRequired: true, mfaTicket, otpSentTo, expiresAtUtc }
    /// (5-minute single-use ticket); call POST /api/auth/otp/verify with the ticket and OTP to get the tokens.
    /// </summary>
    /// <response code="200">PasswordOrOtp: LoginResponse (signed in). PasswordAndOtp: MfaChallengeResponse (OTP sent).</response>
    /// <response code="401">Generic failure (wrong ID/password, locked, inactive, role mismatch).</response>
    /// <response code="429">Rate limit or (PasswordAndOtp) OTP send cap reached.</response>
    /// <response code="503">PasswordAndOtp only: the OTP could not be delivered (no valid mobile number or SMS provider error).</response>
    [AllowAnonymous]
    [HttpPost("login")]
    [ProducesResponseType(typeof(LoginResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status429TooManyRequests)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status503ServiceUnavailable)]
    public async Task<IActionResult> Login([FromBody] LoginRequest req)
    {
        var code = AppUser.NormalizeUserCode(req.UserCode);
        if (!_userLimiter.TryAcquire("login:" + code)) return TooMany();

        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserCode == code);
        if (user != null && IsLocked(user))
        {
            VerifyPassword(req.Password, null);
            await _audit.LogAsync(user.Id, user.Role, "LOGIN_BLOCKED_LOCKED", "User", user.Id, "Method=password", Ip);
            return AuthFailed();
        }

        var passwordOk = VerifyPassword(req.Password, user?.PasswordHash);
        if (user == null || !passwordOk)
        {
            if (user != null) await RegisterFailureAsync(user, "password");
            await _audit.LogAsync(user?.Id ?? "UNKNOWN", user?.Role ?? "Unknown", "LOGIN_FAILED", "User", code, "Method=password;Reason=BadPassword", Ip);
            return AuthFailed();
        }

        if (!RoleMatches(user, req.Role))
        {
            await _audit.LogAsync(user.Id, user.Role, "LOGIN_FAILED", "User", user.Id, "Method=password;Reason=RoleMismatch", Ip);
            return AuthFailed();
        }
        if (!user.IsActive || !await IsEntityActiveAsync(user))
        {
            await _audit.LogAsync(user.Id, user.Role, "LOGIN_BLOCKED_INACTIVE", "User", user.Id, "Method=password", Ip);
            return AuthFailed();
        }

        // BA-26: transparently upgrade older hashes to the current work factor.
        if (BCrypt.Net.BCrypt.PasswordNeedsRehash(user.PasswordHash, PasswordPolicy.BcryptWorkFactor))
        {
            user.PasswordHash = PasswordPolicy.Hash(req.Password);
            await _db.SaveChangesAsync();
        }

        if (_login.PasswordOrOtp)
        {
            // Password is a complete sign-in method in this mode: issue the tokens now.
            await ResetFailuresAsync(user.Id);
            var signedIn = await IssueTokensAsync(user);
            await _audit.LogAsync(user.Id, user.Role, "LOGIN_PASSWORD", "User", user.Id, $"UserCode={user.UserCode};Method=password", Ip);
            return Ok(WithRefreshCookie(signedIn));
        }

        if (!await OtpSendAllowedAsync(user.Id))
        {
            await _audit.LogAsync(user.Id, user.Role, "OTP_SEND_LIMIT", "User", user.Id, "Login", Ip);
            return TooMany();
        }

        var (ticket, rawTicket) = await CreateTicketAsync(user, MfaTicketPurposes.Login);
        if (!await SendOtpForTicketAsync(user, ticket))
        {
            await _audit.LogAsync(user.Id, user.Role, "OTP_SEND_FAILED", "User", user.Id, "Login", Ip);
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new MessageResponse(OtpSendFailedMessage));
        }

        await _audit.LogAsync(user.Id, user.Role, "LOGIN_PASSWORD_OK", "User", user.Id, "OTP sent", Ip);
        return Ok(new MfaChallengeResponse(true, rawTicket, MaskPhone(user.Phone), ticket.ExpiresAtUtc));
    }

    /// <summary>
    /// OTP sign-in, step 1 (only when Auth:LoginMode = PasswordOrOtp; 404 otherwise). Sends an SMS OTP to the user's
    /// registered mobile and returns a 5-minute single-use MFA ticket; finish with POST /api/auth/otp/verify
    /// (resend with POST /api/auth/otp/send).
    /// The response is always 200 with the same shape so it does not reveal whether the user ID exists: unknown, inactive,
    /// locked or role-mismatched users, users without a valid mobile (fewer than 10 digits), a request within 30 s of the
    /// previous code and the OTP send caps (5/hour, 10/day) all get a decoy ticket that is never stored and always fails at
    /// /otp/verify. otpSentTo is always null so the body does not reveal whether the user ID exists. Responses are padded
    /// to a minimum duration to reduce timing differences. The ticket has purpose "otplogin" (5 minutes, single use,
    /// 5 wrong OTPs burn it). Wrong OTPs count toward the same per-account lockout as wrong passwords.
    /// </summary>
    /// <response code="200">Body: { message, mfaTicket, otpSentTo (always null), expiresAtUtc }.</response>
    /// <response code="404">Auth:LoginMode is PasswordAndOtp (OTP-only sign-in is disabled).</response>
    /// <response code="429">Rate limit reached (per IP and per user ID, shared with /login).</response>
    /// <response code="503">The SMS provider failed to deliver the OTP for an eligible account (same message as /login).</response>
    [AllowAnonymous]
    [HttpPost("otp/request")]
    [ProducesResponseType(typeof(OtpLoginChallengeResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status429TooManyRequests)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status503ServiceUnavailable)]
    public async Task<IActionResult> RequestOtp([FromBody] OtpLoginRequest req)
    {
        if (!_login.PasswordOrOtp) return NotFound();
        var started = Stopwatch.GetTimestamp();
        var code = AppUser.NormalizeUserCode(req.UserCode);
        // Same per-user-code bucket as /login, so alternating methods does not double the attempts.
        if (!_userLimiter.TryAcquire("login:" + code)) return TooMany();

        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserCode == code);
        var cooldownStart = DateTime.UtcNow - ResendCooldown;
        string? reason = null;
        if (user == null) reason = "UnknownUser";
        else if (IsLocked(user)) reason = "Locked";
        else if (!user.IsActive || !await IsEntityActiveAsync(user)) reason = "Inactive";
        else if (!RoleMatches(user, req.Role)) reason = "RoleMismatch";
        else if (!HasValidMobile(user.Phone)) reason = "NoMobile";
        else if (await _db.OtpCodes.AnyAsync(o => o.UserId == user.Id && o.CreatedAtUtc > cooldownStart)) reason = "Cooldown";
        else if (!await OtpSendAllowedAsync(user.Id)) reason = "OtpSendLimit";

        OtpLoginChallengeResponse response;
        if (reason == null && user != null)
        {
            var (ticket, rawTicket) = await CreateTicketAsync(user, MfaTicketPurposes.OtpLogin);
            var sent = await SendOtpForTicketAsync(user, ticket);
            await _audit.LogAsync(user.Id, user.Role, sent ? "LOGIN_OTP_SENT" : "OTP_SEND_FAILED", "User", user.Id, "Method=otp", Ip);
            if (!sent)
            {
                await PadResponseTimeAsync(started);
                return StatusCode(StatusCodes.Status503ServiceUnavailable, new MessageResponse(OtpSendFailedMessage));
            }
            response = new OtpLoginChallengeResponse(ForgotMessage, rawTicket, null, ticket.ExpiresAtUtc);
        }
        else
        {
            var action = reason switch
            {
                "Locked" => "LOGIN_BLOCKED_LOCKED",
                "Inactive" => "LOGIN_BLOCKED_INACTIVE",
                "Cooldown" or "OtpSendLimit" => "OTP_SEND_LIMIT",
                _ => "LOGIN_FAILED"
            };
            await _audit.LogAsync(user?.Id ?? "UNKNOWN", user?.Role ?? "Unknown", action, "User", user?.Id ?? code, $"Method=otp;Reason={reason}", Ip);
            // Decoy ticket: same shape, never stored, always fails at /otp/verify.
            response = new OtpLoginChallengeResponse(ForgotMessage, SecureTokens.NewUrlToken(32), null, DateTime.UtcNow.Add(TicketTtl));
        }

        await PadResponseTimeAsync(started);
        return Ok(response);
    }

    /// <summary>Waits until at least ~1 s (plus jitter) has passed since <paramref name="started"/> (OTP request timing guard).</summary>
    private static async Task PadResponseTimeAsync(long started)
    {
        var target = OtpRequestMinDuration + TimeSpan.FromMilliseconds(RandomNumberGenerator.GetInt32(0, 200));
        var remaining = target - Stopwatch.GetElapsedTime(started);
        if (remaining > TimeSpan.Zero) await Task.Delay(remaining);
    }

    /// <summary>
    /// Resend the OTP for an open MFA ticket (password+OTP login, OTP-only login or password reset). Always returns the same 200 response.
    /// Limits: 30 s between sends, 5 sends/hour and 10 sends/day per user.
    /// </summary>
    [AllowAnonymous]
    [HttpPost("otp/send")]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status429TooManyRequests)]
    public async Task<IActionResult> SendOtp([FromBody] OtpSendRequest req)
    {
        var (ticket, user) = await FindOpenTicketAsync(req.MfaTicket, purpose: null);
        if (ticket != null && ticket.Purpose == MfaTicketPurposes.OtpLogin && !_login.PasswordOrOtp)
            (ticket, user) = (null, null); // OTP-only sign-in switched off since the ticket was issued.
        if (ticket == null || user == null || !user.IsActive || IsLocked(user) || !await IsEntityActiveAsync(user))
            return Ok(new MessageResponse(ResendMessage));
        if (!_userLimiter.TryAcquire("otp:" + user.Id)) return TooMany();

        var cooldownStart = DateTime.UtcNow - ResendCooldown;
        var recent = await _db.OtpCodes.AnyAsync(o => o.UserId == user.Id && o.CreatedAtUtc > cooldownStart);
        if (recent) return Ok(new MessageResponse(ResendMessage));

        if (!await OtpSendAllowedAsync(user.Id))
        {
            await _audit.LogAsync(user.Id, user.Role, "OTP_SEND_LIMIT", "User", user.Id, "Resend", Ip);
            return Ok(new MessageResponse(ResendMessage));
        }

        var sent = await SendOtpForTicketAsync(user, ticket);
        await _audit.LogAsync(user.Id, user.Role, sent ? "OTP_RESENT" : "OTP_SEND_FAILED", "User", user.Id, ticket.Purpose, Ip);
        return Ok(new MessageResponse(ResendMessage));
    }

    /// <summary>
    /// Finish an OTP sign-in: verify the MFA ticket (from /otp/request in PasswordOrOtp mode, or /login in PasswordAndOtp mode)
    /// + OTP and issue the access and refresh tokens. Wrong OTPs count toward the per-account lockout.
    /// </summary>
    /// <response code="200">Signed in. Body: { accessToken, refreshToken (null unless Auth:ReturnRefreshTokenInBody), expiresAtUtc, user }; the refresh token is also set as the HttpOnly vmart_rt cookie (Path /api/auth).</response>
    /// <response code="401">Generic failure (bad/expired ticket or OTP, locked, inactive).</response>
    [AllowAnonymous]
    [HttpPost("otp/verify")]
    [ProducesResponseType(typeof(LoginResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status429TooManyRequests)]
    public async Task<IActionResult> VerifyOtp([FromBody] OtpVerifyRequest req)
    {
        var (ticket, user) = await FindOpenTicketAsync(req.MfaTicket, purpose: null);
        // "login" = password already verified (PasswordAndOtp); "otplogin" = OTP-only (PasswordOrOtp, rejected once the mode is switched off).
        var purposeOk = ticket != null && (ticket.Purpose == MfaTicketPurposes.Login ||
                                           (ticket.Purpose == MfaTicketPurposes.OtpLogin && _login.PasswordOrOtp));
        if (ticket == null || user == null || !purposeOk)
        {
            await _audit.LogAsync("UNKNOWN", "Unknown", "OTP_FAILED", "MfaTicket", "-", "InvalidTicket", Ip);
            return AuthFailed();
        }
        var otpOnly = ticket.Purpose == MfaTicketPurposes.OtpLogin;
        var method = otpOnly ? "otp" : "password+otp";
        if (!_userLimiter.TryAcquire("otp:" + user.Id)) return TooMany();
        if (IsLocked(user))
        {
            await _audit.LogAsync(user.Id, user.Role, "LOGIN_BLOCKED_LOCKED", "User", user.Id, $"Method={method}", Ip);
            return AuthFailed();
        }
        if (!user.IsActive || !await IsEntityActiveAsync(user))
        {
            await _audit.LogAsync(user.Id, user.Role, "LOGIN_BLOCKED_INACTIVE", "User", user.Id, $"Method={method}", Ip);
            return AuthFailed();
        }

        if (!await CheckAndConsumeOtpAsync(ticket, user, req.Otp))
        {
            await _audit.LogAsync(user.Id, user.Role, "LOGIN_FAILED", "User", user.Id, $"Method={method};Reason=BadOtp", Ip);
            return AuthFailed();
        }

        await ResetFailuresAsync(user.Id);
        var response = await IssueTokensAsync(user);
        // LOGIN_OTP = OTP-only sign-in; LOGIN_SUCCESS = password + OTP (PasswordAndOtp, unchanged).
        await _audit.LogAsync(user.Id, user.Role, otpOnly ? "LOGIN_OTP" : "LOGIN_SUCCESS", "User", user.Id, $"UserCode={user.UserCode};Method={method}", Ip);
        return Ok(WithRefreshCookie(response));
    }

    /// <summary>FC-04: sets the vmart_rt cookie and removes the token from the body unless Auth:ReturnRefreshTokenInBody.</summary>
    private LoginResponse WithRefreshCookie(LoginResponse response)
    {
        Response.Cookies.Append(AuthCookieOptions.CookieName, response.RefreshToken!, _cookie.Build(DateTimeOffset.UtcNow.Add(AuthCookieOptions.Lifetime)));
        return _cookie.ReturnRefreshTokenInBody ? response : response with { RefreshToken = null };
    }

    private void DeleteRefreshCookie() =>
        Response.Cookies.Delete(AuthCookieOptions.CookieName, _cookie.Build(null));

    /// <summary>Set the first password with a one-time invite token (created by Admin or the bootstrap command).</summary>
    /// <response code="200">Password set; sign in with the new password.</response>
    /// <response code="400">Password does not meet the policy.</response>
    /// <response code="401">Generic failure (invalid, used or expired token).</response>
    [AllowAnonymous]
    [HttpPost("password/setup")]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status401Unauthorized)]
    public async Task<IActionResult> SetupPassword([FromBody] PasswordSetupRequest req)
    {
        var policyError = PasswordPolicy.Validate(req.NewPassword, null);
        if (policyError != null) return BadRequest(new MessageResponse(policyError));

        var hash = PasswordSetupService.HashInviteToken(_hasher, (req.Token ?? string.Empty).Trim());
        var now = DateTime.UtcNow;
        var invite = await _db.PasswordSetupTokens.AsNoTracking()
            .FirstOrDefaultAsync(t => t.TokenHash == hash && t.UsedAtUtc == null && t.ExpiresAtUtc > now);
        var user = invite == null ? null : await _db.Users.FirstOrDefaultAsync(u => u.Id == invite.UserId);
        if (invite == null || user == null)
        {
            await _audit.LogAsync("UNKNOWN", "Unknown", "PASSWORD_SETUP_FAILED", "PasswordSetupToken", "-", "InvalidToken", Ip);
            return AuthFailed();
        }
        if (!user.IsActive || !await IsEntityActiveAsync(user))
        {
            await _audit.LogAsync(user.Id, user.Role, "LOGIN_BLOCKED_INACTIVE", "User", user.Id, "PasswordSetup", Ip);
            return AuthFailed();
        }
        policyError = PasswordPolicy.Validate(req.NewPassword, user.UserCode);
        if (policyError != null) return BadRequest(new MessageResponse(policyError));

        var consumed = await _db.PasswordSetupTokens
            .Where(t => t.Id == invite.Id && t.UsedAtUtc == null && t.ExpiresAtUtc > now)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.UsedAtUtc, (DateTime?)now));
        if (consumed == 0) return AuthFailed();

        await SetNewPasswordAsync(user, req.NewPassword, "PASSWORD_SETUP");
        return Ok(new MessageResponse("Password set. Please sign in."));
    }

    /// <summary>
    /// Start a password reset. Always returns 200 with a reset ticket (a decoy ticket when the account does not exist),
    /// so the response does not reveal whether the user ID exists. An OTP is sent by SMS to real, active accounts.
    /// </summary>
    [AllowAnonymous]
    [HttpPost("password/forgot")]
    [ProducesResponseType(typeof(PasswordForgotResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status429TooManyRequests)]
    public async Task<IActionResult> ForgotPassword([FromBody] PasswordForgotRequest req)
    {
        var code = AppUser.NormalizeUserCode(req.UserCode);
        if (!_userLimiter.TryAcquire("forgot:" + code)) return TooMany();

        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserCode == code);
        var cooldownStart = DateTime.UtcNow - ResendCooldown;
        string? reason = null;
        if (user == null) reason = "UnknownUser";
        else if (!user.IsActive || !await IsEntityActiveAsync(user)) reason = "Inactive";
        else if (!RoleMatches(user, req.Role)) reason = "RoleMismatch";
        else if (IsLocked(user)) reason = "Locked";
        else if (await _db.OtpCodes.AnyAsync(o => o.UserId == user.Id && o.CreatedAtUtc > cooldownStart)) reason = "Cooldown";
        else if (!await OtpSendAllowedAsync(user.Id)) reason = "OtpSendLimit";

        if (reason == null && user != null)
        {
            var (ticket, rawTicket) = await CreateTicketAsync(user, MfaTicketPurposes.PasswordReset);
            var sent = await SendOtpForTicketAsync(user, ticket);
            await _audit.LogAsync(user.Id, user.Role, sent ? "PASSWORD_RESET_REQUESTED" : "OTP_SEND_FAILED", "User", user.Id, "PasswordReset", Ip);
            return Ok(new PasswordForgotResponse(ForgotMessage, rawTicket, ticket.ExpiresAtUtc));
        }

        await _audit.LogAsync(user?.Id ?? "UNKNOWN", user?.Role ?? "Unknown", "PASSWORD_RESET_IGNORED", "User", user?.Id ?? code, reason, Ip);
        // Decoy ticket: same shape, never stored, always fails at /password/reset.
        return Ok(new PasswordForgotResponse(ForgotMessage, SecureTokens.NewUrlToken(32), DateTime.UtcNow.Add(TicketTtl)));
    }

    /// <summary>Finish a password reset with the reset ticket + SMS OTP. Signs out all sessions; the user then signs in again.</summary>
    /// <response code="200">Password updated.</response>
    /// <response code="400">Password does not meet the policy.</response>
    /// <response code="401">Generic failure (bad/expired ticket or OTP, locked, inactive).</response>
    [AllowAnonymous]
    [HttpPost("password/reset")]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status429TooManyRequests)]
    public async Task<IActionResult> ResetPassword([FromBody] PasswordResetRequest req)
    {
        var policyError = PasswordPolicy.Validate(req.NewPassword, null);
        if (policyError != null) return BadRequest(new MessageResponse(policyError));

        var (ticket, user) = await FindOpenTicketAsync(req.ResetTicket, MfaTicketPurposes.PasswordReset);
        if (ticket == null || user == null)
        {
            await _audit.LogAsync("UNKNOWN", "Unknown", "PASSWORD_RESET_FAILED", "MfaTicket", "-", "InvalidTicket", Ip);
            return AuthFailed();
        }
        if (!_userLimiter.TryAcquire("otp:" + user.Id)) return TooMany();
        if (IsLocked(user) || !user.IsActive || !await IsEntityActiveAsync(user))
        {
            await _audit.LogAsync(user.Id, user.Role, IsLocked(user) ? "LOGIN_BLOCKED_LOCKED" : "LOGIN_BLOCKED_INACTIVE", "User", user.Id, "PasswordReset", Ip);
            return AuthFailed();
        }
        policyError = PasswordPolicy.Validate(req.NewPassword, user.UserCode);
        if (policyError != null) return BadRequest(new MessageResponse(policyError));

        if (!await CheckAndConsumeOtpAsync(ticket, user, req.Otp))
            return AuthFailed();

        await SetNewPasswordAsync(user, req.NewPassword, "PASSWORD_RESET");
        return Ok(new MessageResponse("Password updated. Please sign in."));
    }

    /// <summary>Change password while signed in. Revokes all sessions (refresh tokens and current access tokens).</summary>
    /// <response code="200">Password changed; sign in again.</response>
    /// <response code="400">Current password wrong, or new password does not meet the policy.</response>
    [Authorize]
    [HttpPost("password/change")]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status401Unauthorized)]
    public async Task<IActionResult> ChangePassword([FromBody] PasswordChangeRequest req)
    {
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? string.Empty;
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
        if (user == null || !user.IsActive || IsLocked(user)) return AuthFailed();

        if (!VerifyPassword(req.CurrentPassword, user.PasswordHash))
        {
            await RegisterFailureAsync(user, "password-change");
            await _audit.LogAsync(user.Id, user.Role, "PASSWORD_CHANGE_FAILED", "User", user.Id, "BadCurrentPassword", Ip);
            return BadRequest(new MessageResponse("Current password is incorrect."));
        }
        var policyError = PasswordPolicy.Validate(req.NewPassword, user.UserCode);
        if (policyError != null) return BadRequest(new MessageResponse(policyError));
        if (string.Equals(req.CurrentPassword, req.NewPassword, StringComparison.Ordinal))
            return BadRequest(new MessageResponse("New password must be different from the current password."));

        await SetNewPasswordAsync(user, req.NewPassword, "PASSWORD_CHANGE");
        DeleteRefreshCookie();
        return Ok(new MessageResponse("Password changed. Please sign in again."));
    }

    /// <summary>
    /// Exchange a valid refresh token for a new access + refresh token pair (rotation with reuse detection).
    /// The token is taken from the body, or from the HttpOnly vmart_rt cookie when the body has none (FC-04; a
    /// cookie refresh with an Origin header outside Cors:AllowedOrigins is refused). The new token is set as the cookie.
    /// </summary>
    [AllowAnonymous]
    [HttpPost("refresh")]
    [ProducesResponseType(typeof(LoginResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(MessageResponse), StatusCodes.Status401Unauthorized)]
    public async Task<IActionResult> Refresh([FromBody(EmptyBodyBehavior = Microsoft.AspNetCore.Mvc.ModelBinding.EmptyBodyBehavior.Allow)] RefreshRequest? req)
    {
        var raw = req?.RefreshToken;
        var fromCookie = false;
        if (string.IsNullOrWhiteSpace(raw))
        {
            raw = Request.Cookies[AuthCookieOptions.CookieName];
            fromCookie = true;
            if (string.IsNullOrWhiteSpace(raw) || raw.Length > 256 || !_cookie.IsOriginAllowed(Request)) return AuthFailed();
        }
        var result = await RefreshCoreAsync(raw);
        if (result == null)
        {
            if (fromCookie) DeleteRefreshCookie();
            return AuthFailed();
        }
        return Ok(WithRefreshCookie(result));
    }

    private async Task<LoginResponse?> RefreshCoreAsync(string rawToken)
    {
        var hash = _tokens.HashToken(rawToken);
        var stored = await _db.RefreshTokens.FirstOrDefaultAsync(t => t.TokenHash == hash);
        if (stored == null) return null;
        if (stored.IsRevoked)
        {
            // Reuse detection: revoke all active tokens for this user
            var allActive = await _db.RefreshTokens.Where(t => t.UserId == stored.UserId && !t.IsRevoked).ToListAsync();
            foreach (var t in allActive) t.IsRevoked = true;
            await _db.SaveChangesAsync();
            await _audit.LogAsync(stored.UserId, "Unknown", "REFRESH_REUSE_DETECTED", "User", stored.UserId, $"Revoked={allActive.Count}", Ip);
            return null;
        }
        if (stored.ExpiresAtUtc <= DateTime.UtcNow)
            return null;

        var user = await _db.Users.FindAsync(stored.UserId);
        if (user == null || !user.IsActive || IsLocked(user) || !await IsEntityActiveAsync(user))
        {
            if (user != null)
                await _audit.LogAsync(user.Id, user.Role, IsLocked(user) ? "LOGIN_BLOCKED_LOCKED" : "LOGIN_BLOCKED_INACTIVE", "User", user.Id, "Refresh", Ip);
            return null;
        }

        var revoked = await _db.RefreshTokens
            .Where(t => t.Id == stored.Id && !t.IsRevoked)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.IsRevoked, true));
        if (revoked == 0)
            return null;

        await _audit.LogAsync(user.Id, user.Role, "TOKEN_REFRESH", "User", user.Id, null, Ip);
        return await IssueTokensAsync(user);
    }

    /// <summary>
    /// Sign out everywhere: revokes all refresh tokens and invalidates all issued access tokens (token version bump).
    /// Also deletes the vmart_rt refresh cookie (FC-04).
    /// </summary>
    [Authorize]
    [HttpPost("logout")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    public async Task<IActionResult> Logout()
    {
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? string.Empty;
        DeleteRefreshCookie();
        var revoked = await RevokeAllSessionsAsync(userId);
        await _audit.LogAsync(userId, User.FindFirstValue(ClaimTypes.Role) ?? "Unknown", "LOGOUT", "User", userId, $"Revoked={revoked}", Ip);
        return NoContent();
    }

    /// <summary>Return the currently authenticated user profile.</summary>
    [Authorize]
    [HttpGet("me")]
    [ProducesResponseType(typeof(UserProfileDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    public async Task<ActionResult<UserProfileDto>> Me()
    {
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? string.Empty;
        var user = await _db.Users.FindAsync(userId);
        if (user == null || !user.IsActive || !await IsEntityActiveAsync(user)) return Unauthorized();
        return Ok(new UserProfileDto(user.Id, user.UserCode, user.Role, user.DisplayName, user.LabId, user.OutlabId));
    }

    // ---------------- helpers ----------------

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

    private static bool RoleMatches(AppUser user, string? requestedRole)
    {
        if (string.IsNullOrWhiteSpace(requestedRole)) return true;
        var expected = NormalizePortalRole(requestedRole);
        return expected != null && string.Equals(user.Role, expected, StringComparison.OrdinalIgnoreCase);
    }

    private static bool VerifyPassword(string? password, string? hash)
    {
        try
        {
            var useDummy = string.IsNullOrEmpty(hash);
            var ok = BCrypt.Net.BCrypt.Verify(password ?? string.Empty, useDummy ? DummyPasswordHash : hash);
            return ok && !useDummy;
        }
        catch (BCrypt.Net.SaltParseException)
        {
            return false;
        }
    }

    private static bool IsLocked(AppUser user) => user.LockoutEndUtc.HasValue && user.LockoutEndUtc.Value > DateTime.UtcNow;

    /// <summary>Same rule as the SMS sender: at least 10 digits (10-digit Indian mobile or 91XXXXXXXXXX).</summary>
    private static bool HasValidMobile(string? phone) => (phone ?? string.Empty).Count(char.IsDigit) >= 10;

    private static string? MaskPhone(string? phone)
    {
        var digits = new string((phone ?? string.Empty).Where(char.IsDigit).ToArray());
        return digits.Length < 4 ? null : $"******{digits[^4..]}";
    }

    private string HashTicket(string rawTicket) => _hasher.ComputeHmacHex(SecretPurpose.MfaTicket, $"ticket:{rawTicket}");
    private string HashOtp(string userId, string ticketId, string otpCode) =>
        _hasher.ComputeHmacHex(SecretPurpose.OtpHash, $"otp:{userId}:{ticketId}:{otpCode}");

    /// <summary>A Lab/Outlab user must be linked to an active lab/outlab; a missing link counts as inactive (BA-24).</summary>
    private async Task<bool> IsEntityActiveAsync(AppUser user)
    {
        if (user.Role == UserRoles.Lab)
            return !string.IsNullOrEmpty(user.LabId) && await _db.Labs.AnyAsync(l => l.Id == user.LabId && l.IsActive);
        if (user.Role == UserRoles.Outlab)
            return !string.IsNullOrEmpty(user.OutlabId) && await _db.Outlabs.AnyAsync(o => o.Id == user.OutlabId && o.IsActive);
        return user.Role == UserRoles.Admin;
    }

    /// <summary>BA-03: count a failed password/OTP attempt; at 5 lock for 15 min, doubling per lockout up to 24 h.</summary>
    private async Task RegisterFailureAsync(AppUser user, string reason)
    {
        await _db.Users.Where(u => u.Id == user.Id)
            .ExecuteUpdateAsync(s => s.SetProperty(u => u.FailedLoginCount, u => u.FailedLoginCount + 1));
        var state = await _db.Users.AsNoTracking().Where(u => u.Id == user.Id)
            .Select(u => new { u.FailedLoginCount, u.LockoutCount }).FirstAsync();
        if (state.FailedLoginCount < LockoutThreshold) return;

        var minutes = Math.Min(BaseLockoutMinutes * Math.Pow(2, Math.Min(state.LockoutCount, 10)), MaxLockoutMinutes);
        var until = DateTime.UtcNow.AddMinutes(minutes);
        var locked = await _db.Users.Where(u => u.Id == user.Id && u.FailedLoginCount >= LockoutThreshold)
            .ExecuteUpdateAsync(s => s
                .SetProperty(u => u.FailedLoginCount, 0)
                .SetProperty(u => u.LockoutCount, u => u.LockoutCount + 1)
                .SetProperty(u => u.LockoutEndUtc, (DateTime?)until));
        if (locked > 0)
            await _audit.LogAsync(user.Id, user.Role, "ACCOUNT_LOCKED", "User", user.Id, $"Reason={reason};Minutes={minutes:0}", Ip);
    }

    private async Task LockForAsync(AppUser user, TimeSpan duration, string reason)
    {
        var until = DateTime.UtcNow.Add(duration);
        await _db.Users.Where(u => u.Id == user.Id)
            .ExecuteUpdateAsync(s => s
                .SetProperty(u => u.FailedLoginCount, 0)
                .SetProperty(u => u.LockoutCount, u => u.LockoutCount + 1)
                .SetProperty(u => u.LockoutEndUtc, (DateTime?)until));
        await _audit.LogAsync(user.Id, user.Role, "ACCOUNT_LOCKED", "User", user.Id, $"Reason={reason};Minutes={duration.TotalMinutes:0}", Ip);
    }

    private Task ResetFailuresAsync(string userId) =>
        _db.Users.Where(u => u.Id == userId)
            .ExecuteUpdateAsync(s => s
                .SetProperty(u => u.FailedLoginCount, 0)
                .SetProperty(u => u.LockoutCount, 0)
                .SetProperty(u => u.LockoutEndUtc, (DateTime?)null));

    /// <summary>BA-07: at most 5 OTP sends per hour and 10 per rolling 24 h per user.</summary>
    private async Task<bool> OtpSendAllowedAsync(string userId)
    {
        var now = DateTime.UtcNow;
        var dayAgo = now.AddDays(-1);
        var hourAgo = now.AddHours(-1);
        var sends = await _db.OtpCodes.Where(o => o.UserId == userId && o.CreatedAtUtc > dayAgo)
            .Select(o => o.CreatedAtUtc).ToListAsync();
        return sends.Count < MaxOtpSendsPerDay && sends.Count(t => t > hourAgo) < MaxOtpSendsPerHour;
    }

    private async Task<(MfaTicket Ticket, string RawTicket)> CreateTicketAsync(AppUser user, string purpose)
    {
        var now = DateTime.UtcNow;
        await _db.MfaTickets.Where(t => t.UserId == user.Id && t.Purpose == purpose && t.UsedAtUtc == null)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.UsedAtUtc, (DateTime?)now));
        var raw = SecureTokens.NewUrlToken(32);
        var ticket = new MfaTicket
        {
            UserId = user.Id,
            TicketHash = HashTicket(raw),
            Purpose = purpose,
            ExpiresAtUtc = now.Add(TicketTtl)
        };
        _db.MfaTickets.Add(ticket);
        await _db.SaveChangesAsync();
        return (ticket, raw);
    }

    private async Task<bool> SendOtpForTicketAsync(AppUser user, MfaTicket ticket)
    {
        var now = DateTime.UtcNow;
        await _db.OtpCodes.Where(o => o.UserId == user.Id && !o.Used)
            .ExecuteUpdateAsync(s => s.SetProperty(o => o.Used, true));
        var code = RandomNumberGenerator.GetInt32(100000, 1000000).ToString();
        var otpExpiry = now.Add(OtpTtl);
        _db.OtpCodes.Add(new OtpCode
        {
            UserId = user.Id,
            TicketId = ticket.Id,
            Purpose = ticket.Purpose,
            CodeHash = HashOtp(user.Id, ticket.Id, code),
            ExpiresAtUtc = otpExpiry < ticket.ExpiresAtUtc ? otpExpiry : ticket.ExpiresAtUtc
        });
        await _db.SaveChangesAsync();
        return await _otp.SendOtpAsync(user.UserCode, user.Phone, code);
    }

    private async Task<(MfaTicket? Ticket, AppUser? User)> FindOpenTicketAsync(string? rawTicket, string? purpose)
    {
        if (string.IsNullOrWhiteSpace(rawTicket)) return (null, null);
        var hash = HashTicket(rawTicket.Trim());
        var now = DateTime.UtcNow;
        var query = _db.MfaTickets.AsNoTracking()
            .Where(t => t.TicketHash == hash && t.UsedAtUtc == null && t.ExpiresAtUtc > now && t.AttemptCount < MaxTicketAttempts);
        if (purpose != null) query = query.Where(t => t.Purpose == purpose);
        var ticket = await query.FirstOrDefaultAsync();
        if (ticket == null) return (null, null);
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == ticket.UserId);
        return (ticket, user);
    }

    /// <summary>
    /// Checks the OTP bound to the ticket. On failure: burns the code after 5 tries, burns the ticket after 5 tries,
    /// counts towards the account lockout and locks for 24 h after 10 failed OTPs in 24 h. On success consumes both atomically.
    /// </summary>
    private async Task<bool> CheckAndConsumeOtpAsync(MfaTicket ticket, AppUser user, string? otp)
    {
        var now = DateTime.UtcNow;
        var active = await _db.OtpCodes.AsNoTracking()
            .Where(o => o.TicketId == ticket.Id && o.UserId == user.Id && !o.Used && o.ExpiresAtUtc > now && o.AttemptCount < MaxOtpAttemptsPerCode)
            .OrderByDescending(o => o.CreatedAtUtc)
            .FirstOrDefaultAsync();
        if (active == null)
        {
            await _audit.LogAsync(user.Id, user.Role, "OTP_FAILED", "User", user.Id, "NoActiveOtp", Ip);
            return false;
        }

        var hash = HashOtp(user.Id, ticket.Id, (otp ?? string.Empty).Trim());
        if (!_hasher.FixedTimeEqualsHex(active.CodeHash, hash))
        {
            await _db.OtpCodes.Where(o => o.Id == active.Id && !o.Used)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(o => o.AttemptCount, o => o.AttemptCount + 1)
                    .SetProperty(o => o.Used, o => o.AttemptCount + 1 >= MaxOtpAttemptsPerCode));
            await _db.MfaTickets.Where(t => t.Id == ticket.Id)
                .ExecuteUpdateAsync(s => s.SetProperty(t => t.AttemptCount, t => t.AttemptCount + 1));
            await _audit.LogAsync(user.Id, user.Role, "OTP_FAILED", "User", user.Id, "InvalidCode;" + ticket.Purpose, Ip);

            var dayAgo = now.AddDays(-1);
            var failedToday = await _db.OtpCodes.Where(o => o.UserId == user.Id && o.CreatedAtUtc > dayAgo).SumAsync(o => o.AttemptCount);
            if (failedToday >= MaxFailedOtpsPerDay)
                await LockForAsync(user, TimeSpan.FromHours(24), "DailyOtpFailures");
            else
                await RegisterFailureAsync(user, "otp");
            return false;
        }

        var consumedOtp = await _db.OtpCodes
            .Where(o => o.Id == active.Id && !o.Used && o.AttemptCount < MaxOtpAttemptsPerCode && o.ExpiresAtUtc > now)
            .ExecuteUpdateAsync(s => s.SetProperty(o => o.Used, true));
        if (consumedOtp == 0) return false;
        var consumedTicket = await _db.MfaTickets
            .Where(t => t.Id == ticket.Id && t.UsedAtUtc == null && t.ExpiresAtUtc > now)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.UsedAtUtc, (DateTime?)now));
        return consumedTicket > 0;
    }

    /// <summary>Stores a new bcrypt hash, clears lockout, bumps the token version and revokes every refresh token.</summary>
    private async Task SetNewPasswordAsync(AppUser user, string newPassword, string auditAction)
    {
        var hash = PasswordPolicy.Hash(newPassword);
        var now = DateTime.UtcNow;
        await _db.Users.Where(u => u.Id == user.Id)
            .ExecuteUpdateAsync(s => s
                .SetProperty(u => u.PasswordHash, hash)
                .SetProperty(u => u.PasswordChangedAtUtc, (DateTime?)now)
                .SetProperty(u => u.FailedLoginCount, 0)
                .SetProperty(u => u.LockoutCount, 0)
                .SetProperty(u => u.LockoutEndUtc, (DateTime?)null));
        var revoked = await RevokeAllSessionsAsync(user.Id);
        await _db.MfaTickets.Where(t => t.UserId == user.Id && t.UsedAtUtc == null)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.UsedAtUtc, (DateTime?)now));
        await _audit.LogAsync(user.Id, user.Role, auditAction, "User", user.Id, $"RevokedSessions={revoked}", Ip);
    }

    /// <summary>Revokes all refresh tokens and bumps TokenVersion so existing access tokens fail in OnTokenValidated (BA-18).</summary>
    private async Task<int> RevokeAllSessionsAsync(string userId)
    {
        var revoked = await _db.RefreshTokens.Where(t => t.UserId == userId && !t.IsRevoked)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.IsRevoked, true));
        await _db.Users.Where(u => u.Id == userId)
            .ExecuteUpdateAsync(s => s.SetProperty(u => u.TokenVersion, u => u.TokenVersion + 1));
        return revoked;
    }

    private async Task<LoginResponse> IssueTokensAsync(AppUser user)
    {
        // Reload: TokenVersion/lockout fields may have been changed by ExecuteUpdate since the entity was loaded.
        await _db.Entry(user).ReloadAsync();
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

/// <summary>Rate-limit policy names registered in Program.cs. Later steps attach them with [EnableRateLimiting].</summary>
public static class RateLimitPolicies
{
    /// <summary>Login, OTP and password endpoints: 20/min per user or IP.</summary>
    public const string Auth = "auth";
    /// <summary>Development account selector: 120/min per user or IP.</summary>
    public const string Accounts = "accounts";
    /// <summary>Payment initiation: 10/min per user or IP.</summary>
    public const string Payments = "payments";
    /// <summary>File uploads and CSV imports: 20/min per user or IP.</summary>
    public const string Uploads = "uploads";
    /// <summary>CSV/PDF exports: 5/min per user or IP.</summary>
    public const string Exports = "exports";
    /// <summary>Payment gateway webhook: 120/min per IP.</summary>
    public const string Webhook = "webhook";
}

/// <summary>
/// Second auth limiter keyed by the submitted user code (or the ticket's user), so one account cannot be
/// targeted from many IPs (BA-03/BA-21). 10 attempts per minute per key.
/// </summary>
public sealed class AuthUserCodeRateLimiter : IDisposable
{
    private readonly PartitionedRateLimiter<string> _limiter = PartitionedRateLimiter.Create<string, string>(key =>
        RateLimitPartition.GetFixedWindowLimiter(key, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = 10,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0
        }));

    /// <summary>Returns false when the key has used its permits for the current window.</summary>
    public bool TryAcquire(string key)
    {
        using var lease = _limiter.AttemptAcquire(key);
        return lease.IsAcquired;
    }

    /// <summary>Disposes the underlying limiter.</summary>
    public void Dispose() => _limiter.Dispose();
}
