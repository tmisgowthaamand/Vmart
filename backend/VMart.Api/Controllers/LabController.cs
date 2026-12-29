using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using VMart.Core.DTOs;
using VMart.Core.Entities;
using VMart.Core.Interfaces;
using VMart.Infrastructure.Data;
using VMart.Infrastructure.Services;

namespace VMart.Api.Controllers;

/// <summary>
/// Lab (AVMLabs B2B client) endpoints.
/// SECURITY: Strictly scoped by authenticated lab_id. NEVER exposes OutlabRate.
/// </summary>
[ApiController]
[Route("api/lab")]
[Authorize(Roles = UserRoles.Lab)]
public class LabController : ControllerBase
{
    private readonly VMartDbContext _db;
    private readonly IFileStorageService _storage;
    private readonly IInvoicePdfService _pdf;
    private readonly ITokenService _tokens;
    private readonly IAuditService _audit;

    public LabController(VMartDbContext db, IFileStorageService storage, IInvoicePdfService pdf, ITokenService tokens, IAuditService audit)
    {
        _db = db;
        _storage = storage;
        _pdf = pdf;
        _tokens = tokens;
        _audit = audit;
    }

    private string CurrentUserId => User.FindFirstValue(ClaimTypes.NameIdentifier) ?? string.Empty;
    private string CurrentLabId => User.FindFirstValue("lab_id") ?? string.Empty;

    [HttpGet("profile")]
    public async Task<ActionResult<LabDto>> Profile()
    {
        var lab = await _db.Labs.FindAsync(CurrentLabId);
        if (lab == null || !lab.IsActive) return Forbid();
        var due = await GetLabDueAsync(lab.Id);
        return Ok(new LabDto(lab.Id, lab.Name, lab.City, lab.State, lab.Source, lab.ClientCode, lab.Phone, lab.Gstin, lab.CreditLimit, due, lab.IsActive));
    }

