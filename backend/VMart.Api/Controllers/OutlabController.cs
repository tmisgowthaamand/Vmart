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

/// <summary>
/// Outlab partner endpoints.
/// SECURITY: Strictly scoped to authenticated outlab_id at the TestSample level.
/// NEVER exposes LabPrice or sibling samples from other Outlabs.
/// </summary>
[ApiController]
[Route("api/outlab")]
[Authorize(Roles = UserRoles.Outlab)]
public class OutlabController : ControllerBase
{
    private readonly VMartDbContext _db;
    private readonly IFileStorageService _storage;
    private readonly ITokenService _tokens;
    private readonly IAuditService _audit;

    public OutlabController(VMartDbContext db, IFileStorageService storage, ITokenService tokens, IAuditService audit)
    {
        _db = db;
        _storage = storage;
        _tokens = tokens;
        _audit = audit;
    }

    private string CurrentUserId => User.FindFirstValue(ClaimTypes.NameIdentifier) ?? string.Empty;
    private string CurrentOutlabId => User.FindFirstValue("outlab_id") ?? string.Empty;

    [HttpGet("profile")]
    public async Task<ActionResult<OutlabPublicDto>> Profile()
    {
        var ol = await _db.Outlabs.FindAsync(CurrentOutlabId);
        if (ol == null || !ol.IsActive) return Forbid();
        return Ok(new OutlabPublicDto(ol.Id, ol.Name, ol.City, ol.State, ol.Accreditation, ol.IsActive));
    }

