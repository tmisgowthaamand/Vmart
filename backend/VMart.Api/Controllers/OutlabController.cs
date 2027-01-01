using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using VMart.Core.DTOs;
using VMart.Core.Entities;
using VMart.Core.Interfaces;
using VMart.Core.Validation;
using VMart.Infrastructure.Data;
using VMart.Infrastructure.Services;

namespace VMart.Api.Controllers;

/// <summary>
/// Outlab partner endpoints.
/// SECURITY: Strictly scoped to the authenticated outlab_id at the TestSample level.
/// NEVER exposes LabPrice or sibling samples from other Outlabs. Every patient-data read is audited with the sample IDs (BC-10).
/// </summary>
[ApiController]
[Route("api/outlab")]
[Authorize(Roles = UserRoles.Outlab)]
[ProducesResponseType(StatusCodes.Status401Unauthorized)]
[ProducesResponseType(StatusCodes.Status403Forbidden)]
public class OutlabController : ControllerBase
{
    /// <summary>Max rows in one CSV export (use a date range for more).</summary>
    public const int MaxExportRows = 10000;
    /// <summary>Max length of a result summary.</summary>
    public const int MaxResultSummary = 4000;
    private static readonly TimeSpan Ist = TimeSpan.FromHours(5.5);

    private readonly VMartDbContext _db;
    private readonly IFileStorageService _storage;
    private readonly ITokenService _tokens;
    private readonly IAuditService _audit;
    private readonly DocumentNumberService _numbers;
    private readonly PaymentGatewayOptions _payOptions;
    private readonly ReportLinkOptions _reportLinks;
    private readonly IExternalNotificationSender _notify;
    private readonly ILogger<OutlabController> _logger;

    /// <summary>Creates the controller.</summary>
    public OutlabController(VMartDbContext db, IFileStorageService storage, ITokenService tokens, IAuditService audit,
        DocumentNumberService numbers, PaymentGatewayOptions payOptions, ReportLinkOptions reportLinks,
        IExternalNotificationSender notify, ILogger<OutlabController> logger)
    {
        _db = db;
        _storage = storage;
        _tokens = tokens;
        _audit = audit;
        _numbers = numbers;
        _payOptions = payOptions;
        _reportLinks = reportLinks;
        _notify = notify;
        _logger = logger;
    }

    private string CurrentUserId => User.FindFirstValue(ClaimTypes.NameIdentifier) ?? string.Empty;
    private string CurrentOutlabId => User.FindFirstValue("outlab_id") ?? string.Empty;

    private Task Audit(string action, string entityType, string entityId, string? details = null, IReadOnlyCollection<string>? itemIds = null, object? before = null, object? after = null) =>
        _audit.LogAsync(new AuditEntry(CurrentUserId, UserRoles.Outlab, action, entityType, entityId, details, itemIds, before, after));

    /// <summary>
    /// BC-01: outlabs only see samples of orders that are released for processing: not cancelled, and either on
    /// credit or already paid. Unpaid pay-now orders stay hidden (list, export, status, upload, report link).
    /// </summary>
    private IQueryable<TestSample> MyReleasedSamples() =>
        _db.TestSamples.Where(s => s.OutlabId == CurrentOutlabId &&
            _db.TestOrders.Any(o => o.Id == s.OrderId && o.CancelledAtUtc == null && (o.PaymentMode == PaymentModes.Credit || o.Paid)));

