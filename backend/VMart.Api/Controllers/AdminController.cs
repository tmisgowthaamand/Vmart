using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using VMart.Core.DTOs;
using VMart.Core.Entities;
using VMart.Core.Interfaces;
using VMart.Core.Validation;
using VMart.Infrastructure.Data;
using VMart.Infrastructure.Services;

namespace VMart.Api.Controllers;

/// <summary>
/// Admin portal endpoints (catalogue, labs, outlabs, tests and pricing, orders, GST documents, settings, audit log).
/// Every create/update/toggle/import is audited with before/after values (BC-09).
/// </summary>
[ApiController]
[Route("api/admin")]
[Authorize(Roles = UserRoles.Admin)]
[ProducesResponseType(StatusCodes.Status401Unauthorized)]
[ProducesResponseType(StatusCodes.Status403Forbidden)]
public class AdminController : ControllerBase
{
    private readonly VMartDbContext _db;
    private readonly IFileStorageService _storage;
    private readonly IInvoicePdfService _pdf;
    private readonly ITokenService _tokens;
    private readonly IClientMasterSync _clientSync;
    private readonly IAuditService _audit;
    private readonly DocumentNumberService _numbers;
    private readonly PaymentGatewayOptions _payOptions;
    private readonly IPasswordSetupService _invites;
    private readonly ReportLinkOptions _reportLinks;

    /// <summary>Creates the controller.</summary>
    public AdminController(VMartDbContext db, IFileStorageService storage, IInvoicePdfService pdf, ITokenService tokens, IClientMasterSync clientSync, IAuditService audit,
        DocumentNumberService numbers, PaymentGatewayOptions payOptions, IPasswordSetupService invites, ReportLinkOptions reportLinks)
    {
        _db = db;
        _storage = storage;
        _pdf = pdf;
        _tokens = tokens;
        _clientSync = clientSync;
        _audit = audit;
        _numbers = numbers;
        _payOptions = payOptions;
        _invites = invites;
        _reportLinks = reportLinks;
    }

    private string CurrentUserId => User.FindFirstValue(ClaimTypes.NameIdentifier) ?? string.Empty;

    private Task Audit(string action, string entityType, string entityId, string? details = null, IReadOnlyCollection<string>? itemIds = null, object? before = null, object? after = null) =>
        _audit.LogAsync(new AuditEntry(CurrentUserId, UserRoles.Admin, action, entityType, entityId, details, itemIds, before, after));

    /// <summary>Samples on orders released for processing (not cancelled; credit or paid).</summary>
    private IQueryable<TestSample> ReleasedSamples() =>
        _db.TestSamples.Where(s => _db.TestOrders.Any(o => o.Id == s.OrderId && o.CancelledAtUtc == null && (o.PaymentMode == PaymentModes.Credit || o.Paid)));

    /// <summary>Outlab payable per outlab: OutlabRate of report-ready released samples minus recorded settlements (BC-20).</summary>
    private async Task<Dictionary<string, decimal>> PayableByOutlabAsync()
    {
        var earned = await ReleasedSamples().Where(s => s.Status == 4).GroupBy(s => s.OutlabId)
            .Select(g => new { g.Key, Sum = g.Sum(x => x.OutlabRate) }).ToDictionaryAsync(x => x.Key, x => x.Sum);
        var settled = await _db.OutlabSettlements.GroupBy(s => s.OutlabId)
            .Select(g => new { g.Key, Sum = g.Sum(x => x.Amount) }).ToDictionaryAsync(x => x.Key, x => x.Sum);
        return earned.Keys.Union(settled.Keys).ToDictionary(k => k, k => TaxAndCsvHelpers.R2(earned.GetValueOrDefault(k) - settled.GetValueOrDefault(k)));
    }

    private static MaterialDto MapMaterial(Material m) =>
        new(m.Id, m.CategoryId, m.Name, m.PackSize, m.HsnCode, m.GstRate, m.PriceExclGst, m.Stock, m.IsActive,
            m.Photos.OrderBy(p => p.SortOrder).Select(p => p.Id).ToList(), m.Version);

    private static TestAdminDto MapTest(LabTest t, string outlabName) =>
        new(t.Id, t.OutlabId, outlabName, t.Name, t.Department, t.SampleAndStorage, t.SacCode, t.GstRate, t.TatDays, t.OutlabRate, t.LabPrice,
            t.LabPrice.HasValue ? t.LabPrice.Value - t.OutlabRate : null, t.IsActive, t.AwaitingReview, t.OutlabActive, t.AdminActive, t.ReviewRequestedAtUtc);

    private static OutlabDto MapOutlab(Outlab o, int liveTests, decimal payable, int awaitingReview) =>
        new(o.Id, o.Name, o.City, o.State, o.Accreditation, o.Phone, liveTests, payable, o.IsActive,
            o.BankAccountName, Snap.Mask(o.BankAccountLast4), o.BankIfsc, awaitingReview);

