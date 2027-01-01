using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Text;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Npgsql;
using VMart.Core.DTOs;
using VMart.Core.Entities;
using VMart.Core.Interfaces;
using VMart.Infrastructure.Data;
using VMart.Infrastructure.Services;

namespace VMart.Api.Controllers;

/// <summary>
/// Online payments: lab-initiated gateway orders and the server-to-server gateway webhook (BC-02, BC-06).
/// </summary>
[ApiController]
[Route("api/payments")]
public class PaymentsController : ControllerBase
{
    private const int MaxWebhookBytes = 256 * 1024;
    private const int MaxStoredPayloadChars = 64 * 1024;
    private const string Inr = "INR";

    private readonly VMartDbContext _db;
    private readonly IPaymentGatewayService _gateway;
    private readonly IAuditService _audit;
    private readonly PaymentGatewayOptions _options;
    private readonly ILogger<PaymentsController> _logger;

    /// <summary>Creates the controller.</summary>
    public PaymentsController(VMartDbContext db, IPaymentGatewayService gateway, IAuditService audit, PaymentGatewayOptions options, ILogger<PaymentsController> logger)
    {
        _db = db;
        _gateway = gateway;
        _audit = audit;
        _options = options;
        _logger = logger;
    }

    private string? Ip => HttpContext.Connection.RemoteIpAddress?.ToString();

