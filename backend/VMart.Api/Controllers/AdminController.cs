using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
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

    public AdminController(VMartDbContext db, IFileStorageService storage, IInvoicePdfService pdf, ITokenService tokens, IClientMasterSync clientSync, IAuditService audit)
    {
        _db = db;
        _storage = storage;
        _pdf = pdf;
        _tokens = tokens;
        _clientSync = clientSync;
        _audit = audit;
    }

    private string CurrentUserId => User.FindFirstValue(ClaimTypes.NameIdentifier) ?? string.Empty;

    [HttpGet("overview")]
    public async Task<ActionResult<AdminOverviewDto>> Overview()
    {
        var pendingMatOrders = await _db.MaterialOrders.CountAsync(o => o.Status == 0);
        var samplesInProgress = await _db.TestSamples.CountAsync(s => s.Status >= 0 && s.Status < 4);
        var dueMat = await _db.MaterialOrders.Where(o => !o.Paid).SumAsync(o => o.Total);
        var dueTest = await _db.TestOrders.Where(o => !o.Paid).SumAsync(o => o.Total);
        var payable = await _db.TestSamples.Where(s => s.Status == 4).SumAsync(s => s.OutlabRate);

        var outlabs = await _db.Outlabs.ToDictionaryAsync(o => o.Id, o => $"{o.Name}, {o.City}");
        var awaitingEntities = await _db.LabTests.Where(t => t.LabPrice == null).ToListAsync();
        var awaiting = awaitingEntities
            .Select(t => new TestAdminDto(t.Id, t.OutlabId, outlabs.GetValueOrDefault(t.OutlabId, ""), t.Name, t.Department, t.SampleAndStorage, t.SacCode, t.GstRate, t.TatDays, t.OutlabRate, t.LabPrice, null, t.IsActive))
            .ToList();

        var lowStock = await _db.Materials.Include(m => m.Photos)
            .Where(m => m.IsActive && m.Stock < 20)
            .Select(m => new MaterialDto(m.Id, m.CategoryId, m.Name, m.PackSize, m.HsnCode, m.GstRate, m.PriceExclGst, m.Stock, m.IsActive, m.Photos.OrderBy(p => p.SortOrder).Select(p => p.Id).ToList()))
            .ToListAsync();

        return Ok(new AdminOverviewDto(pendingMatOrders, samplesInProgress, TaxAndCsvHelpers.R2(dueMat + dueTest), TaxAndCsvHelpers.R2(payable), awaiting, lowStock));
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

    [HttpPost("materials")]
    public async Task<ActionResult<MaterialDto>> CreateMaterial([FromBody] MaterialUpsertRequest req)
    {
        if (!TaxAndCsvHelpers.IsAllowedMaterialGstSlab(req.GstRate))
            return BadRequest(new { message = "GST rate must be one of: 0, 5, 12, 18, 28." });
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

    [HttpPut("materials/{id}")]
    public async Task<IActionResult> UpdateMaterial(string id, [FromBody] MaterialUpsertRequest req)
    {
        if (!TaxAndCsvHelpers.IsAllowedMaterialGstSlab(req.GstRate))
            return BadRequest(new { message = "GST rate must be one of: 0, 5, 12, 18, 28." });
        var m = await _db.Materials.FindAsync(id);
        if (m == null) return NotFound();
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

    [HttpPost("materials/{id}/photos")]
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

    [HttpPost("materials/import")]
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
            if (string.IsNullOrWhiteSpace(name) || cat == null || !decimal.TryParse(gstRaw, out var g) || !TaxAndCsvHelpers.IsAllowedMaterialGstSlab(g) || !decimal.TryParse(priceRaw, out var p) || !int.TryParse(stockRaw, out var st) || p < 0 || st < 0)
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
    [HttpGet("labs")]
    public async Task<ActionResult<List<LabDto>>> Labs([FromQuery] string? q, [FromQuery] string? src)
    {
        var list = await _db.Labs.OrderBy(l => l.Name).ToListAsync();
        if (!string.IsNullOrWhiteSpace(src)) list = list.Where(l => l.Source == src).ToList();
        if (!string.IsNullOrWhiteSpace(q)) list = list.Where(l => (l.Name + " " + l.City + " " + l.ClientCode).Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();

        var matDues = await _db.MaterialOrders.Where(o => !o.Paid).GroupBy(o => o.LabId).Select(g => new { g.Key, Sum = g.Sum(x => x.Total) }).ToDictionaryAsync(x => x.Key, x => x.Sum);
        var testDues = await _db.TestOrders.Where(o => !o.Paid).GroupBy(o => o.LabId).Select(g => new { g.Key, Sum = g.Sum(x => x.Total) }).ToDictionaryAsync(x => x.Key, x => x.Sum);

        return Ok(list.Select(l => new LabDto(l.Id, l.Name, l.City, l.State, l.Source, l.ClientCode, l.Phone, l.Gstin, l.CreditLimit,
            TaxAndCsvHelpers.R2(matDues.GetValueOrDefault(l.Id) + testDues.GetValueOrDefault(l.Id)), l.IsActive)).ToList());
    }

    [HttpPost("labs")]
    public async Task<ActionResult<LabDto>> CreateLab([FromBody] LabUpsertRequest req)
    {
        var code = $"V-{Random.Shared.Next(1000, 9999)}";
        var lab = new Lab
        {
            Id = $"l{Guid.NewGuid():N}"[..10], Name = req.Name.Trim(), Phone = req.Phone.Trim(),
            City = req.City.Trim(), State = req.State.Trim(), Gstin = (req.Gstin ?? "").Trim(),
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
        await _db.SaveChangesAsync();
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "CREATE_LAB", "Lab", lab.Id, $"Code={code}", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(new LabDto(lab.Id, lab.Name, lab.City, lab.State, lab.Source, lab.ClientCode, lab.Phone, lab.Gstin, lab.CreditLimit, 0, lab.IsActive));
    }

    [HttpPut("labs/{id}")]
    public async Task<IActionResult> UpdateLab(string id, [FromBody] LabUpsertRequest req)
    {
        var l = await _db.Labs.FindAsync(id);
        if (l == null) return NotFound();
        l.Name = req.Name.Trim(); l.Phone = req.Phone.Trim(); l.City = req.City.Trim();
        l.State = req.State.Trim(); l.Gstin = (req.Gstin ?? "").Trim(); l.CreditLimit = req.CreditLimit;
        await _db.SaveChangesAsync();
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
    [HttpGet("outlabs")]
    public async Task<ActionResult<List<OutlabDto>>> Outlabs()
    {
        var outs = await _db.Outlabs.OrderBy(o => o.Name).ToListAsync();
        var liveCounts = await _db.LabTests.Where(t => t.IsActive && t.LabPrice != null).GroupBy(t => t.OutlabId).Select(g => new { g.Key, Cnt = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.Cnt);
        var payables = await _db.TestSamples.Where(s => s.Status == 4).GroupBy(s => s.OutlabId).Select(g => new { g.Key, Sum = g.Sum(x => x.OutlabRate) }).ToDictionaryAsync(x => x.Key, x => x.Sum);
        return Ok(outs.Select(o => new OutlabDto(o.Id, o.Name, o.City, o.State, o.Accreditation, o.Phone, liveCounts.GetValueOrDefault(o.Id), TaxAndCsvHelpers.R2(payables.GetValueOrDefault(o.Id)), o.IsActive)).ToList());
    }

    [HttpPost("outlabs")]
    public async Task<ActionResult<OutlabDto>> CreateOutlab([FromBody] OutlabUpsertRequest req)
    {
        var o = new Outlab { Id = $"o{Guid.NewGuid():N}"[..10], Name = req.Name.Trim(), Phone = req.Phone.Trim(), City = req.City.Trim(), State = req.State.Trim(), Accreditation = req.Accreditation.Trim(), IsActive = true };
        _db.Outlabs.Add(o);
        var outCode = $"OUT-{Random.Shared.Next(100, 9999)}";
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
        await _db.SaveChangesAsync();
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

    [HttpPost("tests")]
    public async Task<ActionResult<TestAdminDto>> CreateTest([FromBody] TestAdminUpsertRequest req)
    {
        var ol = await _db.Outlabs.FindAsync(req.OutlabId);
        if (ol == null) return BadRequest(new { message = "Outlab not found." });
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
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "CREATE_TEST", "LabTest", t.Id, $"Outlab={t.OutlabId};LabPrice={t.LabPrice}", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(new TestAdminDto(t.Id, t.OutlabId, $"{ol.Name}, {ol.City}", t.Name, t.Department, t.SampleAndStorage, t.SacCode, t.GstRate, t.TatDays, t.OutlabRate, t.LabPrice, t.LabPrice.HasValue ? t.LabPrice.Value - t.OutlabRate : null, t.IsActive));
    }

    [HttpPut("tests/{id}")]
    public async Task<IActionResult> UpdateTest(string id, [FromBody] TestAdminUpsertRequest req)
    {
        var t = await _db.LabTests.FindAsync(id);
        if (t == null) return NotFound();
        if (!await _db.Outlabs.AnyAsync(o => o.Id == req.OutlabId)) return BadRequest(new { message = "Outlab not found." });
        t.OutlabId = req.OutlabId; t.Name = req.Name.Trim(); t.Department = req.Department.Trim();
        t.SampleAndStorage = req.SampleAndStorage.Trim(); t.TatDays = req.TatDays;
        if (!string.IsNullOrWhiteSpace(req.SacCode)) t.SacCode = req.SacCode.Trim();
        if (req.GstRate.HasValue) t.GstRate = req.GstRate.Value;
        t.OutlabRate = req.OutlabRate; t.LabPrice = req.LabPrice; t.UpdatedAtUtc = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "UPDATE_TEST", "LabTest", t.Id, $"OutlabRate={t.OutlabRate};LabPrice={t.LabPrice}", HttpContext.Connection.RemoteIpAddress?.ToString());
        return NoContent();
    }

    [HttpPost("tests/import")]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(5_000_000)]
    public async Task<ActionResult<ImportResultDto>> ImportTests([FromForm] string outlabId, IFormFile? file)
    {
        if (file == null || file.Length == 0) return BadRequest(new { message = "CSV file is required." });
        if (!await _db.Outlabs.AnyAsync(o => o.Id == outlabId)) return BadRequest(new { message = "Outlab not found." });
        using var sr = new StreamReader(file.OpenReadStream());
        var rows = TaxAndCsvHelpers.ParseCsv(await sr.ReadToEndAsync()).Skip(1).Where(r => r.Any(c => !string.IsNullOrWhiteSpace(c))).ToList();
        int ok = 0, skip = 0;
        foreach (var rawRow in rows)
        {
            var r = rawRow.Select(c => c.Trim().TrimStart('\'')).ToList();
            if (r.Count < 5 || string.IsNullOrWhiteSpace(r[0]) || !int.TryParse(r[3], out var days) || days <= 0 || !decimal.TryParse(r[4], out var cost) || cost < 0)
            { skip++; continue; }
            decimal? labPrice = r.Count >= 6 && decimal.TryParse(r[5], out var lp) && lp >= 0 ? lp : null;
            _db.LabTests.Add(new LabTest
            {
                Id = $"t{Guid.NewGuid():N}"[..10], OutlabId = outlabId, Name = r[0], Department = r[1],
                SampleAndStorage = r[2], TatDays = days, OutlabRate = cost, LabPrice = labPrice, IsActive = true
            });
            ok++;
        }
        await _db.SaveChangesAsync();
        return Ok(new ImportResultDto(ok, skip, $"{ok} imported, {skip} skipped."));
    }

    [HttpPatch("tests/{id}/price")]
    public async Task<IActionResult> SetLabPrice(string id, [FromBody] SetLabPriceRequest req)
    {
        var t = await _db.LabTests.FindAsync(id);
        if (t == null) return NotFound();
        t.LabPrice = req.LabPrice; t.UpdatedAtUtc = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        return Ok(new { t.Id, t.LabPrice });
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
    [HttpGet("orders/materials")]
    public async Task<ActionResult<List<MaterialOrderDto>>> MaterialOrders([FromQuery] string? q, [FromQuery] int? status)
    {
        var labs = await _db.Labs.ToDictionaryAsync(l => l.Id, l => $"{l.Name}, {l.City}");
        var list = await _db.MaterialOrders.Include(o => o.Items).OrderByDescending(o => o.OrderedAtUtc).ToListAsync();
        if (status.HasValue) list = list.Where(o => o.Status == status.Value).ToList();
        if (!string.IsNullOrWhiteSpace(q))
            list = list.Where(o => (o.Id + " " + labs.GetValueOrDefault(o.LabId, "") + " " + string.Join(" ", o.Items.Select(i => i.Name))).Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();

        return Ok(list.Select(o => new MaterialOrderDto(
            o.Id, o.LabId, labs.GetValueOrDefault(o.LabId, ""), o.OrderedAtUtc, o.Status,
            TaxAndCsvHelpers.GetMaterialOrderStatusLabel(o.Status), o.Paid, o.PaymentMethod, o.PoNumber,
            new OrderTotalsDto(o.Subtotal, TaxAndCsvHelpers.R2(o.Cgst + o.Sgst + o.Igst), o.Cgst, o.Sgst, o.Igst, o.Total, o.Igst == 0),
            o.Items.Select(i => new MaterialOrderItemDto(i.MaterialId, i.Name, i.PackSize, i.HsnCode, i.Quantity, i.UnitPrice, i.GstRate, i.TaxAmount, i.LineTotal)).ToList()
        )).ToList());
    }

    [HttpPatch("orders/materials/{id}/advance")]
    public async Task<IActionResult> AdvanceMaterialOrder(string id)
    {
        var o = await _db.MaterialOrders.FindAsync(id);
        if (o == null) return NotFound();
        if (o.Status >= 4) return BadRequest(new { message = "Order is already delivered." });
        o.Status++;
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "ADVANCE_MATERIAL_ORDER", "MaterialOrder", o.Id, $"Status={o.Status}", HttpContext.Connection.RemoteIpAddress?.ToString());
        await _db.SaveChangesAsync();
        return Ok(new { o.Id, o.Status, StatusLabel = TaxAndCsvHelpers.GetMaterialOrderStatusLabel(o.Status) });
    }

    public record RecordMaterialPaymentRequest(string? Method);

    [HttpPatch("orders/materials/{id}/record-payment")]
    public async Task<IActionResult> RecordMaterialPayment(string id, [FromBody] RecordMaterialPaymentRequest req)
    {
        var o = await _db.MaterialOrders.FindAsync(id);
        if (o == null) return NotFound();
        if (o.Paid) return BadRequest(new { message = "Order is already marked paid." });

        var method = string.IsNullOrWhiteSpace(req?.Method) ? "Bank transfer" : req.Method.Trim();
        o.Paid = true;
        o.PaymentMethod = method;

        var invoice = await _db.Invoices.FirstOrDefaultAsync(i => i.OrderId == o.Id && i.OrderKind == "m");
        if (invoice != null)
        {
            invoice.Paid = true;
            invoice.PaymentMethod = method;
        }

        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "RECORD_MANUAL_PAYMENT", "MaterialOrder", o.Id, $"Method={method};Amount={o.Total}", HttpContext.Connection.RemoteIpAddress?.ToString());
        await _db.SaveChangesAsync();
        return Ok(new { o.Id, o.Paid, o.PaymentMethod });
    }

    [HttpGet("orders/tests")]
    public async Task<ActionResult<List<TestSampleAdminDto>>> TestOrders([FromQuery] string? q, [FromQuery] int? status)
    {
        var labs = await _db.Labs.ToDictionaryAsync(l => l.Id, l => $"{l.Name}, {l.City}");
        var outs = await _db.Outlabs.ToDictionaryAsync(o => o.Id, o => $"{o.Name}, {o.City}");
        var orders = await _db.TestOrders.Include(o => o.Samples).OrderByDescending(o => o.OrderedAtUtc).ToListAsync();

        var rows = orders.SelectMany(o => o.Samples.Select(s => new TestSampleAdminDto(
            s.SampleId, o.Id, o.LabId, labs.GetValueOrDefault(o.LabId, ""), s.OutlabId, outs.GetValueOrDefault(s.OutlabId, ""),
            o.OrderedAtUtc, s.TestName, s.SampleAndStorage, s.SacCode, s.GstRate, s.LabPrice, s.OutlabRate,
            s.Status, TaxAndCsvHelpers.GetSampleStatusLabel(s.Status), o.Paid, s.RejectionReason, s.ResultSummary, s.ReportFileName
        ))).ToList();

        if (status.HasValue) rows = rows.Where(r => r.Status == status.Value).ToList();
        if (!string.IsNullOrWhiteSpace(q))
            rows = rows.Where(r => (r.SampleId + " " + r.OrderId + " " + r.LabName + " " + r.OutlabName + " " + r.TestName).Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();

        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "VIEW_TEST_ORDERS", "TestOrder", "*", $"Returned {rows.Count} samples", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(rows);
    }

    [HttpGet("invoices/{invoiceId}/pdf")]
    public async Task<IActionResult> DownloadInvoicePdf(string invoiceId)
    {
        var inv = await _db.Invoices.FirstOrDefaultAsync(i => i.Id == invoiceId);
        if (inv == null) return NotFound();
        var lab = await _db.Labs.FindAsync(inv.LabId);
        if (lab == null) return NotFound();

        MaterialOrder? mo = null;
        TestOrder? to = null;
        if (inv.OrderKind == "m") mo = await _db.MaterialOrders.Include(x => x.Items).FirstOrDefaultAsync(x => x.Id == inv.OrderId);
        else to = await _db.TestOrders.Include(x => x.Samples).FirstOrDefaultAsync(x => x.Id == inv.OrderId);

        var dict = await _db.AppSettings.ToDictionaryAsync(s => s.Key, s => s.Value);
        var bytes = _pdf.GenerateInvoicePdf(
            inv, lab,
            dict.GetValueOrDefault("SellerName", VMartConstants.DefaultSellerName),
            dict.GetValueOrDefault("SellerAddress", VMartConstants.DefaultSellerAddress),
            dict.GetValueOrDefault("SellerGstin", VMartConstants.DefaultSellerGstin),
            mo, to);
        await _audit.LogAsync(CurrentUserId, UserRoles.Admin, "DOWNLOAD_INVOICE", "Invoice", inv.Id, null, HttpContext.Connection.RemoteIpAddress?.ToString());
        return File(bytes, "application/pdf", $"{inv.Id}.pdf");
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
    [HttpGet("settings")]
    public async Task<ActionResult<AppSettingsDto>> GetSettings()
    {
        var dict = await _db.AppSettings.ToDictionaryAsync(s => s.Key, s => s.Value);
        return Ok(new AppSettingsDto(
            dict.GetValueOrDefault("SellerName", VMartConstants.DefaultSellerName),
            dict.GetValueOrDefault("SellerState", VMartConstants.DefaultSellerState),
            dict.GetValueOrDefault("SellerGstin", VMartConstants.DefaultSellerGstin),
            dict.GetValueOrDefault("SellerAddress", VMartConstants.DefaultSellerAddress),
            dict.GetValueOrDefault("LogoUrl", VMartConstants.DefaultLogoUrl)
        ));
    }

    [HttpPut("settings")]
    public async Task<IActionResult> UpdateSettings([FromBody] AppSettingsDto req)
    {
        async Task Set(string k, string v)
        {
            var s = await _db.AppSettings.FindAsync(k);
            if (s == null) _db.AppSettings.Add(new AppSetting { Key = k, Value = v });
            else { s.Value = v; s.UpdatedAtUtc = DateTime.UtcNow; }
        }
        await Set("SellerName", req.SellerName);
        await Set("SellerState", req.SellerState);
        await Set("SellerGstin", req.SellerGstin);
        await Set("SellerAddress", req.SellerAddress);
        await Set("LogoUrl", req.LogoUrl);
        await _db.SaveChangesAsync();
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
