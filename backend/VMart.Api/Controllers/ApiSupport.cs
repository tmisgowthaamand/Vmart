using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using VMart.Core.DTOs;
using VMart.Core.Entities;
using VMart.Core.Interfaces;
using VMart.Core.Validation;
using VMart.Infrastructure.Services;

namespace VMart.Api.Controllers;

/// <summary>Report download link settings (BC-21): lifetime from Reports:LinkMinutes (1-15, default 5). Links are single use.</summary>
/// <param name="Ttl">Link lifetime.</param>
public sealed record ReportLinkOptions(TimeSpan Ttl);

/// <summary>
/// Refresh-token cookie settings (FC-04). The refresh token is set as the HttpOnly, Secure cookie <see cref="CookieName"/>
/// (Path /api/auth) by /api/auth/login (PasswordOrOtp mode), /api/auth/otp/verify and /api/auth/refresh, read by /refresh when the body has no token, and
/// deleted by /logout. Auth:RefreshCookieSameSite = Strict (default) | Lax | None (None only when the frontend is on
/// another site; always Secure). Auth:ReturnRefreshTokenInBody (default true in Development, false elsewhere) keeps the
/// token in the JSON body for the mobile app.
/// </summary>
public sealed class AuthCookieOptions
{
    /// <summary>Cookie name.</summary>
    public const string CookieName = "vmart_rt";
    /// <summary>Cookie path (only auth endpoints receive it).</summary>
    public const string CookiePath = "/api/auth";
    /// <summary>Refresh token lifetime (matches the stored refresh token).</summary>
    public static readonly TimeSpan Lifetime = TimeSpan.FromDays(14);

    /// <summary>SameSite mode of the cookie.</summary>
    public SameSiteMode SameSite { get; init; } = SameSiteMode.Strict;
    /// <summary>When true the refresh token is also returned in the JSON body.</summary>
    public bool ReturnRefreshTokenInBody { get; init; }
    /// <summary>CORS origins; a cookie-based refresh with an Origin header outside this list is refused.</summary>
    public IReadOnlyCollection<string> AllowedOrigins { get; init; } = Array.Empty<string>();

    /// <summary>Reads and validates the settings; errors are added to <paramref name="errors"/>.</summary>
    public static AuthCookieOptions From(Microsoft.Extensions.Configuration.IConfiguration config, bool isDevelopment, IReadOnlyCollection<string> origins, List<string> errors)
    {
        var raw = (config["Auth:RefreshCookieSameSite"] ?? "").Trim();
        var sameSite = SameSiteMode.Strict;
        if (raw.Length > 0)
        {
            if (string.Equals(raw, "Strict", StringComparison.OrdinalIgnoreCase)) sameSite = SameSiteMode.Strict;
            else if (string.Equals(raw, "Lax", StringComparison.OrdinalIgnoreCase)) sameSite = SameSiteMode.Lax;
            else if (string.Equals(raw, "None", StringComparison.OrdinalIgnoreCase)) sameSite = SameSiteMode.None;
            else errors.Add("Auth:RefreshCookieSameSite must be Strict, Lax or None.");
        }
        var inBody = isDevelopment;
        var rawBody = config["Auth:ReturnRefreshTokenInBody"];
        if (!string.IsNullOrWhiteSpace(rawBody))
        {
            if (bool.TryParse(rawBody, out var b)) inBody = b;
            else errors.Add("Auth:ReturnRefreshTokenInBody must be true or false.");
        }
        return new AuthCookieOptions { SameSite = sameSite, ReturnRefreshTokenInBody = inBody, AllowedOrigins = origins };
    }

    /// <summary>Cookie options for set and delete (same path/flags so the browser matches the cookie).</summary>
    public CookieOptions Build(DateTimeOffset? expires) => new()
    {
        HttpOnly = true,
        Secure = true,
        SameSite = SameSite,
        Path = CookiePath,
        IsEssential = true,
        Expires = expires
    };

    /// <summary>True when the request has no Origin header (same-origin/non-browser) or an allowed one.</summary>
    public bool IsOriginAllowed(HttpRequest request)
    {
        var origin = request.Headers.Origin.ToString();
        if (string.IsNullOrEmpty(origin)) return true;
        return AllowedOrigins.Any(o => string.Equals(o, origin.TrimEnd('/'), StringComparison.OrdinalIgnoreCase));
    }
}

/// <summary>Sign-in method setting (Auth:LoginMode).</summary>
public enum LoginMode
{
    /// <summary>User ID + password, then SMS OTP (password returns an MFA ticket, tokens only after the OTP).</summary>
    PasswordAndOtp,
    /// <summary>Two separate methods: user ID + password, or user ID + SMS OTP (POST /api/auth/otp/request).</summary>
    PasswordOrOtp
}