    [HttpGet("materials")]
    public async Task<ActionResult<List<MaterialDto>>> Materials([FromQuery] string? q, [FromQuery] string? categoryId)
    {
        var query = _db.Materials.Include(m => m.Photos).Where(m => m.IsActive);
        if (!string.IsNullOrWhiteSpace(categoryId)) query = query.Where(m => m.CategoryId == categoryId);
        var list = await query.OrderBy(m => m.Name).ToListAsync();
        if (!string.IsNullOrWhiteSpace(q))
            list = list.Where(m => m.Name.Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();

        return Ok(list.Select(m => new MaterialDto(m.Id, m.CategoryId, m.Name, m.PackSize, m.HsnCode, m.GstRate, m.PriceExclGst, m.Stock, m.IsActive, m.Photos.OrderBy(p => p.SortOrder).Select(p => p.Id).ToList())).ToList());
    }

    [HttpGet("categories")]
    public async Task<ActionResult<List<CategoryDto>>> Categories() =>
        Ok(await _db.Categories.Select(c => new CategoryDto(c.Id, c.Name, c.Color)).ToListAsync());

    /// <summary>Public partner outlab directory for ordering tests (no phone, bank, or rates).</summary>
    [HttpGet("outlabs")]
    public async Task<ActionResult<List<OutlabPublicDto>>> Outlabs() =>
        Ok(await _db.Outlabs.Where(o => o.IsActive).OrderBy(o => o.Name)
            .Select(o => new OutlabPublicDto(o.Id, o.Name, o.City, o.State, o.Accreditation, o.IsActive))
            .ToListAsync());

    [HttpGet("materials/{id}/photos/{photoId}")]
    public async Task<IActionResult> GetMaterialPhoto(string id, string photoId)
    {
        var photo = await _db.MaterialPhotos.FirstOrDefaultAsync(p => p.Id == photoId && p.MaterialId == id);
        if (photo == null) return NotFound();
        var file = await _storage.OpenPrivateFileAsync(photo.StorageKey);
        if (file == null) return NotFound();
        return File(file.Value.Content, photo.ContentType);
    }

    [HttpGet("payments")]
    public async Task<IActionResult> MyPayments()
    {
        var list = await _db.Payments.Where(p => p.LabId == CurrentLabId)
            .OrderByDescending(p => p.CreatedAtUtc)
            .Select(p => new { p.Id, p.OrderIdsCsv, p.Amount, p.Currency, p.GatewayOrderId, p.GatewayPaymentId, p.Status, p.Method, p.CreatedAtUtc, p.ConfirmedAtUtc })
            .ToListAsync();
        return Ok(list);
    }

    /// <summary>Returns only active, Admin-priced tests from active Outlabs. NEVER exposes OutlabRate.</summary>
    [HttpGet("tests")]
    public async Task<ActionResult<List<TestForLabDto>>> Tests([FromQuery] string? q, [FromQuery] string? outlabId)
    {
        var activeOutlabs = await _db.Outlabs.Where(o => o.IsActive).ToDictionaryAsync(o => o.Id, o => $"{o.Name}, {o.City}");
        var activeIds = activeOutlabs.Keys.ToList();
        var list = await _db.LabTests
            .Where(t => t.IsActive && t.LabPrice != null && activeIds.Contains(t.OutlabId))
            .OrderBy(t => t.Name).ThenBy(t => t.LabPrice)
            .ToListAsync();

        if (!string.IsNullOrWhiteSpace(outlabId)) list = list.Where(t => t.OutlabId == outlabId).ToList();
        if (!string.IsNullOrWhiteSpace(q)) list = list.Where(t => (t.Name + " " + t.Department).Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();

        return Ok(list.Select(t => new TestForLabDto(
            t.Id, t.OutlabId, activeOutlabs.GetValueOrDefault(t.OutlabId, ""), t.Name,
            t.Department, t.SampleAndStorage, t.SacCode, t.GstRate, t.TatDays, t.LabPrice!.Value
        )).ToList());
    }

    [HttpGet("orders/materials")]
    public async Task<ActionResult<List<MaterialOrderDto>>> MyMaterialOrders([FromQuery] int? status)
    {
        var lab = await _db.Labs.FindAsync(CurrentLabId);
        if (lab == null) return Forbid();
        var list = await _db.MaterialOrders.Include(o => o.Items)
            .Where(o => o.LabId == lab.Id)
            .OrderByDescending(o => o.OrderedAtUtc).ToListAsync();
        if (status.HasValue) list = list.Where(o => o.Status == status.Value).ToList();

        return Ok(list.Select(o => MapMaterialOrder(o, $"{lab.Name}, {lab.City}")).ToList());
    }

    [HttpPost("orders/materials")]
    public async Task<ActionResult<MaterialOrderDto>> PlaceMaterialOrder([FromBody] PlaceMaterialOrderRequest req)
    {
        if (req.Items == null || !req.Items.Any()) return BadRequest(new { message = "Cart is empty." });

        await using var tx = await _db.Database.BeginTransactionAsync();
        var lab = await _db.Labs.FindAsync(CurrentLabId);
        if (lab == null || !lab.IsActive) return Forbid();

        var sellerState = await GetSettingAsync("SellerState", VMartConstants.DefaultSellerState);
        var orderId = $"MT-{Random.Shared.Next(3000, 999999)}";
        var orderItems = new List<MaterialOrderItem>();

        foreach (var line in req.Items.GroupBy(i => i.MaterialId).OrderBy(g => g.Key, StringComparer.Ordinal).Select(g => new { MaterialId = g.Key, Quantity = g.Sum(x => x.Quantity) }))
        {
            // Atomic stock decrement prevents overselling under concurrent requests
            var affected = await _db.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE materials SET \"Stock\" = \"Stock\" - {line.Quantity} WHERE \"Id\" = {line.MaterialId} AND \"IsActive\" = true AND \"Stock\" >= {line.Quantity}");
            if (affected == 0)
                return BadRequest(new { message = $"Insufficient stock or unavailable material: {line.MaterialId}." });

            var mat = await _db.Materials.AsNoTracking().FirstAsync(m => m.Id == line.MaterialId);
            var sub = TaxAndCsvHelpers.R2(mat.PriceExclGst * line.Quantity);
            var tax = TaxAndCsvHelpers.R2(sub * mat.GstRate / 100m);
            orderItems.Add(new MaterialOrderItem
            {
                OrderId = orderId, MaterialId = mat.Id, Name = mat.Name, PackSize = mat.PackSize,
                HsnCode = mat.HsnCode, Quantity = line.Quantity, UnitPrice = mat.PriceExclGst,
                GstRate = mat.GstRate, TaxAmount = tax, LineTotal = TaxAndCsvHelpers.R2(sub + tax)
            });
        }

        var totals = TaxAndCsvHelpers.CalculateTotals(orderItems.Select(i => (i.UnitPrice * i.Quantity, i.GstRate)), lab.State, sellerState);
        if (req.PaymentMode == "credit")
        {
            if (lab.CreditLimit <= 0) return BadRequest(new { message = "This lab has no credit limit. Choose Pay now." });
            await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM labs WHERE \"Id\" = {lab.Id} FOR UPDATE");
            var due = await GetLabDueAsync(lab.Id);
            if (due + totals.Total > lab.CreditLimit)
                return BadRequest(new { message = "This order exceeds your available credit limit. Choose Pay now." });
        }

        var order = new MaterialOrder
        {
            Id = orderId, LabId = lab.Id, OrderedAtUtc = DateTime.UtcNow, Status = 0, Paid = false,
            PoNumber = req.PoNumber?.Trim(), BuyerState = lab.State,
            Subtotal = totals.Subtotal, Cgst = totals.Cgst, Sgst = totals.Sgst, Igst = totals.Igst, Total = totals.Total, Items = orderItems
        };
        _db.MaterialOrders.Add(order);
        _db.Invoices.Add(new Invoice
        {
            Id = $"INV-{order.Id}", OrderKind = "m", OrderId = order.Id, LabId = lab.Id,
            SellerState = sellerState, BuyerState = lab.State,
            Subtotal = totals.Subtotal, Cgst = totals.Cgst, Sgst = totals.Sgst, Igst = totals.Igst, Total = totals.Total,
            Paid = false, IssuedAtUtc = order.OrderedAtUtc
        });
        await _db.SaveChangesAsync();
        await tx.CommitAsync();

        return Ok(MapMaterialOrder(order, $"{lab.Name}, {lab.City}"));
    }