    [HttpGet("samples")]
    public async Task<ActionResult<List<TestSampleForOutlabDto>>> Samples([FromQuery] string? q, [FromQuery] int? status, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
    {
        var rows = await QueryMySamplesAsync(q, status, from, to);
        await _audit.LogAsync(CurrentUserId, UserRoles.Outlab, "VIEW_PATIENT_SAMPLES", "TestSample", CurrentOutlabId, $"Count={rows.Count}", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(rows);
    }

    [HttpGet("samples/export")]
    public async Task<IActionResult> ExportSamplesCsv([FromQuery] string? q, [FromQuery] int? status, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
    {
        var rows = await QueryMySamplesAsync(q, status, from, to);
        var csvRows = new List<IEnumerable<object?>>
        {
            new[] { "Sample ID", "Order", "Order date", "Patient name", "Age", "Sex", "Mobile", "Sample reference", "Referring doctor", "Test", "Sample and storage", "Sent by", "Status" }
        };
        foreach (var r in rows)
        {
            csvRows.Add(new object?[]
            {
                r.SampleId, r.OrderId, r.OrderedAtUtc.ToString("yyyy-MM-dd"),
                r.PatientName, r.PatientAge, r.PatientSex, r.PatientPhone,
                r.SampleReference, r.ReferringDoctor, r.TestName, r.SampleAndStorage,
                r.SentByLab, r.StatusLabel
            });
        }

        await _audit.LogAsync(CurrentUserId, UserRoles.Outlab, "EXPORT_ORDERS_CSV", "TestSample", CurrentOutlabId, $"Exported {rows.Count} rows with patient details", HttpContext.Connection.RemoteIpAddress?.ToString());
        var bytes = TaxAndCsvHelpers.BuildCsvBytes(csvRows);
        return File(bytes, "text/csv; charset=utf-8", $"vmart-order-list-{DateTime.UtcNow:yyyy-MM-dd}.csv");
    }

    [HttpPatch("samples/{sampleId}/status")]
    public async Task<IActionResult> UpdateSampleStatus(string sampleId, [FromBody] UpdateSampleStatusRequest req)
    {
        await using var tx = await _db.Database.BeginTransactionAsync();
        var sample = await _db.TestSamples.FirstOrDefaultAsync(s => s.SampleId == sampleId && s.OutlabId == CurrentOutlabId);
        if (sample == null) return NotFound();
        if (sample.Status == 4) return BadRequest(new { message = "Report is already uploaded for this sample." });
        if (sample.Status < 0) return BadRequest(new { message = "Rejected samples cannot be updated." });

        if (req.Status < 0)
        {
            if (string.IsNullOrWhiteSpace(req.RejectionReason))
                return BadRequest(new { message = "Rejection reason is required." });
            await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM test_orders WHERE \"Id\" = {sample.OrderId} FOR UPDATE");
            var parentOrder = await _db.TestOrders.FindAsync(sample.OrderId);
            if (parentOrder != null && parentOrder.Paid)
                return BadRequest(new { message = "Order is already paid. Contact Admin/Accounts to issue a credit note before rejecting." });
            var pendingCsvs = await _db.Payments.Where(p => p.Status == "Created" && p.LabId == (parentOrder != null ? parentOrder.LabId : "")).Select(p => p.OrderIdsCsv).ToListAsync();
            var hasPendingPayment = pendingCsvs.Any(csv => csv.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Contains(sample.OrderId, StringComparer.Ordinal));
            if (hasPendingPayment)
                return BadRequest(new { message = "A payment is currently pending for this order. Try again after payment completes or expires." });
            sample.Status = -1;
            sample.RejectionReason = req.RejectionReason.Trim();
            await RecalculateOrderAndInvoiceAsync(sample.OrderId);
        }
        else
        {
            if (req.Status < sample.Status)
                return BadRequest(new { message = "Sample status cannot move backwards." });
            sample.Status = req.Status;
        }
        sample.UpdatedAtUtc = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        await tx.CommitAsync();

        await _audit.LogAsync(CurrentUserId, UserRoles.Outlab, "UPDATE_SAMPLE_STATUS", "TestSample", sampleId, $"Status={sample.Status}", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(new { sample.SampleId, sample.Status, StatusLabel = TaxAndCsvHelpers.GetSampleStatusLabel(sample.Status) });
    }

    [HttpPost("samples/{sampleId}/report")]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(10_000_000)]
    public async Task<IActionResult> UploadReport(string sampleId, [FromForm] string? resultSummary, IFormFile? file)
    {
        var sample = await _db.TestSamples.FirstOrDefaultAsync(s => s.SampleId == sampleId && s.OutlabId == CurrentOutlabId);
        if (sample == null) return NotFound();
        if (sample.Status < 0) return BadRequest(new { message = "Cannot upload a report for a rejected sample." });

        if ((file == null || file.Length == 0) && string.IsNullOrWhiteSpace(resultSummary) && string.IsNullOrWhiteSpace(sample.ResultSummary))
            return BadRequest(new { message = "Provide a result summary or a report file." });

        if (file != null && file.Length > 0)
        {
            var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
            if (ext is not (".pdf" or ".jpg" or ".jpeg" or ".png"))
                return BadRequest(new { message = "Only PDF, JPG, or PNG files are allowed." });
            if (file.Length > 10_000_000)
                return BadRequest(new { message = "File size must not exceed 10 MB." });

            await using var stream = file.OpenReadStream();
            if (!TaxAndCsvHelpers.HasValidMagicBytes(stream, ext, out var safeContentType))
                return BadRequest(new { message = "File content does not match PDF, JPG, or PNG signature." });

            await _storage.DeleteIfExistsAsync(sample.ReportStorageKey);
            sample.ReportStorageKey = await _storage.SavePrivateFileAsync("reports", file.FileName, stream);
            sample.ReportFileName = Path.GetFileName(file.FileName);
            sample.ReportContentType = safeContentType;
        }

        if (resultSummary != null)
            sample.ResultSummary = resultSummary.Trim();
        sample.Status = 4;
        sample.UpdatedAtUtc = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        await _audit.LogAsync(CurrentUserId, UserRoles.Outlab, "UPLOAD_REPORT", "TestSample", sampleId, sample.ReportFileName ?? "Summary only", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(new { sample.SampleId, sample.Status, sample.ReportFileName });
    }

    [HttpGet("samples/{sampleId}/report-link")]
    public async Task<ActionResult<ReportLinkResponse>> GetReportLink(string sampleId)
    {
        var sample = await _db.TestSamples.FirstOrDefaultAsync(s => s.SampleId == sampleId && s.OutlabId == CurrentOutlabId && s.Status == 4);
        if (sample == null) return NotFound();
        var ttl = TimeSpan.FromMinutes(15);
        var token = _tokens.CreateReportDownloadToken(sampleId, CurrentUserId, UserRoles.Outlab, ttl);
        await _audit.LogAsync(CurrentUserId, UserRoles.Outlab, "CREATE_REPORT_LINK", "TestSample", sampleId, null, HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(new ReportLinkResponse(sampleId, $"/api/reports/download?token={Uri.EscapeDataString(token)}", DateTime.UtcNow.Add(ttl)));
    }

    // ---------- My Tests / Services (NEVER exposes LabPrice) ----------
    [HttpGet("my-tests")]
    public async Task<ActionResult<List<TestForOutlabDto>>> MyTests([FromQuery] string? q)
    {
        var list = await _db.LabTests.Where(t => t.OutlabId == CurrentOutlabId).OrderBy(t => t.Name).ToListAsync();
        if (!string.IsNullOrWhiteSpace(q))
            list = list.Where(t => (t.Name + " " + t.Department).Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();

        return Ok(list.Select(t => new TestForOutlabDto(
            t.Id, t.Name, t.Department, t.SampleAndStorage, t.SacCode, t.GstRate, t.TatDays,
            t.OutlabRate, t.LabPrice.HasValue, t.IsActive
        )).ToList());
    }

    [HttpPost("my-tests")]
    public async Task<ActionResult<TestForOutlabDto>> AddMyTest([FromBody] TestOutlabUpsertRequest req)
    {
        // LabPrice stays NULL until Admin approves and sets the Lab price.
        var t = new LabTest
        {
            Id = $"t{Guid.NewGuid():N}"[..10], OutlabId = CurrentOutlabId, Name = req.Name.Trim(),
            Department = req.Department.Trim(), SampleAndStorage = req.SampleAndStorage.Trim(),
            TatDays = req.TatDays, OutlabRate = req.OutlabRate, LabPrice = null, IsActive = true
        };
        _db.LabTests.Add(t);
        await _db.SaveChangesAsync();
        return Ok(new TestForOutlabDto(t.Id, t.Name, t.Department, t.SampleAndStorage, t.SacCode, t.GstRate, t.TatDays, t.OutlabRate, false, t.IsActive));
    }

    [HttpPut("my-tests/{id}")]
    public async Task<IActionResult> UpdateMyTest(string id, [FromBody] TestOutlabUpsertRequest req)
    {
        var t = await _db.LabTests.FirstOrDefaultAsync(x => x.Id == id && x.OutlabId == CurrentOutlabId);
        if (t == null) return NotFound();
        t.Name = req.Name.Trim(); t.Department = req.Department.Trim();
        t.SampleAndStorage = req.SampleAndStorage.Trim(); t.TatDays = req.TatDays;
        t.OutlabRate = req.OutlabRate; t.UpdatedAtUtc = DateTime.UtcNow;
        // Intentionally keeps existing LabPrice until Admin updates it.
        await _db.SaveChangesAsync();
        await _audit.LogAsync(CurrentUserId, UserRoles.Outlab, "UPDATE_OUTLAB_TEST", "LabTest", id, $"OutlabRate={t.OutlabRate}", HttpContext.Connection.RemoteIpAddress?.ToString());
        return NoContent();
    }

    [HttpPatch("my-tests/{id}/toggle")]
    public async Task<IActionResult> ToggleMyTest(string id)
    {
        var t = await _db.LabTests.FirstOrDefaultAsync(x => x.Id == id && x.OutlabId == CurrentOutlabId);
        if (t == null) return NotFound();
        if (!t.LabPrice.HasValue) return BadRequest(new { message = "Tests awaiting Admin pricing cannot be toggled." });
        t.IsActive = !t.IsActive;
        await _db.SaveChangesAsync();
        return Ok(new { t.Id, t.IsActive });
    }

    [HttpPost("my-tests/import")]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(5_000_000)]
    public async Task<ActionResult<ImportResultDto>> ImportMyTests(IFormFile? file)
    {
        if (file == null || file.Length == 0) return BadRequest(new { message = "CSV file is required." });
        using var sr = new StreamReader(file.OpenReadStream());
        var rows = TaxAndCsvHelpers.ParseCsv(await sr.ReadToEndAsync()).Skip(1).Where(r => r.Any(c => !string.IsNullOrWhiteSpace(c))).ToList();
        int ok = 0, skip = 0;
        foreach (var rawRow in rows)
        {
            var r = rawRow.Select(c => c.Trim().TrimStart('\'')).ToList();
            if (r.Count < 5 || string.IsNullOrWhiteSpace(r[0]) || !int.TryParse(r[3], out var days) || days <= 0 || !decimal.TryParse(r[4], out var cost) || cost < 0)
            { skip++; continue; }
            _db.LabTests.Add(new LabTest
            {
                Id = $"t{Guid.NewGuid():N}"[..10], OutlabId = CurrentOutlabId, Name = r[0], Department = r[1],
                SampleAndStorage = r[2], TatDays = days, OutlabRate = cost, LabPrice = null, IsActive = true
            });
            ok++;
        }
        await _db.SaveChangesAsync();
        return Ok(new ImportResultDto(ok, skip, $"{ok} imported (awaiting Admin pricing), {skip} skipped."));
    }

    private async Task<List<TestSampleForOutlabDto>> QueryMySamplesAsync(string? q, int? status, DateTime? from, DateTime? to)
    {
        var labs = await _db.Labs.ToDictionaryAsync(l => l.Id, l => $"{l.Name}, {l.City}");
        var samples = await _db.TestSamples.Where(s => s.OutlabId == CurrentOutlabId).ToListAsync();
        var orderIds = samples.Select(s => s.OrderId).Distinct().ToList();
        var orders = await _db.TestOrders.Where(o => orderIds.Contains(o.Id)).ToDictionaryAsync(o => o.Id);

        var rows = samples.Where(s => orders.ContainsKey(s.OrderId)).Select(s =>
        {
            var o = orders[s.OrderId];
            return new TestSampleForOutlabDto(
                s.SampleId, o.Id, o.OrderedAtUtc,
                o.PatientName, o.PatientAge, o.PatientSex, o.PatientPhone,
                o.SampleReference, o.ReferringDoctor,
                s.TestName, s.SampleAndStorage, s.SacCode, s.GstRate, labs.GetValueOrDefault(o.LabId, ""),
                s.OutlabRate, s.Status, TaxAndCsvHelpers.GetSampleStatusLabel(s.Status),
                s.RejectionReason, s.ResultSummary,
                !string.IsNullOrEmpty(s.ReportStorageKey) || !string.IsNullOrEmpty(s.ResultSummary)
            );
        }).OrderByDescending(r => r.OrderedAtUtc).ToList();

        if (status.HasValue) rows = rows.Where(r => r.Status == status.Value).ToList();
        if (from.HasValue) rows = rows.Where(r => r.OrderedAtUtc.Date >= from.Value.Date).ToList();
        if (to.HasValue) rows = rows.Where(r => r.OrderedAtUtc.Date <= to.Value.Date).ToList();
        if (!string.IsNullOrWhiteSpace(q))
            rows = rows.Where(r => (r.PatientName + " " + r.SampleId + " " + r.TestName + " " + r.SampleReference).Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();

        return rows;
    }

    private async Task RecalculateOrderAndInvoiceAsync(string orderId)
    {
        var order = await _db.TestOrders.Include(o => o.Samples).FirstOrDefaultAsync(o => o.Id == orderId);
        if (order == null) return;
        var inv = await _db.Invoices.FirstOrDefaultAsync(i => i.OrderId == orderId);
        var sellerState = !string.IsNullOrWhiteSpace(inv?.SellerState)
            ? inv.SellerState
            : (await _db.AppSettings.FindAsync("SellerState"))?.Value ?? VMartConstants.DefaultSellerState;
        var tot = TaxAndCsvHelpers.CalculateTotals(order.Samples.Where(s => s.Status >= 0).Select(s => (s.LabPrice, s.GstRate)), order.BuyerState, sellerState);
        order.Subtotal = tot.Subtotal; order.Cgst = tot.Cgst; order.Sgst = tot.Sgst; order.Igst = tot.Igst; order.Total = tot.Total;

        if (inv != null)
        {
            inv.Subtotal = tot.Subtotal; inv.Cgst = tot.Cgst; inv.Sgst = tot.Sgst; inv.Igst = tot.Igst; inv.Total = tot.Total;
        }
    }
}