/// <summary>
/// Auth:LoginMode = PasswordOrOtp | PasswordAndOtp. Missing = PasswordAndOtp (secure default); any other value fails startup.
/// </summary>
public sealed class AuthLoginOptions
{
    /// <summary>Configured sign-in mode.</summary>
    public LoginMode Mode { get; init; } = LoginMode.PasswordAndOtp;

    /// <summary>True when password and OTP are separate sign-in methods.</summary>
    public bool PasswordOrOtp => Mode == LoginMode.PasswordOrOtp;

    /// <summary>Reads and validates Auth:LoginMode; errors are added to <paramref name="errors"/>.</summary>
    public static AuthLoginOptions From(Microsoft.Extensions.Configuration.IConfiguration config, List<string> errors)
    {
        var raw = (config["Auth:LoginMode"] ?? "").Trim();
        if (raw.Length == 0) return new AuthLoginOptions();
        if (string.Equals(raw, nameof(LoginMode.PasswordOrOtp), StringComparison.OrdinalIgnoreCase))
            return new AuthLoginOptions { Mode = LoginMode.PasswordOrOtp };
        if (string.Equals(raw, nameof(LoginMode.PasswordAndOtp), StringComparison.OrdinalIgnoreCase))
            return new AuthLoginOptions { Mode = LoginMode.PasswordAndOtp };
        errors.Add("Auth:LoginMode must be PasswordOrOtp or PasswordAndOtp.");
        return new AuthLoginOptions();
    }
}

/// <summary>Upload size limits (BC-30): multipart request up to 11 MB, file up to 10 MB (checked with a clear message).</summary>
public static class UploadLimits
{
    /// <summary>Whole multipart request (11 MB).</summary>
    public const long MaxRequestBytes = 11L * 1024 * 1024;
    /// <summary>Single file (10 MB).</summary>
    public const long MaxFileBytes = 10L * 1024 * 1024;
    /// <summary>Logo file (1 MB).</summary>
    public const long MaxLogoBytes = 1L * 1024 * 1024;
    /// <summary>User-facing message for files over 10 MB.</summary>
    public const string FileTooLarge = "File size must not exceed 10 MB.";
}

/// <summary>IP (after forwarded headers) and User-Agent of the current request for audit rows.</summary>
internal sealed class HttpRequestInfo : IRequestInfo
{
    private readonly IHttpContextAccessor _accessor;
    public HttpRequestInfo(IHttpContextAccessor accessor) => _accessor = accessor;
    public string? IpAddress => _accessor.HttpContext?.Connection.RemoteIpAddress?.ToString();
    public string? UserAgent
    {
        get
        {
            var ua = _accessor.HttpContext?.Request.Headers.UserAgent.ToString();
            return string.IsNullOrWhiteSpace(ua) ? null : ua;
        }
    }
}

/// <summary>Optional paging for list endpoints (BC-11). Without page/pageSize the first 1000 rows are returned (compatible with old clients).</summary>
internal static class Paging
{
    public const int CompatibilityCap = 1000;
    public const int MaxPageSize = 200;
    public const int DefaultPageSize = 50;
    public const string TotalHeader = "X-Total-Count";

    /// <summary>Counts, sets X-Total-Count and returns the requested page. The query must already be ordered.</summary>
    public static async Task<List<T>> ToPageAsync<T>(this IQueryable<T> query, int? page, int? pageSize, HttpResponse response)
    {
        var total = await query.CountAsync();
        response.Headers[TotalHeader] = total.ToString(CultureInfo.InvariantCulture);
        if (page == null && pageSize == null) return await query.Take(CompatibilityCap).ToListAsync();
        var size = Math.Clamp(pageSize ?? DefaultPageSize, 1, MaxPageSize);
        var p = Math.Max(page ?? 1, 1);
        return await query.Skip((p - 1) * size).Take(size).ToListAsync();
    }

    /// <summary>In-memory variant for lists that are already bounded.</summary>
    public static List<T> ToPage<T>(this IEnumerable<T> items, int? page, int? pageSize, HttpResponse response)
    {
        var list = items as IList<T> ?? items.ToList();
        response.Headers[TotalHeader] = list.Count.ToString(CultureInfo.InvariantCulture);
        if (page == null && pageSize == null) return list.Take(CompatibilityCap).ToList();
        var size = Math.Clamp(pageSize ?? DefaultPageSize, 1, MaxPageSize);
        var p = Math.Max(page ?? 1, 1);
        return list.Skip((p - 1) * size).Take(size).ToList();
    }