    /// <summary>The outlab's public profile.</summary>
    [HttpGet("profile")]
    [ProducesResponseType(typeof(OutlabPublicDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<OutlabPublicDto>> Profile()
    {
        var ol = await _db.Outlabs.AsNoTracking().FirstOrDefaultAsync(o => o.Id == CurrentOutlabId);
        if (ol == null || !ol.IsActive) return Forbid();
        return Ok(new OutlabPublicDto(ol.Id, ol.Name, ol.City, ol.State, ol.Accreditation, ol.IsActive));
    }

    /// <summary>
    /// The outlab's samples with patient details and the outlab rate only. Samples of unpaid pay-now and cancelled orders
    /// are not returned (BC-01). Filters: q (patient, sample, test, reference, order), status, from/to (order date, IST, yyyy-MM-dd); paging.
    /// Audited with the sample IDs returned.
    /// </summary>
    [HttpGet("samples")]
    [ProducesResponseType(typeof(List<TestSampleForOutlabDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<TestSampleForOutlabDto>>> Samples([FromQuery] string? q, [FromQuery] int? status, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
        [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var rows = (await QueryMySamplesAsync(q, status, from, to)).ToPage(page, pageSize, Response);
        await Audit("VIEW_PATIENT_SAMPLES", "TestSample", CurrentOutlabId, $"Returned={rows.Count};{FilterText(q, status, from, to)}",
            rows.Select(r => r.SampleId).ToList());
        return Ok(rows);
    }

    /// <summary>CSV of the same released samples as GET samples (max 10,000 rows; exports rate limit). Audited with every exported sample ID.</summary>
    [HttpGet("samples/export")]
    [EnableRateLimiting(RateLimitPolicies.Exports)]
    [ProducesResponseType(typeof(FileContentResult), StatusCodes.Status200OK, "text/csv")]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> ExportSamplesCsv([FromQuery] string? q, [FromQuery] int? status, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
    {
        var rows = await QueryMySamplesAsync(q, status, from, to);
        if (rows.Count > MaxExportRows)
            return BadRequest(new { message = $"The export has {rows.Count} rows; the maximum is {MaxExportRows}. Choose a shorter date range." });
        var csvRows = new List<IEnumerable<object?>>
        {
            new[] { "Sample ID", "Order", "Order date", "Patient name", "Age", "Sex", "Mobile", "Sample reference", "Referring doctor", "Test", "Sample and storage", "Sent by", "Status" }
        };
        foreach (var r in rows)
        {
            csvRows.Add(new object?[]
            {
                r.SampleId, r.OrderId, (r.OrderedAtUtc + Ist).ToString("yyyy-MM-dd"),
                r.PatientName, r.PatientAge, r.PatientSex, r.PatientPhone,
                r.SampleReference, r.ReferringDoctor, r.TestName, r.SampleAndStorage,
                r.SentByLab, r.StatusLabel
            });
        }

        await Audit("EXPORT_ORDERS_CSV", "TestSample", CurrentOutlabId, $"Exported={rows.Count} rows with patient details;{FilterText(q, status, from, to)}",
            rows.Select(r => r.SampleId).ToList());
        Response.Headers["Cache-Control"] = "no-store";
        var bytes = TaxAndCsvHelpers.BuildCsvBytes(csvRows);
        return File(bytes, "text/csv; charset=utf-8", $"vmart-order-list-{(DateTime.UtcNow + Ist):yyyy-MM-dd}.csv");
    }

    private static string FilterText(string? q, int? status, DateTime? from, DateTime? to) =>
        $"Q={(q ?? "").Trim()};Status={status};From={from:yyyy-MM-dd};To={to:yyyy-MM-dd}";

    /// <summary>
    /// Moves a released sample exactly one step forward (Ordered -&gt; Collected -&gt; Received -&gt; In testing; BC-23), or rejects
    /// it (status -1, reason from the list or "Other: text"). Rejection issues a GST credit note for that sample's invoice
    /// line (own FY series) on unpaid AND paid orders: unpaid -&gt; reduces the amount due, paid -&gt; added to the lab's credit balance.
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
        var transitionError = InputRules.CheckSampleTransition(sample.Status, req.Status);
        if (transitionError != null) return BadRequest(new { message = transitionError });
        var beforeStatus = sample.Status;

        string? creditNoteNumber = null;
        string? creditNoteId = null;
        if (req.Status < 0)
        {
            var reason = InputRules.NormalizeRejectionReason(req.RejectionReason);
            if (reason == null) return BadRequest(new { message = InputRules.RejectionReasonMessage });

            var order = await _db.TestOrders.FirstAsync(o => o.Id == orderId);
            if (await OrderFinance.HasOpenGatewayPaymentAsync(_db, new[] { order.Id }, _payOptions.PendingWindow))
                return Conflict(new { message = "A payment is currently pending for this order. Try again after payment completes or expires." });

            // BC-05: the issued invoice is never edited. A credit note reverses this sample's invoice line.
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
            creditNoteId = cn.Id;
            sample.Status = VMartConstants.SampleStatusRejected;
            sample.RejectionReason = reason;
            sample.UpdatedAtUtc = now;
            await _db.SaveChangesAsync();
            // The amount stays out of the outlab audit row (price secrecy); Admin sees it on the credit note.
            await Audit("ISSUE_CREDIT_NOTE", "CreditNote", cn.Id, $"Number={cn.CreditNoteNumber};Invoice={inv.InvoiceNumber};Sample={sample.SampleId};AppliedAs={appliedAs}",
                new[] { sample.SampleId, cn.Id });
        }
        else
        {
            sample.Status = req.Status;
            sample.UpdatedAtUtc = DateTime.UtcNow;
            await _db.SaveChangesAsync();
        }
        await Audit("UPDATE_SAMPLE_STATUS", "TestSample", sampleId, creditNoteId != null ? $"CreditNote={creditNoteId}" : null, new[] { sampleId },
            before: new { Status = beforeStatus }, after: new { sample.Status, sample.RejectionReason });
        await tx.CommitAsync();
        return Ok(new { sample.SampleId, sample.Status, StatusLabel = TaxAndCsvHelpers.GetSampleStatusLabel(sample.Status), creditNoteNumber });
    }

    /// <summary>
    /// Uploads a report (PDF/JPG/PNG by signature, max 10 MB) and/or result summary (max 4000) for a released sample that
    /// is Received, In testing or already Report ready (replacement). Sets Report ready. Every file is kept as a new
    /// version (never overwritten). The ordering lab gets an in-app notification (BC-08).
    /// </summary>
    [HttpPost("samples/{sampleId}/report")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    [EnableRateLimiting(RateLimitPolicies.Uploads)]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(UploadLimits.MaxRequestBytes)]
    public async Task<IActionResult> UploadReport(string sampleId, [FromForm] string? resultSummary, IFormFile? file)
    {
        if (resultSummary != null && resultSummary.Trim().Length > MaxResultSummary)
            return BadRequest(new { message = $"Result summary must be at most {MaxResultSummary} characters." });
        string? safeContentType = null;
        byte[]? content = null;
        string? ext = null;
        if (file != null && file.Length > 0)
        {
            ext = Path.GetExtension(file.FileName).ToLowerInvariant();
            if (ext is not (".pdf" or ".jpg" or ".jpeg" or ".png"))
                return BadRequest(new { message = "Only PDF, JPG, or PNG files are allowed." });
            if (file.Length > UploadLimits.MaxFileBytes)
                return BadRequest(new { message = UploadLimits.FileTooLarge });
            await using var s = file.OpenReadStream();
            using var ms = new MemoryStream();
            await s.CopyToAsync(ms);
            content = ms.ToArray();
            using var check = new MemoryStream(content, writable: false);
            if (!TaxAndCsvHelpers.HasValidMagicBytes(check, ext, out var ct))
                return BadRequest(new { message = "File content does not match PDF, JPG, or PNG signature." });
            safeContentType = ct;
        }

        await using var tx = await _db.Database.BeginTransactionAsync();
        var orderId = await MyReleasedSamples().Where(s => s.SampleId == sampleId).Select(s => s.OrderId).FirstOrDefaultAsync();
        if (orderId == null) return NotFound();
        // Same lock as status/rejection so a report cannot land on a sample that is being rejected (credit note).
        await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM test_orders WHERE \"Id\" = {orderId} FOR UPDATE");
        var sample = await MyReleasedSamples().FirstOrDefaultAsync(s => s.SampleId == sampleId);
        if (sample == null) return NotFound();
        if (sample.Status < 0) return Conflict(new { message = "Cannot upload a report for a rejected sample." });
        if (sample.Status < VMartConstants.SampleStatusReceived)
            return BadRequest(new { message = "Mark the sample as Received before uploading the report." });
        if (content == null && string.IsNullOrWhiteSpace(resultSummary) && string.IsNullOrWhiteSpace(sample.ResultSummary))
            return BadRequest(new { message = "Provide a result summary or a report file." });

        var before = new { sample.Status, sample.ReportVersion, sample.ReportFileName };
        ReportVersion? version = null;
        if (content != null)
        {
            // BC-08: write the new file first; the previous version is kept (never deleted), so a failed save loses nothing.
            using var upload = new MemoryStream(content, writable: false);
            var key = await _storage.SavePrivateFileAsync("reports", file!.FileName, upload);
            var fileName = SafeFileName(file.FileName);
            version = new ReportVersion
            {
                SampleId = sample.SampleId, VersionNo = sample.ReportVersion + 1, StorageKey = key, FileName = fileName,
                ContentType = safeContentType!, SizeBytes = content.LongLength, Sha256 = Convert.ToHexString(SHA256.HashData(content)),
                UploadedByUserId = CurrentUserId
            };
            _db.ReportVersions.Add(version);
            sample.ReportVersion = version.VersionNo;
            sample.ReportStorageKey = key;
            sample.ReportFileName = fileName;
            sample.ReportContentType = safeContentType;
        }

        if (resultSummary != null) sample.ResultSummary = resultSummary.Trim();
        var wasReady = sample.Status == VMartConstants.SampleStatusReportReady;
        sample.Status = VMartConstants.SampleStatusReportReady;
        sample.UpdatedAtUtc = DateTime.UtcNow;

        var order = await _db.TestOrders.AsNoTracking().FirstAsync(o => o.Id == orderId);
        _db.Notifications.Add(new Notification
        {
            LabId = order.LabId,
            Kind = NotificationKinds.ReportReady,
            Title = wasReady ? "Report updated" : "Report ready",
            Message = $"{(wasReady ? "An updated report" : "The report")} for sample {sample.SampleId} ({sample.TestName}) is ready to download.",
            EntityType = "TestSample",
            EntityId = sample.SampleId
        });
        await _db.SaveChangesAsync();
        await Audit(wasReady ? "REPLACE_REPORT" : "UPLOAD_REPORT", "TestSample", sampleId, version != null ? $"Version={version.VersionNo};Size={version.SizeBytes}" : "Summary only",
            new[] { sampleId }, before: before, after: new { sample.Status, sample.ReportVersion, sample.ReportFileName });
        await tx.CommitAsync();

        if (_notify.IsConfigured)
        {
            try { await _notify.SendReportReadyAsync(order.LabId, sample.SampleId, sample.TestName); }
            catch (Exception ex) { _logger.LogWarning("Report-ready alert failed for {SampleId} ({ErrorType}).", sample.SampleId, ex.GetType().Name); }
        }
        return Ok(new { sample.SampleId, sample.Status, sample.ReportFileName, sample.ReportVersion });
    }

    private static string SafeFileName(string name)
    {
        var n = Path.GetFileName(name ?? "report");
        var clean = new string(n.Where(c => char.IsLetterOrDigit(c) || c is '.' or '-' or '_' or ' ').ToArray()).Trim();
        if (clean.Length == 0) clean = "report";
        return clean.Length > 120 ? clean[^120..] : clean;
    }

    /// <summary>Short-lived, single-use download link for a released, report-ready sample with a file (Reports:LinkMinutes, default 5).</summary>
    [HttpGet("samples/{sampleId}/report-link")]
    [ProducesResponseType(typeof(ReportLinkResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<ReportLinkResponse>> GetReportLink(string sampleId)
    {
        var sample = await MyReleasedSamples().AsNoTracking()
            .FirstOrDefaultAsync(s => s.SampleId == sampleId && s.Status == VMartConstants.SampleStatusReportReady && s.ReportStorageKey != null);
        if (sample == null) return NotFound(new { message = "No report file for this sample." });
        var token = _tokens.CreateReportDownloadToken(sampleId, CurrentUserId, UserRoles.Outlab, _reportLinks.Ttl);
        await Audit("CREATE_REPORT_LINK", "TestSample", sampleId, null, new[] { sampleId });
        return Ok(new ReportLinkResponse(sampleId, $"/api/reports/download?token={Uri.EscapeDataString(token)}", DateTime.UtcNow.Add(_reportLinks.Ttl)));
    }

    // ---------- My Tests / Services (NEVER exposes LabPrice) ----------
    private static TestForOutlabDto MapMyTest(LabTest t)
    {
        var priced = t.LabPrice.HasValue;
        var live = priced && t.IsActive;
        var status = !priced ? "Waiting for AVMLabs pricing"
            : t.AwaitingReview ? "Waiting for AVMLabs review"
            : !t.OutlabActive ? "Turned off by you"
            : !t.AdminActive ? "Not offered by AVMLabs"
            : "Live";
        return new TestForOutlabDto(t.Id, t.Name, t.Department, t.SampleAndStorage, t.SacCode, t.GstRate, t.TatDays,
            t.OutlabRate, priced, t.OutlabActive, t.AwaitingReview, live, status);
    }

    private static object Snapshot(LabTest t) => Snap.OutlabTest(t);

    /// <summary>The outlab's own tests (own rate only). Optional q and paging.</summary>
    [HttpGet("my-tests")]
    [ProducesResponseType(typeof(List<TestForOutlabDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<TestForOutlabDto>>> MyTests([FromQuery] string? q, [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var query = _db.LabTests.AsNoTracking().Where(t => t.OutlabId == CurrentOutlabId);
        if (!string.IsNullOrWhiteSpace(q))
        {
            var pat = Paging.Contains(q);
            query = query.Where(t => EF.Functions.ILike(t.Name, pat) || EF.Functions.ILike(t.Department, pat));
        }
        var list = await query.OrderBy(t => t.Name).ThenBy(t => t.Id).ToPageAsync(page, pageSize, Response);
        return Ok(list.Select(MapMyTest).ToList());
    }

    /// <summary>Adds a test (201). It waits for AVMLabs pricing (LabPrice stays null until Admin sets it).</summary>
    [HttpPost("my-tests")]
    [ProducesResponseType(typeof(TestForOutlabDto), StatusCodes.Status201Created)]
    public async Task<ActionResult<TestForOutlabDto>> AddMyTest([FromBody] TestOutlabUpsertRequest req)
    {
        var t = new LabTest
        {
            Id = $"t{Guid.NewGuid():N}"[..10], OutlabId = CurrentOutlabId, Name = req.Name.Trim(),
            Department = req.Department.Trim(), SampleAndStorage = req.SampleAndStorage.Trim(),
            TatDays = req.TatDays, OutlabRate = req.OutlabRate, LabPrice = null, OutlabActive = true, AdminActive = true
        };
        t.RecomputeIsActive();
        _db.LabTests.Add(t);
        await _db.SaveChangesAsync();
        await Audit("CREATE_OUTLAB_TEST", "LabTest", t.Id, after: Snapshot(t));
        return Created($"/api/outlab/my-tests/{t.Id}", MapMyTest(t));
    }

    /// <summary>
    /// Updates an own test. BC-07: when a priced test changes name, department, sample/storage or rate, it goes back to
    /// "Waiting for AVMLabs review" and is not orderable until Admin approves. The lab price is never changed here.
    /// </summary>
    [HttpPut("my-tests/{id}")]
    [ProducesResponseType(typeof(TestForOutlabDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<TestForOutlabDto>> UpdateMyTest(string id, [FromBody] TestOutlabUpsertRequest req)
    {
        var t = await _db.LabTests.FirstOrDefaultAsync(x => x.Id == id && x.OutlabId == CurrentOutlabId);
        if (t == null) return NotFound();
        var before = Snapshot(t);
        var name = req.Name.Trim();
        var dept = req.Department.Trim();
        var sampleText = req.SampleAndStorage.Trim();
        var needsReview = t.LabPrice.HasValue &&
                          (t.Name != name || t.Department != dept || t.SampleAndStorage != sampleText || t.OutlabRate != req.OutlabRate);
        t.Name = name; t.Department = dept; t.SampleAndStorage = sampleText; t.TatDays = req.TatDays;
        t.OutlabRate = req.OutlabRate; t.UpdatedAtUtc = DateTime.UtcNow;
        if (needsReview)
        {
            t.AwaitingReview = true;
            t.ReviewRequestedAtUtc = DateTime.UtcNow;
        }
        t.RecomputeIsActive();
        await _db.SaveChangesAsync();
        await Audit("UPDATE_OUTLAB_TEST", "LabTest", id, needsReview ? "AwaitingReview=true" : null, before: before, after: Snapshot(t));
        return Ok(MapMyTest(t));
    }

    /// <summary>The outlab's own on/off switch (Admin has a separate switch; live = both on). Returns { id, isActive }.</summary>
    [HttpPatch("my-tests/{id}/toggle")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> ToggleMyTest(string id)
    {
        var t = await _db.LabTests.FirstOrDefaultAsync(x => x.Id == id && x.OutlabId == CurrentOutlabId);
        if (t == null) return NotFound();
        if (!t.LabPrice.HasValue) return BadRequest(new { message = "Tests awaiting Admin pricing cannot be toggled." });
        var before = Snapshot(t);
        t.OutlabActive = !t.OutlabActive;
        t.UpdatedAtUtc = DateTime.UtcNow;
        t.RecomputeIsActive();
        await _db.SaveChangesAsync();
        await Audit("TOGGLE_OUTLAB_TEST", "LabTest", id, $"OutlabActive={t.OutlabActive}", before: before, after: Snapshot(t));
        return Ok(new { t.Id, IsActive = t.OutlabActive, IsLive = t.IsActive && t.LabPrice.HasValue });
    }

    /// <summary>Empty CSV template for the outlab test import (header row only).</summary>
    [HttpGet("templates/tests.csv")]
    [ProducesResponseType(typeof(FileContentResult), StatusCodes.Status200OK, "text/csv")]
    public IActionResult TestsTemplate() =>
        File(TaxAndCsvHelpers.BuildCsvBytes(new[] { new object?[] { "Test name", "Department", "Sample and storage", "TAT days", "Outlab rate" } }),
            "text/csv; charset=utf-8", "vmart-my-tests-template.csv");

    /// <summary>CSV import of the outlab's tests (max 5,000 rows, 10 MB, per-row errors). Imported tests await Admin pricing.</summary>
    [HttpPost("my-tests/import")]
    [EnableRateLimiting(RateLimitPolicies.Uploads)]
    [ProducesResponseType(typeof(ImportResultDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(UploadLimits.MaxRequestBytes)]
    public async Task<ActionResult<ImportResultDto>> ImportMyTests(IFormFile? file)
    {
        var (rows, error) = await CsvImportSession.ReadAsync(file);
        if (rows == null) return BadRequest(new { message = error });
        var session = new CsvImportSession();
        var added = new List<LabTest>();
        foreach (var (rowNo, rawRow) in rows)
        {
            var r = session.Clean(rowNo, rawRow, 5, new[] { 200, 100, 300, 5, 20 });
            if (r == null) continue;
            if (string.IsNullOrWhiteSpace(r[0])) { session.Skip(rowNo, "Test name is required."); continue; }
            if (string.IsNullOrWhiteSpace(r[1]) || string.IsNullOrWhiteSpace(r[2])) { session.Skip(rowNo, "Department and sample/storage are required."); continue; }
            if (!int.TryParse(r[3], System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var days) || days is < 1 or > 180)
            { session.Skip(rowNo, "TAT days must be a whole number from 1 to 180."); continue; }
            if (!decimal.TryParse(r[4], System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var cost) || cost < 0 || cost > 10000000)
            { session.Skip(rowNo, "Rate must be a number from 0 to 10,000,000."); continue; }
            var t = new LabTest
            {
                Id = $"t{Guid.NewGuid():N}"[..10], OutlabId = CurrentOutlabId, Name = r[0], Department = r[1],
                SampleAndStorage = r[2], TatDays = days, OutlabRate = cost, LabPrice = null, OutlabActive = true, AdminActive = true
            };
            t.RecomputeIsActive();
            _db.LabTests.Add(t);
            added.Add(t);
        }
        await _db.SaveChangesAsync();
        await Audit("IMPORT_OUTLAB_TESTS", "Outlab", CurrentOutlabId, $"Rows={rows.Count};Imported={added.Count};Skipped={session.Skipped}",
            added.Select(t => t.Id).ToList(), after: added.Select(Snapshot).ToList());
        return Ok(session.Result(added.Count, added.Count > 0 ? "Imported tests wait for AVMLabs pricing." : null));
    }

    /// <summary>Filters run in SQL; dates are IST calendar days (FO-13).</summary>
    private async Task<List<TestSampleForOutlabDto>> QueryMySamplesAsync(string? q, int? status, DateTime? from, DateTime? to)
    {
        var query = from s in MyReleasedSamples().AsNoTracking()
                    join o in _db.TestOrders.AsNoTracking() on s.OrderId equals o.Id
                    select new { s, o };
        if (status.HasValue) query = query.Where(x => x.s.Status == status.Value);
        if (from.HasValue)
        {
            var f = DateTime.SpecifyKind(from.Value.Date, DateTimeKind.Utc) - Ist;
            query = query.Where(x => x.o.OrderedAtUtc >= f);
        }
        if (to.HasValue)
        {
            var t = DateTime.SpecifyKind(to.Value.Date.AddDays(1), DateTimeKind.Utc) - Ist;
            query = query.Where(x => x.o.OrderedAtUtc < t);
        }
        var ordered = query.OrderByDescending(x => x.o.OrderedAtUtc).ThenBy(x => x.s.SampleId);
        List<(TestSample s, TestOrder o)> list;
        if (string.IsNullOrWhiteSpace(q))
        {
            list = (await ordered.Take(MaxExportRows + 1).ToListAsync()).Select(x => (x.s, x.o)).ToList();
        }
        else
        {
            // BA-12: patient name and sample reference are encrypted at rest (random nonce), so SQL cannot search them.
            // (1) IDs and test name are matched in SQL over all of the outlab's released samples;
            // (2) patient name and sample reference are matched in memory over the newest PatientSearchWindow samples
            //     that pass the other filters (already tenant-filtered and bounded). Older samples are found by ID.
            var term = q.Trim();
            var pat = Paging.Contains(term);
            var byId = await ordered.Where(x => EF.Functions.ILike(x.s.SampleId, pat) || EF.Functions.ILike(x.s.TestName, pat) || EF.Functions.ILike(x.o.Id, pat))
                .Take(MaxExportRows + 1).ToListAsync();
            var window = await ordered.Take(PatientSearchWindow).ToListAsync();
            var byPatient = window.Where(x => x.o.PatientName.Contains(term, StringComparison.OrdinalIgnoreCase) ||
                                              x.o.SampleReference.Contains(term, StringComparison.OrdinalIgnoreCase));
            list = byId.Concat(byPatient)
                .GroupBy(x => x.s.SampleId, StringComparer.Ordinal).Select(g => g.First())
                .OrderByDescending(x => x.o.OrderedAtUtc).ThenBy(x => x.s.SampleId, StringComparer.Ordinal)
                .Take(MaxExportRows + 1)
                .Select(x => (x.s, x.o)).ToList();
        }
        var labIds = list.Select(x => x.o.LabId).Distinct().ToList();
        var labs = await _db.Labs.AsNoTracking().Where(l => labIds.Contains(l.Id)).ToDictionaryAsync(l => l.Id, l => $"{l.Name}, {l.City}");
        return list.Select(x =>
        {
            // FO-09: once the outlab is done with the sample (report ready or rejected) the mobile is masked;
            // the full number is available (audited) from GET samples/{sampleId}/patient-phone.
            var masked = IsPhoneReleased(x.s.Status);
            return new TestSampleForOutlabDto(
                x.s.SampleId, x.o.Id, x.o.OrderedAtUtc,
                x.o.PatientName, x.o.PatientAge, x.o.PatientSex, masked ? MaskPhone(x.o.PatientPhone) : x.o.PatientPhone,
                x.o.SampleReference, x.o.ReferringDoctor,
                x.s.TestName, x.s.SampleAndStorage, x.s.SacCode, x.s.GstRate, labs.GetValueOrDefault(x.o.LabId, ""),
                x.s.OutlabRate, x.s.Status, TaxAndCsvHelpers.GetSampleStatusLabel(x.s.Status),
                x.s.RejectionReason, x.s.ResultSummary,
                !string.IsNullOrEmpty(x.s.ReportStorageKey),
                masked);
        }).ToList();
    }

    /// <summary>Newest samples searched in memory for patient name / sample reference (BA-12).</summary>
    public const int PatientSearchWindow = 5000;

    /// <summary>Report ready (4) or Rejected (-1): the outlab's work on the sample is finished.</summary>
    private static bool IsPhoneReleased(int status) =>
        status == VMartConstants.SampleStatusReportReady || status == VMartConstants.SampleStatusRejected;

    /// <summary>98******21 (first 2 and last 2 digits). Short/empty values are fully masked.</summary>
    internal static string MaskPhone(string? phone)
    {
        var p = (phone ?? string.Empty).Trim();
        if (p.Length == 0) return string.Empty;
        if (p.Length < 6) return new string('*', p.Length);
        return p[..2] + new string('*', p.Length - 4) + p[^2..];
    }

    /// <summary>
    /// FO-09: full patient mobile for one of the outlab's own released samples after it is Report ready or Rejected
    /// (lists and exports show it masked then). Audited as REVEAL_PATIENT_PHONE; exports rate limit.
    /// Before that point the list already shows the full number, so this endpoint also works for in-progress samples.
    /// </summary>
    [HttpGet("samples/{sampleId}/patient-phone")]
    [EnableRateLimiting(RateLimitPolicies.Exports)]
    [ProducesResponseType(typeof(PatientPhoneDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status429TooManyRequests)]
    public async Task<ActionResult<PatientPhoneDto>> RevealPatientPhone(string sampleId)
    {
        var row = await (from s in MyReleasedSamples().AsNoTracking()
                         join o in _db.TestOrders.AsNoTracking() on s.OrderId equals o.Id
                         where s.SampleId == sampleId
                         select new { s.SampleId, s.Status, o.Id, o.PatientPhone }).FirstOrDefaultAsync();
        if (row == null) return NotFound();
        await Audit("REVEAL_PATIENT_PHONE", "TestSample", row.SampleId, $"Order={row.Id};Status={row.Status}", new[] { row.SampleId, row.Id });
        Response.Headers["Cache-Control"] = "no-store";
        return Ok(new PatientPhoneDto(row.SampleId, row.PatientPhone));
    }
}