    /// <summary>
    /// Creates a gateway order for one or more of the lab's unpaid orders (amount = amount due, computed on the server).
    /// 409 when any order already has an open payment younger than PaymentGateway:PendingOrderMinutes (older Created
    /// payments are expired first). The order is marked paid ONLY by the server-to-server webhook.
    /// </summary>
    [Authorize(Roles = UserRoles.Lab)]
    [EnableRateLimiting(RateLimitPolicies.Payments)]
    [HttpPost("initiate")]
    [ProducesResponseType(typeof(PaymentInitiateResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    [ProducesResponseType(StatusCodes.Status502BadGateway)]
    [ProducesResponseType(StatusCodes.Status503ServiceUnavailable)]
    public async Task<ActionResult<PaymentInitiateResponse>> Initiate([FromBody] PaymentInitiateRequest req)
    {
        // BC-02: no keys -> no fake payment. The lab sees a clear message; pay-now orders expire as usual.
        if (!_options.IsConfigured)
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = PaymentGatewayOptions.NotConfiguredMessage });

        var labId = User.FindFirstValue("lab_id") ?? string.Empty;
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? string.Empty;
        var ids = (req.OrderIds ?? new List<string>()).Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x.Trim()).Distinct(StringComparer.Ordinal).ToArray();
        if (ids.Length == 0) return BadRequest(new { message = "No orders selected." });

        await using var tx = await _db.Database.BeginTransactionAsync();
        // Lock the orders so two tabs cannot create two payable gateway orders for the same order.
        await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM material_orders WHERE \"Id\" = ANY({ids}) AND \"LabId\" = {labId} ORDER BY \"Id\" FOR UPDATE");
        await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM test_orders WHERE \"Id\" = ANY({ids}) AND \"LabId\" = {labId} ORDER BY \"Id\" FOR UPDATE");

        var matOrders = await _db.MaterialOrders.Where(o => o.LabId == labId && !o.Paid && o.CancelledAtUtc == null && ids.Contains(o.Id)).ToListAsync();
        var testOrders = await _db.TestOrders.Where(o => o.LabId == labId && !o.Paid && o.CancelledAtUtc == null && ids.Contains(o.Id)).ToListAsync();
        var orders = matOrders.Select(o => (o.Id, Kind: OrderKinds.Material, o.Total, o.PaymentMode, o.PaymentExpiresAtUtc))
            .Concat(testOrders.Select(o => (o.Id, Kind: OrderKinds.Test, o.Total, o.PaymentMode, o.PaymentExpiresAtUtc))).ToList();
        if (orders.Count != ids.Length)
        {
            // BC-27: an order of this lab that is already paid or cancelled is a conflict (409); unknown/foreign ids are a bad request.
            var known = await _db.MaterialOrders.Where(o => o.LabId == labId && ids.Contains(o.Id)).CountAsync()
                        + await _db.TestOrders.Where(o => o.LabId == labId && ids.Contains(o.Id)).CountAsync();
            if (known == ids.Length)
                return Conflict(new { message = "One or more orders are already paid or cancelled." });
            return BadRequest(new { message = "One or more orders are invalid or do not belong to your lab." });
        }

        var now = DateTime.UtcNow;
        var expired = orders.Where(o => o.PaymentMode == PaymentModes.Now && o.PaymentExpiresAtUtc.HasValue && o.PaymentExpiresAtUtc <= now).Select(o => o.Id).ToList();
        if (expired.Count > 0)
            return Conflict(new { message = $"The payment window has closed for: {string.Join(", ", expired)}. Please place the order again." });

        if (await OrderFinance.HasOpenGatewayPaymentAsync(_db, ids, _options.PendingWindow))
            return Conflict(new { message = "A payment is already in progress for one or more of these orders. Complete it or wait for it to expire." });

        // Older Created payments for these orders are abandoned checkouts: expire them (BC-06, BC-19).
        var cutoff = now - _options.PendingWindow;
        var stale = await _db.Payments.Where(p => p.Status == PaymentStatuses.Created && p.CreatedAtUtc <= cutoff &&
                                                  _db.PaymentOrders.Any(po => po.PaymentId == p.Id && ids.Contains(po.OrderId))).ToListAsync();
        foreach (var p in stale) { p.Status = PaymentStatuses.Expired; p.StatusReason = "Superseded by a new payment attempt."; p.UpdatedAtUtc = now; }

        var credits = await OrderFinance.CreditNotesByOrderAsync(_db, ids);
        var dues = orders.Select(o => (o.Id, o.Kind, Due: OrderFinance.AmountDueOf(false, null, o.Total, credits.TryGetValue(o.Id, out var c) ? c.ReducingDue : 0m))).ToList();
        var zero = dues.Where(d => d.Due <= 0).Select(d => d.Id).ToList();
        if (zero.Count > 0)
            return Conflict(new { message = $"Nothing is due on: {string.Join(", ", zero)}." });

        var amount = TaxAndCsvHelpers.R2(dues.Sum(d => d.Due));
        var amountPaise = (long)(amount * 100m);
        var payment = new Payment
        {
            LabId = labId,
            Amount = amount,
            Currency = Inr,
            Provider = _gateway.ProviderName,
            Method = string.IsNullOrWhiteSpace(req.Method) ? null : req.Method.Trim(),
            Status = PaymentStatuses.Created,
            CreatedAtUtc = now,
            Orders = dues.Select(d => new PaymentOrder { OrderId = d.Id, OrderKind = d.Kind, Amount = d.Due }).ToList()
        };

        GatewayOrderResult gw;
        try
        {
            gw = await _gateway.CreateOrderAsync(amountPaise, Inr, payment.Id, HttpContext.RequestAborted);
        }
        catch (PaymentGatewayException ex)
        {
            return StatusCode(StatusCodes.Status502BadGateway, new { message = ex.Message });
        }
        payment.GatewayOrderId = gw.GatewayOrderId;
        foreach (var po in payment.Orders) po.PaymentId = payment.Id;
        _db.Payments.Add(payment);
        await _db.SaveChangesAsync();
        await _audit.LogAsync(userId, UserRoles.Lab, "PAYMENT_INITIATED", "Payment", payment.Id,
            $"Provider={payment.Provider};GatewayOrder={gw.GatewayOrderId};Orders={string.Join(",", dues.Select(d => d.Id))};Amount={amount}", Ip);
        await tx.CommitAsync();

        return Ok(new PaymentInitiateResponse(payment.Id, gw.GatewayOrderId, amount, amountPaise, Inr, _gateway.ProviderName, _gateway.PublicKeyId,
            now.Add(_options.PendingWindow), "Open the gateway checkout with gatewayOrderId. The order is marked paid only by the server webhook."));
    }

    /// <summary>
    /// Server-to-server webhook (never called by the browser). Verifies lower-case hex HMAC-SHA256 of the RAW body with
    /// PaymentGateway:WebhookSecret (header PaymentGateway:SignatureHeader, default X-Webhook-Signature) before parsing.
    /// Idempotent by gateway payment id. Currency must be INR and the amount (paise) must equal the server amount;
    /// mismatches and captures for already-paid/cancelled orders are stored as NeedsReconciliation (raw payload kept)
    /// and acknowledged with 200 so the gateway stops retrying.
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPolicies.Webhook)]
    [HttpPost("webhook")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status413PayloadTooLarge)]
    public async Task<IActionResult> Webhook()
    {
        if (Request.ContentLength is > MaxWebhookBytes) return StatusCode(StatusCodes.Status413PayloadTooLarge);
        Request.EnableBuffering(MaxWebhookBytes);
        byte[] raw;
        using (var ms = new MemoryStream())
        {
            var buffer = new byte[8192];
            int read;
            while ((read = await Request.Body.ReadAsync(buffer, HttpContext.RequestAborted)) > 0)
            {
                if (ms.Length + read > MaxWebhookBytes) return StatusCode(StatusCodes.Status413PayloadTooLarge);
                ms.Write(buffer, 0, read);
            }
            raw = ms.ToArray();
        }
        Request.Body.Position = 0;

        var signature = Request.Headers[_gateway.SignatureHeaderName].ToString();
        if (!_gateway.VerifyWebhook(raw, signature))
        {
            _logger.LogWarning("Payment webhook rejected: invalid or missing signature.");
            return Unauthorized(new { message = "Invalid webhook signature." });
        }
        return await ProcessVerifiedWebhookAsync(raw);
    }

    /// <summary>
    /// DEVELOPMENT ONLY (PaymentGateway:Provider=Simulated): simulates the gateway capturing the lab's open payment by
    /// building a signed capture event and running it through the same verification and webhook code. 404 elsewhere.
    /// </summary>
    /// <param name="paymentId">Payment id returned by <c>POST /api/payments/initiate</c>.</param>
    /// <param name="amountPaise">Optional amount to capture (default: the server amount), to test reconciliation.</param>
    /// <param name="env">Host environment (injected).</param>
    [Authorize(Roles = UserRoles.Lab)]
    [EnableRateLimiting(RateLimitPolicies.Payments)]
    [HttpPost("dev/simulate-capture/{paymentId}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> DevSimulateCapture(string paymentId, [FromQuery] long? amountPaise,
        [FromServices] Microsoft.Extensions.Hosting.IHostEnvironment env)
    {
        if (!Microsoft.Extensions.Hosting.HostEnvironmentEnvExtensions.IsDevelopment(env) || _gateway is not SimulatedPaymentGateway sim)
            return NotFound();
        var labId = User.FindFirstValue("lab_id") ?? string.Empty;
        var p = await _db.Payments.AsNoTracking().FirstOrDefaultAsync(x => x.Id == paymentId && x.LabId == labId && x.Provider == PaymentProviders.Simulated);
        if (p == null) return NotFound();
        var (body, sig) = sim.BuildSignedCapture(p.GatewayOrderId, amountPaise ?? (long)(p.Amount * 100m), p.Currency);
        if (!_gateway.VerifyWebhook(body, sig)) return NotFound();
        return await ProcessVerifiedWebhookAsync(body);
    }

    private async Task<IActionResult> ProcessVerifiedWebhookAsync(byte[] raw)
    {
        var evt = _gateway.ParseWebhook(raw);
        if (evt == null) return BadRequest(new { message = "Malformed webhook payload." });
        if (evt.Kind == GatewayEventKinds.Ignored || string.IsNullOrWhiteSpace(evt.GatewayOrderId))
            return Ok(new { status = "ignored", evt.EventName });

        var rawText = Encoding.UTF8.GetString(raw);
        if (rawText.Length > MaxStoredPayloadChars) rawText = rawText[..MaxStoredPayloadChars];

        try
        {
            return await ApplyWebhookAsync(evt, rawText);
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            // Same gateway payment id already stored by a concurrent delivery: idempotent success.
            return Ok(new { status = "duplicate" });
        }
    }

    private async Task<IActionResult> ApplyWebhookAsync(GatewayWebhookEvent evt, string rawText)
    {
        const string actor = "PAYMENT_GATEWAY";
        await using var tx = await _db.Database.BeginTransactionAsync();
        await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM payments WHERE \"GatewayOrderId\" = {evt.GatewayOrderId} FOR UPDATE");
        var payment = await _db.Payments.Include(p => p.Orders).FirstOrDefaultAsync(p => p.GatewayOrderId == evt.GatewayOrderId);
        if (payment == null)
        {
            await _audit.LogAsync(actor, "System", "PAYMENT_WEBHOOK_UNKNOWN_ORDER", "Payment", evt.GatewayOrderId!, $"Event={evt.EventName};GwPayId={evt.GatewayPaymentId}", Ip);
            await tx.CommitAsync();
            return Ok(new { status = "ignored", message = "Unknown gateway order." });
        }

        // Idempotency by gateway payment id.
        if (!string.IsNullOrEmpty(evt.GatewayPaymentId))
        {
            if (payment.GatewayPaymentId == evt.GatewayPaymentId && payment.Status is PaymentStatuses.Paid or PaymentStatuses.NeedsReconciliation)
                return Ok(new { payment.Id, payment.Status, duplicate = true });
            if (await _db.Payments.AnyAsync(p => p.GatewayPaymentId == evt.GatewayPaymentId && p.Id != payment.Id))
                return Ok(new { payment.Id, payment.Status, duplicate = true });
        }

        var now = DateTime.UtcNow;
        if (evt.Kind == GatewayEventKinds.Failed)
        {
            if (payment.Status is PaymentStatuses.Created or PaymentStatuses.Expired)
            {
                payment.Status = PaymentStatuses.Failed;
                payment.StatusReason = Truncate(evt.FailureReason ?? "Payment failed at the gateway.", 300);
                payment.RawWebhookPayload = rawText;
                payment.UpdatedAtUtc = now;
                await _db.SaveChangesAsync();
            }
            await _audit.LogAsync(actor, "System", "PAYMENT_FAILED", "Payment", payment.Id, $"GwPayId={evt.GatewayPaymentId};Status={payment.Status}", Ip);
            await tx.CommitAsync();
            return Ok(new { payment.Id, payment.Status });
        }

        // evt.Kind == GatewayEventKinds.Paid
        if (payment.Status == PaymentStatuses.Paid || payment.Status == PaymentStatuses.NeedsReconciliation)
        {
            // A second capture for a gateway order that is already settled: keep a record for refund/reconciliation.
            var dup = new Payment
            {
                LabId = payment.LabId,
                Amount = evt.AmountPaise.HasValue ? evt.AmountPaise.Value / 100m : 0m,
                Currency = evt.Currency ?? payment.Currency,
                Provider = payment.Provider,
                GatewayOrderId = $"{payment.GatewayOrderId}:{evt.GatewayPaymentId}",
                GatewayPaymentId = evt.GatewayPaymentId,
                Status = PaymentStatuses.NeedsReconciliation,
                StatusReason = "Additional capture for a gateway order that was already settled.",
                Method = evt.Method,
                RawWebhookPayload = rawText,
                CreatedAtUtc = now,
                UpdatedAtUtc = now
            };
            dup.Orders = payment.Orders.Select(o => new PaymentOrder { PaymentId = dup.Id, OrderId = o.OrderId, OrderKind = o.OrderKind, Amount = 0 }).ToList();
            _db.Payments.Add(dup);
            await _db.SaveChangesAsync();
            await _audit.LogAsync(actor, "System", "PAYMENT_NEEDS_RECONCILIATION", "Payment", dup.Id, $"Original={payment.Id};GwPayId={evt.GatewayPaymentId};Reason=duplicate capture", Ip);
            await tx.CommitAsync();
            return Ok(new { dup.Id, dup.Status });
        }

        payment.GatewayPaymentId = evt.GatewayPaymentId;
        payment.Method = string.IsNullOrWhiteSpace(evt.Method) ? payment.Method ?? "Online" : evt.Method;
        payment.RawWebhookPayload = rawText;
        payment.UpdatedAtUtc = now;

        var problems = new List<string>();
        var expectedPaise = (long)(payment.Amount * 100m);
        if (!string.Equals(evt.Currency, Inr, StringComparison.Ordinal) || !string.Equals(evt.Currency, payment.Currency, StringComparison.Ordinal))
            problems.Add($"currency {evt.Currency ?? "(missing)"} != {payment.Currency}");
        if (evt.AmountPaise != expectedPaise)
            problems.Add($"amount {evt.AmountPaise?.ToString() ?? "(missing)"} paise != {expectedPaise} paise");

        var ids = payment.Orders.Select(o => o.OrderId).ToArray();
        await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM material_orders WHERE \"Id\" = ANY({ids}) ORDER BY \"Id\" FOR UPDATE");
        await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM test_orders WHERE \"Id\" = ANY({ids}) ORDER BY \"Id\" FOR UPDATE");
        var matOrders = await _db.MaterialOrders.Where(o => ids.Contains(o.Id)).ToListAsync();
        var testOrders = await _db.TestOrders.Where(o => ids.Contains(o.Id)).ToListAsync();
        if (matOrders.Count + testOrders.Count != ids.Length) problems.Add("one or more orders no longer exist");
        foreach (var o in matOrders.Where(o => o.Paid || o.CancelledAtUtc.HasValue)) problems.Add($"order {o.Id} already {(o.Paid ? "paid" : "cancelled")}");
        foreach (var o in testOrders.Where(o => o.Paid || o.CancelledAtUtc.HasValue)) problems.Add($"order {o.Id} already {(o.Paid ? "paid" : "cancelled")}");
        if (problems.Count == 0)
        {
            var credits = await OrderFinance.CreditNotesByOrderAsync(_db, ids);
            decimal Due(string id, decimal total) => OrderFinance.AmountDueOf(false, null, total, credits.TryGetValue(id, out var c) ? c.ReducingDue : 0m);
            var currentDue = TaxAndCsvHelpers.R2(matOrders.Sum(o => Due(o.Id, o.Total)) + testOrders.Sum(o => Due(o.Id, o.Total)));
            if (currentDue != payment.Amount) problems.Add($"amount due changed to {currentDue} since payment initiation");
        }

        if (problems.Count > 0)
        {
            payment.Status = PaymentStatuses.NeedsReconciliation;
            payment.StatusReason = Truncate(string.Join("; ", problems), 500);
            await _db.SaveChangesAsync();
            await _audit.LogAsync(actor, "System", "PAYMENT_NEEDS_RECONCILIATION", "Payment", payment.Id, $"GwPayId={evt.GatewayPaymentId};{payment.StatusReason}", Ip);
            await tx.CommitAsync();
            _logger.LogWarning("Payment {PaymentId} needs reconciliation.", payment.Id);
            return Ok(new { payment.Id, payment.Status });
        }

        payment.Status = PaymentStatuses.Paid;
        payment.ConfirmedAtUtc = now;
        foreach (var o in matOrders) { o.Paid = true; o.PaymentMethod = payment.Method; }
        foreach (var o in testOrders) { o.Paid = true; o.PaymentMethod = payment.Method; }
        var invoices = await _db.Invoices.Where(i => ids.Contains(i.OrderId)).ToListAsync();
        foreach (var i in invoices) { i.Paid = true; i.PaymentMethod = payment.Method; }
        await _db.SaveChangesAsync();
        await _audit.LogAsync(actor, "System", "PAYMENT_CONFIRMED", "Payment", payment.Id,
            $"GwOrder={payment.GatewayOrderId};GwPayId={evt.GatewayPaymentId};Orders={string.Join(",", ids)};Amount={payment.Amount}", Ip);
        await tx.CommitAsync();
        return Ok(new { payment.Id, payment.Status });
    }

    private static string Truncate(string s, int max) => s.Length > max ? s[..max] : s;
}