    /// <summary>ILIKE pattern "%q%" with % _ \ escaped.</summary>
    public static string Contains(string q) =>
        "%" + q.Trim().Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "%";
}

/// <summary>CSV import rules (BC-26): max 5,000 rows, field length caps, formula-like cells rejected, per-row errors (max 100).</summary>
internal sealed class CsvImportSession
{
    public const int MaxRows = 5000;
    public const int MaxErrors = 100;
    private readonly List<ImportRowError> _errors = new();
    public int Skipped { get; private set; }
    public List<ImportRowError> Errors => _errors;

    /// <summary>Reads the file; returns rows with their 1-based line number (header = line 1) or an error message.</summary>
    public static async Task<(List<(int Row, List<string> Cells)>? Rows, string? Error)> ReadAsync(IFormFile? file)
    {
        if (file == null || file.Length == 0) return (null, "CSV file is required.");
        if (file.Length > UploadLimits.MaxFileBytes) return (null, UploadLimits.FileTooLarge);
        using var sr = new StreamReader(file.OpenReadStream());
        var parsed = TaxAndCsvHelpers.ParseCsv(await sr.ReadToEndAsync());
        var rows = parsed.Select((r, i) => (Row: i + 1, Cells: r)).Skip(1).Where(r => r.Cells.Any(c => !string.IsNullOrWhiteSpace(c))).ToList();
        if (rows.Count > MaxRows) return (null, $"The file has {rows.Count} data rows; the maximum is {MaxRows}. Split it into smaller files.");
        return (rows, null);
    }

    /// <summary>Records a skipped row.</summary>
    public void Skip(int row, string message)
    {
        Skipped++;
        if (_errors.Count < MaxErrors) _errors.Add(new ImportRowError(row, message));
    }

    /// <summary>Trims cells and checks formula-like content and length caps (maxLengths[i] for column i). Returns the trimmed cells or null (row skipped).</summary>
    public List<string>? Clean(int row, List<string> cells, int minColumns, IReadOnlyList<int> maxLengths)
    {
        if (cells.Count < minColumns) { Skip(row, $"Expected at least {minColumns} columns."); return null; }
        var result = new List<string>(cells.Count);
        for (var i = 0; i < cells.Count; i++)
        {
            var raw = cells[i] ?? string.Empty;
            if (InputRules.IsFormulaLike(raw)) { Skip(row, $"Column {i + 1} starts with = + - @ or a control character (spreadsheet formula); remove it."); return null; }
            var v = raw.Trim();
            var max = i < maxLengths.Count ? maxLengths[i] : 300;
            if (v.Length > max) { Skip(row, $"Column {i + 1} is longer than {max} characters."); return null; }
            result.Add(v);
        }
        return result;
    }

    /// <summary>Builds the import response.</summary>
    public ImportResultDto Result(int imported, string? extra = null) =>
        new(imported, Skipped, $"{imported} imported, {Skipped} skipped." + (string.IsNullOrEmpty(extra) ? "" : " " + extra), _errors);
}

/// <summary>Audit before/after snapshots (BC-09). Only fields the Admin can already see; never secrets.</summary>
internal static class Snap
{
    public static object Material(Material m) => new { m.Id, m.Name, m.CategoryId, m.PackSize, m.HsnCode, m.GstRate, m.PriceExclGst, m.Stock, m.IsActive };
    public static object Lab(Lab l) => new { l.Id, l.Name, l.City, l.State, l.StateCode, l.Gstin, l.Phone, l.CreditLimit, l.IsActive, l.Source, l.ClientCode };
    public static object Outlab(Outlab o) => new { o.Id, o.Name, o.City, o.State, o.Accreditation, o.Phone, o.IsActive, o.BankAccountName, BankAccount = Mask(o.BankAccountLast4), o.BankIfsc };
    public static object Test(LabTest t) => new { t.Id, t.OutlabId, t.Name, t.Department, t.SampleAndStorage, t.SacCode, t.GstRate, t.TatDays, t.OutlabRate, t.LabPrice, t.IsActive, t.OutlabActive, t.AdminActive, t.AwaitingReview };
    /// <summary>Outlab-side audit snapshot without the lab price.</summary>
    public static object OutlabTest(LabTest t) => new { t.Id, t.OutlabId, t.Name, t.Department, t.SampleAndStorage, t.TatDays, t.OutlabRate, t.OutlabActive, t.AwaitingReview, t.IsActive };
    public static string? Mask(string? last4) => string.IsNullOrEmpty(last4) ? null : "XXXXXX" + last4;
}