    /// <summary>
    /// KPIs. Pending orders and samples in progress count only released orders (credit or paid). Due = unpaid credit orders;
    /// pay-now pending shown separately; outlab payable minus settlements. testsAwaitingPrice = no lab price yet;
    /// testsAwaitingReview = priced tests changed by the outlab and waiting for approval (BC-07).
    /// </summary>
    [HttpGet("overview")]
    [ProducesResponseType(typeof(AdminOverviewDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<AdminOverviewDto>> Overview()
    {
        var pendingMatOrders = await _db.MaterialOrders.CountAsync(o => o.Status == 0 && o.CancelledAtUtc == null && (o.PaymentMode == PaymentModes.Credit || o.Paid));
        var samplesInProgress = await ReleasedSamples().CountAsync(s => s.Status >= 0 && s.Status < 4);
        var dueCredit = (await OrderFinance.DueByLabAsync(_db, PaymentModes.Credit)).Values.Sum();
        var payNow = await OrderFinance.DueByLabAsync(_db, PaymentModes.Now);
        var payNowCount = await _db.MaterialOrders.CountAsync(o => o.PaymentMode == PaymentModes.Now && !o.Paid && o.CancelledAtUtc == null)
                          + await _db.TestOrders.CountAsync(o => o.PaymentMode == PaymentModes.Now && !o.Paid && o.CancelledAtUtc == null);
        var payable = (await PayableByOutlabAsync()).Values.Sum();

        var outlabs = await _db.Outlabs.ToDictionaryAsync(o => o.Id, o => $"{o.Name}, {o.City}");
        var awaiting = (await _db.LabTests.Where(t => t.LabPrice == null).OrderBy(t => t.Name).Take(Paging.CompatibilityCap).ToListAsync())
            .Select(t => MapTest(t, outlabs.GetValueOrDefault(t.OutlabId, "")) with { Margin = null }).ToList();
        var reviewQuery = _db.LabTests.Where(t => t.AwaitingReview && t.LabPrice != null);
        var reviewCount = await reviewQuery.CountAsync();
        var review = (await reviewQuery.OrderBy(t => t.ReviewRequestedAtUtc).Take(Paging.CompatibilityCap).ToListAsync())
            .Select(t => MapTest(t, outlabs.GetValueOrDefault(t.OutlabId, ""))).ToList();

        var lowStock = (await _db.Materials.Include(m => m.Photos).Where(m => m.IsActive && m.Stock < 20).OrderBy(m => m.Stock).ToListAsync())
            .Select(MapMaterial).ToList();

        return Ok(new AdminOverviewDto(pendingMatOrders, samplesInProgress, TaxAndCsvHelpers.R2(dueCredit), TaxAndCsvHelpers.R2(payable), awaiting, lowStock,
            TaxAndCsvHelpers.R2(payNow.Values.Sum()), payNowCount, review, reviewCount));
    }

    // ---------- Materials ----------
    /// <summary>Material categories.</summary>
    [HttpGet("categories")]
    [ProducesResponseType(typeof(List<CategoryDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<CategoryDto>>> Categories() =>
        Ok(await _db.Categories.Select(c => new CategoryDto(c.Id, c.Name, c.Color)).ToListAsync());

    /// <summary>All materials (active and hidden) with photo IDs and row version. Optional search q (name/HSN), categoryId and paging (X-Total-Count).</summary>
    /// <param name="q">Search text (name or HSN, case-insensitive).</param>
    /// <param name="categoryId">Category filter.</param>
    /// <param name="page">1-based page (optional; without page/pageSize the first 1000 rows are returned).</param>
    /// <param name="pageSize">Page size, max 200.</param>
    [HttpGet("materials")]
    [ProducesResponseType(typeof(List<MaterialDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<MaterialDto>>> Materials([FromQuery] string? q, [FromQuery] string? categoryId, [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var query = _db.Materials.AsNoTracking().Include(m => m.Photos).AsQueryable();
        if (!string.IsNullOrWhiteSpace(categoryId)) query = query.Where(m => m.CategoryId == categoryId);
        if (!string.IsNullOrWhiteSpace(q))
        {
            var pat = Paging.Contains(q);
            query = query.Where(m => EF.Functions.ILike(m.Name, pat) || EF.Functions.ILike(m.HsnCode, pat));
        }
        var list = await query.OrderBy(m => m.Name).ThenBy(m => m.Id).ToPageAsync(page, pageSize, Response);
        return Ok(list.Select(MapMaterial).ToList());
    }

    /// <summary>Creates a material (201). GST rate must be one of 0/5/18/40; HSN optional (4/6/8 digits).</summary>
    [HttpPost("materials")]
    [ProducesResponseType(typeof(MaterialDto), StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult<MaterialDto>> CreateMaterial([FromBody] MaterialUpsertRequest req)
    {
        if (!TaxAndCsvHelpers.IsAllowedGstSlab(req.GstRate))
            return BadRequest(new { message = VMartConstants.GstSlabMessage });
        if (!await _db.Categories.AnyAsync(c => c.Id == req.CategoryId)) return BadRequest(new { message = "Category not found." });
        var m = new Material
        {
            Id = $"m{Guid.NewGuid():N}"[..10],
            Name = req.Name.Trim(),
            CategoryId = req.CategoryId,
            PackSize = req.PackSize.Trim(),
            HsnCode = (req.HsnCode ?? "").Trim(),
            PriceExclGst = req.PriceExclGst,
            GstRate = req.GstRate,
            Stock = req.Stock,
            IsActive = true
        };
        _db.Materials.Add(m);
        await _db.SaveChangesAsync();
        await Audit("CREATE_MATERIAL", "Material", m.Id, after: Snap.Material(m));
        return Created($"/api/admin/materials/{m.Id}", MapMaterial(m));
    }

    /// <summary>
    /// Updates a material. A changed GST rate must be one of 0/5/18/40 (an existing legacy rate may be kept unchanged).
    /// BC-15: version (from GET) is REQUIRED: 409 when it is missing or stale (someone, e.g. an order, changed the material).
    /// Send stockAdjustment (+/-) to change stock relative to the CURRENT value (applied under a row lock); otherwise
    /// stock is set to the absolute value (safe because the version matched).
    /// </summary>
    [HttpPut("materials/{id}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> UpdateMaterial(string id, [FromBody] MaterialUpsertRequest req)
    {
        await using var tx = await _db.Database.BeginTransactionAsync();
        await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM materials WHERE \"Id\" = {id} FOR UPDATE");
        var m = await _db.Materials.FindAsync(id);
        if (m == null) return NotFound();
        // BC-15: version is required, so an edit based on an old screen can never overwrite newer stock or prices.
        if (!req.Version.HasValue)
            return Conflict(new { message = "The material version is missing. Reload the material and try again." });
        if (req.Version.Value != m.Version)
            return Conflict(new { message = "This material was changed by someone else (for example stock used by an order). Reload it and try again." });
        // A legacy rate (e.g. 12/28) already stored on the material may be kept unchanged; any change must use a current slab.
        if (req.GstRate != m.GstRate && !TaxAndCsvHelpers.IsAllowedGstSlab(req.GstRate))
            return BadRequest(new { message = VMartConstants.GstSlabMessage });
        if (req.CategoryId != m.CategoryId && !await _db.Categories.AnyAsync(c => c.Id == req.CategoryId))
            return BadRequest(new { message = "Category not found." });
        var newStock = req.StockAdjustment.HasValue ? (long)m.Stock + req.StockAdjustment.Value : req.Stock;
        if (newStock < 0) return BadRequest(new { message = $"Stock cannot go below 0 (current stock {m.Stock})." });
        if (newStock > 10000000) return BadRequest(new { message = "Stock cannot exceed 10,000,000." });

        var before = Snap.Material(m);
        m.Name = req.Name.Trim();
        m.CategoryId = req.CategoryId;
        m.PackSize = req.PackSize.Trim();
        m.HsnCode = (req.HsnCode ?? "").Trim();
        m.PriceExclGst = req.PriceExclGst;
        m.GstRate = req.GstRate;
        m.Stock = (int)newStock;
        m.UpdatedAtUtc = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        await Audit("UPDATE_MATERIAL", "Material", m.Id, req.StockAdjustment.HasValue ? $"StockAdjustment={req.StockAdjustment}" : null, before: before, after: Snap.Material(m));
        await tx.CommitAsync();
        return NoContent();
    }

    /// <summary>Shows/hides a material for labs. Returns { id, isActive }.</summary>
    [HttpPatch("materials/{id}/toggle")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> ToggleMaterial(string id)
    {
        var m = await _db.Materials.FindAsync(id);
        if (m == null) return NotFound();
        var before = Snap.Material(m);
        m.IsActive = !m.IsActive;
        m.UpdatedAtUtc = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        await Audit("TOGGLE_MATERIAL", "Material", m.Id, $"IsActive={m.IsActive}", before: before, after: Snap.Material(m));
        return Ok(new { m.Id, m.IsActive });
    }

    /// <summary>Uploads a material photo (JPG/PNG by signature, max 10 MB, max 5 per material enforced under a row lock). 201 { id }.</summary>
    [HttpPost("materials/{id}/photos")]
    [EnableRateLimiting(RateLimitPolicies.Uploads)]
    [ProducesResponseType(StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(UploadLimits.MaxRequestBytes)]
    public async Task<IActionResult> UploadMaterialPhoto(string id, IFormFile? file)
    {
        if (file == null || file.Length == 0) return BadRequest(new { message = "Please upload a non-empty image file." });
        if (file.Length > UploadLimits.MaxFileBytes) return BadRequest(new { message = UploadLimits.FileTooLarge });
        var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
        if (ext is not (".jpg" or ".jpeg" or ".png")) return BadRequest(new { message = "Only JPG or PNG images are allowed." });
        await using var upload = file.OpenReadStream();
        if (!TaxAndCsvHelpers.HasValidMagicBytes(upload, ext, out var safeContentType))
            return BadRequest(new { message = "Invalid image file signature." });
        // BC-24: store a re-encoded copy without EXIF/metadata.
        var clean = await ReencodeImageAsync(upload, safeContentType);
        if (clean == null) return BadRequest(new { message = "The image could not be read or is too large (max 40 megapixels)." });
        using var stream = new MemoryStream(clean, writable: false);

        await using var tx = await _db.Database.BeginTransactionAsync();
        // BC-24: the photo limit is checked under a row lock on the material, so parallel uploads cannot exceed it.
        await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM materials WHERE \"Id\" = {id} FOR UPDATE");
        if (!await _db.Materials.AnyAsync(x => x.Id == id)) return NotFound();
        var photos = await _db.MaterialPhotos.Where(p => p.MaterialId == id).Select(p => p.SortOrder).ToListAsync();
        if (photos.Count >= 5) return Conflict(new { message = "Maximum 5 photos per material." });

        var key = await _storage.SavePrivateFileAsync("materials", file.FileName, stream);
        var photo = new MaterialPhoto { MaterialId = id, StorageKey = key, ContentType = safeContentType, SortOrder = photos.Count == 0 ? 0 : photos.Max() + 1 };
        _db.MaterialPhotos.Add(photo);
        await _db.SaveChangesAsync();
        await Audit("UPLOAD_MATERIAL_PHOTO", "Material", id, $"Photo={photo.Id};Size={file.Length}", new[] { photo.Id },
            before: new { photoCount = photos.Count }, after: new { photoCount = photos.Count + 1, photoId = photo.Id });
        await tx.CommitAsync();
        return Created($"/api/admin/materials/{id}/photos/{photo.Id}", new { photo.Id });
    }

    private static async Task<byte[]?> ReencodeImageAsync(Stream upload, string contentType)
    {
        using var ms = new MemoryStream();
        await upload.CopyToAsync(ms);
        return ImageSanitizer.Reencode(ms.ToArray(), contentType);
    }

    /// <summary>A material photo (Admin sees photos of hidden materials too).</summary>
    [HttpGet("materials/{id}/photos/{photoId}")]
    [ProducesResponseType(typeof(FileStreamResult), StatusCodes.Status200OK, "image/jpeg", "image/png")]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetMaterialPhoto(string id, string photoId)
    {
        var photo = await _db.MaterialPhotos.AsNoTracking().FirstOrDefaultAsync(p => p.Id == photoId && p.MaterialId == id);
        if (photo == null) return NotFound();
        var file = await _storage.OpenPrivateFileAsync(photo.StorageKey);
        if (file == null) return NotFound();
        return File(file.Value.Content, photo.ContentType);
    }

    /// <summary>Deletes a material photo (DB row first, then the file). Audited.</summary>
    [HttpDelete("materials/{id}/photos/{photoId}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> DeleteMaterialPhoto(string id, string photoId)
    {
        var photo = await _db.MaterialPhotos.FirstOrDefaultAsync(p => p.Id == photoId && p.MaterialId == id);
        if (photo == null) return NotFound();
        var count = await _db.MaterialPhotos.CountAsync(p => p.MaterialId == id);
        _db.MaterialPhotos.Remove(photo);
        await _db.SaveChangesAsync();
        await _storage.DeleteIfExistsAsync(photo.StorageKey);
        await Audit("DELETE_MATERIAL_PHOTO", "Material", id, $"Photo={photoId}", new[] { photoId },
            before: new { photoCount = count, photoId }, after: new { photoCount = count - 1 });
        return NoContent();
    }

    /// <summary>
    /// CSV import of materials (template: GET templates/materials.csv). Max 5,000 rows, 10 MB. Rows are skipped with a row
    /// error for: formula-like cells (= + - @ tab CR), over-long fields, unknown category, HSN not 4/6/8 digits, GST rate
    /// outside 0/5/18/40 (unless equal to the existing rate), negative price/stock, invalid new material code.
    /// BC-15: the Stock column is applied ONLY to new materials; for existing materials it is ignored (the result message
    /// says how many) so a file can never overwrite live stock. If an order changes a material during the import, the
    /// whole import returns 409 and nothing is saved.
    /// </summary>
    [HttpPost("materials/import")]
    [EnableRateLimiting(RateLimitPolicies.Uploads)]
    [ProducesResponseType(typeof(ImportResultDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(UploadLimits.MaxRequestBytes)]
    public async Task<ActionResult<ImportResultDto>> ImportMaterials(IFormFile? file)
    {
        var (rows, error) = await CsvImportSession.ReadAsync(file);
        if (rows == null) return BadRequest(new { message = error });
        var session = new CsvImportSession();
        var cats = await _db.Categories.ToListAsync();
        var existingMats = await _db.Materials.ToDictionaryAsync(m => m.Id, StringComparer.OrdinalIgnoreCase);
        var before = new List<object>();
        var touched = new List<Material>();
        var codePattern = new System.Text.RegularExpressions.Regex("^[A-Za-z0-9_-]{1,50}$");
        var stockIgnored = 0;
        foreach (var (rowNo, rawRow) in rows)
        {
            // Support both the 8-column template (leading Material code) and the legacy 7-column layout.
            var hasCodeCol = rawRow.Count >= 8 && cats.Any(c => c.Name.Equals((rawRow[2] ?? "").Trim(), StringComparison.OrdinalIgnoreCase));
            var r = session.Clean(rowNo, rawRow, 7, hasCodeCol ? new[] { 50, 200, 100, 100, 8, 10, 20, 20 } : new[] { 200, 100, 100, 8, 10, 20, 20 });
            if (r == null) continue;
            var offset = hasCodeCol ? 1 : 0;
            var code = hasCodeCol ? r[0] : string.Empty;
            var name = r[offset];
            var cat = cats.FirstOrDefault(c => c.Name.Equals(r[offset + 1], StringComparison.OrdinalIgnoreCase));
            var packSize = r[offset + 2];
            var hsnCode = r[offset + 3];
            if (string.IsNullOrWhiteSpace(name)) { session.Skip(rowNo, "Name is required."); continue; }
            if (cat == null) { session.Skip(rowNo, $"Unknown category '{r[offset + 1]}'."); continue; }
            if (!InputRules.IsValidHsn(hsnCode)) { session.Skip(rowNo, "HSN code must be 4, 6 or 8 digits."); continue; }
            if (!decimal.TryParse(r[offset + 4], System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var g)) { session.Skip(rowNo, "GST rate is not a number."); continue; }
            if (!decimal.TryParse(r[offset + 5], System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var p) || p < 0 || p > 100000000) { session.Skip(rowNo, "Price must be a number from 0 to 100,000,000."); continue; }
            if (!int.TryParse(r[offset + 6], System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var st) || st > 10000000) { session.Skip(rowNo, "Stock must be a whole number from 0 to 10,000,000."); continue; }
            if (code.Length > 0 && !codePattern.IsMatch(code)) { session.Skip(rowNo, "Material code may contain only letters, digits, - and _ (max 50)."); continue; }
            var existing = code.Length > 0 && existingMats.TryGetValue(code, out var ex) ? ex : null;
            // GST slabs 0/5/18/40; an existing row may keep its current (legacy) rate unchanged.
            if (!TaxAndCsvHelpers.IsAllowedGstSlab(g) && existing?.GstRate != g) { session.Skip(rowNo, VMartConstants.GstSlabMessage); continue; }

            if (existing != null)
            {
                if (!touched.Contains(existing)) before.Add(Snap.Material(existing));
                // BC-15: the stock column is NOT applied to existing materials (an absolute value from a file would
                // overwrite stock used by orders since the file was made). Change stock with PUT materials/{id} stockAdjustment.
                existing.Name = name; existing.CategoryId = cat.Id; existing.PackSize = packSize; existing.HsnCode = hsnCode;
                existing.GstRate = g; existing.PriceExclGst = p; existing.UpdatedAtUtc = DateTime.UtcNow;
                if (existing.Stock != st) stockIgnored++;
                if (!touched.Contains(existing)) touched.Add(existing);
            }
            else
            {
                var id = code.Length > 0 ? code : $"m{Guid.NewGuid():N}"[..10];
                var mat = new Material { Id = id, Name = name, CategoryId = cat.Id, PackSize = packSize, HsnCode = hsnCode, GstRate = g, PriceExclGst = p, Stock = st, IsActive = true };
                _db.Materials.Add(mat);
                existingMats[id] = mat;
                touched.Add(mat);
            }
        }
        try
        {
            await _db.SaveChangesAsync();
        }
        catch (DbUpdateConcurrencyException)
        {
            return Conflict(new { message = "One or more materials were changed while the file was imported (for example by an order). Nothing was imported; please import again." });
        }
        var result = session.Result(touched.Count,
            stockIgnored > 0 ? $"Stock in the file was not applied to {stockIgnored} existing material(s); use Edit material > stock adjustment." : null);
        await Audit("IMPORT_MATERIALS", "Material", "*", $"Rows={rows.Count};Imported={touched.Count};Skipped={session.Skipped};StockIgnoredForExisting={stockIgnored}",
            touched.Select(m => m.Id).ToList(), before, touched.Select(Snap.Material).ToList());
        return Ok(result);
    }

    /// <summary>Empty CSV template for the material import (header row only).</summary>
    [HttpGet("templates/materials.csv")]
    [ProducesResponseType(typeof(FileContentResult), StatusCodes.Status200OK, "text/csv")]
    public IActionResult MaterialsTemplate() =>
        File(TaxAndCsvHelpers.BuildCsvBytes(new[] { new object?[] { "Material code", "Name", "Category", "Pack size", "HSN code", "GST rate", "Price excl GST", "Stock" } }),
            "text/csv; charset=utf-8", "vmart-materials-template.csv");

    /// <summary>Empty CSV template for the Admin test import (header row only).</summary>
    [HttpGet("templates/tests.csv")]
    [ProducesResponseType(typeof(FileContentResult), StatusCodes.Status200OK, "text/csv")]
    public IActionResult TestsTemplate() =>
        File(TaxAndCsvHelpers.BuildCsvBytes(new[] { new object?[] { "Test name", "Department", "Sample and storage", "TAT days", "Outlab rate", "Lab price" } }),
            "text/csv; charset=utf-8", "vmart-tests-template.csv");

    // ---------- Labs ----------
    /// <summary>Labs with GST state code, credit due (credit orders), pay-now pending and credit balance. Optional q, src (b2b | admin) and paging.</summary>
    [HttpGet("labs")]
    [ProducesResponseType(typeof(List<LabDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<LabDto>>> Labs([FromQuery] string? q, [FromQuery] string? src, [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var query = _db.Labs.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(src)) query = query.Where(l => l.Source == src);
        if (!string.IsNullOrWhiteSpace(q))
        {
            var pat = Paging.Contains(q);
            query = query.Where(l => EF.Functions.ILike(l.Name, pat) || EF.Functions.ILike(l.City, pat) || EF.Functions.ILike(l.ClientCode, pat));
        }
        var list = await query.OrderBy(l => l.Name).ThenBy(l => l.Id).ToPageAsync(page, pageSize, Response);
        var creditDue = await OrderFinance.DueByLabAsync(_db, PaymentModes.Credit);
        var payNowDue = await OrderFinance.DueByLabAsync(_db, PaymentModes.Now);
        return Ok(list.Select(l => MapLab(l, creditDue.GetValueOrDefault(l.Id), payNowDue.GetValueOrDefault(l.Id))).ToList());
    }

    private static LabDto MapLab(Lab l, decimal creditDue, decimal payNowDue) =>
        new(l.Id, l.Name, l.City, l.State, l.Source, l.ClientCode, l.Phone, l.Gstin, l.CreditLimit, creditDue, l.IsActive,
            GstDocuments.BuyerStateCodeOf(l), l.CreditBalance, payNowDue);

    private static bool IsUniqueViolation(DbUpdateException ex) =>
        ex.InnerException is Npgsql.PostgresException { SqlState: Npgsql.PostgresErrorCodes.UniqueViolation };

    private static bool IsConcurrencyConflict(Exception ex) => ex is DbUpdateConcurrencyException;

    /// <summary>
    /// Creates a lab and its login (201). The login code comes from a DB sequence (V-000123). The user has no usable
    /// password until Admin sends an invite (POST labs/{id}/invite). GST state code is derived from the GSTIN, the given code or the state name.
    /// </summary>
    [HttpPost("labs")]
    [ProducesResponseType(typeof(LabDto), StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<LabDto>> CreateLab([FromBody] LabUpsertRequest req)
    {
        var (stateCode, stateError) = BillingSupport.ResolveLabStateCode(req.Gstin, req.StateCode, req.State);
        if (stateError != null) return BadRequest(new { message = stateError });
        var phone = InputRules.NormalizeIndianMobile(req.Phone)!;
        var code = await _numbers.NextLabCodeAsync();
        var lab = new Lab
        {
            Id = $"l{Guid.NewGuid():N}"[..10], Name = req.Name.Trim(), Phone = phone,
            City = req.City.Trim(), State = req.State.Trim(), Gstin = (req.Gstin ?? "").Trim().ToUpperInvariant(), StateCode = stateCode!,
            CreditLimit = req.CreditLimit, Source = "admin", ClientCode = code, IsActive = true
        };
        _db.Labs.Add(lab);
        _db.Users.Add(new AppUser
        {
            UserCode = code,
            PasswordHash = PasswordPolicy.Hash(SecureTokens.NewUrlToken(32)),
            Role = UserRoles.Lab,
            DisplayName = $"{lab.Name}, {lab.City}",
            Phone = phone,
            LabId = lab.Id,
            IsActive = true
        });
        try
        {
            await _db.SaveChangesAsync();
        }
        catch (DbUpdateException ex) when (IsUniqueViolation(ex))
        {
            return Conflict(new { message = $"Login code {code} already exists. Please try again." });
        }
        await Audit("CREATE_LAB", "Lab", lab.Id, $"Code={code}", after: Snap.Lab(lab));
        return Created($"/api/admin/labs/{lab.Id}", MapLab(lab, 0, 0));
    }

    /// <summary>
    /// Updates a lab (GSTIN validated, state code derived). Issued invoices keep their snapshot. Audited with old/new values.
    /// For b2b labs the Client Master owns name, city, state and GSTIN: when the Client Master integration is configured,
    /// only mobile and credit limit can be changed here (409 otherwise).
    /// </summary>
    [HttpPut("labs/{id}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> UpdateLab(string id, [FromBody] LabUpsertRequest req, [FromServices] IClientMasterClient clientMaster)
    {
        var l = await _db.Labs.FindAsync(id);
        if (l == null) return NotFound();
        var (stateCode, stateError) = BillingSupport.ResolveLabStateCode(req.Gstin, req.StateCode, req.State);
        if (stateError != null) return BadRequest(new { message = stateError });
        var gstin = (req.Gstin ?? "").Trim().ToUpperInvariant();
        if (l.Source == "b2b" && clientMaster.IsConfigured &&
            (l.Name != req.Name.Trim() || l.City != req.City.Trim() || l.State != req.State.Trim() || l.Gstin != gstin))
            return Conflict(new { message = "Name, city, state and GSTIN of a B2B client come from the Client Master. Change them there and run the sync." });

        var before = Snap.Lab(l);
        var phone = InputRules.NormalizeIndianMobile(req.Phone)!;
        l.Name = req.Name.Trim(); l.Phone = phone; l.City = req.City.Trim();
        l.State = req.State.Trim(); l.Gstin = gstin; l.StateCode = stateCode!; l.CreditLimit = req.CreditLimit;
        var users = await _db.Users.Where(u => u.LabId == id).ToListAsync();
        foreach (var u in users) { u.Phone = phone; u.DisplayName = $"{l.Name}, {l.City}"; }
        try
        {
            await _db.SaveChangesAsync();
        }
        catch (DbUpdateConcurrencyException)
        {
            return Conflict(new { message = "This lab was changed at the same time (for example by an order). Reload and try again." });
        }
        await Audit("UPDATE_LAB", "Lab", l.Id, before: before, after: Snap.Lab(l));
        return NoContent();
    }

    /// <summary>Activates/deactivates a lab. Deactivation revokes all sessions at once (refresh tokens and access tokens).</summary>
    [HttpPatch("labs/{id}/toggle")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> ToggleLab(string id)
    {
        var l = await _db.Labs.FindAsync(id);
        if (l == null) return NotFound();
        var before = Snap.Lab(l);
        l.IsActive = !l.IsActive;
        if (!l.IsActive) await RevokeSessionsAsync(u => u.LabId == id);
        await _db.SaveChangesAsync();
        await Audit("TOGGLE_LAB", "Lab", id, $"IsActive={l.IsActive}", before: before, after: Snap.Lab(l));
        return Ok(new { l.Id, l.IsActive });
    }

    private async Task RevokeSessionsAsync(System.Linq.Expressions.Expression<Func<AppUser, bool>> which)
    {
        var users = await _db.Users.Where(which).ToListAsync();
        var ids = users.Select(u => u.Id).ToList();
        foreach (var u in users) u.TokenVersion++;
        var tokens = await _db.RefreshTokens.Where(t => ids.Contains(t.UserId) && !t.IsRevoked).ToListAsync();
        foreach (var t in tokens) t.IsRevoked = true;
    }

    /// <summary>
    /// Creates a one-time password-setup invite for the lab's login (BA-02). The raw token is returned once; share the
    /// setup link with the lab securely. Earlier unused invites stop working.
    /// </summary>
    [HttpPost("labs/{id}/invite")]
    [ProducesResponseType(typeof(PasswordInviteResult), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<PasswordInviteResult>> InviteLabUser(string id)
    {
        var lab = await _db.Labs.AsNoTracking().FirstOrDefaultAsync(l => l.Id == id);
        if (lab == null) return NotFound();
        if (!lab.IsActive) return Conflict(new { message = "Activate the lab before sending an invite." });
        var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.LabId == id && u.Role == UserRoles.Lab);
        if (user == null) return NotFound(new { message = "This lab has no login account." });
        var invite = await _invites.CreateInviteAsync(user.Id, CurrentUserId);
        await Audit("CREATE_PASSWORD_INVITE", "AppUser", user.Id, $"Lab={id};UserCode={user.UserCode}");
        return Ok(invite);
    }

    /// <summary>
    /// Syncs B2B labs from the AVMLabs Client Master (BA-06). 503 when the integration is not configured,
    /// 502 when the Client Master cannot be read (nothing is changed). New users get one-time invites (returned once).
    /// </summary>
    [HttpPost("labs/sync-client-master")]
    [ProducesResponseType(typeof(ClientMasterSyncResult), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status502BadGateway)]
    [ProducesResponseType(StatusCodes.Status503ServiceUnavailable)]
    public async Task<ActionResult<ClientMasterSyncResult>> SyncClientMaster(CancellationToken ct)
    {
        try
        {
            return Ok(await _clientSync.SyncB2BClientsAsync(CurrentUserId, ct));
        }
        catch (ClientMasterNotConfiguredException)
        {
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Client Master integration is not configured yet." });
        }
        catch (ClientMasterUnavailableException ex)
        {
            return StatusCode(StatusCodes.Status502BadGateway, new { message = ex.Message + " Nothing was changed." });
        }
    }

    // ---------- Outlabs ----------
    /// <summary>Outlabs with live test count, tests awaiting review, payable (report-ready released samples minus settlements) and masked bank details.</summary>
    [HttpGet("outlabs")]
    [ProducesResponseType(typeof(List<OutlabDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<OutlabDto>>> Outlabs([FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var outs = await _db.Outlabs.AsNoTracking().OrderBy(o => o.Name).ThenBy(o => o.Id).ToPageAsync(page, pageSize, Response);
        var liveCounts = await _db.LabTests.Where(t => t.IsActive && t.LabPrice != null).GroupBy(t => t.OutlabId)
            .Select(g => new { g.Key, Cnt = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.Cnt);
        var reviewCounts = await _db.LabTests.Where(t => t.AwaitingReview && t.LabPrice != null).GroupBy(t => t.OutlabId)
            .Select(g => new { g.Key, Cnt = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.Cnt);
        var payables = await PayableByOutlabAsync();
        return Ok(outs.Select(o => MapOutlab(o, liveCounts.GetValueOrDefault(o.Id), payables.GetValueOrDefault(o.Id), reviewCounts.GetValueOrDefault(o.Id))).ToList());
    }

    /// <summary>Applies bank details from the request. Null account number = keep; "" = clear all bank details.</summary>
    private static string? ApplyBankDetails(Outlab o, OutlabUpsertRequest req)
    {
        if (req.BankAccountNumber == null)
        {
            if (req.BankAccountName != null) o.BankAccountName = string.IsNullOrWhiteSpace(req.BankAccountName) ? null : req.BankAccountName.Trim();
            if (req.BankIfsc != null) o.BankIfsc = string.IsNullOrWhiteSpace(req.BankIfsc) ? null : req.BankIfsc.Trim().ToUpperInvariant();
            return null;
        }
        if (req.BankAccountNumber.Length == 0)
        {
            o.BankAccountName = null; o.BankAccountNumber = null; o.BankAccountLast4 = null; o.BankIfsc = null;
            return null;
        }
        if (!InputRules.IsValidBankAccount(req.BankAccountNumber)) return "Bank account number must be 9-18 digits.";
        if (!InputRules.IsValidIfsc(req.BankIfsc)) return "IFSC is required with a bank account and must look like ABCD0123456.";
        if (string.IsNullOrWhiteSpace(req.BankAccountName)) return "Account holder name is required with a bank account.";
        var acc = req.BankAccountNumber.Trim();
        o.BankAccountName = req.BankAccountName.Trim();
        o.BankAccountNumber = acc;
        o.BankAccountLast4 = acc[^4..];
        o.BankIfsc = req.BankIfsc!.Trim().ToUpperInvariant();
        return null;
    }

    /// <summary>Creates an outlab and its login (201). The login code comes from a DB sequence (OUT-000123). Send an invite with POST outlabs/{id}/invite.</summary>
    [HttpPost("outlabs")]
    [ProducesResponseType(typeof(OutlabDto), StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<OutlabDto>> CreateOutlab([FromBody] OutlabUpsertRequest req)
    {
        var phone = InputRules.NormalizeIndianMobile(req.Phone)!;
        var o = new Outlab
        {
            Id = $"o{Guid.NewGuid():N}"[..10], Name = req.Name.Trim(), Phone = phone, City = req.City.Trim(), State = req.State.Trim(),
            Accreditation = req.Accreditation.Trim(), IsActive = true
        };
        var bankError = ApplyBankDetails(o, req);
        if (bankError != null) return BadRequest(new { message = bankError });
        _db.Outlabs.Add(o);
        var outCode = await _numbers.NextOutlabCodeAsync();
        _db.Users.Add(new AppUser
        {
            UserCode = outCode,
            PasswordHash = PasswordPolicy.Hash(SecureTokens.NewUrlToken(32)),
            Role = UserRoles.Outlab,
            DisplayName = $"{o.Name}, {o.City}",
            Phone = phone,
            OutlabId = o.Id,
            IsActive = true
        });
        try
        {
            await _db.SaveChangesAsync();
        }
        catch (DbUpdateException ex) when (IsUniqueViolation(ex))
        {
            return Conflict(new { message = $"Login code {outCode} already exists. Please try again." });
        }
        await Audit("CREATE_OUTLAB", "Outlab", o.Id, $"Code={outCode}", after: Snap.Outlab(o));
        return Created($"/api/admin/outlabs/{o.Id}", MapOutlab(o, 0, 0, 0));
    }

    /// <summary>Updates an outlab (bank details optional: null account = keep, "" = clear). Audited with old/new (account number masked).</summary>
    [HttpPut("outlabs/{id}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> UpdateOutlab(string id, [FromBody] OutlabUpsertRequest req)
    {
        var o = await _db.Outlabs.FindAsync(id);
        if (o == null) return NotFound();
        var before = Snap.Outlab(o);
        var phone = InputRules.NormalizeIndianMobile(req.Phone)!;
        o.Name = req.Name.Trim(); o.Phone = phone; o.City = req.City.Trim(); o.State = req.State.Trim(); o.Accreditation = req.Accreditation.Trim();
        var bankError = ApplyBankDetails(o, req);
        if (bankError != null) return BadRequest(new { message = bankError });
        var users = await _db.Users.Where(u => u.OutlabId == id).ToListAsync();
        foreach (var u in users) { u.Phone = phone; u.DisplayName = $"{o.Name}, {o.City}"; }
        await _db.SaveChangesAsync();
        await Audit("UPDATE_OUTLAB", "Outlab", id, before: before, after: Snap.Outlab(o));
        return NoContent();
    }

    /// <summary>Activates/deactivates an outlab. Deactivation revokes all its sessions; its tests disappear for labs.</summary>
    [HttpPatch("outlabs/{id}/toggle")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> ToggleOutlab(string id)
    {
        var o = await _db.Outlabs.FindAsync(id);
        if (o == null) return NotFound();
        var before = Snap.Outlab(o);
        o.IsActive = !o.IsActive;
        if (!o.IsActive) await RevokeSessionsAsync(u => u.OutlabId == id);
        await _db.SaveChangesAsync();
        await Audit("TOGGLE_OUTLAB", "Outlab", id, $"IsActive={o.IsActive}", before: before, after: Snap.Outlab(o));
        return Ok(new { o.Id, o.IsActive });
    }

    /// <summary>One-time password-setup invite for the outlab's login (BA-02). Raw token returned once.</summary>
    [HttpPost("outlabs/{id}/invite")]
    [ProducesResponseType(typeof(PasswordInviteResult), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<PasswordInviteResult>> InviteOutlabUser(string id)
    {
        var o = await _db.Outlabs.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
        if (o == null) return NotFound();
        if (!o.IsActive) return Conflict(new { message = "Activate the outlab before sending an invite." });
        var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.OutlabId == id && u.Role == UserRoles.Outlab);
        if (user == null) return NotFound(new { message = "This outlab has no login account." });
        var invite = await _invites.CreateInviteAsync(user.Id, CurrentUserId);
        await Audit("CREATE_PASSWORD_INVITE", "AppUser", user.Id, $"Outlab={id};UserCode={user.UserCode}");
        return Ok(invite);
    }

    /// <summary>Records money paid to an outlab (201); reduces "payable to outlabs" (BC-20).</summary>
    [HttpPost("outlabs/{id}/settlements")]
    [ProducesResponseType(typeof(OutlabSettlementDto), StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<OutlabSettlementDto>> RecordOutlabSettlement(string id, [FromBody] OutlabSettlementRequest req)
    {
        if (!await _db.Outlabs.AnyAsync(o => o.Id == id)) return NotFound();
        var paidOn = DateTime.SpecifyKind(req.PaidOnUtc!.Value, DateTimeKind.Utc);
        if (paidOn > DateTime.UtcNow.AddMinutes(5)) return BadRequest(new { message = "Payment date cannot be in the future." });
        var s = new OutlabSettlement
        {
            OutlabId = id, Amount = TaxAndCsvHelpers.R2(req.Amount), Reference = req.Reference.Trim(), PaidOnUtc = paidOn,
            RecordedByUserId = CurrentUserId
        };
        _db.OutlabSettlements.Add(s);
        await _db.SaveChangesAsync();
        await Audit("RECORD_OUTLAB_SETTLEMENT", "OutlabSettlement", s.Id, $"Outlab={id}",
            after: new { s.OutlabId, s.Amount, s.Reference, s.PaidOnUtc });
        return Created($"/api/admin/outlabs/{id}/settlements", new OutlabSettlementDto(s.Id, s.OutlabId, s.Amount, s.Reference, s.PaidOnUtc, s.RecordedByUserId, s.CreatedAtUtc));
    }

    /// <summary>Settlements recorded for an outlab, newest first.</summary>
    [HttpGet("outlabs/{id}/settlements")]
    [ProducesResponseType(typeof(List<OutlabSettlementDto>), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<List<OutlabSettlementDto>>> OutlabSettlements(string id)
    {
        if (!await _db.Outlabs.AnyAsync(o => o.Id == id)) return NotFound();
        return Ok(await _db.OutlabSettlements.Where(s => s.OutlabId == id).OrderByDescending(s => s.PaidOnUtc).Take(Paging.CompatibilityCap)
            .Select(s => new OutlabSettlementDto(s.Id, s.OutlabId, s.Amount, s.Reference, s.PaidOnUtc, s.RecordedByUserId, s.CreatedAtUtc))
            .ToListAsync());
    }

    // ---------- Outlab onboarding documents (BC-18) ----------
    private static OutlabDocumentDto MapDocument(OutlabDocument d) =>
        new(d.Id, d.OutlabId, d.Type, d.Title, d.FileName, d.ContentType, d.SizeBytes, d.ExpiresOnUtc,
            d.ExpiresOnUtc.HasValue && d.ExpiresOnUtc.Value < DateTime.UtcNow, d.UploadedAtUtc, d.UploadedByUserId);

    /// <summary>Onboarding documents of an outlab (agreement, NABL/CAP certificates) with expiry status.</summary>
    [HttpGet("outlabs/{id}/documents")]
    [ProducesResponseType(typeof(List<OutlabDocumentDto>), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<List<OutlabDocumentDto>>> OutlabDocuments(string id)
    {
        if (!await _db.Outlabs.AnyAsync(o => o.Id == id)) return NotFound();
        var docs = await _db.OutlabDocuments.AsNoTracking().Where(d => d.OutlabId == id).OrderByDescending(d => d.UploadedAtUtc).ToListAsync();
        return Ok(docs.Select(MapDocument).ToList());
    }

    /// <summary>
    /// Uploads an onboarding document (201): multipart file (PDF/JPG/PNG by signature, max 10 MB), type
    /// (Agreement | NablCertificate | CapCertificate | Other), optional title (max 200) and expiresOn (yyyy-MM-dd).
    /// Stored encrypted in private storage.
    /// </summary>
    [HttpPost("outlabs/{id}/documents")]
    [EnableRateLimiting(RateLimitPolicies.Uploads)]
    [ProducesResponseType(typeof(OutlabDocumentDto), StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(UploadLimits.MaxRequestBytes)]
    public async Task<ActionResult<OutlabDocumentDto>> UploadOutlabDocument(string id, IFormFile? file, [FromForm] string? type, [FromForm] string? title, [FromForm] DateTime? expiresOn)
    {
        if (!await _db.Outlabs.AnyAsync(o => o.Id == id)) return NotFound();
        var docType = OutlabDocumentTypes.All.FirstOrDefault(t => string.Equals(t, type?.Trim(), StringComparison.OrdinalIgnoreCase));
        if (docType == null) return BadRequest(new { message = $"Type must be one of: {string.Join(", ", OutlabDocumentTypes.All)}." });
        if (title != null && title.Trim().Length > 200) return BadRequest(new { message = "Title must be at most 200 characters." });
        if (file == null || file.Length == 0) return BadRequest(new { message = "Please upload a non-empty file." });
        if (file.Length > UploadLimits.MaxFileBytes) return BadRequest(new { message = UploadLimits.FileTooLarge });
        var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
        if (ext is not (".pdf" or ".jpg" or ".jpeg" or ".png")) return BadRequest(new { message = "Only PDF, JPG or PNG files are allowed." });
        await using var stream = file.OpenReadStream();
        if (!TaxAndCsvHelpers.HasValidMagicBytes(stream, ext, out var safeContentType))
            return BadRequest(new { message = "The file content does not match its type." });

        var key = await _storage.SavePrivateFileAsync("outlab-documents", file.FileName, stream);
        var doc = new OutlabDocument
        {
            OutlabId = id, Type = docType, Title = string.IsNullOrWhiteSpace(title) ? null : title.Trim(),
            ExpiresOnUtc = expiresOn.HasValue ? DateTime.SpecifyKind(expiresOn.Value.Date, DateTimeKind.Utc) : null,
            StorageKey = key, FileName = SafeFileName(file.FileName), ContentType = safeContentType, SizeBytes = file.Length,
            UploadedByUserId = CurrentUserId
        };
        _db.OutlabDocuments.Add(doc);
        await _db.SaveChangesAsync();
        await Audit("UPLOAD_OUTLAB_DOCUMENT", "Outlab", id, $"Document={doc.Id};Type={doc.Type}", new[] { doc.Id },
            after: new { doc.Id, doc.Type, doc.Title, doc.ExpiresOnUtc, doc.FileName, doc.SizeBytes });
        return Created($"/api/admin/outlabs/{id}/documents/{doc.Id}/file", MapDocument(doc));
    }

    /// <summary>Downloads an onboarding document (audited).</summary>
    [HttpGet("outlabs/{id}/documents/{docId}/file")]
    [EnableRateLimiting(RateLimitPolicies.Exports)]
    [ProducesResponseType(typeof(FileStreamResult), StatusCodes.Status200OK, "application/pdf", "image/jpeg", "image/png")]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> DownloadOutlabDocument(string id, string docId)
    {
        var doc = await _db.OutlabDocuments.AsNoTracking().FirstOrDefaultAsync(d => d.Id == docId && d.OutlabId == id);
        if (doc == null) return NotFound();
        var file = await _storage.OpenPrivateFileAsync(doc.StorageKey);
        if (file == null) return NotFound();
        await Audit("DOWNLOAD_OUTLAB_DOCUMENT", "Outlab", id, $"Document={doc.Id};Type={doc.Type}", new[] { doc.Id });
        Response.Headers["Cache-Control"] = "no-store";
        return File(file.Value.Content, doc.ContentType, doc.FileName);
    }

    /// <summary>Deletes an onboarding document (DB row first, then the file). Audited.</summary>
    [HttpDelete("outlabs/{id}/documents/{docId}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> DeleteOutlabDocument(string id, string docId)
    {
        var doc = await _db.OutlabDocuments.FirstOrDefaultAsync(d => d.Id == docId && d.OutlabId == id);
        if (doc == null) return NotFound();
        _db.OutlabDocuments.Remove(doc);
        await _db.SaveChangesAsync();
        await _storage.DeleteIfExistsAsync(doc.StorageKey);
        await Audit("DELETE_OUTLAB_DOCUMENT", "Outlab", id, $"Document={doc.Id};Type={doc.Type}", new[] { doc.Id },
            before: new { doc.Id, doc.Type, doc.Title, doc.ExpiresOnUtc, doc.FileName });
        return NoContent();
    }

    private static string SafeFileName(string name)
    {
        var n = Path.GetFileName(name ?? "file");
        var clean = new string(n.Where(c => char.IsLetterOrDigit(c) || c is '.' or '-' or '_' or ' ').ToArray()).Trim();
        if (clean.Length == 0) clean = "file";
        return clean.Length > 120 ? clean[^120..] : clean;
    }

    // ---------- Tests & Pricing ----------
    /// <summary>All tests with both prices and margin (Admin only). Filters q (name/department), outlabId, awaiting (price | review); paging.</summary>
    [HttpGet("tests")]
    [ProducesResponseType(typeof(List<TestAdminDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<TestAdminDto>>> Tests([FromQuery] string? q, [FromQuery] string? outlabId, [FromQuery] string? awaiting, [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var outlabs = await _db.Outlabs.AsNoTracking().ToDictionaryAsync(o => o.Id, o => $"{o.Name}, {o.City}");
        var query = _db.LabTests.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(outlabId)) query = query.Where(t => t.OutlabId == outlabId);
        if (string.Equals(awaiting, "price", StringComparison.OrdinalIgnoreCase)) query = query.Where(t => t.LabPrice == null);
        else if (string.Equals(awaiting, "review", StringComparison.OrdinalIgnoreCase)) query = query.Where(t => t.AwaitingReview && t.LabPrice != null);
        if (!string.IsNullOrWhiteSpace(q))
        {
            var pat = Paging.Contains(q);
            query = query.Where(t => EF.Functions.ILike(t.Name, pat) || EF.Functions.ILike(t.Department, pat));
        }
        var list = await query.OrderBy(t => t.Name).ThenBy(t => t.Id).ToPageAsync(page, pageSize, Response);
        return Ok(list.Select(t => MapTest(t, outlabs.GetValueOrDefault(t.OutlabId, ""))).ToList());
    }

    /// <summary>
    /// BC-28: lab price must be &gt; 0; below the outlab rate needs confirmBelowCost = true (409 otherwise).
    /// Returns null when the price is acceptable.
    /// </summary>
    private ObjectResult? LabPriceCheck(decimal? labPrice, decimal outlabRate, bool confirmBelowCost)
    {
        if (!labPrice.HasValue) return null;
        if (labPrice.Value <= 0) return BadRequest(new { message = "Lab price must be greater than 0." });
        if (labPrice.Value < outlabRate && !confirmBelowCost)
            return Conflict(new
            {
                message = $"Lab price {labPrice.Value:0.00} is below the outlab rate {outlabRate:0.00} (negative margin). Send confirmBelowCost = true to save it anyway.",
                requiresConfirmation = true,
                labPrice = labPrice.Value,
                outlabRate,
                margin = labPrice.Value - outlabRate
            });
        return null;
    }

    /// <summary>Creates a test (201). GST must be a service rate (0/5/18/40, default 18; SAC 99xxxx, default 999312). BC-28: lab price &gt; 0; below the outlab rate needs confirmBelowCost.</summary>
    [HttpPost("tests")]
    [ProducesResponseType(typeof(TestAdminDto), StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<TestAdminDto>> CreateTest([FromBody] TestAdminUpsertRequest req)
    {
        var ol = await _db.Outlabs.FindAsync(req.OutlabId);
        if (ol == null) return BadRequest(new { message = "Outlab not found." });
        if (req.GstRate.HasValue && !TaxAndCsvHelpers.IsAllowedServiceGstRate(req.GstRate.Value))
            return BadRequest(new { message = VMartConstants.ServiceGstRateMessage });
        var priceCheck = LabPriceCheck(req.LabPrice, req.OutlabRate, req.ConfirmBelowCost);
        if (priceCheck != null) return priceCheck;
        var t = new LabTest
        {
            Id = $"t{Guid.NewGuid():N}"[..10], OutlabId = req.OutlabId, Name = req.Name.Trim(),
            Department = req.Department.Trim(), SampleAndStorage = req.SampleAndStorage.Trim(),
            SacCode = string.IsNullOrWhiteSpace(req.SacCode) ? VMartConstants.TestDefaultSac : req.SacCode.Trim(),
            GstRate = req.GstRate ?? VMartConstants.TestDefaultGst,
            TatDays = req.TatDays, OutlabRate = req.OutlabRate, LabPrice = req.LabPrice,
            OutlabActive = true, AdminActive = true, AwaitingReview = false
        };
        t.RecomputeIsActive();
        _db.LabTests.Add(t);
        await _db.SaveChangesAsync();
        await Audit("CREATE_TEST", "LabTest", t.Id, $"BelowCost={t.LabPrice < t.OutlabRate};Confirmed={req.ConfirmBelowCost}", after: Snap.Test(t));
        return Created($"/api/admin/tests/{t.Id}", MapTest(t, $"{ol.Name}, {ol.City}"));
    }

    /// <summary>Updates a test. Same GST and lab-price rules as create (price rule checked only when price or rate changes). Audited with old/new.</summary>
    [HttpPut("tests/{id}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> UpdateTest(string id, [FromBody] TestAdminUpsertRequest req)
    {
        var t = await _db.LabTests.FindAsync(id);
        if (t == null) return NotFound();
        if (!await _db.Outlabs.AnyAsync(o => o.Id == req.OutlabId)) return BadRequest(new { message = "Outlab not found." });
        if (req.GstRate.HasValue && req.GstRate.Value != t.GstRate && !TaxAndCsvHelpers.IsAllowedServiceGstRate(req.GstRate.Value))
            return BadRequest(new { message = VMartConstants.ServiceGstRateMessage });
        // Check only when the price or the rate changes, so unrelated edits of an already-confirmed price are not blocked.
        if (req.LabPrice != t.LabPrice || req.OutlabRate != t.OutlabRate)
        {
            var priceCheck = LabPriceCheck(req.LabPrice, req.OutlabRate, req.ConfirmBelowCost);
            if (priceCheck != null) return priceCheck;
        }
        var before = Snap.Test(t);
        t.OutlabId = req.OutlabId; t.Name = req.Name.Trim(); t.Department = req.Department.Trim();
        t.SampleAndStorage = req.SampleAndStorage.Trim(); t.TatDays = req.TatDays;
        if (!string.IsNullOrWhiteSpace(req.SacCode)) t.SacCode = req.SacCode.Trim();
        if (req.GstRate.HasValue) t.GstRate = req.GstRate.Value;
        t.OutlabRate = req.OutlabRate; t.LabPrice = req.LabPrice; t.UpdatedAtUtc = DateTime.UtcNow;
        t.RecomputeIsActive();
        await _db.SaveChangesAsync();
        await Audit("UPDATE_TEST", "LabTest", t.Id, $"BelowCost={t.LabPrice < t.OutlabRate};Confirmed={req.ConfirmBelowCost}", before: before, after: Snap.Test(t));
        return NoContent();
    }

    /// <summary>
    /// CSV import of an outlab's tests (template: GET templates/tests.csv). Max 5,000 rows, 10 MB; per-row errors.
    /// A lab price of 0 or below the outlab rate is not applied (the test awaits Admin pricing).
    /// </summary>
    [HttpPost("tests/import")]
    [EnableRateLimiting(RateLimitPolicies.Uploads)]
    [ProducesResponseType(typeof(ImportResultDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(UploadLimits.MaxRequestBytes)]
    public async Task<ActionResult<ImportResultDto>> ImportTests([FromForm] string outlabId, IFormFile? file)
    {
        if (!await _db.Outlabs.AnyAsync(o => o.Id == outlabId)) return BadRequest(new { message = "Outlab not found." });
        var (rows, error) = await CsvImportSession.ReadAsync(file);
        if (rows == null) return BadRequest(new { message = error });
        var session = new CsvImportSession();
        var added = new List<LabTest>();
        var unpriced = 0;
        foreach (var (rowNo, rawRow) in rows)
        {
            var r = session.Clean(rowNo, rawRow, 5, new[] { 200, 100, 300, 5, 20, 20 });
            if (r == null) continue;
            if (string.IsNullOrWhiteSpace(r[0])) { session.Skip(rowNo, "Test name is required."); continue; }
            if (string.IsNullOrWhiteSpace(r[1]) || string.IsNullOrWhiteSpace(r[2])) { session.Skip(rowNo, "Department and sample/storage are required."); continue; }
            if (!int.TryParse(r[3], System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var days) || days is < 1 or > 180)
            { session.Skip(rowNo, "TAT days must be a whole number from 1 to 180."); continue; }
            if (!decimal.TryParse(r[4], System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var cost) || cost < 0 || cost > 10000000)
            { session.Skip(rowNo, "Outlab rate must be a number from 0 to 10,000,000."); continue; }
            decimal? labPrice = null;
            if (r.Count >= 6 && !string.IsNullOrWhiteSpace(r[5]))
            {
                // BC-28: a CSV lab price that is 0 or below the outlab rate is not applied.
                if (decimal.TryParse(r[5], System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var lp) && lp > 0 && lp >= cost && lp <= 10000000) labPrice = lp;
                else unpriced++;
            }
            var t = new LabTest
            {
                Id = $"t{Guid.NewGuid():N}"[..10], OutlabId = outlabId, Name = r[0], Department = r[1], SampleAndStorage = r[2],
                TatDays = days, OutlabRate = cost, LabPrice = labPrice, OutlabActive = true, AdminActive = true
            };
            t.RecomputeIsActive();
            _db.LabTests.Add(t);
            added.Add(t);
        }
        await _db.SaveChangesAsync();
        await Audit("IMPORT_TESTS", "Outlab", outlabId, $"Rows={rows.Count};Imported={added.Count};Skipped={session.Skipped};LabPriceNotApplied={unpriced}",
            added.Select(t => t.Id).ToList(), after: added.Select(Snap.Test).ToList());
        return Ok(session.Result(added.Count,
            unpriced > 0 ? $"{unpriced} lab price(s) were 0 or below the outlab rate and were not applied (tests await Admin pricing)." : null));
    }

    /// <summary>Sets the lab price (goes live for labs when both switches are on and no review is pending). BC-28 rules; audited with old/new.</summary>
    [HttpPatch("tests/{id}/price")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> SetLabPrice(string id, [FromBody] SetLabPriceRequest req)
    {
        var t = await _db.LabTests.FindAsync(id);
        if (t == null) return NotFound();
        var check = LabPriceCheck(req.LabPrice, t.OutlabRate, req.ConfirmBelowCost);
        if (check != null) return check;
        var before = Snap.Test(t);
        t.LabPrice = req.LabPrice; t.UpdatedAtUtc = DateTime.UtcNow;
        t.RecomputeIsActive();
        await _db.SaveChangesAsync();
        await Audit("SET_LAB_PRICE", "LabTest", t.Id, $"BelowCost={t.LabPrice < t.OutlabRate};Confirmed={req.ConfirmBelowCost}", before: before, after: Snap.Test(t));
        return Ok(new { t.Id, t.LabPrice, Margin = t.LabPrice - t.OutlabRate, t.IsActive });
    }

    /// <summary>
    /// Approves an outlab change of a priced test (BC-07) and makes it live again. Optional new lab price (same rules as
    /// PATCH price). 409 when nothing is waiting for review.
    /// </summary>
    [HttpPatch("tests/{id}/approve")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> ApproveTest(string id, [FromBody] ApproveTestRequest? req)
    {
        var t = await _db.LabTests.FindAsync(id);
        if (t == null) return NotFound();
        if (!t.AwaitingReview) return Conflict(new { message = "This test is not waiting for review." });
        if (req?.LabPrice != null)
        {
            var check = LabPriceCheck(req.LabPrice, t.OutlabRate, req.ConfirmBelowCost);
            if (check != null) return check;
        }
        else if (t.LabPrice.HasValue && t.LabPrice.Value < t.OutlabRate && req?.ConfirmBelowCost != true)
        {
            // The outlab raised its rate above the current lab price: Admin must confirm or set a new price.
            var check = LabPriceCheck(t.LabPrice, t.OutlabRate, false);
            if (check != null) return check;
        }
        var before = Snap.Test(t);
        if (req?.LabPrice != null) t.LabPrice = req.LabPrice;
        t.AwaitingReview = false;
        t.ReviewRequestedAtUtc = null;
        t.UpdatedAtUtc = DateTime.UtcNow;
        t.RecomputeIsActive();
        await _db.SaveChangesAsync();
        await Audit("APPROVE_TEST_CHANGE", "LabTest", t.Id, before: before, after: Snap.Test(t));
        return Ok(new { t.Id, t.LabPrice, Margin = t.LabPrice - t.OutlabRate, t.IsActive, t.AwaitingReview });
    }

    /// <summary>Admin on/off switch for a test (the outlab has its own switch; live = both on). Returns { id, isActive, adminActive }.</summary>
    [HttpPatch("tests/{id}/toggle")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> ToggleTest(string id)
    {
        var t = await _db.LabTests.FindAsync(id);
        if (t == null) return NotFound();
        var before = Snap.Test(t);
        t.AdminActive = !t.AdminActive;
        t.UpdatedAtUtc = DateTime.UtcNow;
        t.RecomputeIsActive();
        await _db.SaveChangesAsync();
        await Audit("TOGGLE_TEST", "LabTest", t.Id, $"AdminActive={t.AdminActive}", before: before, after: Snap.Test(t));
        return Ok(new { t.Id, t.IsActive, t.AdminActive });
    }

    // ---------- Orders ----------
    /// <summary>Material orders with payment mode/status, invoice number and amount due. Filters q (order ID, lab, material), status, labId; paging.</summary>
    [HttpGet("orders/materials")]
    [ProducesResponseType(typeof(List<MaterialOrderDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<MaterialOrderDto>>> MaterialOrders([FromQuery] string? q, [FromQuery] int? status, [FromQuery] string? labId, [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var labs = await _db.Labs.AsNoTracking().ToDictionaryAsync(l => l.Id, l => $"{l.Name}, {l.City}");
        var query = _db.MaterialOrders.AsNoTracking().Include(o => o.Items).AsQueryable();
        if (status.HasValue) query = query.Where(o => o.Status == status.Value);
        if (!string.IsNullOrWhiteSpace(labId)) query = query.Where(o => o.LabId == labId);
        if (!string.IsNullOrWhiteSpace(q))
        {
            var pat = Paging.Contains(q);
            var labIds = await _db.Labs.Where(l => EF.Functions.ILike(l.Name, pat) || EF.Functions.ILike(l.City, pat)).Select(l => l.Id).ToListAsync();
            query = query.Where(o => EF.Functions.ILike(o.Id, pat) || labIds.Contains(o.LabId) || o.Items.Any(i => EF.Functions.ILike(i.Name, pat)));
        }
        var list = await query.OrderByDescending(o => o.OrderedAtUtc).ThenBy(o => o.Id).ToPageAsync(page, pageSize, Response);
        var f = await BillingSupport.OrderFinanceContext.LoadAsync(_db, list.Select(o => o.Id));
        return Ok(list.Select(o => BillingSupport.MapMaterialOrder(o, labs.GetValueOrDefault(o.LabId, ""), f)).ToList());
    }

    /// <summary>Moves a material order one step forward. 409 for cancelled orders, unpaid pay-now orders (BC-01) and concurrent changes.</summary>
    [HttpPatch("orders/materials/{id}/advance")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> AdvanceMaterialOrder(string id)
    {
        await using var tx = await _db.Database.BeginTransactionAsync();
        await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM material_orders WHERE \"Id\" = {id} FOR UPDATE");
        var o = await _db.MaterialOrders.FindAsync(id);
        if (o == null) return NotFound();
        if (o.CancelledAtUtc.HasValue) return Conflict(new { message = "This order is cancelled." });
        if (o.PaymentMode == PaymentModes.Now && !o.Paid)
            return Conflict(new { message = "Payment pending: a pay-now order can be processed only after the online payment is confirmed." });
        if (o.Status >= 4) return Conflict(new { message = "Order is already delivered." });
        var before = new { o.Status };
        o.Status++;
        await _db.SaveChangesAsync();
        await Audit("ADVANCE_MATERIAL_ORDER", "MaterialOrder", o.Id, $"Status={o.Status}", before: before, after: new { o.Status });
        await tx.CommitAsync();
        return Ok(new { o.Id, o.Status, StatusLabel = TaxAndCsvHelpers.GetMaterialOrderStatusLabel(o.Status) });
    }

    /// <summary>
    /// Admin soft-cancel of a material order (BC-18). Body { reason } (required, max 300). Stock is restored, the invoice
    /// keeps its number and gets status Cancelled, and nothing is deleted. When the order was already paid, a GST credit
    /// note of type LabCredit reverses the invoice and the amount is added to the lab's credit balance.
    /// 409 when the order is Dispatched/Delivered, already cancelled, or an online payment is open for it. Audited with before/after.
    /// </summary>
    [HttpPost("orders/materials/{id}/cancel")]
    [ProducesResponseType(typeof(AdminCancelOrderResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<AdminCancelOrderResponse>> CancelMaterialOrder(string id, [FromBody] AdminCancelOrderRequest req)
    {
        var reason = (req.Reason ?? string.Empty).Trim();
        if (reason.Length == 0) return BadRequest(new { message = "A cancellation reason is required." });
        if (reason.Length > 300) return BadRequest(new { message = "Reason must be at most 300 characters." });
        if (InputRules.IsFormulaLike(reason)) return BadRequest(new { message = "Reason must not start with = + - @ or a control character." });

        await using var tx = await _db.Database.BeginTransactionAsync();
        await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM material_orders WHERE \"Id\" = {id} FOR UPDATE");
        var o = await _db.MaterialOrders.Include(x => x.Items).FirstOrDefaultAsync(x => x.Id == id);
        if (o == null) return NotFound();
        if (o.CancelledAtUtc.HasValue) return Conflict(new { message = "This order is already cancelled." });
        if (o.Status >= 3)
            return Conflict(new { message = $"The order is already {TaxAndCsvHelpers.GetMaterialOrderStatusLabel(o.Status)} and cannot be cancelled." });
        if (await OrderFinance.HasOpenGatewayPaymentAsync(_db, new[] { o.Id }, _payOptions.PendingWindow))
            return Conflict(new { message = "An online payment is in progress for this order. Wait for it to complete or expire." });

        var now = DateTime.UtcNow;
        var before = new { o.Status, o.Paid, o.PaymentMode, o.CancelledAtUtc, o.CancelReason, Stock = o.Items.Select(i => new { i.MaterialId, i.Quantity }).ToList() };
        var invoice = await _db.Invoices.Include(i => i.Lines).FirstOrDefaultAsync(i => i.OrderId == o.Id);
        var invoiceBefore = invoice == null ? null : new { invoice.Status, invoice.Paid };

        await OrderCancellation.CancelMaterialOrderAsync(_db, o, CancelReasons.ByAdmin, now);
        o.CancelNote = reason;

        CreditNote? cn = null;
        if (o.Paid && invoice != null)
        {
            // Lines not yet reversed by an earlier credit note.
            var credited = await _db.CreditNoteLines
                .Where(l => _db.CreditNotes.Any(c => c.Id == l.CreditNoteId && c.InvoiceId == invoice.Id))
                .Select(l => l.SourceRef).ToListAsync();
            var reversed = invoice.Lines.Where(l => !credited.Contains(l.SourceRef)).OrderBy(l => l.LineNo).ToList();
            if (reversed.Count > 0)
            {
                var (number, fy) = await _numbers.NextCreditNoteNumberAsync(now);
                cn = GstDocuments.BuildCreditNote(invoice, reversed, number, fy, $"Order {o.Id} cancelled by AVMLabs: {reason}",
                    CreditNoteApplications.LabCredit, CurrentUserId, UserRoles.Admin, now);
                _db.CreditNotes.Add(cn);
                await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM labs WHERE \"Id\" = {o.LabId} FOR UPDATE");
                var lab = await _db.Labs.FirstAsync(l => l.Id == o.LabId);
                lab.CreditBalance = TaxAndCsvHelpers.R2(lab.CreditBalance + cn.Total);
            }
        }
        await _db.SaveChangesAsync();
        await Audit("ADMIN_CANCEL_MATERIAL_ORDER", "MaterialOrder", o.Id, $"Reason={reason};CreditNote={cn?.CreditNoteNumber}",
            new[] { o.Id }.Concat(cn != null ? new[] { cn.Id } : Array.Empty<string>()).ToList(),
            before: new { order = before, invoice = invoiceBefore },
            after: new
            {
                order = new { o.Status, o.Paid, o.CancelledAtUtc, o.CancelReason, o.CancelNote, StockRestored = true },
                invoice = invoice == null ? null : new { invoice.Status, invoice.Paid },
                creditNote = cn == null ? null : new { cn.Id, cn.CreditNoteNumber, cn.Total, cn.AppliedAs }
            });
        await tx.CommitAsync();
        return Ok(new AdminCancelOrderResponse(o.Id, true, now, true, cn?.Id, cn?.CreditNoteNumber));
    }

    /// <summary>
    /// Records a manual (offline) payment for a material or test order (BC-22, FA-11). kind = "materials" | "tests".
    /// The amount must equal the amount due (invoice total minus credit notes). Blocked while an online payment is open.
    /// </summary>
    [HttpPatch("orders/{kind}/{id}/record-payment")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> RecordPayment(string kind, string id, [FromBody] RecordPaymentRequest req)
    {
        var k = kind.ToLowerInvariant() switch
        {
            "materials" or "material" or "m" => OrderKinds.Material,
            "tests" or "test" or "t" => OrderKinds.Test,
            _ => null
        };
        if (k == null) return NotFound();
        var paidOn = DateTime.SpecifyKind(req.PaidOnUtc!.Value, DateTimeKind.Utc);
        if (paidOn > DateTime.UtcNow.AddMinutes(5)) return BadRequest(new { message = "Payment date cannot be in the future." });

        await using var tx = await _db.Database.BeginTransactionAsync();
        MaterialOrder? mo = null;
        TestOrder? to = null;
        if (k == OrderKinds.Material)
        {
            await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM material_orders WHERE \"Id\" = {id} FOR UPDATE");
            mo = await _db.MaterialOrders.FindAsync(id);
        }
        else
        {
            await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM test_orders WHERE \"Id\" = {id} FOR UPDATE");
            to = await _db.TestOrders.FindAsync(id);
        }
        if (mo == null && to == null) return NotFound();
        var paid = mo?.Paid ?? to!.Paid;
        var cancelledAt = mo?.CancelledAtUtc ?? to!.CancelledAtUtc;
        var total = mo?.Total ?? to!.Total;
        var labId = mo?.LabId ?? to!.LabId;
        if (cancelledAt.HasValue) return Conflict(new { message = "This order is cancelled." });
        if (paid) return Conflict(new { message = "Order is already marked paid." });
        if (await OrderFinance.HasOpenGatewayPaymentAsync(_db, new[] { id }, _payOptions.PendingWindow))
            return Conflict(new { message = "An online payment is in progress for this order. Wait for it to complete or expire." });

        var credits = await OrderFinance.CreditNotesByOrderAsync(_db, new[] { id });
        var due = OrderFinance.AmountDueOf(false, null, total, credits.TryGetValue(id, out var c) ? c.ReducingDue : 0m);
        if (due <= 0) return Conflict(new { message = "Nothing is due on this order." });
        if (TaxAndCsvHelpers.R2(req.Amount) != due)
            return BadRequest(new { message = $"Amount must equal the amount due ({due:0.00})." });

        var method = req.Method.Trim();
        var now = DateTime.UtcNow;
        var before = new { Paid = false, PaymentMethod = mo?.PaymentMethod ?? to!.PaymentMethod, Mode = mo?.PaymentMode ?? to!.PaymentMode, AmountDue = due };
        var payment = new Payment
        {
            LabId = labId, Amount = due, Currency = "INR", Provider = PaymentProviders.Manual,
            GatewayOrderId = $"manual_{Guid.NewGuid():N}", Status = PaymentStatuses.Paid, Method = method,
            Reference = req.Reference.Trim(), PaidOnUtc = paidOn, RecordedByUserId = CurrentUserId,
            CreatedAtUtc = now, ConfirmedAtUtc = now
        };
        payment.Orders.Add(new PaymentOrder { PaymentId = payment.Id, OrderId = id, OrderKind = k, Amount = due });
        _db.Payments.Add(payment);
        if (mo != null) { mo.Paid = true; mo.PaymentMethod = method; }
        if (to != null) { to.Paid = true; to.PaymentMethod = method; }
        var invoice = await _db.Invoices.FirstOrDefaultAsync(i => i.OrderId == id);
        if (invoice != null) { invoice.Paid = true; invoice.PaymentMethod = method; }
        await _db.SaveChangesAsync();
        await Audit("RECORD_MANUAL_PAYMENT", k == OrderKinds.Material ? "MaterialOrder" : "TestOrder", id, $"Payment={payment.Id}", new[] { id, payment.Id },
            before: before, after: new { Paid = true, PaymentMethod = method, PaymentId = payment.Id, Amount = due, payment.Reference, PaidOn = paidOn });
        await tx.CommitAsync();
        return Ok(new { Id = id, Paid = true, PaymentMethod = method, PaymentId = payment.Id, Amount = due });
    }

    /// <summary>
    /// Test samples with both prices (Admin only), payment mode and payment status of the parent order. No patient
    /// details are returned. Filters q (sample, order, lab, outlab, test), status, labId, outlabId; paging. Audited with the sample IDs returned.
    /// </summary>
    [HttpGet("orders/tests")]
    [ProducesResponseType(typeof(List<TestSampleAdminDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<TestSampleAdminDto>>> TestOrders([FromQuery] string? q, [FromQuery] int? status, [FromQuery] string? labId, [FromQuery] string? outlabId, [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var labs = await _db.Labs.AsNoTracking().ToDictionaryAsync(l => l.Id, l => $"{l.Name}, {l.City}");
        var outs = await _db.Outlabs.AsNoTracking().ToDictionaryAsync(o => o.Id, o => $"{o.Name}, {o.City}");
        var query = from s in _db.TestSamples.AsNoTracking()
                    join o in _db.TestOrders.AsNoTracking() on s.OrderId equals o.Id
                    select new { s, o };
        if (status.HasValue) query = query.Where(x => x.s.Status == status.Value);
        if (!string.IsNullOrWhiteSpace(labId)) query = query.Where(x => x.o.LabId == labId);
        if (!string.IsNullOrWhiteSpace(outlabId)) query = query.Where(x => x.s.OutlabId == outlabId);
        if (!string.IsNullOrWhiteSpace(q))
        {
            var pat = Paging.Contains(q);
            var labIds = labs.Where(l => l.Value.Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)).Select(l => l.Key).ToList();
            var outIds = outs.Where(l => l.Value.Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)).Select(l => l.Key).ToList();
            query = query.Where(x => EF.Functions.ILike(x.s.SampleId, pat) || EF.Functions.ILike(x.o.Id, pat) || EF.Functions.ILike(x.s.TestName, pat)
                                     || labIds.Contains(x.o.LabId) || outIds.Contains(x.s.OutlabId));
        }
        var page0 = await query.OrderByDescending(x => x.o.OrderedAtUtc).ThenBy(x => x.s.SampleId).ToPageAsync(page, pageSize, Response);
        var rows = page0.Select(x => new TestSampleAdminDto(
            x.s.SampleId, x.o.Id, x.o.LabId, labs.GetValueOrDefault(x.o.LabId, ""), x.s.OutlabId, outs.GetValueOrDefault(x.s.OutlabId, ""),
            x.o.OrderedAtUtc, x.s.TestName, x.s.SampleAndStorage, x.s.SacCode, x.s.GstRate, x.s.LabPrice, x.s.OutlabRate,
            x.s.Status, TaxAndCsvHelpers.GetSampleStatusLabel(x.s.Status), x.o.Paid, x.s.RejectionReason, x.s.ResultSummary, x.s.ReportFileName,
            x.o.PaymentMode, OrderFinance.PaymentStatusOf(x.o.Paid, x.o.PaymentMode, x.o.CancelledAtUtc, x.o.CancelReason))).ToList();
        await Audit("VIEW_TEST_ORDERS", "TestSample", "*", $"Returned={rows.Count};Status={status};Lab={labId};Outlab={outlabId};Q={(q ?? "").Trim()}",
            rows.Select(r => r.SampleId).ToList());
        return Ok(rows);
    }

    /// <summary>GST invoice PDF from the issued snapshot. 409 when the seller GSTIN is not configured yet (Production).</summary>
    [HttpGet("invoices/{invoiceId}/pdf")]
    [EnableRateLimiting(RateLimitPolicies.Exports)]
    [ProducesResponseType(typeof(FileContentResult), StatusCodes.Status200OK, "application/pdf")]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> DownloadInvoicePdf(string invoiceId)
    {
        var inv = await _db.Invoices.FirstOrDefaultAsync(i => i.Id == invoiceId);
        if (inv == null) return NotFound();
        return await BillingSupport.InvoicePdfAsync(this, _db, _pdf, _audit, inv, CurrentUserId, UserRoles.Admin);
    }

    /// <summary>GST invoices, newest first. Filters: labId, status (Issued | Cancelled), orderKind (m | t); take (1-500) or page/pageSize.</summary>
    [HttpGet("invoices")]
    [ProducesResponseType(typeof(List<InvoiceDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<InvoiceDto>>> Invoices([FromQuery] string? labId, [FromQuery] string? status, [FromQuery] string? orderKind,
        [FromQuery] int? take, [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var query = _db.Invoices.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(labId)) query = query.Where(i => i.LabId == labId);
        if (!string.IsNullOrWhiteSpace(status)) query = query.Where(i => i.Status == status);
        if (!string.IsNullOrWhiteSpace(orderKind)) query = query.Where(i => i.OrderKind == orderKind);
        var ordered = query.OrderByDescending(i => i.IssuedAtUtc).ThenBy(i => i.Id);
        var list = page == null && pageSize == null
            ? await ordered.Take(Math.Clamp(take ?? 200, 1, 500)).ToListAsync()
            : await ordered.ToPageAsync(page, pageSize, Response);
        var credits = await OrderFinance.CreditNotesByOrderAsync(_db, list.Select(i => i.OrderId));
        return Ok(list.Select(i => BillingSupport.MapInvoice(i, credits.TryGetValue(i.OrderId, out var c) ? c : null)).ToList());
    }

    // ---------- Credit notes (BC-05) ----------
    /// <summary>Credit notes, newest first (optional labId filter; take max 500).</summary>
    [HttpGet("credit-notes")]
    [ProducesResponseType(typeof(List<CreditNoteDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<CreditNoteDto>>> CreditNotes([FromQuery] string? labId, [FromQuery] int take = 200)
    {
        var labs = await _db.Labs.AsNoTracking().ToDictionaryAsync(l => l.Id, l => l.Name);
        var query = _db.CreditNotes.AsNoTracking().Include(c => c.Lines).AsQueryable();
        if (!string.IsNullOrWhiteSpace(labId)) query = query.Where(c => c.LabId == labId);
        var list = await query.OrderByDescending(c => c.IssuedAtUtc).Take(Math.Clamp(take, 1, 500)).ToListAsync();
        return Ok(list.Select(c => BillingSupport.MapCreditNote(c, labs.GetValueOrDefault(c.LabId, ""))).ToList());
    }

    /// <summary>Credit note PDF from the issued snapshot. 409 when the seller GSTIN is not configured yet (Production).</summary>
    [HttpGet("credit-notes/{id}/pdf")]
    [EnableRateLimiting(RateLimitPolicies.Exports)]
    [ProducesResponseType(typeof(FileContentResult), StatusCodes.Status200OK, "application/pdf")]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> DownloadCreditNotePdf(string id)
    {
        var cn = await _db.CreditNotes.FirstOrDefaultAsync(c => c.Id == id);
        if (cn == null) return NotFound();
        return await BillingSupport.CreditNotePdfAsync(this, _db, _pdf, _audit, cn, CurrentUserId, UserRoles.Admin);
    }

    /// <summary>Short-lived single-use report link (Reports:LinkMinutes, default 5). Audited.</summary>
    [HttpGet("samples/{sampleId}/report-link")]
    [ProducesResponseType(typeof(ReportLinkResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<ReportLinkResponse>> GetReportLink(string sampleId)
    {
        var exists = await _db.TestSamples.AnyAsync(s => s.SampleId == sampleId && s.Status == VMartConstants.SampleStatusReportReady && s.ReportStorageKey != null);
        if (!exists) return NotFound(new { message = "Report not found or not ready." });
        var token = _tokens.CreateReportDownloadToken(sampleId, CurrentUserId, UserRoles.Admin, _reportLinks.Ttl);
        await Audit("CREATE_REPORT_LINK", "TestSample", sampleId, null, new[] { sampleId });
        return Ok(new ReportLinkResponse(sampleId, $"/api/reports/download?token={Uri.EscapeDataString(token)}", DateTime.UtcNow.Add(_reportLinks.Ttl)));
    }

    // ---------- Settings & Audit Logs ----------
    /// <summary>Seller settings including the derived 2-digit seller GST state code.</summary>
    [HttpGet("settings")]
    [ProducesResponseType(typeof(AppSettingsDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<AppSettingsDto>> GetSettings()
    {
        var dict = await _db.AppSettings.AsNoTracking().ToDictionaryAsync(s => s.Key, s => s.Value);
        return Ok(new AppSettingsDto(
            dict.GetValueOrDefault("SellerName", VMartConstants.DefaultSellerName),
            dict.GetValueOrDefault("SellerState", VMartConstants.DefaultSellerState),
            dict.GetValueOrDefault("SellerGstin", VMartConstants.DefaultSellerGstin),
            dict.GetValueOrDefault("SellerAddress", VMartConstants.DefaultSellerAddress),
            dict.GetValueOrDefault("LogoUrl", VMartConstants.DefaultLogoUrl),
            GstStates.Resolve(dict.GetValueOrDefault("SellerGstin"), dict.GetValueOrDefault("SellerStateCode"),
                dict.GetValueOrDefault("SellerState", VMartConstants.DefaultSellerState)) ?? ""
        ));
    }

    private async Task SetSettingAsync(string key, string value)
    {
        var s = await _db.AppSettings.FindAsync(key);
        if (s == null) _db.AppSettings.Add(new AppSetting { Key = key, Value = value });
        else { s.Value = value; s.UpdatedAtUtc = DateTime.UtcNow; }
    }

    /// <summary>
    /// Updates seller details used for NEW GST documents (issued invoices keep their snapshot). SellerGstin must be a
    /// valid GSTIN when given; SellerStateCode is derived from it (or from SellerState). LogoUrl: https:// or /api/settings/logo.
    /// </summary>
    [HttpPut("settings")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> UpdateSettings([FromBody] AppSettingsDto req)
    {
        var gstin = (req.SellerGstin ?? "").Trim().ToUpperInvariant();
        var (sellerCode, codeError) = BillingSupport.ResolveLabStateCode(gstin, req.SellerStateCode, req.SellerState);
        if (codeError != null) return BadRequest(new { message = codeError.Replace("GSTIN", "Seller GSTIN") });
        var before = await _db.AppSettings.AsNoTracking().Where(s => SettingKeys.Contains(s.Key)).ToDictionaryAsync(s => s.Key, s => s.Value);
        await SetSettingAsync("SellerName", req.SellerName.Trim());
        await SetSettingAsync("SellerState", req.SellerState.Trim());
        await SetSettingAsync("SellerGstin", gstin);
        await SetSettingAsync("SellerStateCode", sellerCode!);
        await SetSettingAsync("SellerAddress", (req.SellerAddress ?? "").Trim());
        await SetSettingAsync("LogoUrl", (req.LogoUrl ?? "").Trim());
        await _db.SaveChangesAsync();
        var after = await _db.AppSettings.AsNoTracking().Where(s => SettingKeys.Contains(s.Key)).ToDictionaryAsync(s => s.Key, s => s.Value);
        await Audit("UPDATE_SETTINGS", "AppSetting", "seller", before: before, after: after);
        return NoContent();
    }

    private static readonly string[] SettingKeys = { "SellerName", "SellerState", "SellerGstin", "SellerStateCode", "SellerAddress", "LogoUrl" };

    /// <summary>
    /// Uploads the logo (PNG/JPG by signature, max 1 MB). It is stored in private storage and served by GET /api/settings/logo;
    /// LogoUrl becomes "/api/settings/logo". Returns { logoUrl }.
    /// </summary>
    [HttpPost("settings/logo")]
    [EnableRateLimiting(RateLimitPolicies.Uploads)]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(UploadLimits.MaxRequestBytes)]
    public async Task<IActionResult> UploadLogo(IFormFile? file)
    {
        if (file == null || file.Length == 0) return BadRequest(new { message = "Please upload a PNG or JPG logo." });
        if (file.Length > UploadLimits.MaxLogoBytes) return BadRequest(new { message = "The logo must not exceed 1 MB." });
        var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
        if (ext is not (".png" or ".jpg" or ".jpeg")) return BadRequest(new { message = "Only PNG or JPG logos are allowed." });
        await using var upload = file.OpenReadStream();
        if (!TaxAndCsvHelpers.HasValidMagicBytes(upload, ext, out var contentType)) return BadRequest(new { message = "Invalid image file signature." });
        // BC-24: store a re-encoded copy without EXIF/metadata.
        var clean = await ReencodeImageAsync(upload, contentType);
        if (clean == null) return BadRequest(new { message = "The logo image could not be read." });
        using var stream = new MemoryStream(clean, writable: false);

        var before = await _db.AppSettings.AsNoTracking().Where(s => s.Key == "LogoUrl" || s.Key == SettingsController.LogoStorageKeySetting)
            .ToDictionaryAsync(s => s.Key, s => s.Value);
        var key = await _storage.SavePrivateFileAsync("branding", file.FileName, stream);
        await SetSettingAsync(SettingsController.LogoStorageKeySetting, key);
        await SetSettingAsync(SettingsController.LogoContentTypeSetting, contentType);
        await SetSettingAsync("LogoUrl", SettingsController.UploadedLogoUrl);
        await _db.SaveChangesAsync();
        if (before.TryGetValue(SettingsController.LogoStorageKeySetting, out var oldKey) && !string.IsNullOrWhiteSpace(oldKey) && oldKey != key)
            await _storage.DeleteIfExistsAsync(oldKey);
        await Audit("UPLOAD_LOGO", "AppSetting", "logo", $"Size={file.Length}", before: new { LogoUrl = before.GetValueOrDefault("LogoUrl") },
            after: new { LogoUrl = SettingsController.UploadedLogoUrl });
        return Ok(new { logoUrl = SettingsController.UploadedLogoUrl });
    }

    /// <summary>Removes the uploaded logo; the default logo is shown again.</summary>
    [HttpDelete("settings/logo")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> DeleteLogo()
    {
        var keyRow = await _db.AppSettings.FindAsync(SettingsController.LogoStorageKeySetting);
        var oldKey = keyRow?.Value;
        var urlRow = await _db.AppSettings.FindAsync("LogoUrl");
        var beforeUrl = urlRow?.Value;
        if (keyRow != null) _db.AppSettings.Remove(keyRow);
        var typeRow = await _db.AppSettings.FindAsync(SettingsController.LogoContentTypeSetting);
        if (typeRow != null) _db.AppSettings.Remove(typeRow);
        await SetSettingAsync("LogoUrl", VMartConstants.DefaultLogoUrl);
        await _db.SaveChangesAsync();
        if (!string.IsNullOrWhiteSpace(oldKey)) await _storage.DeleteIfExistsAsync(oldKey);
        await Audit("DELETE_LOGO", "AppSetting", "logo", before: new { LogoUrl = beforeUrl }, after: new { LogoUrl = VMartConstants.DefaultLogoUrl });
        return NoContent();
    }

    /// <summary>
    /// Audit log, newest first. Filters: action, entityType, entityId, userId, itemId (a record ID inside the item list, e.g. a sample ID),
    /// from/to (UTC); page/pageSize (max 200) or take (1-500, default 100).
    /// </summary>
    [HttpGet("audit-logs")]
    [ProducesResponseType(typeof(List<AuditLogDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<AuditLogDto>>> AuditLogs([FromQuery] string? action, [FromQuery] string? entityType, [FromQuery] string? entityId,
        [FromQuery] string? userId, [FromQuery] string? itemId, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
        [FromQuery] int? take, [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var query = _db.AuditLogs.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(action)) query = query.Where(a => a.Action == action.Trim().ToUpperInvariant());
        if (!string.IsNullOrWhiteSpace(entityType)) query = query.Where(a => a.EntityType == entityType.Trim());
        if (!string.IsNullOrWhiteSpace(entityId)) query = query.Where(a => a.EntityId == entityId.Trim());
        if (!string.IsNullOrWhiteSpace(userId)) query = query.Where(a => a.UserId == userId.Trim());
        if (!string.IsNullOrWhiteSpace(itemId))
        {
            var item = itemId.Trim();
            query = query.Where(a => a.EntityId == item || (a.ItemIds != null && a.ItemIds.Contains(item)));
        }
        if (from.HasValue) { var f = DateTime.SpecifyKind(from.Value, DateTimeKind.Utc); query = query.Where(a => a.CreatedAtUtc >= f); }
        if (to.HasValue) { var t = DateTime.SpecifyKind(to.Value, DateTimeKind.Utc); query = query.Where(a => a.CreatedAtUtc <= t); }
        var ordered = query.OrderByDescending(a => a.CreatedAtUtc).ThenBy(a => a.Id);
        var list = page == null && pageSize == null
            ? await ordered.Take(Math.Clamp(take ?? 100, 1, 500)).ToListAsync()
            : await ordered.ToPageAsync(page, pageSize, Response);
        return Ok(list.Select(a => new AuditLogDto(a.Id, a.UserId, a.UserRole, a.Action, a.EntityType, a.EntityId, a.Details, a.IpAddress, a.CreatedAtUtc,
            a.UserAgent, a.ItemIds, a.Changes)).ToList());
    }
}
