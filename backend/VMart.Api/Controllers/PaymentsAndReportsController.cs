using System;
using System.Linq;
using System.Security.Claims;
using System.Text;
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

[ApiController]
[Route("api/payments")]
public class PaymentsController : ControllerBase
{
    private readonly VMartDbContext _db;
    private readonly IPaymentGatewayService _gateway;
    private readonly IAuditService _audit;

    public PaymentsController(VMartDbContext db, IPaymentGatewayService gateway, IAuditService audit)
    {
        _db = db;
        _gateway = gateway;
        _audit = audit;
    }

    /// <summary>Creates a server-side payment order for one or more unpaid invoices belonging to the authenticated Lab.</summary>
    [Authorize(Roles = UserRoles.Lab)]
    [HttpPost("initiate")]
    public async Task<ActionResult<PaymentInitiateResponse>> Initiate([FromBody] PaymentInitiateRequest req)
    {
        var labId = User.FindFirstValue("lab_id") ?? string.Empty;
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? string.Empty;
        if (req.OrderIds == null || !req.OrderIds.Any()) return BadRequest(new { message = "No orders selected." });

        var matOrders = await _db.MaterialOrders.Where(o => o.LabId == labId && !o.Paid && req.OrderIds.Contains(o.Id)).ToListAsync();
        var testOrders = await _db.TestOrders.Where(o => o.LabId == labId && !o.Paid && req.OrderIds.Contains(o.Id)).ToListAsync();
        var foundIds = matOrders.Select(o => o.Id).Concat(testOrders.Select(o => o.Id)).ToList();
        if (foundIds.Count != req.OrderIds.Distinct().Count())
            return BadRequest(new { message = "One or more orders are invalid, already paid, or do not belong to your lab." });

        var amount = TaxAndCsvHelpers.R2(matOrders.Sum(o => o.Total) + testOrders.Sum(o => o.Total));
        if (amount <= 0)
            return BadRequest(new { message = "Payable amount must be greater than zero." });
        var gwOrderId = await _gateway.CreateGatewayOrderAsync(amount, string.Join(",", foundIds));

        var payment = new Payment
        {
            LabId = labId,
            OrderIdsCsv = string.Join(",", foundIds),
            Amount = amount,
            GatewayOrderId = gwOrderId,
            Method = string.IsNullOrWhiteSpace(req.Method) ? null : req.Method.Trim(),
            Status = "Created"
        };
        _db.Payments.Add(payment);
        await _db.SaveChangesAsync();
        await _audit.LogAsync(userId, UserRoles.Lab, "PAYMENT_INITIATED", "Payment", payment.Id, $"Orders={payment.OrderIdsCsv};Amount={amount}", HttpContext.Connection.RemoteIpAddress?.ToString());

        return Ok(new PaymentInitiateResponse(payment.Id, gwOrderId, amount, "INR", "Open gateway checkout with GatewayOrderId. Invoice is marked paid only by server webhook."));
    }

    /// <summary>Server-to-server webhook called by the payment gateway (NEVER from the browser).</summary>
    [AllowAnonymous]
    [HttpPost("webhook")]
    public async Task<IActionResult> Webhook([FromBody] PaymentWebhookRequest req)
    {
        if (!_gateway.VerifyWebhookSignature(req.GatewayOrderId, req.GatewayPaymentId, req.Status, req.Amount, req.Signature))
            return Unauthorized(new { message = "Invalid webhook signature." });

        await using var tx = await _db.Database.BeginTransactionAsync();
        await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM payments WHERE \"GatewayOrderId\" = {req.GatewayOrderId} FOR UPDATE");
        var payment = await _db.Payments.FirstOrDefaultAsync(p => p.GatewayOrderId == req.GatewayOrderId);
        if (payment == null) return NotFound();
        if (payment.Status == "Paid") return Ok(new { message = "Already confirmed." });

        if (string.Equals(req.Status, "paid", StringComparison.OrdinalIgnoreCase))
        {
            if (!req.Amount.HasValue)
                return BadRequest(new { message = "Paid amount is required for paid webhook." });
            if (TaxAndCsvHelpers.R2(req.Amount.Value) != payment.Amount)
                return BadRequest(new { message = "Paid amount does not match payment order amount." });
        }

        payment.GatewayPaymentId = req.GatewayPaymentId;
        payment.Method = req.Method ?? payment.Method ?? "Online";
        payment.RawWebhookPayload = System.Text.Json.JsonSerializer.Serialize(req);

        if (string.Equals(req.Status, "paid", StringComparison.OrdinalIgnoreCase))
        {
            var ids = payment.OrderIdsCsv.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

            var matOrders = await _db.MaterialOrders.Where(o => ids.Contains(o.Id)).ToListAsync();
            var testOrders = await _db.TestOrders.Where(o => ids.Contains(o.Id)).ToListAsync();
            var currentTotal = TaxAndCsvHelpers.R2(matOrders.Where(o => !o.Paid).Sum(o => o.Total) + testOrders.Where(o => !o.Paid).Sum(o => o.Total));
            if (currentTotal != payment.Amount)
                return Conflict(new { message = "Order total changed since payment initiation. Flagged for reconciliation." });

            payment.Status = "Paid";
            payment.ConfirmedAtUtc = DateTime.UtcNow;
            foreach (var o in matOrders) { o.Paid = true; o.PaymentMethod = payment.Method; }
            foreach (var o in testOrders) { o.Paid = true; o.PaymentMethod = payment.Method; }

            var invoices = await _db.Invoices.Where(i => ids.Contains(i.OrderId)).ToListAsync();
            foreach (var i in invoices) { i.Paid = true; i.PaymentMethod = payment.Method; }
        }
        else
        {
            payment.Status = "Failed";
        }

        await _db.SaveChangesAsync();
        await tx.CommitAsync();
        await _audit.LogAsync("PAYMENT_GATEWAY", "System", "PAYMENT_WEBHOOK", "Payment", payment.Id, $"Status={payment.Status};GwPayId={req.GatewayPaymentId}", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(new { payment.Id, payment.Status });
    }
}

[ApiController]
[Route("api/reports")]
public class ReportsController : ControllerBase
{
    private readonly VMartDbContext _db;
    private readonly ITokenService _tokens;
    private readonly IFileStorageService _storage;
    private readonly IAuditService _audit;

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

        var sample = await _db.TestSamples.FirstOrDefaultAsync(s => s.SampleId == check.SampleId && s.Status == 4);
        if (sample == null) return NotFound();

        // Defense-in-depth: re-verify current DB ownership of the sample
        if (user.Role == UserRoles.Lab)
        {
            var ownsOrder = await _db.TestOrders.AnyAsync(o => o.Id == sample.OrderId && o.LabId == user.LabId);
            if (!ownsOrder) return Forbid();
        }
        else if (user.Role == UserRoles.Outlab && sample.OutlabId != user.OutlabId)
        {
            return Forbid();
        }

        Response.Headers["Cache-Control"] = "no-store";

        await _audit.LogAsync(check.UserId, check.UserRole, "DOWNLOAD_REPORT", "TestSample", sample.SampleId, sample.ReportFileName ?? "Summary", HttpContext.Connection.RemoteIpAddress?.ToString());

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
