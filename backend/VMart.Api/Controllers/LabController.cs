using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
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
using VMart.Core.Validation;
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
[ProducesResponseType(StatusCodes.Status401Unauthorized)]
[ProducesResponseType(StatusCodes.Status403Forbidden)]
public class LabController : ControllerBase
{
    private readonly VMartDbContext _db;
    private readonly IFileStorageService _storage;
    private readonly IInvoicePdfService _pdf;
    private readonly ITokenService _tokens;
    private readonly IAuditService _audit;
    private readonly DocumentNumberService _numbers;
    private readonly PaymentGatewayOptions _payOptions;
    private readonly IHostEnvironment _env;
    private readonly ReportLinkOptions _reportLinks;

    /// <summary>Creates the controller.</summary>
    public LabController(VMartDbContext db, IFileStorageService storage, IInvoicePdfService pdf, ITokenService tokens, IAuditService audit,
        DocumentNumberService numbers, PaymentGatewayOptions payOptions, IHostEnvironment env, ReportLinkOptions reportLinks)
    {
        _reportLinks = reportLinks;
        _env = env;
        _db = db;
        _storage = storage;
        _pdf = pdf;
        _tokens = tokens;
        _audit = audit;
        _numbers = numbers;
        _payOptions = payOptions;
    }

    private string CurrentUserId => User.FindFirstValue(ClaimTypes.NameIdentifier) ?? string.Empty;
    private string CurrentLabId => User.FindFirstValue("lab_id") ?? string.Empty;
    private string? Ip => HttpContext.Connection.RemoteIpAddress?.ToString();

    private Task Audit(string action, string entityType, string entityId, string? details = null, IReadOnlyCollection<string>? itemIds = null) =>
        _audit.LogAsync(new AuditEntry(CurrentUserId, UserRoles.Lab, action, entityType, entityId, details, itemIds));