/// <summary>
/// Report file download with a short-lived, single-use signed link (BC-21). No Bearer header needed.
/// </summary>
[ApiController]
[Route("api/reports")]
public class ReportsController : ControllerBase
{
    private readonly VMartDbContext _db;
    private readonly ITokenService _tokens;
    private readonly IFileStorageService _storage;
    private readonly IAuditService _audit;

    /// <summary>Creates the controller.</summary>
    public ReportsController(VMartDbContext db, ITokenService tokens, IFileStorageService storage, IAuditService audit)
    {
        _db = db;
        _tokens = tokens;
        _storage = storage;
        _audit = audit;
    }

    /// <summary>Downloads a private report file using a short-lived signed token. Logs every access in audit_logs.</summary>
    [AllowAnonymous]
    [HttpGet("download")]
    [ProducesResponseType(typeof(FileStreamResult), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Download([FromQuery] string token)
    {
        var check = _tokens.ValidateReportDownloadToken(token);
        if (!check.Valid) return Unauthorized(new { message = "Report link is invalid or expired." });

        var user = await _db.Users.FindAsync(check.UserId);
        if (user == null || !user.IsActive)
            return Unauthorized(new { message = "Account is inactive." });
        if (user.Role == UserRoles.Lab && !string.IsNullOrEmpty(user.LabId) &&
            !await _db.Labs.AnyAsync(l => l.Id == user.LabId && l.IsActive))
            return Unauthorized(new { message = "Lab account is deactivated." });
        if (user.Role == UserRoles.Outlab && !string.IsNullOrEmpty(user.OutlabId) &&
            !await _db.Outlabs.AnyAsync(o => o.Id == user.OutlabId && o.IsActive))
            return Unauthorized(new { message = "Outlab account is deactivated." });

        if (user.Role != check.UserRole) return Unauthorized(new { message = "Report link is invalid or expired." });

        var sample = await _db.TestSamples.FirstOrDefaultAsync(s => s.SampleId == check.SampleId && s.Status == VMartConstants.SampleStatusReportReady);
        if (sample == null) return NotFound();

        // Defense-in-depth: re-verify current DB ownership of the sample
        if (user.Role == UserRoles.Lab)
        {
            var ownsOrder = await _db.TestOrders.AnyAsync(o => o.Id == sample.OrderId && o.LabId == user.LabId && o.CancelledAtUtc == null);
            if (!ownsOrder) return Forbid();
        }
        else if (user.Role == UserRoles.Outlab)
        {
            if (sample.OutlabId != user.OutlabId) return Forbid();
            // BC-01: outlabs never get samples of unpaid pay-now or cancelled orders.
            var released = await _db.TestOrders.AnyAsync(o => o.Id == sample.OrderId && o.CancelledAtUtc == null &&
                                                              (o.PaymentMode == PaymentModes.Credit || o.Paid));
            if (!released) return NotFound();
        }

        // BC-21: each link works once. The token hash is stored; a second use hits the primary key and is refused.
        var tokenHash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(token)));
        _db.ReportLinkUses.Add(new ReportLinkUse { TokenHash = tokenHash, SampleId = sample.SampleId, UserId = user.Id, ExpiresAtUtc = check.ExpiresAtUtc });
        try
        {
            await _db.SaveChangesAsync();
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            return Unauthorized(new { message = "This report link was already used. Open the report again from VMart to get a new link." });
        }
        // Housekeeping: consumed links are useless after expiry.
        var cutoff = DateTime.UtcNow.AddDays(-1);
        await _db.ReportLinkUses.Where(u => u.ExpiresAtUtc < cutoff).ExecuteDeleteAsync();

        Response.Headers["Cache-Control"] = "no-store";
        Response.Headers["X-Content-Type-Options"] = "nosniff";

        await _audit.LogAsync(new AuditEntry(check.UserId, check.UserRole, "DOWNLOAD_REPORT", "TestSample", sample.SampleId,
            $"Version={sample.ReportVersion};File={sample.ReportFileName ?? "Summary"}", new[] { sample.SampleId, sample.OrderId }));

        if (!string.IsNullOrEmpty(sample.ReportStorageKey))
        {
            var file = await _storage.OpenPrivateFileAsync(sample.ReportStorageKey);
            if (file != null)
                return File(file.Value.Content, sample.ReportContentType ?? "application/octet-stream", sample.ReportFileName ?? file.Value.FileName);
        }

        var summaryBytes = Encoding.UTF8.GetBytes($"Sample: {sample.SampleId}\nTest: {sample.TestName}\nResult: {sample.ResultSummary}\n");
        return File(summaryBytes, "text/plain; charset=utf-8", $"{sample.SampleId}-summary.txt");
    }
}
