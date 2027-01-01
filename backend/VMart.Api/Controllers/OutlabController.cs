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
    private readonly DocumentNumberService _numbers;
    private readonly PaymentGatewayOptions _payOptions;

    public OutlabController(VMartDbContext db, IFileStorageService storage, ITokenService tokens, IAuditService audit,
        DocumentNumberService numbers, PaymentGatewayOptions payOptions)
    {
        _db = db;
        _storage = storage;
        _tokens = tokens;
        _audit = audit;
        _numbers = numbers;
        _payOptions = payOptions;
    }

    private string CurrentUserId => User.FindFirstValue(ClaimTypes.NameIdentifier) ?? string.Empty;
    private string CurrentOutlabId => User.FindFirstValue("outlab_id") ?? string.Empty;

    /// <summary>
    /// BC-01: outlabs only see samples of orders that are released for processing: not cancelled, and either on
    /// credit or already paid. Unpaid pay-now orders stay hidden (list, export, status, upload, report link).
    /// </summary>
    private IQueryable<TestSample> MyReleasedSamples() =>
        _db.TestSamples.Where(s => s.OutlabId == CurrentOutlabId &&
            _db.TestOrders.Any(o => o.Id == s.OrderId && o.CancelledAtUtc == null && (o.PaymentMode == PaymentModes.Credit || o.Paid)));

    [HttpGet("profile")]
    public async Task<ActionResult<OutlabPublicDto>> Profile()
    {
        var ol = await _db.Outlabs.FindAsync(CurrentOutlabId);
        if (ol == null || !ol.IsActive) return Forbid();
        return Ok(new OutlabPublicDto(ol.Id, ol.Name, ol.City, ol.State, ol.Accreditation, ol.IsActive));
    }

    /// <summary>The outlab's samples (patient details, outlab rate only). Samples of unpaid pay-now and cancelled orders are not returned (BC-01).</summary>
    [HttpGet("samples")]
    [ProducesResponseType(typeof(List<TestSampleForOutlabDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<TestSampleForOutlabDto>>> Samples([FromQuery] string? q, [FromQuery] int? status, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
    {
        var rows = await QueryMySamplesAsync(q, status, from, to);
        await _audit.LogAsync(CurrentUserId, UserRoles.Outlab, "VIEW_PATIENT_SAMPLES", "TestSample", CurrentOutlabId, $"Count={rows.Count}", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(rows);
    }

    /// <summary>CSV of the same released samples as GET samples (exports rate limit).</summary>
    [HttpGet("samples/export")]
    [EnableRateLimiting(RateLimitPolicies.Exports)]
    [ProducesResponseType(typeof(FileContentResult), StatusCodes.Status200OK, "text/csv")]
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

    /// <summary>
    /// Moves a released sample forward, or rejects it (status &lt; 0, reason required). Rejection issues a GST credit note
    /// for that sample's invoice line (own FY series) on unpaid AND paid orders: unpaid -&gt; reduces the amount due,
    /// paid -&gt; added to the lab's credit balance. Response includes creditNoteNumber when one was issued.
    /// </summary>
    [HttpPatch("samples/{sampleId}/status")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> UpdateSampleStatus(string sampleId, [FromBody] UpdateSampleStatusRequest req)
    {
        await using var tx = await _db.Database.BeginTransactionAsync();
        var orderId = await MyReleasedSamples().Where(s => s.SampleId == sampleId).Select(s => s.OrderId).FirstOrDefaultAsync();
        if (orderId == null) return NotFound();
        // Lock the parent order first so rejection, payment and cancel cannot interleave.
        await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM test_orders WHERE \"Id\" = {orderId} FOR UPDATE");
        var sample = await MyReleasedSamples().FirstOrDefaultAsync(s => s.SampleId == sampleId);
        if (sample == null) return NotFound();
        if (sample.Status == 4) return BadRequest(new { message = "Report is already uploaded for this sample." });
        if (sample.Status < 0) return BadRequest(new { message = "Rejected samples cannot be updated." });

        string? creditNoteNumber = null;
        if (req.Status < 0)
        {
            if (string.IsNullOrWhiteSpace(req.RejectionReason))
                return BadRequest(new { message = "Rejection reason is required." });
            var reason = req.RejectionReason.Trim();
            if (reason.Length > 300) return BadRequest(new { message = "Rejection reason must be at most 300 characters." });

            var order = await _db.TestOrders.FirstAsync(o => o.Id == orderId);
            if (await OrderFinance.HasOpenGatewayPaymentAsync(_db, new[] { order.Id }, _payOptions.PendingWindow))
                return Conflict(new { message = "A payment is currently pending for this order. Try again after payment completes or expires." });

            // BC-05: the issued invoice is never edited. A credit note reverses this sample's invoice line:
            // unpaid order -> reduces the amount due; paid order -> added to the lab's credit balance.
            var inv = await _db.Invoices.Include(i => i.Lines).FirstOrDefaultAsync(i => i.OrderId == order.Id);
            if (inv == null) return Conflict(new { message = "The invoice for this order was not found. Contact Admin." });
            if (await _db.CreditNoteLines.AnyAsync(l => l.SourceRef == sample.SampleId && _db.CreditNotes.Any(c => c.Id == l.CreditNoteId && c.InvoiceId == inv.Id)))
                return Conflict(new { message = "A credit note already exists for this sample." });

            var reversed = inv.Lines.Where(l => l.SourceRef == sample.SampleId).ToList();
            if (reversed.Count == 0)
            {
                // Fallback for an invoice line that cannot be matched: same rounding method as at issue.
                var (calc, _) = TaxAndCsvHelpers.ComputeTax(new[] { new TaxAndCsvHelpers.TaxLineInput(sample.SampleId, $"{sample.TestName} (sample {sample.SampleId})", sample.SacCode, 1, sample.LabPrice, sample.GstRate) }, inv.IsIntraState);
                reversed = calc.Select(l => new InvoiceLine
                {
                    SourceRef = l.Input.SourceRef, Description = l.Input.Description, HsnSac = l.Input.HsnSac, Quantity = 1,
                    UnitPrice = l.Input.UnitPrice, TaxableValue = l.TaxableValue, GstRate = l.Input.GstRate,
                    Cgst = l.Cgst, Sgst = l.Sgst, Igst = l.Igst, TaxAmount = l.TaxAmount, LineTotal = l.LineTotal
                }).ToList();
            }

            var now = DateTime.UtcNow;
            var appliedAs = order.Paid ? CreditNoteApplications.LabCredit : CreditNoteApplications.ReducesDue;
            var (number, fy) = await _numbers.NextCreditNoteNumberAsync(now);
            var cn = GstDocuments.BuildCreditNote(inv, reversed, number, fy, $"Sample {sample.SampleId} rejected: {reason}",
                appliedAs, CurrentUserId, UserRoles.Outlab, now);
            _db.CreditNotes.Add(cn);
            if (appliedAs == CreditNoteApplications.LabCredit)
            {
                await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM labs WHERE \"Id\" = {order.LabId} FOR UPDATE");
                var lab = await _db.Labs.FirstAsync(l => l.Id == order.LabId);
                lab.CreditBalance = TaxAndCsvHelpers.R2(lab.CreditBalance + cn.Total);
            }
            creditNoteNumber = cn.CreditNoteNumber;
            sample.Status = -1;
            sample.RejectionReason = reason;
            sample.UpdatedAtUtc = now;
            await _db.SaveChangesAsync();
            await _audit.LogAsync(CurrentUserId, UserRoles.Outlab, "ISSUE_CREDIT_NOTE", "CreditNote", cn.Id,
                $"Number={cn.CreditNoteNumber};Invoice={inv.InvoiceNumber};Sample={sample.SampleId};Total={cn.Total};AppliedAs={appliedAs}",
                HttpContext.Connection.RemoteIpAddress?.ToString());
        }
        else
        {
            if (req.Status < sample.Status)
                return BadRequest(new { message = "Sample status cannot move backwards." });
            sample.Status = req.Status;
            sample.UpdatedAtUtc = DateTime.UtcNow;
            await _db.SaveChangesAsync();
        }
        await tx.CommitAsync();

        await _audit.LogAsync(CurrentUserId, UserRoles.Outlab, "UPDATE_SAMPLE_STATUS", "TestSample", sampleId, $"Status={sample.Status}", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(new { sample.SampleId, sample.Status, StatusLabel = TaxAndCsvHelpers.GetSampleStatusLabel(sample.Status), creditNoteNumber });
    }

    /// <summary>Uploads a report (PDF/JPG/PNG, max 10 MB) and/or result summary for a released sample; sets Report ready.</summary>
    [HttpPost("samples/{sampleId}/report")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [EnableRateLimiting(RateLimitPolicies.Uploads)]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(10_000_000)]
    public async Task<IActionResult> UploadReport(string sampleId, [FromForm] string? resultSummary, IFormFile? file)
    {
        await using var tx = await _db.Database.BeginTransactionAsync();
        var orderId = await MyReleasedSamples().Where(s => s.SampleId == sampleId).Select(s => s.OrderId).FirstOrDefaultAsync();
        if (orderId == null) return NotFound();
        // Same lock as status/rejection so a report cannot land on a sample that is being rejected (credit note).
        await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM test_orders WHERE \"Id\" = {orderId} FOR UPDATE");
        var sample = await MyReleasedSamples().FirstOrDefaultAsync(s => s.SampleId == sampleId);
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
        await tx.CommitAsync();

        await _audit.LogAsync(CurrentUserId, UserRoles.Outlab, "UPLOAD_REPORT", "TestSample", sampleId, sample.ReportFileName ?? "Summary only", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(new { sample.SampleId, sample.Status, sample.ReportFileName });
    }

    /// <summary>15-minute signed download link for a released, report-ready sample.</summary>
    [HttpGet("samples/{sampleId}/report-link")]
    [ProducesResponseType(typeof(ReportLinkResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<ReportLinkResponse>> GetReportLink(string sampleId)
    {
        var sample = await MyReleasedSamples().FirstOrDefaultAsync(s => s.SampleId == sampleId && s.Status == 4);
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

    /// <summary>CSV import of the outlab's tests (uploads rate limit); imported tests await Admin pricing.</summary>
    [HttpPost("my-tests/import")]
    [EnableRateLimiting(RateLimitPolicies.Uploads)]
    [ProducesResponseType(typeof(ImportResultDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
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
        var samples = await MyReleasedSamples().ToListAsync();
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
}
