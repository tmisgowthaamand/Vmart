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
using VMart.Infrastructure.Data;
using VMart.Infrastructure.Services;

namespace VMart.Api.Controllers;

[ApiController]
[Route("api/admin")]
[Authorize(Roles = UserRoles.Admin)]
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

    public AdminController(VMartDbContext db, IFileStorageService storage, IInvoicePdfService pdf, ITokenService tokens, IClientMasterSync clientSync, IAuditService audit,
        DocumentNumberService numbers, PaymentGatewayOptions payOptions)
    {
        _db = db;
        _storage = storage;
        _pdf = pdf;
        _tokens = tokens;
        _clientSync = clientSync;
        _audit = audit;
        _numbers = numbers;
        _payOptions = payOptions;
    }

    private string CurrentUserId => User.FindFirstValue(ClaimTypes.NameIdentifier) ?? string.Empty;
    private string? Ip => HttpContext.Connection.RemoteIpAddress?.ToString();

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

    /// <summary>KPIs. Pending orders and samples in progress count only released orders (credit or paid). Due = unpaid credit orders; pay-now pending shown separately; outlab payable minus settlements.</summary>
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
        var awaitingEntities = await _db.LabTests.Where(t => t.LabPrice == null).ToListAsync();
        var awaiting = awaitingEntities
            .Select(t => new TestAdminDto(t.Id, t.OutlabId, outlabs.GetValueOrDefault(t.OutlabId, ""), t.Name, t.Department, t.SampleAndStorage, t.SacCode, t.GstRate, t.TatDays, t.OutlabRate, t.LabPrice, null, t.IsActive))
            .ToList();

        var lowStock = await _db.Materials.Include(m => m.Photos)
            .Where(m => m.IsActive && m.Stock < 20)
            .Select(m => new MaterialDto(m.Id, m.CategoryId, m.Name, m.PackSize, m.HsnCode, m.GstRate, m.PriceExclGst, m.Stock, m.IsActive, m.Photos.OrderBy(p => p.SortOrder).Select(p => p.Id).ToList()))
            .ToListAsync();

        return Ok(new AdminOverviewDto(pendingMatOrders, samplesInProgress, TaxAndCsvHelpers.R2(dueCredit), TaxAndCsvHelpers.R2(payable), awaiting, lowStock,
            TaxAndCsvHelpers.R2(payNow.Values.Sum()), payNowCount));
    }

    // ---------- Materials ----------
    [HttpGet("categories")]
    public async Task<ActionResult<List<CategoryDto>>> Categories() =>
        Ok(await _db.Categories.Select(c => new CategoryDto(c.Id, c.Name, c.Color)).ToListAsync());

    [HttpGet("materials")]
    public async Task<ActionResult<List<MaterialDto>>> Materials([FromQuery] string? q, [FromQuery] string? categoryId)
    {
        var query = _db.Materials.Include(m => m.Photos).AsQueryable();
        if (!string.IsNullOrWhiteSpace(categoryId)) query = query.Where(m => m.CategoryId == categoryId);
        var list = await query.OrderBy(m => m.Name).ToListAsync();
        if (!string.IsNullOrWhiteSpace(q))
            list = list.Where(m => (m.Name + " " + m.HsnCode).Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();

        return Ok(list.Select(m => new MaterialDto(m.Id, m.CategoryId, m.Name, m.PackSize, m.HsnCode, m.GstRate, m.PriceExclGst, m.Stock, m.IsActive, m.Photos.OrderBy(p => p.SortOrder).Select(p => p.Id).ToList())).ToList());
    }

    /// <summary>Creates a material. GST rate must be one of the slabs 0/5/18/40.</summary>
    [HttpPost("materials")]
    [ProducesResponseType(typeof(MaterialDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult<MaterialDto>> CreateMaterial([FromBody] MaterialUpsertRequest req)
    {
        if (!TaxAndCsvHelpers.IsAllowedGstSlab(req.GstRate))
            return BadRequest(new { message = VMartConstants.GstSlabMessage });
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
        return Ok(new MaterialDto(m.Id, m.CategoryId, m.Name, m.PackSize, m.HsnCode, m.GstRate, m.PriceExclGst, m.Stock, m.IsActive, new()));
    }

    /// <summary>Updates a material. A changed GST rate must be one of 0/5/18/40 (an existing legacy rate may be kept unchanged).</summary>
    [HttpPut("materials/{id}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> UpdateMaterial(string id, [FromBody] MaterialUpsertRequest req)
    {
        var m = await _db.Materials.FindAsync(id);
        if (m == null) return NotFound();
        // A legacy rate (e.g. 12/28) already stored on the material may be kept unchanged; any change must use a current slab.
        if (req.GstRate != m.GstRate && !TaxAndCsvHelpers.IsAllowedGstSlab(req.GstRate))
            return BadRequest(new { message = VMartConstants.GstSlabMessage });
        m.Name = req.Name.Trim();
        m.CategoryId = req.CategoryId;
        m.PackSize = req.PackSize.Trim();
        m.HsnCode = (req.HsnCode ?? "").Trim();
        m.PriceExclGst = req.PriceExclGst;
        m.GstRate = req.GstRate;
        m.Stock = req.Stock;
        m.UpdatedAtUtc = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        return NoContent();
    }

    [HttpPatch("materials/{id}/toggle")]
    public async Task<IActionResult> ToggleMaterial(string id)
    {
        var m = await _db.Materials.FindAsync(id);
        if (m == null) return NotFound();
        m.IsActive = !m.IsActive;
        await _db.SaveChangesAsync();
        return Ok(new { m.Id, m.IsActive });
    }

    /// <summary>Uploads a material photo (JPG/PNG, max 5 per material; uploads rate limit).</summary>
    [HttpPost("materials/{id}/photos")]
    [EnableRateLimiting(RateLimitPolicies.Uploads)]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(10_000_000)]
    public async Task<IActionResult> UploadMaterialPhoto(string id, IFormFile? file)
    {
        if (file == null || file.Length == 0) return BadRequest(new { message = "Please upload a non-empty image file." });
        var m = await _db.Materials.Include(x => x.Photos).FirstOrDefaultAsync(x => x.Id == id);
        if (m == null) return NotFound();
        if (m.Photos.Count >= 5) return BadRequest(new { message = "Maximum 5 photos per material." });
        var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
        if (ext is not (".jpg" or ".jpeg" or ".png")) return BadRequest(new { message = "Only JPG or PNG images are allowed." });

        await using var stream = file.OpenReadStream();
        if (!TaxAndCsvHelpers.HasValidMagicBytes(stream, ext, out var safeContentType))
            return BadRequest(new { message = "Invalid image file signature." });
        var key = await _storage.SavePrivateFileAsync("materials", file.FileName, stream);
        var nextSort = m.Photos.Any() ? m.Photos.Max(p => p.SortOrder) + 1 : 0;
        var photo = new MaterialPhoto { MaterialId = id, StorageKey = key, ContentType = safeContentType, SortOrder = nextSort };
        _db.MaterialPhotos.Add(photo);
        await _db.SaveChangesAsync();
        return Ok(new { photo.Id });
    }

    [HttpGet("materials/{id}/photos/{photoId}")]
    public async Task<IActionResult> GetMaterialPhoto(string id, string photoId)
    {
        var photo = await _db.MaterialPhotos.FirstOrDefaultAsync(p => p.Id == photoId && p.MaterialId == id);
        if (photo == null) return NotFound();
        var file = await _storage.OpenPrivateFileAsync(photo.StorageKey);
        if (file == null) return NotFound();
        return File(file.Value.Content, photo.ContentType);
    }

    [HttpDelete("materials/{id}/photos/{photoId}")]
    public async Task<IActionResult> DeleteMaterialPhoto(string id, string photoId)
    {
        var photo = await _db.MaterialPhotos.FirstOrDefaultAsync(p => p.Id == photoId && p.MaterialId == id);
        if (photo == null) return NotFound();
        await _storage.DeleteIfExistsAsync(photo.StorageKey);
        _db.MaterialPhotos.Remove(photo);
        await _db.SaveChangesAsync();
        return NoContent();
    }

    /// <summary>CSV import of materials (uploads rate limit). Rows with a GST rate outside 0/5/18/40 are skipped unless it equals the existing rate.</summary>
    [HttpPost("materials/import")]
    [EnableRateLimiting(RateLimitPolicies.Uploads)]
    [ProducesResponseType(typeof(ImportResultDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(5_000_000)]
    public async Task<ActionResult<ImportResultDto>> ImportMaterials(IFormFile? file)
    {
        if (file == null || file.Length == 0) return BadRequest(new { message = "CSV file is required." });
        using var sr = new StreamReader(file.OpenReadStream());
        var rows = TaxAndCsvHelpers.ParseCsv(await sr.ReadToEndAsync()).Skip(1).Where(r => r.Any(c => !string.IsNullOrWhiteSpace(c))).ToList();
        var cats = await _db.Categories.ToListAsync();
        var existingMats = await _db.Materials.ToDictionaryAsync(m => m.Id, StringComparer.OrdinalIgnoreCase);
        int ok = 0, skip = 0;
        foreach (var rawRow in rows)
        {
            var r = rawRow.Select(c => c.Trim().TrimStart('\'')).ToList();
            if (r.Count < 7) { skip++; continue; }

            // Support both 8-column template (with leading Material code) and legacy 7-column CSV
            var hasCodeCol = r.Count >= 8 && cats.Any(c => c.Name.Equals(r[2], StringComparison.OrdinalIgnoreCase));
            var offset = hasCodeCol ? 1 : 0;
            var code = hasCodeCol ? r[0].Trim() : string.Empty;
            var name = r[offset];
            var catName = r[offset + 1];
            var packSize = r[offset + 2];
            var hsnCode = r[offset + 3];
            var gstRaw = r[offset + 4];
            var priceRaw = r[offset + 5];
            var stockRaw = r[offset + 6];

            var cat = cats.FirstOrDefault(c => c.Name.Equals(catName, StringComparison.OrdinalIgnoreCase));
            if (string.IsNullOrWhiteSpace(name) || cat == null || !decimal.TryParse(gstRaw, out var g) || !decimal.TryParse(priceRaw, out var p) || !int.TryParse(stockRaw, out var st) || p < 0 || st < 0)
            { skip++; continue; }
            // GST slabs 0/5/18/40; an existing row may keep its current (legacy) rate unchanged.
            var existingRate = !string.IsNullOrWhiteSpace(code) && existingMats.TryGetValue(code, out var ex) ? ex.GstRate : (decimal?)null;
            if (!TaxAndCsvHelpers.IsAllowedGstSlab(g) && existingRate != g)
            { skip++; continue; }

            if (!string.IsNullOrWhiteSpace(code) && existingMats.TryGetValue(code, out var existing))
            {
                existing.Name = name;
                existing.CategoryId = cat.Id;
                existing.PackSize = packSize;
                existing.HsnCode = hsnCode;
                existing.GstRate = g;
                existing.PriceExclGst = p;
                existing.Stock = st;
                existing.UpdatedAtUtc = DateTime.UtcNow;
            }
            else
            {
                var id = !string.IsNullOrWhiteSpace(code) ? code : $"m{Guid.NewGuid():N}"[..10];
                var mat = new Material
                {
                    Id = id, Name = name, CategoryId = cat.Id,
                    PackSize = packSize, HsnCode = hsnCode, GstRate = g, PriceExclGst = p, Stock = st, IsActive = true
                };
                _db.Materials.Add(mat);
                existingMats[id] = mat;
            }
            ok++;
        }
        await _db.SaveChangesAsync();
        return Ok(new ImportResultDto(ok, skip, $"{ok} imported, {skip} skipped."));
    }

    // ---------- Labs ----------
    /// <summary>Labs with GST state code, credit due (credit orders), pay-now pending and credit balance.</summary>
    [HttpGet("labs")]
    [ProducesResponseType(typeof(List<LabDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<LabDto>>> Labs([FromQuery] string? q, [FromQuery] string? src)
    {
        var list = await _db.Labs.OrderBy(l => l.Name).ToListAsync();
        if (!string.IsNullOrWhiteSpace(src)) list = list.Where(l => l.Source == src).ToList();
        if (!string.IsNullOrWhiteSpace(q)) list = list.Where(l => (l.Name + " " + l.City + " " + l.ClientCode).Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();

        var creditDue = await OrderFinance.DueByLabAsync(_db, PaymentModes.Credit);
        var payNowDue = await OrderFinance.DueByLabAsync(_db, PaymentModes.Now);

        return Ok(list.Select(l => new LabDto(l.Id, l.Name, l.City, l.State, l.Source, l.ClientCode, l.Phone, l.Gstin, l.CreditLimit,
            creditDue.GetValueOrDefault(l.Id), l.IsActive, GstDocuments.BuyerStateCodeOf(l), l.CreditBalance, payNowDue.GetValueOrDefault(l.Id))).ToList());
    }

    private static bool IsUniqueViolation(DbUpdateException ex) =>
        ex.InnerException is Npgsql.PostgresException { SqlState: Npgsql.PostgresErrorCodes.UniqueViolation };

    /// <summary>Creates a lab and its login. The login code comes from a DB sequence (V-000123). GST state code is derived from the GSTIN, the given code, or the state name.</summary>
    [HttpPost("labs")]
    [ProducesResponseType(typeof(LabDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<LabDto>> CreateLab([FromBody] LabUpsertRequest req)
    {
        var (stateCode, stateError) = BillingSupport.ResolveLabStateCode(req.Gstin, req.StateCode, req.State);
        if (stateError != null) return BadRequest(new { message = stateError });
        var code = await _numbers.NextLabCodeAsync();
        var lab = new Lab
        {
            Id = $"l{Guid.NewGuid():N}"[..10], Name = req.Name.Trim(), Phone = req.Phone.Trim(),
            City = req.City.Trim(), State = req.State.Trim(), Gstin = (req.Gstin ?? "").Trim().ToUpperInvariant(), StateCode = stateCode!,
            CreditLimit = req.CreditLimit, Source = "admin", ClientCode = code, IsActive = true
        };
        _db.Labs.Add(lab);
        _db.Users.Add(new AppUser
        {
            UserCode = code,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(Guid.NewGuid().ToString("N")),
            Role = UserRoles.Lab,
            DisplayName = $"{lab.Name}, {lab.City}",
            Phone = lab.Phone,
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
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "CREATE_LAB", "Lab", lab.Id, $"Code={code};StateCode={lab.StateCode};CreditLimit={lab.CreditLimit}", Ip);
        return Ok(new LabDto(lab.Id, lab.Name, lab.City, lab.State, lab.Source, lab.ClientCode, lab.Phone, lab.Gstin, lab.CreditLimit, 0, lab.IsActive, lab.StateCode, 0, 0));
    }

    /// <summary>Updates a lab (GSTIN validated, state code derived). Issued invoices keep their snapshot. Audited with old/new values.</summary>
    [HttpPut("labs/{id}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> UpdateLab(string id, [FromBody] LabUpsertRequest req)
    {
        var l = await _db.Labs.FindAsync(id);
        if (l == null) return NotFound();
        var (stateCode, stateError) = BillingSupport.ResolveLabStateCode(req.Gstin, req.StateCode, req.State);
        if (stateError != null) return BadRequest(new { message = stateError });
        var before = $"State={l.State};StateCode={l.StateCode};Gstin={l.Gstin};CreditLimit={l.CreditLimit}";
        l.Name = req.Name.Trim(); l.Phone = req.Phone.Trim(); l.City = req.City.Trim();
        l.State = req.State.Trim(); l.Gstin = (req.Gstin ?? "").Trim().ToUpperInvariant(); l.StateCode = stateCode!; l.CreditLimit = req.CreditLimit;
        await _db.SaveChangesAsync();
        // Issued invoices keep their snapshot; only new documents use the new details.
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "UPDATE_LAB", "Lab", l.Id,
            $"Before: {before}; After: State={l.State};StateCode={l.StateCode};Gstin={l.Gstin};CreditLimit={l.CreditLimit}", Ip);
        return NoContent();
    }

    [HttpPatch("labs/{id}/toggle")]
    public async Task<IActionResult> ToggleLab(string id)
    {
        var l = await _db.Labs.FindAsync(id);
        if (l == null) return NotFound();
        l.IsActive = !l.IsActive;
        if (!l.IsActive)
        {
            var userIds = await _db.Users.Where(u => u.LabId == id).Select(u => u.Id).ToListAsync();
            var tokens = await _db.RefreshTokens.Where(t => userIds.Contains(t.UserId) && !t.IsRevoked).ToListAsync();
            foreach (var t in tokens) t.IsRevoked = true;
        }
        await _db.SaveChangesAsync();
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "TOGGLE_LAB", "Lab", id, $"IsActive={l.IsActive}", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(new { l.Id, l.IsActive });
    }

    [HttpPost("labs/sync-client-master")]
    public async Task<IActionResult> SyncClientMaster()
    {
        var count = await _clientSync.SyncB2BClientsAsync();
        return Ok(new { synced = count, message = "Client Master sync triggered." });
    }

    // ---------- Outlabs ----------
    /// <summary>Outlabs with live test count and amount payable (report-ready released samples minus settlements).</summary>
    [HttpGet("outlabs")]
    [ProducesResponseType(typeof(List<OutlabDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<OutlabDto>>> Outlabs()
    {
        var outs = await _db.Outlabs.OrderBy(o => o.Name).ToListAsync();
        var liveCounts = await _db.LabTests.Where(t => t.IsActive && t.LabPrice != null).GroupBy(t => t.OutlabId).Select(g => new { g.Key, Cnt = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.Cnt);
        var payables = await PayableByOutlabAsync();
        return Ok(outs.Select(o => new OutlabDto(o.Id, o.Name, o.City, o.State, o.Accreditation, o.Phone, liveCounts.GetValueOrDefault(o.Id), payables.GetValueOrDefault(o.Id), o.IsActive)).ToList());
    }

    /// <summary>Records money paid to an outlab; reduces "payable to outlabs" (BC-20).</summary>
    [HttpPost("outlabs/{id}/settlements")]
    [ProducesResponseType(typeof(OutlabSettlementDto), StatusCodes.Status200OK)]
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
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "RECORD_OUTLAB_SETTLEMENT", "OutlabSettlement", s.Id, $"Outlab={id};Amount={s.Amount};Ref={s.Reference}", Ip);
        return Ok(new OutlabSettlementDto(s.Id, s.OutlabId, s.Amount, s.Reference, s.PaidOnUtc, s.RecordedByUserId, s.CreatedAtUtc));
    }

    /// <summary>Settlements recorded for an outlab, newest first.</summary>
    [HttpGet("outlabs/{id}/settlements")]
    [ProducesResponseType(typeof(List<OutlabSettlementDto>), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<List<OutlabSettlementDto>>> OutlabSettlements(string id)
    {
        if (!await _db.Outlabs.AnyAsync(o => o.Id == id)) return NotFound();
        return Ok(await _db.OutlabSettlements.Where(s => s.OutlabId == id).OrderByDescending(s => s.PaidOnUtc)
            .Select(s => new OutlabSettlementDto(s.Id, s.OutlabId, s.Amount, s.Reference, s.PaidOnUtc, s.RecordedByUserId, s.CreatedAtUtc))
            .ToListAsync());
    }

    /// <summary>Creates an outlab and its login. The login code comes from a DB sequence (OUT-000123).</summary>
    [HttpPost("outlabs")]
    [ProducesResponseType(typeof(OutlabDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<OutlabDto>> CreateOutlab([FromBody] OutlabUpsertRequest req)
    {
        var o = new Outlab { Id = $"o{Guid.NewGuid():N}"[..10], Name = req.Name.Trim(), Phone = req.Phone.Trim(), City = req.City.Trim(), State = req.State.Trim(), Accreditation = req.Accreditation.Trim(), IsActive = true };
        _db.Outlabs.Add(o);
        var outCode = await _numbers.NextOutlabCodeAsync();
        _db.Users.Add(new AppUser
        {
            UserCode = outCode,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(Guid.NewGuid().ToString("N")),
            Role = UserRoles.Outlab,
            DisplayName = $"{o.Name}, {o.City}",
            Phone = o.Phone,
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
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "CREATE_OUTLAB", "Outlab", o.Id, $"Code={outCode}", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(new OutlabDto(o.Id, o.Name, o.City, o.State, o.Accreditation, o.Phone, 0, 0, o.IsActive));
    }

    [HttpPut("outlabs/{id}")]
    public async Task<IActionResult> UpdateOutlab(string id, [FromBody] OutlabUpsertRequest req)
    {
        var o = await _db.Outlabs.FindAsync(id);
        if (o == null) return NotFound();
        o.Name = req.Name.Trim(); o.Phone = req.Phone.Trim(); o.City = req.City.Trim(); o.State = req.State.Trim(); o.Accreditation = req.Accreditation.Trim();
        await _db.SaveChangesAsync();
        return NoContent();
    }

    [HttpPatch("outlabs/{id}/toggle")]
    public async Task<IActionResult> ToggleOutlab(string id)
    {
        var o = await _db.Outlabs.FindAsync(id);
        if (o == null) return NotFound();
        o.IsActive = !o.IsActive;
        if (!o.IsActive)
        {
            var userIds = await _db.Users.Where(u => u.OutlabId == id).Select(u => u.Id).ToListAsync();
            var tokens = await _db.RefreshTokens.Where(t => userIds.Contains(t.UserId) && !t.IsRevoked).ToListAsync();
            foreach (var t in tokens) t.IsRevoked = true;
        }
        await _db.SaveChangesAsync();
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "TOGGLE_OUTLAB", "Outlab", id, $"IsActive={o.IsActive}", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(new { o.Id, o.IsActive });
    }

    // ---------- Tests & Pricing ----------
    [HttpGet("tests")]
    public async Task<ActionResult<List<TestAdminDto>>> Tests([FromQuery] string? q, [FromQuery] string? outlabId)
    {
        var outlabs = await _db.Outlabs.ToDictionaryAsync(o => o.Id, o => $"{o.Name}, {o.City}");
        var list = await _db.LabTests.OrderBy(t => t.Name).ToListAsync();
        if (!string.IsNullOrWhiteSpace(outlabId)) list = list.Where(t => t.OutlabId == outlabId).ToList();
        if (!string.IsNullOrWhiteSpace(q)) list = list.Where(t => (t.Name + " " + t.Department).Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();

        return Ok(list.Select(t => new TestAdminDto(t.Id, t.OutlabId, outlabs.GetValueOrDefault(t.OutlabId, ""), t.Name, t.Department, t.SampleAndStorage, t.SacCode, t.GstRate, t.TatDays, t.OutlabRate, t.LabPrice, t.LabPrice.HasValue ? t.LabPrice.Value - t.OutlabRate : null, t.IsActive)).ToList());
    }

    /// <summary>Creates a test. GST must be a service rate (0/5/18/40, default 18; SAC default 999312). BC-28: lab price &gt; 0; below the outlab rate needs confirmBelowCost (409 otherwise).</summary>
    [HttpPost("tests")]
    [ProducesResponseType(typeof(TestAdminDto), StatusCodes.Status200OK)]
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
            TatDays = req.TatDays, OutlabRate = req.OutlabRate, LabPrice = req.LabPrice, IsActive = true
        };
        _db.LabTests.Add(t);
        await _db.SaveChangesAsync();
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "CREATE_TEST", "LabTest", t.Id,
            $"Outlab={t.OutlabId};OutlabRate={t.OutlabRate:0.00};LabPrice={t.LabPrice?.ToString("0.00") ?? "null"};GstRate={t.GstRate};BelowCost={t.LabPrice < t.OutlabRate};Confirmed={req.ConfirmBelowCost}", Ip);
        return Ok(new TestAdminDto(t.Id, t.OutlabId, $"{ol.Name}, {ol.City}", t.Name, t.Department, t.SampleAndStorage, t.SacCode, t.GstRate, t.TatDays, t.OutlabRate, t.LabPrice, t.LabPrice.HasValue ? t.LabPrice.Value - t.OutlabRate : null, t.IsActive));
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
        var before = $"OutlabRate={t.OutlabRate:0.00};LabPrice={t.LabPrice?.ToString("0.00") ?? "null"};GstRate={t.GstRate};SacCode={t.SacCode}";
        t.OutlabId = req.OutlabId; t.Name = req.Name.Trim(); t.Department = req.Department.Trim();
        t.SampleAndStorage = req.SampleAndStorage.Trim(); t.TatDays = req.TatDays;
        if (!string.IsNullOrWhiteSpace(req.SacCode)) t.SacCode = req.SacCode.Trim();
        if (req.GstRate.HasValue) t.GstRate = req.GstRate.Value;
        t.OutlabRate = req.OutlabRate; t.LabPrice = req.LabPrice; t.UpdatedAtUtc = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "UPDATE_TEST", "LabTest", t.Id,
            $"Before: {before}; After: OutlabRate={t.OutlabRate:0.00};LabPrice={t.LabPrice?.ToString("0.00") ?? "null"};GstRate={t.GstRate};SacCode={t.SacCode}; BelowCost={t.LabPrice < t.OutlabRate};Confirmed={req.ConfirmBelowCost}", Ip);
        return NoContent();
    }

    /// <summary>CSV import of an outlab's tests (uploads rate limit). A lab price of 0 or below the outlab rate is not applied.</summary>
    [HttpPost("tests/import")]
    [EnableRateLimiting(RateLimitPolicies.Uploads)]
    [ProducesResponseType(typeof(ImportResultDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(5_000_000)]
    public async Task<ActionResult<ImportResultDto>> ImportTests([FromForm] string outlabId, IFormFile? file)
    {
        if (file == null || file.Length == 0) return BadRequest(new { message = "CSV file is required." });
        if (!await _db.Outlabs.AnyAsync(o => o.Id == outlabId)) return BadRequest(new { message = "Outlab not found." });
        using var sr = new StreamReader(file.OpenReadStream());
        var rows = TaxAndCsvHelpers.ParseCsv(await sr.ReadToEndAsync()).Skip(1).Where(r => r.Any(c => !string.IsNullOrWhiteSpace(c))).ToList();
        int ok = 0, skip = 0, unpriced = 0;
        foreach (var rawRow in rows)
        {
            var r = rawRow.Select(c => c.Trim().TrimStart('\'')).ToList();
            if (r.Count < 5 || string.IsNullOrWhiteSpace(r[0]) || !int.TryParse(r[3], out var days) || days <= 0 || !decimal.TryParse(r[4], out var cost) || cost < 0)
            { skip++; continue; }
            // BC-28: a CSV lab price that is 0 or below the outlab rate is not applied; the test stays "awaiting price"
            // so Admin sets it explicitly (with confirmation when below cost).
            decimal? labPrice = r.Count >= 6 && decimal.TryParse(r[5], out var lp) && lp > 0 && lp >= cost ? lp : null;
            if (labPrice == null && r.Count >= 6 && !string.IsNullOrWhiteSpace(r[5])) unpriced++;
            _db.LabTests.Add(new LabTest
            {
                Id = $"t{Guid.NewGuid():N}"[..10], OutlabId = outlabId, Name = r[0], Department = r[1],
                SampleAndStorage = r[2], TatDays = days, OutlabRate = cost, LabPrice = labPrice, IsActive = true
            });
            ok++;
        }
        await _db.SaveChangesAsync();
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "IMPORT_TESTS", "Outlab", outlabId, $"Imported={ok};Skipped={skip};LabPriceNotApplied={unpriced}", Ip);
        var msg = $"{ok} imported, {skip} skipped." +
                  (unpriced > 0 ? $" {unpriced} lab price(s) were 0 or below the outlab rate and were not applied (tests await Admin pricing)." : "");
        return Ok(new ImportResultDto(ok, skip, msg));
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

    /// <summary>Sets the lab price (goes live for labs). BC-28: &gt; 0, confirmation below the outlab rate, audited with old/new.</summary>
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
        var old = t.LabPrice;
        t.LabPrice = req.LabPrice; t.UpdatedAtUtc = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "SET_LAB_PRICE", "LabTest", t.Id,
            $"Before: LabPrice={old?.ToString("0.00") ?? "null"}; After: LabPrice={t.LabPrice:0.00}; OutlabRate={t.OutlabRate:0.00}; BelowCost={t.LabPrice < t.OutlabRate}; Confirmed={req.ConfirmBelowCost}", Ip);
        return Ok(new { t.Id, t.LabPrice, Margin = t.LabPrice - t.OutlabRate });
    }

    [HttpPatch("tests/{id}/toggle")]
    public async Task<IActionResult> ToggleTest(string id)
    {
        var t = await _db.LabTests.FindAsync(id);
        if (t == null) return NotFound();
        t.IsActive = !t.IsActive;
        await _db.SaveChangesAsync();
        return Ok(new { t.Id, t.IsActive });
    }

    // ---------- Orders ----------
    /// <summary>All material orders with payment mode/status, invoice number and amount due.</summary>
    [HttpGet("orders/materials")]
    [ProducesResponseType(typeof(List<MaterialOrderDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<MaterialOrderDto>>> MaterialOrders([FromQuery] string? q, [FromQuery] int? status)
    {
        var labs = await _db.Labs.ToDictionaryAsync(l => l.Id, l => $"{l.Name}, {l.City}");
        var query = _db.MaterialOrders.Include(o => o.Items).AsQueryable();
        if (status.HasValue) query = query.Where(o => o.Status == status.Value);
        var list = await query.OrderByDescending(o => o.OrderedAtUtc).ToListAsync();
        if (!string.IsNullOrWhiteSpace(q))
            list = list.Where(o => (o.Id + " " + labs.GetValueOrDefault(o.LabId, "") + " " + string.Join(" ", o.Items.Select(i => i.Name))).Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();

        var f = await BillingSupport.OrderFinanceContext.LoadAsync(_db, list.Select(o => o.Id));
        return Ok(list.Select(o => BillingSupport.MapMaterialOrder(o, labs.GetValueOrDefault(o.LabId, ""), f)).ToList());
    }

    /// <summary>Moves a material order one step forward. 409 for cancelled orders and unpaid pay-now orders (BC-01).</summary>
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
        if (o.Status >= 4) return BadRequest(new { message = "Order is already delivered." });
        o.Status++;
        await _db.SaveChangesAsync();
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "ADVANCE_MATERIAL_ORDER", "MaterialOrder", o.Id, $"Status={o.Status}", Ip);
        await tx.CommitAsync();
        return Ok(new { o.Id, o.Status, StatusLabel = TaxAndCsvHelpers.GetMaterialOrderStatusLabel(o.Status) });
    }

    /// <summary>
    /// Records a manual (offline) payment for a material or test order (BC-22, FA-11). kind = "materials" | "tests".
    /// The amount must equal the amount due (invoice total minus credit notes). Blocked while an online payment is open.
    /// The old route PATCH /api/admin/orders/materials/{id}/record-payment is the same action (kind = materials).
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
        var before = $"Paid=false;PaymentMethod={(mo?.PaymentMethod ?? to!.PaymentMethod) ?? "null"};Mode={mo?.PaymentMode ?? to!.PaymentMode};AmountDue={due:0.00}";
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
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "RECORD_MANUAL_PAYMENT", k == OrderKinds.Material ? "MaterialOrder" : "TestOrder", id,
            $"Before: {before}; After: Paid=true;PaymentMethod={method};Payment={payment.Id};Amount={due:0.00};Ref={payment.Reference};PaidOn={paidOn:yyyy-MM-dd}", Ip);
        await tx.CommitAsync();
        return Ok(new { Id = id, Paid = true, PaymentMethod = method, PaymentId = payment.Id, Amount = due });
    }

    /// <summary>All test samples with both prices (Admin only), payment mode and payment status of the parent order.</summary>
    [HttpGet("orders/tests")]
    [ProducesResponseType(typeof(List<TestSampleAdminDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<TestSampleAdminDto>>> TestOrders([FromQuery] string? q, [FromQuery] int? status)
    {
        var labs = await _db.Labs.ToDictionaryAsync(l => l.Id, l => $"{l.Name}, {l.City}");
        var outs = await _db.Outlabs.ToDictionaryAsync(o => o.Id, o => $"{o.Name}, {o.City}");
        var orders = await _db.TestOrders.Include(o => o.Samples).OrderByDescending(o => o.OrderedAtUtc).ToListAsync();

        var rows = orders.SelectMany(o => o.Samples.Select(s => new TestSampleAdminDto(
            s.SampleId, o.Id, o.LabId, labs.GetValueOrDefault(o.LabId, ""), s.OutlabId, outs.GetValueOrDefault(s.OutlabId, ""),
            o.OrderedAtUtc, s.TestName, s.SampleAndStorage, s.SacCode, s.GstRate, s.LabPrice, s.OutlabRate,
            s.Status, TaxAndCsvHelpers.GetSampleStatusLabel(s.Status), o.Paid, s.RejectionReason, s.ResultSummary, s.ReportFileName,
            o.PaymentMode, OrderFinance.PaymentStatusOf(o.Paid, o.PaymentMode, o.CancelledAtUtc, o.CancelReason)
        ))).ToList();

        if (status.HasValue) rows = rows.Where(r => r.Status == status.Value).ToList();
        if (!string.IsNullOrWhiteSpace(q))
            rows = rows.Where(r => (r.SampleId + " " + r.OrderId + " " + r.LabName + " " + r.OutlabName + " " + r.TestName).Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();

        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "VIEW_TEST_ORDERS", "TestOrder", "*", $"Returned {rows.Count} samples", Ip);
        return Ok(rows);
    }

    /// <summary>GST invoice PDF from the issued snapshot. 409 when the seller GSTIN is not configured yet.</summary>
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

    /// <summary>All GST invoices, newest first. Filters: labId, status (Issued | Cancelled), orderKind (m | t).</summary>
    [HttpGet("invoices")]
    [ProducesResponseType(typeof(List<InvoiceDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<InvoiceDto>>> Invoices([FromQuery] string? labId, [FromQuery] string? status, [FromQuery] string? orderKind, [FromQuery] int take = 200)
    {
        var query = _db.Invoices.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(labId)) query = query.Where(i => i.LabId == labId);
        if (!string.IsNullOrWhiteSpace(status)) query = query.Where(i => i.Status == status);
        if (!string.IsNullOrWhiteSpace(orderKind)) query = query.Where(i => i.OrderKind == orderKind);
        var list = await query.OrderByDescending(i => i.IssuedAtUtc).Take(Math.Clamp(take, 1, 500)).ToListAsync();
        var credits = await OrderFinance.CreditNotesByOrderAsync(_db, list.Select(i => i.OrderId));
        return Ok(list.Select(i => BillingSupport.MapInvoice(i, credits.TryGetValue(i.OrderId, out var c) ? c : null)).ToList());
    }

    // ---------- Credit notes (BC-05) ----------
    /// <summary>All credit notes, newest first (optional labId filter, take max 500).</summary>
    [HttpGet("credit-notes")]
    [ProducesResponseType(typeof(List<CreditNoteDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<CreditNoteDto>>> CreditNotes([FromQuery] string? labId, [FromQuery] int take = 200)
    {
        var labs = await _db.Labs.ToDictionaryAsync(l => l.Id, l => l.Name);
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

    [HttpGet("samples/{sampleId}/report-link")]
    public async Task<ActionResult<ReportLinkResponse>> GetReportLink(string sampleId)
    {
        var exists = await _db.TestSamples.AnyAsync(s => s.SampleId == sampleId && s.Status == 4);
        if (!exists) return NotFound(new { message = "Report not found or not ready." });
        var ttl = TimeSpan.FromMinutes(15);
        var token = _tokens.CreateReportDownloadToken(sampleId, CurrentUserId, UserRoles.Admin, ttl);
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "CREATE_REPORT_LINK", "TestSample", sampleId, null, HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(new ReportLinkResponse(sampleId, $"/api/reports/download?token={Uri.EscapeDataString(token)}", DateTime.UtcNow.Add(ttl)));
    }

    // ---------- Settings & Audit Logs ----------
    /// <summary>Seller settings including the derived 2-digit seller GST state code.</summary>
    [HttpGet("settings")]
    [ProducesResponseType(typeof(AppSettingsDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<AppSettingsDto>> GetSettings()
    {
        var dict = await _db.AppSettings.ToDictionaryAsync(s => s.Key, s => s.Value);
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

    /// <summary>
    /// Updates seller details used for NEW GST documents (issued invoices keep their snapshot).
    /// SellerGstin must be a valid GSTIN when given; SellerStateCode is derived from it (or from SellerState).
    /// </summary>
    [HttpPut("settings")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> UpdateSettings([FromBody] AppSettingsDto req)
    {
        var gstin = (req.SellerGstin ?? "").Trim().ToUpperInvariant();
        var (sellerCode, codeError) = BillingSupport.ResolveLabStateCode(gstin, req.SellerStateCode, req.SellerState);
        if (codeError != null) return BadRequest(new { message = codeError.Replace("GSTIN", "Seller GSTIN") });
        var before = await _db.AppSettings.AsNoTracking().ToDictionaryAsync(s => s.Key, s => s.Value);
        async Task Set(string k, string v)
        {
            var s = await _db.AppSettings.FindAsync(k);
            if (s == null) _db.AppSettings.Add(new AppSetting { Key = k, Value = v });
            else { s.Value = v; s.UpdatedAtUtc = DateTime.UtcNow; }
        }
        await Set("SellerName", req.SellerName);
        await Set("SellerState", req.SellerState);
        await Set("SellerGstin", gstin);
        await Set("SellerStateCode", sellerCode!);
        await Set("SellerAddress", req.SellerAddress);
        await Set("LogoUrl", req.LogoUrl);
        await _db.SaveChangesAsync();
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "UPDATE_SETTINGS", "AppSetting", "seller",
            $"Before: Gstin={before.GetValueOrDefault("SellerGstin")};State={before.GetValueOrDefault("SellerState")};Code={before.GetValueOrDefault("SellerStateCode")}; After: Gstin={gstin};State={req.SellerState};Code={sellerCode}", Ip);
        return NoContent();
    }

    [HttpGet("audit-logs")]
    public async Task<ActionResult<List<AuditLogDto>>> AuditLogs([FromQuery] int take = 100)
    {
        var limit = Math.Clamp(take, 1, 500);
        return Ok(await _db.AuditLogs.OrderByDescending(a => a.CreatedAtUtc).Take(limit)
            .Select(a => new AuditLogDto(a.Id, a.UserId, a.UserRole, a.Action, a.EntityType, a.EntityId, a.Details, a.IpAddress, a.CreatedAtUtc))
            .ToListAsync());
    }
}