    /// <summary>The lab's profile: credit limit, credit due (unpaid credit orders minus credit notes), pay-now amount pending, credit balance and GST state code.</summary>
    [HttpGet("profile")]
    [ProducesResponseType(typeof(LabDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<LabDto>> Profile()
    {
        var lab = await _db.Labs.FindAsync(CurrentLabId);
        if (lab == null || !lab.IsActive) return Forbid();
        var due = await OrderFinance.CreditDueAsync(_db, lab.Id);
        var pending = (await OrderFinance.DueByLabAsync(_db, PaymentModes.Now, lab.Id)).GetValueOrDefault(lab.Id);
        return Ok(new LabDto(lab.Id, lab.Name, lab.City, lab.State, lab.Source, lab.ClientCode, lab.Phone, lab.Gstin, lab.CreditLimit, due, lab.IsActive,
            GstDocuments.BuyerStateCodeOf(lab), lab.CreditBalance, pending));
    }

    /// <summary>Active materials (shown to labs). Optional q (name/HSN), categoryId and paging (X-Total-Count).</summary>
    [HttpGet("materials")]
    [ProducesResponseType(typeof(List<MaterialDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<MaterialDto>>> Materials([FromQuery] string? q, [FromQuery] string? categoryId, [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var query = _db.Materials.AsNoTracking().Include(m => m.Photos).Where(m => m.IsActive);
        if (!string.IsNullOrWhiteSpace(categoryId)) query = query.Where(m => m.CategoryId == categoryId);
        if (!string.IsNullOrWhiteSpace(q))
        {
            var pat = Paging.Contains(q);
            query = query.Where(m => EF.Functions.ILike(m.Name, pat) || EF.Functions.ILike(m.HsnCode, pat));
        }
        var list = await query.OrderBy(m => m.Name).ThenBy(m => m.Id).ToPageAsync(page, pageSize, Response);
        return Ok(list.Select(m => new MaterialDto(m.Id, m.CategoryId, m.Name, m.PackSize, m.HsnCode, m.GstRate, m.PriceExclGst, m.Stock, m.IsActive, m.Photos.OrderBy(p => p.SortOrder).Select(p => p.Id).ToList())).ToList());
    }

    /// <summary>Material categories.</summary>
    [HttpGet("categories")]
    [ProducesResponseType(typeof(List<CategoryDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<CategoryDto>>> Categories() =>
        Ok(await _db.Categories.Select(c => new CategoryDto(c.Id, c.Name, c.Color)).ToListAsync());

    /// <summary>Public partner outlab directory for ordering tests (no phone, bank, or rates).</summary>
    [HttpGet("outlabs")]
    [ProducesResponseType(typeof(List<OutlabPublicDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<OutlabPublicDto>>> Outlabs() =>
        Ok(await _db.Outlabs.Where(o => o.IsActive).OrderBy(o => o.Name)
            .Select(o => new OutlabPublicDto(o.Id, o.Name, o.City, o.State, o.Accreditation, o.IsActive))
            .ToListAsync());

    /// <summary>A photo of an active material (BC-24: photos of hidden materials are not served to labs).</summary>
    [HttpGet("materials/{id}/photos/{photoId}")]
    [ProducesResponseType(typeof(FileStreamResult), StatusCodes.Status200OK, "image/jpeg", "image/png")]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetMaterialPhoto(string id, string photoId)
    {
        var photo = await _db.MaterialPhotos.AsNoTracking()
            .FirstOrDefaultAsync(p => p.Id == photoId && p.MaterialId == id && _db.Materials.Any(m => m.Id == id && m.IsActive));
        if (photo == null) return NotFound();
        var file = await _storage.OpenPrivateFileAsync(photo.StorageKey);
        if (file == null) return NotFound();
        return File(file.Value.Content, photo.ContentType);
    }

    /// <summary>The lab's payments (gateway and manual). orderIdsCsv is kept for older clients.</summary>
    [HttpGet("payments")]
    [ProducesResponseType(typeof(List<PaymentDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<PaymentDto>>> MyPayments()
    {
        var list = await _db.Payments.AsNoTracking().Include(p => p.Orders).Where(p => p.LabId == CurrentLabId)
            .OrderByDescending(p => p.CreatedAtUtc).ToListAsync();
        return Ok(list.Select(p =>
        {
            var ids = p.Orders.Select(o => o.OrderId).OrderBy(x => x, StringComparer.Ordinal).ToList();
            return new PaymentDto(p.Id, ids, string.Join(",", ids), p.Amount, p.Currency, p.Provider, p.GatewayOrderId, p.GatewayPaymentId,
                p.Status, p.Method, p.Reference, p.CreatedAtUtc, p.ConfirmedAtUtc);
        }).ToList());
    }

    /// <summary>Returns only active, Admin-priced tests from active Outlabs. NEVER exposes OutlabRate.</summary>
    [HttpGet("tests")]
    [ProducesResponseType(typeof(List<TestForLabDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<TestForLabDto>>> Tests([FromQuery] string? q, [FromQuery] string? outlabId, [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var activeOutlabs = await _db.Outlabs.Where(o => o.IsActive).ToDictionaryAsync(o => o.Id, o => $"{o.Name}, {o.City}");
        var activeIds = activeOutlabs.Keys.ToList();
        var query = _db.LabTests.AsNoTracking().Where(t => t.IsActive && t.LabPrice != null && activeIds.Contains(t.OutlabId));
        if (!string.IsNullOrWhiteSpace(outlabId)) query = query.Where(t => t.OutlabId == outlabId);
        if (!string.IsNullOrWhiteSpace(q))
        {
            var pat = Paging.Contains(q);
            query = query.Where(t => EF.Functions.ILike(t.Name, pat) || EF.Functions.ILike(t.Department, pat));
        }
        var list = await query.OrderBy(t => t.Name).ThenBy(t => t.LabPrice).ThenBy(t => t.Id).ToPageAsync(page, pageSize, Response);

        return Ok(list.Select(t => new TestForLabDto(
            t.Id, t.OutlabId, activeOutlabs.GetValueOrDefault(t.OutlabId, ""), t.Name,
            t.Department, t.SampleAndStorage, t.SacCode, t.GstRate, t.TatDays, t.LabPrice!.Value
        )).ToList());
    }

    /// <summary>The lab's material orders with payment mode, payment status, invoice number, amount due and credit notes.</summary>
    [HttpGet("orders/materials")]
    [ProducesResponseType(typeof(List<MaterialOrderDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<MaterialOrderDto>>> MyMaterialOrders([FromQuery] int? status, [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var lab = await _db.Labs.FindAsync(CurrentLabId);
        if (lab == null) return Forbid();
        var query = _db.MaterialOrders.AsNoTracking().Include(o => o.Items).Where(o => o.LabId == lab.Id);
        if (status.HasValue) query = query.Where(o => o.Status == status.Value);
        var list = await query.OrderByDescending(o => o.OrderedAtUtc).ThenBy(o => o.Id).ToPageAsync(page, pageSize, Response);
        var f = await BillingSupport.OrderFinanceContext.LoadAsync(_db, list.Select(o => o.Id));
        return Ok(list.Select(o => BillingSupport.MapMaterialOrder(o, $"{lab.Name}, {lab.City}", f)).ToList());
    }

    /// <summary>
    /// Places a material order. PaymentMode "credit" needs CreditLimit &gt; 0 and (credit due + total) &lt;= limit.
    /// PaymentMode "now" creates a payment-pending order: not processed until the gateway webhook confirms payment,
    /// and cancelled automatically (stock restored) after PaymentGateway:PendingOrderMinutes.
    /// The GST invoice (number from the FY series) is issued in the same transaction.
    /// </summary>
    [HttpPost("orders/materials")]
    [ProducesResponseType(typeof(MaterialOrderDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    [ProducesResponseType(StatusCodes.Status503ServiceUnavailable)]
    public async Task<ActionResult<MaterialOrderDto>> PlaceMaterialOrder([FromBody] PlaceMaterialOrderRequest req)
    {
        if (req.Items == null || !req.Items.Any()) return BadRequest(new { message = "Cart is empty." });
        if (req.Items.Count > 200) return BadRequest(new { message = "Too many lines in one order (max 200)." });
        if (req.PoNumber != null && req.PoNumber.Trim().Length > 50) return BadRequest(new { message = "PO number must be at most 50 characters." });

        await using var tx = await _db.Database.BeginTransactionAsync();
        var lab = await _db.Labs.FindAsync(CurrentLabId);
        if (lab == null || !lab.IsActive) return Forbid();

        var seller = await SellerProfile.LoadAsync(_db);
        var buyerCode = GstDocuments.BuyerStateCodeOf(lab);
        if (string.IsNullOrEmpty(buyerCode)) return Conflict(new { message = "Your lab's GST state is not set. Please contact Admin." });
        if (string.IsNullOrEmpty(seller.StateCode)) return Conflict(new { message = "Seller GST state is not configured. Please contact Admin." });
        var issueError = BillingSupport.CheckCanIssue(this, seller, _env, req.PaymentMode, _payOptions);
        if (issueError != null) return issueError;
        var isIntra = TaxAndCsvHelpers.IsIntraState(seller.StateCode, buyerCode);

        if (req.PaymentMode == PaymentModes.Credit && lab.CreditLimit <= 0)
            return BadRequest(new { message = "This lab has no credit limit. Choose Pay now." });

        var orderId = await _numbers.NextMaterialOrderIdAsync();
        var inputs = new List<TaxAndCsvHelpers.TaxLineInput>();
        var mats = new List<Material>();

        foreach (var line in req.Items.GroupBy(i => i.MaterialId).OrderBy(g => g.Key, StringComparer.Ordinal).Select(g => new { MaterialId = g.Key, Quantity = g.Sum(x => x.Quantity) }))
        {
            // Atomic stock decrement prevents overselling under concurrent requests
            var affected = await _db.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE materials SET \"Stock\" = \"Stock\" - {line.Quantity} WHERE \"Id\" = {line.MaterialId} AND \"IsActive\" = true AND \"Stock\" >= {line.Quantity}");
            if (affected == 0)
                return BadRequest(new { message = $"Insufficient stock or unavailable material: {line.MaterialId}." });

            var mat = await _db.Materials.AsNoTracking().FirstAsync(m => m.Id == line.MaterialId);
            mats.Add(mat);
            inputs.Add(new TaxAndCsvHelpers.TaxLineInput(mat.Id, $"[{mat.Id}] {mat.Name}, {mat.PackSize}", mat.HsnCode, line.Quantity, mat.PriceExclGst, mat.GstRate));
        }

        var (lines, totals) = TaxAndCsvHelpers.ComputeTax(inputs, isIntra);
        if (req.PaymentMode == PaymentModes.Credit)
        {
            await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM labs WHERE \"Id\" = {lab.Id} FOR UPDATE");
            var due = await OrderFinance.CreditDueAsync(_db, lab.Id);
            if (due + totals.Total > lab.CreditLimit)
                return BadRequest(new { message = "This order exceeds your available credit limit. Choose Pay now." });
        }

        var now = DateTime.UtcNow;
        var orderItems = lines.Select((l, idx) => new MaterialOrderItem
        {
            OrderId = orderId, MaterialId = mats[idx].Id, Name = mats[idx].Name, PackSize = mats[idx].PackSize,
            HsnCode = mats[idx].HsnCode, Quantity = (int)l.Input.Quantity, UnitPrice = l.Input.UnitPrice,
            GstRate = l.Input.GstRate, TaxAmount = l.TaxAmount, LineTotal = l.LineTotal
        }).ToList();

        var order = new MaterialOrder
        {
            Id = orderId, LabId = lab.Id, OrderedAtUtc = now, Status = 0, Paid = false,
            PaymentMode = req.PaymentMode,
            PaymentExpiresAtUtc = req.PaymentMode == PaymentModes.Now ? now.Add(_payOptions.PendingWindow) : null,
            PoNumber = string.IsNullOrWhiteSpace(req.PoNumber) ? null : req.PoNumber.Trim(), BuyerState = lab.State,
            Subtotal = totals.Subtotal, Cgst = totals.Cgst, Sgst = totals.Sgst, Igst = totals.Igst, Total = totals.Total, Items = orderItems
        };
        _db.MaterialOrders.Add(order);

        var (number, fy) = await _numbers.NextInvoiceNumberAsync(now);
        var invoice = GstDocuments.BuildInvoice(OrderKinds.Material, order.Id, lab, seller, number, fy, now, lines, isIntra);
        _db.Invoices.Add(invoice);
        await _db.SaveChangesAsync();
        await _audit.LogAsync(CurrentUserId, UserRoles.Lab, "CREATE_MATERIAL_ORDER", "MaterialOrder", order.Id,
            $"Invoice={invoice.InvoiceNumber};Mode={order.PaymentMode};Total={order.Total};Lines={orderItems.Count}", Ip);
        await tx.CommitAsync();

        var f = new BillingSupport.OrderFinanceContext(new() { [order.Id] = (invoice.Id, invoice.InvoiceNumber) }, new());
        return Ok(BillingSupport.MapMaterialOrder(order, $"{lab.Name}, {lab.City}", f));
    }

    /// <summary>Soft-cancels an unpaid Placed order (stock restored, invoice marked Cancelled). Nothing is deleted.</summary>
    [HttpPost("orders/materials/{id}/cancel")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> CancelMaterialOrder(string id)
    {
        await using var tx = await _db.Database.BeginTransactionAsync();
        await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM material_orders WHERE \"Id\" = {id} AND \"LabId\" = {CurrentLabId} FOR UPDATE");
        var o = await _db.MaterialOrders.Include(x => x.Items).FirstOrDefaultAsync(x => x.Id == id && x.LabId == CurrentLabId);
        if (o == null) return NotFound();
        if (o.CancelledAtUtc.HasValue) return Conflict(new { message = "This order is already cancelled." });
        if (o.Status != 0 || o.Paid) return Conflict(new { message = "Only unpaid Placed orders can be cancelled." });
        if (await OrderFinance.HasOpenGatewayPaymentAsync(_db, new[] { o.Id }, _payOptions.PendingWindow))
            return Conflict(new { message = "A payment is currently pending for this order." });

        await OrderCancellation.CancelMaterialOrderAsync(_db, o, CancelReasons.ByLab, DateTime.UtcNow);
        await _db.SaveChangesAsync();
        await _audit.LogAsync(CurrentUserId, UserRoles.Lab, "CANCEL_MATERIAL_ORDER", "MaterialOrder", o.Id, $"Total={o.Total};StockRestored=true", Ip);
        await tx.CommitAsync();
        return NoContent();
    }

    /// <summary>
    /// Reorder proposal for one of the lab's earlier material orders (BC-18). Returns the items that are still active
    /// and in stock with quantity = min(previous quantity, current stock) and current prices; hidden or out-of-stock
    /// materials are listed in unavailable. No order is created: put the items in the cart and place the order as usual.
    /// </summary>
    [HttpPost("orders/materials/{id}/reorder")]
    [ProducesResponseType(typeof(ReorderResultDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<ReorderResultDto>> ReorderMaterialOrder(string id)
    {
        var o = await _db.MaterialOrders.AsNoTracking().Include(x => x.Items).FirstOrDefaultAsync(x => x.Id == id && x.LabId == CurrentLabId);
        if (o == null) return NotFound();
        var previous = o.Items.GroupBy(i => i.MaterialId).Select(g => (MaterialId: g.Key, Quantity: g.Sum(x => x.Quantity))).ToList();
        var ids = previous.Select(p => p.MaterialId).ToList();
        var mats = await _db.Materials.AsNoTracking().Where(m => ids.Contains(m.Id) && m.IsActive).ToDictionaryAsync(m => m.Id);
        var items = new List<ReorderItemDto>();
        var unavailable = new List<string>();
        foreach (var p in previous)
        {
            if (!mats.TryGetValue(p.MaterialId, out var m) || m.Stock <= 0) { unavailable.Add(p.MaterialId); continue; }
            var qty = Math.Min(p.Quantity, m.Stock);
            items.Add(new ReorderItemDto(m.Id, m.Name, m.PackSize, p.Quantity, qty, m.Stock, m.PriceExclGst, m.GstRate, qty < p.Quantity));
        }
        return Ok(new ReorderResultDto(o.Id, items, unavailable));
    }

    /// <summary>
    /// The lab's orders that can be paid online now (BC-18): not paid, not cancelled, amount due &gt; 0, pay-now window
    /// still open, and no online payment in progress. Use the ids with POST /api/payments/initiate.
    /// </summary>
    [HttpGet("payable-orders")]
    [ProducesResponseType(typeof(List<PayableOrderDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<PayableOrderDto>>> PayableOrders()
    {
        var labId = CurrentLabId;
        var now = DateTime.UtcNow;
        var mat = await _db.MaterialOrders.AsNoTracking().Where(o => o.LabId == labId && !o.Paid && o.CancelledAtUtc == null)
            .Select(o => new { o.Id, Kind = OrderKinds.Material, o.PaymentMode, o.Total, o.OrderedAtUtc, o.PaymentExpiresAtUtc }).ToListAsync();
        var tst = await _db.TestOrders.AsNoTracking().Where(o => o.LabId == labId && !o.Paid && o.CancelledAtUtc == null)
            .Select(o => new { o.Id, Kind = OrderKinds.Test, o.PaymentMode, o.Total, o.OrderedAtUtc, o.PaymentExpiresAtUtc }).ToListAsync();
        var all = mat.Concat(tst)
            .Where(o => !(o.PaymentMode == PaymentModes.Now && o.PaymentExpiresAtUtc.HasValue && o.PaymentExpiresAtUtc <= now))
            .ToList();
        var ids = all.Select(o => o.Id).ToList();
        var credits = await OrderFinance.CreditNotesByOrderAsync(_db, ids);
        var open = ids.Count == 0 ? new HashSet<string>() : (await OrderFinance.OpenGatewayPayments(_db, ids, _payOptions.PendingWindow)
            .SelectMany(p => p.Orders.Select(po => po.OrderId)).ToListAsync()).ToHashSet();
        var list = all.Where(o => !open.Contains(o.Id))
            .Select(o => new PayableOrderDto(o.Id, o.Kind, o.PaymentMode,
                OrderFinance.AmountDueOf(false, null, o.Total, credits.TryGetValue(o.Id, out var c) ? c.ReducingDue : 0m),
                o.OrderedAtUtc, o.PaymentExpiresAtUtc))
            .Where(o => o.AmountDue > 0)
            .OrderBy(o => o.OrderedAtUtc).ThenBy(o => o.Id, StringComparer.Ordinal)
            .ToList();
        return Ok(list);
    }

    /// <summary>The lab's test orders (patient details, lab prices only) with payment status, invoice number and amount due.</summary>
    [HttpGet("orders/tests")]
    [ProducesResponseType(typeof(List<TestOrderForLabDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<TestOrderForLabDto>>> MyTestOrders([FromQuery] int? status, [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var lab = await _db.Labs.FindAsync(CurrentLabId);
        if (lab == null) return Forbid();
        var outs = await _db.Outlabs.ToDictionaryAsync(o => o.Id, o => $"{o.Name}, {o.City}");
        var query = _db.TestOrders.AsNoTracking().Include(o => o.Samples).Where(o => o.LabId == lab.Id);
        if (status.HasValue) query = query.Where(o => o.Samples.Any(s => s.Status == status.Value));
        var list = await query.OrderByDescending(o => o.OrderedAtUtc).ThenBy(o => o.Id).ToPageAsync(page, pageSize, Response);
        var f = await BillingSupport.OrderFinanceContext.LoadAsync(_db, list.Select(o => o.Id));

        // BC-10: every order (patient) and sample exposed is recorded.
        await Audit("VIEW_TEST_ORDERS", "TestOrder", lab.Id, $"Returned={list.Count};Status={status}",
            list.Select(o => o.Id).Concat(list.SelectMany(o => o.Samples.Select(s => s.SampleId))).ToList());
        return Ok(list.Select(o => BillingSupport.MapTestOrderForLab(o, $"{lab.Name}, {lab.City}", outs, f)).ToList());
    }

    /// <summary>Soft-cancels an unpaid order whose samples are all still Ordered (invoice marked Cancelled).</summary>
    [HttpPost("orders/tests/{id}/cancel")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> CancelTestOrder(string id)
    {
        await using var tx = await _db.Database.BeginTransactionAsync();
        await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM test_orders WHERE \"Id\" = {id} AND \"LabId\" = {CurrentLabId} FOR UPDATE");
        var o = await _db.TestOrders.Include(x => x.Samples).FirstOrDefaultAsync(x => x.Id == id && x.LabId == CurrentLabId);
        if (o == null) return NotFound();
        if (o.CancelledAtUtc.HasValue) return Conflict(new { message = "This order is already cancelled." });
        if (o.Paid || o.Samples.Any(s => s.Status != 0))
            return Conflict(new { message = "Only unpaid orders with all samples in Ordered status can be cancelled." });
        if (await OrderFinance.HasOpenGatewayPaymentAsync(_db, new[] { o.Id }, _payOptions.PendingWindow))
            return Conflict(new { message = "A payment is currently pending for this order." });

        await OrderCancellation.CancelTestOrderAsync(_db, o, CancelReasons.ByLab, DateTime.UtcNow);
        await _db.SaveChangesAsync();
        await _audit.LogAsync(CurrentUserId, UserRoles.Lab, "CANCEL_TEST_ORDER", "TestOrder", id,
            $"Total={o.Total};Samples={string.Join(",", o.Samples.Select(s => s.SampleId))}", Ip);
        await tx.CommitAsync();
        return NoContent();
    }

    /// <summary>
    /// Places a test/service order (one patient, one sample per test). Same payment rules as material orders:
    /// pay-now orders are hidden from outlabs until the webhook marks them paid and expire if unpaid.
    /// </summary>
    [HttpPost("orders/tests")]
    [ProducesResponseType(typeof(TestOrderForLabDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    [ProducesResponseType(StatusCodes.Status503ServiceUnavailable)]
    public async Task<ActionResult<TestOrderForLabDto>> PlaceTestOrder([FromBody] PlaceTestOrderRequest req)
    {
        if (req.TestIds == null || !req.TestIds.Any()) return BadRequest(new { message = "Select at least one test." });
        if (req.TestIds.Count > 50) return BadRequest(new { message = "Too many tests in one order (max 50)." });
        if (!req.Patient.ConsentGiven) return BadRequest(new { message = "Patient consent is required." });
        var distinctIds = req.TestIds.Distinct().ToList();
        if (distinctIds.Count != req.TestIds.Count) return BadRequest(new { message = "Duplicate test IDs in request." });

        await using var tx = await _db.Database.BeginTransactionAsync();
        var lab = await _db.Labs.FindAsync(CurrentLabId);
        if (lab == null || !lab.IsActive) return Forbid();

        var seller = await SellerProfile.LoadAsync(_db);
        var buyerCode = GstDocuments.BuyerStateCodeOf(lab);
        if (string.IsNullOrEmpty(buyerCode)) return Conflict(new { message = "Your lab's GST state is not set. Please contact Admin." });
        if (string.IsNullOrEmpty(seller.StateCode)) return Conflict(new { message = "Seller GST state is not configured. Please contact Admin." });
        var issueError = BillingSupport.CheckCanIssue(this, seller, _env, req.PaymentMode, _payOptions);
        if (issueError != null) return issueError;
        var isIntra = TaxAndCsvHelpers.IsIntraState(seller.StateCode, buyerCode);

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

        if (req.PaymentMode == PaymentModes.Credit && lab.CreditLimit <= 0)
            return BadRequest(new { message = "This lab has no credit limit. Choose Pay now." });

        var orderId = await _numbers.NextTestOrderIdAsync();
        var samples = selectedTests.Select((t, idx) => new TestSample
        {
            SampleId = $"{orderId.Replace("TS-", "S")}-{idx + 1}", OrderId = orderId, TestId = t.Id,
            OutlabId = t.OutlabId, TestName = t.Name, SampleAndStorage = t.SampleAndStorage,
            SacCode = t.SacCode, GstRate = t.GstRate, LabPrice = t.LabPrice!.Value, OutlabRate = t.OutlabRate,
            Status = 0
        }).ToList();

        var (lines, totals) = TaxAndCsvHelpers.ComputeTax(
            samples.Select(s => new TaxAndCsvHelpers.TaxLineInput(s.SampleId, $"{s.TestName} (sample {s.SampleId})", s.SacCode, 1, s.LabPrice, s.GstRate)), isIntra);
        if (req.PaymentMode == PaymentModes.Credit)
        {
            await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM labs WHERE \"Id\" = {lab.Id} FOR UPDATE");
            var due = await OrderFinance.CreditDueAsync(_db, lab.Id);
            if (due + totals.Total > lab.CreditLimit)
                return BadRequest(new { message = "This order exceeds your available credit limit. Choose Pay now." });
        }

        var now = DateTime.UtcNow;
        var order = new TestOrder
        {
            Id = orderId, LabId = lab.Id, OrderedAtUtc = now, Paid = false, BuyerState = lab.State,
            PaymentMode = req.PaymentMode,
            PaymentExpiresAtUtc = req.PaymentMode == PaymentModes.Now ? now.Add(_payOptions.PendingWindow) : null,
            PatientName = req.Patient.Name.Trim(), PatientAge = req.Patient.Age, PatientSex = req.Patient.Sex.Trim(),
            PatientPhone = InputRules.NormalizeIndianMobile(req.Patient.Phone) ?? "", SampleReference = req.Patient.SampleReference.Trim(),
            ReferringDoctor = (req.Patient.ReferringDoctor ?? "").Trim(), PatientConsentGiven = true,
            Subtotal = totals.Subtotal, Cgst = totals.Cgst, Sgst = totals.Sgst, Igst = totals.Igst, Total = totals.Total, Samples = samples
        };
        _db.TestOrders.Add(order);

        var (number, fy) = await _numbers.NextInvoiceNumberAsync(now);
        var invoice = GstDocuments.BuildInvoice(OrderKinds.Test, order.Id, lab, seller, number, fy, now, lines, isIntra);
        _db.Invoices.Add(invoice);
        await _db.SaveChangesAsync();
        await Audit("CREATE_TEST_ORDER", "TestOrder", order.Id,
            $"Invoice={invoice.InvoiceNumber};Mode={order.PaymentMode};Total={order.Total}", new[] { order.Id }.Concat(samples.Select(s => s.SampleId)).ToList());
        await tx.CommitAsync();

        var f = new BillingSupport.OrderFinanceContext(new() { [order.Id] = (invoice.Id, invoice.InvoiceNumber) }, new());
        return Ok(BillingSupport.MapTestOrderForLab(order, $"{lab.Name}, {lab.City}", activeOutlabs, f));
    }

    /// <summary>The lab's GST invoices (Issued or Cancelled) with invoice number, state codes, credit-noted amount and amount due.</summary>
    [HttpGet("invoices")]
    [ProducesResponseType(typeof(List<InvoiceDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<InvoiceDto>>> MyInvoices()
    {
        var list = await _db.Invoices.AsNoTracking().Where(i => i.LabId == CurrentLabId).OrderByDescending(i => i.IssuedAtUtc).ToListAsync();
        var credits = await OrderFinance.CreditNotesByOrderAsync(_db, list.Select(i => i.OrderId));
        return Ok(list.Select(i => BillingSupport.MapInvoice(i, credits.TryGetValue(i.OrderId, out var c) ? c : null)).ToList());
    }

    /// <summary>GST invoice PDF from the issued snapshot. 409 when the seller GSTIN is not configured yet.</summary>
    [HttpGet("invoices/{invoiceId}/pdf")]
    [EnableRateLimiting(RateLimitPolicies.Exports)]
    [ProducesResponseType(typeof(FileContentResult), StatusCodes.Status200OK, "application/pdf")]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> DownloadInvoicePdf(string invoiceId)
    {
        var inv = await _db.Invoices.FirstOrDefaultAsync(i => i.Id == invoiceId && i.LabId == CurrentLabId);
        if (inv == null) return NotFound();
        return await BillingSupport.InvoicePdfAsync(this, _db, _pdf, _audit, inv, CurrentUserId, UserRoles.Lab);
    }

    /// <summary>GST credit notes issued to the lab (sample rejections), newest first, with lines.</summary>
    [HttpGet("credit-notes")]
    [ProducesResponseType(typeof(List<CreditNoteDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<CreditNoteDto>>> MyCreditNotes()
    {
        var lab = await _db.Labs.FindAsync(CurrentLabId);
        if (lab == null) return Forbid();
        var list = await _db.CreditNotes.AsNoTracking().Include(c => c.Lines).Where(c => c.LabId == lab.Id)
            .OrderByDescending(c => c.IssuedAtUtc).ToListAsync();
        await _audit.LogAsync(CurrentUserId, UserRoles.Lab, "VIEW_CREDIT_NOTES", "CreditNote", lab.Id, $"Count={list.Count}", Ip);
        return Ok(list.Select(c => BillingSupport.MapCreditNote(c, lab.Name)).ToList());
    }

    /// <summary>GST credit note PDF from the issued snapshot. 409 when the seller GSTIN is not configured yet (Production).</summary>
    [HttpGet("credit-notes/{id}/pdf")]
    [EnableRateLimiting(RateLimitPolicies.Exports)]
    [ProducesResponseType(typeof(FileContentResult), StatusCodes.Status200OK, "application/pdf")]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> DownloadCreditNotePdf(string id)
    {
        var cn = await _db.CreditNotes.FirstOrDefaultAsync(c => c.Id == id && c.LabId == CurrentLabId);
        if (cn == null) return NotFound();
        return await BillingSupport.CreditNotePdfAsync(this, _db, _pdf, _audit, cn, CurrentUserId, UserRoles.Lab);
    }

    /// <summary>Short-lived, single-use link to the uploaded report file (Reports:LinkMinutes, default 5). Audited.</summary>
    [HttpGet("samples/{sampleId}/report-link")]
    [ProducesResponseType(typeof(ReportLinkResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<ReportLinkResponse>> GetReportLink(string sampleId)
    {
        var owns = await _db.TestOrders.Where(o => o.LabId == CurrentLabId && o.CancelledAtUtc == null)
            .AnyAsync(o => o.Samples.Any(s => s.SampleId == sampleId && s.Status == VMartConstants.SampleStatusReportReady && s.ReportStorageKey != null));
        if (!owns) return NotFound(new { message = "No report file for this sample yet." });

        var token = _tokens.CreateReportDownloadToken(sampleId, CurrentUserId, UserRoles.Lab, _reportLinks.Ttl);
        await Audit("CREATE_REPORT_LINK", "TestSample", sampleId, null, new[] { sampleId });
        return Ok(new ReportLinkResponse(sampleId, $"/api/reports/download?token={Uri.EscapeDataString(token)}", DateTime.UtcNow.Add(_reportLinks.Ttl)));
    }

    // ---------- Notifications (BC-08) ----------
    /// <summary>The lab's in-app notifications (report ready), newest first. unreadOnly=true for unread only; X-Unread-Count header.</summary>
    [HttpGet("notifications")]
    [ProducesResponseType(typeof(List<NotificationDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<NotificationDto>>> Notifications([FromQuery] bool unreadOnly = false, [FromQuery] int take = 50)
    {
        var query = _db.Notifications.AsNoTracking().Where(n => n.LabId == CurrentLabId);
        var unread = await query.CountAsync(n => n.ReadAtUtc == null);
        Response.Headers["X-Unread-Count"] = unread.ToString(System.Globalization.CultureInfo.InvariantCulture);
        if (unreadOnly) query = query.Where(n => n.ReadAtUtc == null);
        var list = await query.OrderByDescending(n => n.CreatedAtUtc).Take(Math.Clamp(take, 1, 200))
            .Select(n => new NotificationDto(n.Id, n.Kind, n.Title, n.Message, n.EntityType, n.EntityId, n.CreatedAtUtc, n.ReadAtUtc))
            .ToListAsync();
        return Ok(list);
    }

    /// <summary>Marks one notification read.</summary>
    [HttpPatch("notifications/{id}/read")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> MarkNotificationRead(string id)
    {
        var n = await _db.Notifications.FirstOrDefaultAsync(x => x.Id == id && x.LabId == CurrentLabId);
        if (n == null) return NotFound();
        if (n.ReadAtUtc == null) { n.ReadAtUtc = DateTime.UtcNow; n.ReadByUserId = CurrentUserId; await _db.SaveChangesAsync(); }
        return NoContent();
    }

    /// <summary>Marks all the lab's notifications read.</summary>
    [HttpPost("notifications/read-all")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> MarkAllNotificationsRead()
    {
        var now = DateTime.UtcNow;
        var uid = CurrentUserId;
        await _db.Notifications.Where(x => x.LabId == CurrentLabId && x.ReadAtUtc == null)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.ReadAtUtc, now).SetProperty(x => x.ReadByUserId, uid));
        return NoContent();
    }
}
