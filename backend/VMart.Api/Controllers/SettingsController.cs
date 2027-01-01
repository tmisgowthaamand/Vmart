using System.Collections.Generic;
using System.Globalization;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using VMart.Core.Entities;
using VMart.Core.Interfaces;
using VMart.Infrastructure.Data;
using VMart.Infrastructure.Services;

namespace VMart.Api.Controllers;

/// <summary>Public (anonymous) settings: seller name/state, logo, GST rate lists.</summary>
[ApiController]
[Route("api/settings")]
[AllowAnonymous]
public class SettingsController : ControllerBase
{
    /// <summary>app_settings key holding the storage key of the uploaded logo.</summary>
    public const string LogoStorageKeySetting = "LogoStorageKey";
    /// <summary>app_settings key holding the content type of the uploaded logo.</summary>
    public const string LogoContentTypeSetting = "LogoContentType";
    /// <summary>LogoUrl value used after a logo upload.</summary>
    public const string UploadedLogoUrl = "/api/settings/logo";

    private readonly VMartDbContext _db;
    private readonly IFileStorageService _storage;
    private readonly AuthLoginOptions _login;

    /// <summary>Creates the controller.</summary>
    public SettingsController(VMartDbContext db, IFileStorageService storage, AuthLoginOptions login)
    {
        _db = db;
        _storage = storage;
        _login = login;
    }

    /// <summary>
    /// Seller name/state, logo URL, default test GST/SAC, the allowed GST rate lists (material slabs, service rates) and
    /// the sign-in mode (loginMode: "PasswordOrOtp" | "PasswordAndOtp", from Auth:LoginMode).
    /// </summary>
    [HttpGet]
    [ProducesResponseType(typeof(PublicSettingsDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<PublicSettingsDto>> Get()
    {
        var dict = await _db.AppSettings.AsNoTracking().ToDictionaryAsync(s => s.Key, s => s.Value);
        var gstRaw = dict.GetValueOrDefault("DefaultTestGstRate", VMartConstants.TestDefaultGst.ToString(CultureInfo.InvariantCulture));
        // BA-15 / C5: only an allowed service rate is ever advertised; anything else falls back to 18.
        var gstRate = decimal.TryParse(gstRaw, NumberStyles.Number, CultureInfo.InvariantCulture, out var parsedGst) && TaxAndCsvHelpers.IsAllowedServiceGstRate(parsedGst)
            ? parsedGst : VMartConstants.TestDefaultGst;
        return Ok(new PublicSettingsDto(
            dict.GetValueOrDefault("SellerName", VMartConstants.DefaultSellerName),
            dict.GetValueOrDefault("SellerState", VMartConstants.DefaultSellerState),
            dict.GetValueOrDefault("LogoUrl", VMartConstants.DefaultLogoUrl),
            gstRate,
            dict.GetValueOrDefault("DefaultTestSacCode", VMartConstants.TestDefaultSac),
            VMartConstants.GstSlabs,
            VMartConstants.ServiceGstRates,
            _login.Mode.ToString()));
    }

    /// <summary>The uploaded logo (PNG/JPG). Cached for 1 hour; 404 when no logo was uploaded.</summary>
    [HttpGet("logo")]
    [ProducesResponseType(typeof(FileStreamResult), StatusCodes.Status200OK, "image/png", "image/jpeg")]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Logo()
    {
        var key = (await _db.AppSettings.AsNoTracking().FirstOrDefaultAsync(s => s.Key == LogoStorageKeySetting))?.Value;
        var type = (await _db.AppSettings.AsNoTracking().FirstOrDefaultAsync(s => s.Key == LogoContentTypeSetting))?.Value;
        if (string.IsNullOrWhiteSpace(key) || type is not ("image/png" or "image/jpeg")) return NotFound();
        var file = await _storage.OpenPrivateFileAsync(key);
        if (file == null) return NotFound();
        Response.Headers["Cache-Control"] = "public, max-age=3600";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        // The frontend may be on another site and shows the logo with <img>.
        Response.Headers["Cross-Origin-Resource-Policy"] = "cross-origin";
        return File(file.Value.Content, type);
    }
}

/// <summary>Public settings returned by GET /api/settings (same JSON as before Step 3).</summary>
/// <param name="SellerName">Seller name.</param>
/// <param name="SellerState">Seller state.</param>
/// <param name="LogoUrl">https URL or /api/settings/logo.</param>
/// <param name="DefaultTestGstRate">Default GST rate for tests.</param>
/// <param name="DefaultTestSacCode">Default SAC for tests.</param>
/// <param name="GstSlabs">Allowed material GST slabs.</param>
/// <param name="ServiceGstRates">Allowed test/service GST rates.</param>
/// <param name="LoginMode">"PasswordOrOtp" (password or SMS OTP, separate methods) | "PasswordAndOtp" (password then SMS OTP).</param>
public sealed record PublicSettingsDto(string SellerName, string SellerState, string LogoUrl, decimal DefaultTestGstRate, string DefaultTestSacCode,
    IReadOnlyList<int> GstSlabs, IReadOnlyList<int> ServiceGstRates, string LoginMode);