    [HttpPost("orders/materials/{id}/cancel")]
    public async Task<IActionResult> CancelMaterialOrder(string id)
    {
        await using var tx = await _db.Database.BeginTransactionAsync();
        var o = await _db.MaterialOrders.Include(x => x.Items).FirstOrDefaultAsync(x => x.Id == id && x.LabId == CurrentLabId);
        if (o == null) return NotFound();
        if (o.Status != 0 || o.Paid) return BadRequest(new { message = "Only unpaid Placed orders can be cancelled." });
        var pendingCsvs = await _db.Payments.Where(p => p.Status == "Created" && p.LabId == CurrentLabId).Select(p => p.OrderIdsCsv).ToListAsync();
        var hasPendingPayment = pendingCsvs.Any(csv => csv.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Contains(o.Id, StringComparer.Ordinal));
        if (hasPendingPayment) return BadRequest(new { message = "A payment is currently pending for this order." });

        foreach (var it in o.Items)
        {
            await _db.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE materials SET \"Stock\" = \"Stock\" + {it.Quantity} WHERE \"Id\" = {it.MaterialId}");
        }
        var inv = await _db.Invoices.FirstOrDefaultAsync(i => i.OrderId == o.Id);
        if (inv != null) _db.Invoices.Remove(inv);
        _db.MaterialOrders.Remove(o);
        await _db.SaveChangesAsync();
        await tx.CommitAsync();
        return NoContent();
    }

    [HttpGet("orders/tests")]
    public async Task<ActionResult<List<TestOrderForLabDto>>> MyTestOrders([FromQuery] int? status)
    {
        var lab = await _db.Labs.FindAsync(CurrentLabId);
        if (lab == null) return Forbid();
        var outs = await _db.Outlabs.ToDictionaryAsync(o => o.Id, o => $"{o.Name}, {o.City}");
        var list = await _db.TestOrders.Include(o => o.Samples)
            .Where(o => o.LabId == lab.Id)
            .OrderByDescending(o => o.OrderedAtUtc).ToListAsync();
        if (status.HasValue) list = list.Where(o => o.Samples.Any(s => s.Status == status.Value)).ToList();

        await _audit.LogAsync(CurrentUserId, UserRoles.Lab, "VIEW_TEST_ORDERS", "TestOrder", lab.Id, $"Count={list.Count}", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(list.Select(o => MapTestOrderForLab(o, $"{lab.Name}, {lab.City}", outs)).ToList());
    }

    [HttpPost("orders/tests/{id}/cancel")]
    public async Task<IActionResult> CancelTestOrder(string id)
    {
        await using var tx = await _db.Database.BeginTransactionAsync();
        await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM test_orders WHERE \"Id\" = {id} AND \"LabId\" = {CurrentLabId} FOR UPDATE");
        var o = await _db.TestOrders.Include(x => x.Samples).FirstOrDefaultAsync(x => x.Id == id && x.LabId == CurrentLabId);
        if (o == null) return NotFound();
        if (o.Paid || o.Samples.Any(s => s.Status != 0))
            return BadRequest(new { message = "Only unpaid orders with all samples in Ordered status can be cancelled." });
        var pendingCsvs = await _db.Payments.Where(p => p.Status == "Created" && p.LabId == CurrentLabId).Select(p => p.OrderIdsCsv).ToListAsync();
        var hasPendingPayment = pendingCsvs.Any(csv => csv.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Contains(o.Id, StringComparer.Ordinal));
        if (hasPendingPayment) return BadRequest(new { message = "A payment is currently pending for this order." });

        var inv = await _db.Invoices.FirstOrDefaultAsync(i => i.OrderId == o.Id);
        if (inv != null) _db.Invoices.Remove(inv);
        _db.TestOrders.Remove(o);
        await _db.SaveChangesAsync();
        await tx.CommitAsync();
        await _audit.LogAsync(CurrentUserId, UserRoles.Lab, "CANCEL_TEST_ORDER", "TestOrder", id, null, HttpContext.Connection.RemoteIpAddress?.ToString());
        return NoContent();
    }

    [HttpPost("orders/tests")]
    public async Task<ActionResult<TestOrderForLabDto>> PlaceTestOrder([FromBody] PlaceTestOrderRequest req)
    {
        if (req.TestIds == null || !req.TestIds.Any()) return BadRequest(new { message = "Select at least one test." });
        if (!req.Patient.ConsentGiven) return BadRequest(new { message = "Patient consent is required." });
        var distinctIds = req.TestIds.Distinct().ToList();
        if (distinctIds.Count != req.TestIds.Count) return BadRequest(new { message = "Duplicate test IDs in request." });

        await using var tx = await _db.Database.BeginTransactionAsync();
        var lab = await _db.Labs.FindAsync(CurrentLabId);
        if (lab == null || !lab.IsActive) return Forbid();

        var sellerState = await GetSettingAsync("SellerState", VMartConstants.DefaultSellerState);
        var activeOutlabs = await _db.Outlabs.Where(o => o.IsActive).ToDictionaryAsync(o => o.Id, o => $"{o.Name}, {o.City}");
        var activeIds = activeOutlabs.Keys.ToList();
        var selectedTests = await _db.LabTests
            .Where(t => distinctIds.Contains(t.Id) && t.IsActive && t.LabPrice != null && activeIds.Contains(t.OutlabId))
            .ToListAsync();

        if (selectedTests.Count != distinctIds.Count)
            return BadRequest(new { message = "One or more selected tests are unavailable or awaiting Admin pricing." });

        // Prevent duplicate test names in one order
        if (selectedTests.Select(t => t.Name.ToLowerInvariant()).Distinct().Count() != selectedTests.Count)
            return BadRequest(new { message = "Cannot select the same test from multiple outlabs in one order." });

        var orderId = $"TS-{Random.Shared.Next(3000, 999999)}";
        var samples = selectedTests.Select((t, idx) => new TestSample
        {
            SampleId = $"{orderId.Replace("TS-", "S")}-{idx + 1}", OrderId = orderId, TestId = t.Id,
            OutlabId = t.OutlabId, TestName = t.Name, SampleAndStorage = t.SampleAndStorage,
            SacCode = t.SacCode, GstRate = t.GstRate, LabPrice = t.LabPrice!.Value, OutlabRate = t.OutlabRate,
            Status = 0
        }).ToList();

        var totals = TaxAndCsvHelpers.CalculateTotals(samples.Select(s => (s.LabPrice, s.GstRate)), lab.State, sellerState);
        if (req.PaymentMode == "credit")
        {
            if (lab.CreditLimit <= 0) return BadRequest(new { message = "This lab has no credit limit. Choose Pay now." });
            await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM labs WHERE \"Id\" = {lab.Id} FOR UPDATE");
            var due = await GetLabDueAsync(lab.Id);
            if (due + totals.Total > lab.CreditLimit)
                return BadRequest(new { message = "This order exceeds your available credit limit. Choose Pay now." });
        }

        var order = new TestOrder
        {
            Id = orderId, LabId = lab.Id, OrderedAtUtc = DateTime.UtcNow, Paid = false, BuyerState = lab.State,
            PatientName = req.Patient.Name.Trim(), PatientAge = req.Patient.Age, PatientSex = req.Patient.Sex.Trim(),
            PatientPhone = (req.Patient.Phone ?? "").Trim(), SampleReference = req.Patient.SampleReference.Trim(),
            ReferringDoctor = (req.Patient.ReferringDoctor ?? "").Trim(), PatientConsentGiven = true,
            Subtotal = totals.Subtotal, Cgst = totals.Cgst, Sgst = totals.Sgst, Igst = totals.Igst, Total = totals.Total, Samples = samples
        };
        _db.TestOrders.Add(order);
        _db.Invoices.Add(new Invoice
        {
            Id = $"INV-{order.Id}", OrderKind = "t", OrderId = order.Id, LabId = lab.Id,
            SellerState = sellerState, BuyerState = lab.State,
            Subtotal = totals.Subtotal, Cgst = totals.Cgst, Sgst = totals.Sgst, Igst = totals.Igst, Total = totals.Total,
            Paid = false, IssuedAtUtc = order.OrderedAtUtc
        });
        await _db.SaveChangesAsync();
        await tx.CommitAsync();

        return Ok(MapTestOrderForLab(order, $"{lab.Name}, {lab.City}", activeOutlabs));
    }

    [HttpGet("invoices")]
    public async Task<ActionResult<List<InvoiceDto>>> MyInvoices()
    {
        return Ok(await _db.Invoices.Where(i => i.LabId == CurrentLabId)
            .OrderByDescending(i => i.IssuedAtUtc)
            .Select(i => new InvoiceDto(i.Id, i.OrderKind, i.OrderId, i.LabId, i.SellerState, i.BuyerState,
                i.SellerState == i.BuyerState, i.Subtotal, i.Cgst, i.Sgst, i.Igst, i.Total, i.Paid, i.PaymentMethod, i.IssuedAtUtc))
            .ToListAsync());
    }

    [HttpGet("invoices/{invoiceId}/pdf")]
    public async Task<IActionResult> DownloadInvoicePdf(string invoiceId)
    {
        var inv = await _db.Invoices.FirstOrDefaultAsync(i => i.Id == invoiceId && i.LabId == CurrentLabId);
        if (inv == null) return NotFound();
        var lab = await _db.Labs.FindAsync(inv.LabId);
        if (lab == null) return NotFound();

        MaterialOrder? mo = null;
        TestOrder? to = null;
        if (inv.OrderKind == "m") mo = await _db.MaterialOrders.Include(x => x.Items).FirstOrDefaultAsync(x => x.Id == inv.OrderId);
        else to = await _db.TestOrders.Include(x => x.Samples).FirstOrDefaultAsync(x => x.Id == inv.OrderId);

        var sName = await GetSettingAsync("SellerName", VMartConstants.DefaultSellerName);
        var sAddr = await GetSettingAsync("SellerAddress", VMartConstants.DefaultSellerAddress);
        var sGstin = await GetSettingAsync("SellerGstin", VMartConstants.DefaultSellerGstin);
        var bytes = _pdf.GenerateInvoicePdf(inv, lab, sName, sAddr, sGstin, mo, to);
        await _audit.LogAsync(CurrentUserId, UserRoles.Lab, "DOWNLOAD_INVOICE", "Invoice", inv.Id, null, HttpContext.Connection.RemoteIpAddress?.ToString());
        return File(bytes, "application/pdf", $"{inv.Id}.pdf");
    }

    [HttpGet("samples/{sampleId}/report-link")]
    public async Task<ActionResult<ReportLinkResponse>> GetReportLink(string sampleId)
    {
        var owns = await _db.TestOrders.Where(o => o.LabId == CurrentLabId).AnyAsync(o => o.Samples.Any(s => s.SampleId == sampleId && s.Status == 4));
        if (!owns) return NotFound(new { message = "Report not found or not ready." });

        var ttl = TimeSpan.FromMinutes(15);
        var token = _tokens.CreateReportDownloadToken(sampleId, CurrentUserId, UserRoles.Lab, ttl);
        await _audit.LogAsync(CurrentUserId, UserRoles.Lab, "CREATE_REPORT_LINK", "TestSample", sampleId, null, HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(new ReportLinkResponse(sampleId, $"/api/reports/download?token={Uri.EscapeDataString(token)}", DateTime.UtcNow.Add(ttl)));
    }

    private async Task<decimal> GetLabDueAsync(string labId)
    {
        var mat = await _db.MaterialOrders.Where(o => o.LabId == labId && !o.Paid).SumAsync(o => o.Total);
        var test = await _db.TestOrders.Where(o => o.LabId == labId && !o.Paid).SumAsync(o => o.Total);
        return TaxAndCsvHelpers.R2(mat + test);
    }

    private async Task<string> GetSettingAsync(string key, string fallback) =>
        (await _db.AppSettings.FindAsync(key))?.Value ?? fallback;

    private static MaterialOrderDto MapMaterialOrder(MaterialOrder o, string labName) => new(
        o.Id, o.LabId, labName, o.OrderedAtUtc, o.Status, TaxAndCsvHelpers.GetMaterialOrderStatusLabel(o.Status),
        o.Paid, o.PaymentMethod, o.PoNumber,
        new OrderTotalsDto(o.Subtotal, TaxAndCsvHelpers.R2(o.Cgst + o.Sgst + o.Igst), o.Cgst, o.Sgst, o.Igst, o.Total, o.Igst == 0),
        o.Items.Select(i => new MaterialOrderItemDto(i.MaterialId, i.Name, i.PackSize, i.HsnCode, i.Quantity, i.UnitPrice, i.GstRate, i.TaxAmount, i.LineTotal)).ToList()
    );

    private static TestOrderForLabDto MapTestOrderForLab(TestOrder o, string labName, Dictionary<string, string> outs) => new(
        o.Id, o.LabId, labName, o.OrderedAtUtc, o.Paid, o.PaymentMethod,
        TaxAndCsvHelpers.GetTestOrderStatusLabel(o.Samples),
        o.PatientName, o.PatientAge, o.PatientSex, o.PatientPhone, o.SampleReference, o.ReferringDoctor,
        new OrderTotalsDto(o.Subtotal, TaxAndCsvHelpers.R2(o.Cgst + o.Sgst + o.Igst), o.Cgst, o.Sgst, o.Igst, o.Total, o.Igst == 0),
        o.Samples.Select(s => new TestSampleForLabDto(
            s.SampleId, s.TestName, s.SampleAndStorage, s.SacCode, s.GstRate,
            s.OutlabId, outs.GetValueOrDefault(s.OutlabId, ""), s.LabPrice,
            s.Status, TaxAndCsvHelpers.GetSampleStatusLabel(s.Status), s.RejectionReason,
            s.ResultSummary, !string.IsNullOrEmpty(s.ReportStorageKey) || !string.IsNullOrEmpty(s.ResultSummary)
        )).ToList()
    );
}
