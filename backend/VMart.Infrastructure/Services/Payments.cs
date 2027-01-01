using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using VMart.Core.Entities;
using VMart.Core.Interfaces;
using VMart.Infrastructure.Data;

namespace VMart.Infrastructure.Services;

/// <summary>
/// PaymentGateway:* configuration (names only in .env.example; values never in the repo).
/// The company has not named its gateway yet, so no real gateway adapter ships. Provider "None" (default) makes every
/// online-payment entry point return 503; "Simulated" is a Development-only fake. A real adapter implements
/// <see cref="IPaymentGatewayService"/> (usually by deriving from <see cref="GatewayBase"/>) and is registered in Program.cs.
/// </summary>
public sealed class PaymentGatewayOptions
{
    public const string DefaultSignatureHeader = "X-Webhook-Signature";
    public const int DefaultPendingOrderMinutes = 60;

    /// <summary><see cref="PaymentProviders.None"/> (default) | <see cref="PaymentProviders.Simulated"/> (Development only).</summary>
    public string Provider { get; init; } = PaymentProviders.None;
    /// <summary>Public key id passed to the browser checkout (never a secret). Used by a real adapter.</summary>
    public string KeyId { get; init; } = string.Empty;
    /// <summary>Server-side API secret for a real adapter.</summary>
    public string KeySecret { get; init; } = string.Empty;
    public string WebhookSecret { get; init; } = string.Empty;
    public string SignatureHeader { get; init; } = DefaultSignatureHeader;
    /// <summary>Pay-now orders and Created payments expire after this many minutes (BC-01, BC-19).</summary>
    public int PendingOrderMinutes { get; init; } = DefaultPendingOrderMinutes;
    public TimeSpan PendingWindow => TimeSpan.FromMinutes(PendingOrderMinutes);

    /// <summary>True when online payments can be created. Only the Development simulator (with a webhook secret) today.</summary>
    public bool IsConfigured => Provider == PaymentProviders.Simulated && !string.IsNullOrWhiteSpace(WebhookSecret);

    public const string NotConfiguredMessage =
        "Online payment is not available yet because the payment gateway is not configured. Please choose credit (if your lab has a credit limit) or contact AVMLabs Accounts.";

    public static PaymentGatewayOptions From(IConfiguration config, IHostEnvironment env)
    {
        var s = config.GetSection("PaymentGateway");
        var provider = (s["Provider"] ?? "").Trim();
        // Never fall back to the fake gateway silently: Simulated must be chosen explicitly (Development only).
        if (provider.Length == 0) provider = PaymentProviders.None;
        var header = (s["SignatureHeader"] ?? "").Trim();
        var minutes = int.TryParse(s["PendingOrderMinutes"], out var m) ? m : DefaultPendingOrderMinutes;
        return new PaymentGatewayOptions
        {
            Provider = provider,
            KeyId = (s["KeyId"] ?? "").Trim(),
            KeySecret = s["KeySecret"] ?? string.Empty,
            WebhookSecret = s["WebhookSecret"] ?? string.Empty,
            SignatureHeader = header.Length == 0 ? DefaultSignatureHeader : header,
            PendingOrderMinutes = minutes
        };
    }

    /// <summary>Startup validation (fail closed). Never includes secret values in messages.</summary>
    public List<string> Validate(IHostEnvironment env)
    {
        var errors = new List<string>();
        if (Provider is not (PaymentProviders.None or PaymentProviders.Simulated))
            errors.Add("PaymentGateway:Provider must be 'None' or 'Simulated' (no real gateway adapter is installed yet).");
        if (Provider == PaymentProviders.Simulated && !env.IsDevelopment())
            errors.Add("PaymentGateway:Provider=Simulated is allowed only in Development.");
        if (PendingOrderMinutes < 5 || PendingOrderMinutes > 1440)
            errors.Add("PaymentGateway:PendingOrderMinutes must be between 5 and 1440.");
        if (!System.Text.RegularExpressions.Regex.IsMatch(SignatureHeader, "^[A-Za-z0-9-]{1,64}$"))
            errors.Add("PaymentGateway:SignatureHeader must be a valid HTTP header name.");
        return errors;
    }
}

public sealed class PaymentGatewayException : Exception
{
    public PaymentGatewayException(string message) : base(message) { }
}

/// <summary>
/// Shared webhook verification and parsing. Signature: lower-case hex HMAC-SHA256 of the RAW request body with
/// PaymentGateway:WebhookSecret, compared in constant time. Body format (reference format; a real adapter overrides
/// <see cref="ParseWebhook"/> if its gateway differs):
/// <c>{ "event": "payment.captured" | "order.paid" | "payment.failed", "payload": { "payment": { "entity":
/// { "id", "order_id", "amount" (paise, integer), "currency", "method", "error_description" } } } }</c>.
/// </summary>
public abstract class GatewayBase : IPaymentGatewayService
{
    protected readonly PaymentGatewayOptions Options;
    protected GatewayBase(PaymentGatewayOptions options) => Options = options;

    public abstract string ProviderName { get; }
    public abstract string? PublicKeyId { get; }
    public string SignatureHeaderName => Options.SignatureHeader;
    public abstract Task<GatewayOrderResult> CreateOrderAsync(long amountPaise, string currency, string receipt, CancellationToken ct = default);

    public virtual bool VerifyWebhook(ReadOnlySpan<byte> rawBody, string? signatureHeader)
    {
        if (string.IsNullOrWhiteSpace(Options.WebhookSecret) || string.IsNullOrWhiteSpace(signatureHeader)) return false;
        var expectedHex = Encoding.ASCII.GetBytes(Sign(Options.WebhookSecret, rawBody));
        var given = Encoding.ASCII.GetBytes(signatureHeader.Trim().ToLowerInvariant());
        return CryptographicOperations.FixedTimeEquals(expectedHex, given);
    }

    /// <summary>Lower-case hex HMAC-SHA256 (used by verification and by the Development simulator).</summary>
    public static string Sign(string secret, ReadOnlySpan<byte> rawBody) =>
        Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), rawBody)).ToLowerInvariant();

    public virtual GatewayWebhookEvent? ParseWebhook(ReadOnlySpan<byte> rawBody)
    {
        try
        {
            var reader = new Utf8JsonReader(rawBody);
            using var doc = JsonDocument.ParseValue(ref reader);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return null;
            var evt = root.TryGetProperty("event", out var e) && e.ValueKind == JsonValueKind.String ? e.GetString() ?? "" : "";
            JsonElement payment = default;
            var hasPayment = root.TryGetProperty("payload", out var payload) && payload.ValueKind == JsonValueKind.Object &&
                             payload.TryGetProperty("payment", out var p) && p.ValueKind == JsonValueKind.Object &&
                             p.TryGetProperty("entity", out payment) && payment.ValueKind == JsonValueKind.Object;

            string? Str(JsonElement el, string name) => el.ValueKind == JsonValueKind.Object && el.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
            long? Long(JsonElement el, string name) => el.ValueKind == JsonValueKind.Object && el.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var n) ? n : null;

            var kind = evt switch
            {
                "payment.captured" or "order.paid" => GatewayEventKinds.Paid,
                "payment.failed" => GatewayEventKinds.Failed,
                _ => GatewayEventKinds.Ignored
            };
            if (!hasPayment) return new GatewayWebhookEvent(GatewayEventKinds.Ignored, evt, null, null, null, null, null, null);
            return new GatewayWebhookEvent(kind, evt,
                Str(payment, "order_id"), Str(payment, "id"), Long(payment, "amount"),
                Str(payment, "currency"), Str(payment, "method"), Str(payment, "error_description"));
        }
        catch (JsonException)
        {
            return null;
        }
    }
}

/// <summary>Normalised webhook event kinds.</summary>
public static class GatewayEventKinds
{
    public const string Paid = "paid";
    public const string Failed = "failed";
    public const string Ignored = "ignored";
}

/// <summary>
/// Default provider until the company names its gateway (BC-02). Creating an order always fails, so
/// POST /api/payments/initiate and "pay now" orders return 503. Webhooks are still verified (and therefore rejected
/// unless a secret is configured and the body is signed).
/// </summary>
public sealed class NotConfiguredPaymentGateway : GatewayBase
{
    public NotConfiguredPaymentGateway(PaymentGatewayOptions options) : base(options) { }

    public override string ProviderName => PaymentProviders.None;
    public override string? PublicKeyId => null;

    public override Task<GatewayOrderResult> CreateOrderAsync(long amountPaise, string currency, string receipt, CancellationToken ct = default) =>
        throw new PaymentGatewayException(PaymentGatewayOptions.NotConfiguredMessage);
}

/// <summary>
/// DEVELOPMENT ONLY fake gateway: creates local order ids, no money moves. Webhooks must still be signed with
/// PaymentGateway:WebhookSecret (reference body format). Program.cs refuses to start with this provider outside
/// Development and the constructor refuses as well.
/// </summary>
public sealed class SimulatedPaymentGateway : GatewayBase
{
    public SimulatedPaymentGateway(PaymentGatewayOptions options, IHostEnvironment env) : base(options)
    {
        if (!env.IsDevelopment())
            throw new InvalidOperationException("The Simulated payment gateway can only be used in Development.");
    }

    public override string ProviderName => PaymentProviders.Simulated;
    public override string? PublicKeyId => null;

    public override Task<GatewayOrderResult> CreateOrderAsync(long amountPaise, string currency, string receipt, CancellationToken ct = default) =>
        Task.FromResult(new GatewayOrderResult($"sim_order_{Guid.NewGuid():N}"[..24], amountPaise, currency));

    /// <summary>Builds a signed capture event in the reference format, for the Development simulate endpoint.</summary>
    public (byte[] Body, string Signature) BuildSignedCapture(string gatewayOrderId, long amountPaise, string currency)
    {
        var body = JsonSerializer.SerializeToUtf8Bytes(new
        {
            @event = "payment.captured",
            payload = new
            {
                payment = new
                {
                    entity = new
                    {
                        id = $"sim_pay_{Guid.NewGuid():N}"[..22],
                        order_id = gatewayOrderId,
                        amount = amountPaise,
                        currency,
                        method = "simulated"
                    }
                }
            }
        });
        return (body, Sign(Options.WebhookSecret, body));
    }
}

/// <summary>Soft cancellation shared by the lab cancel endpoints and the expiry job (BC-04). Caller owns the transaction and the row lock.</summary>
public static class OrderCancellation
{
    public static async Task CancelMaterialOrderAsync(VMartDbContext db, MaterialOrder order, string reason, DateTime nowUtc)
    {
        foreach (var it in order.Items)
        {
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE materials SET \"Stock\" = \"Stock\" + {it.Quantity} WHERE \"Id\" = {it.MaterialId}");
        }
        order.CancelledAtUtc = nowUtc;
        order.CancelReason = reason;
        await CancelInvoiceAsync(db, order.Id, nowUtc);
    }

    public static async Task CancelTestOrderAsync(VMartDbContext db, TestOrder order, string reason, DateTime nowUtc)
    {
        order.CancelledAtUtc = nowUtc;
        order.CancelReason = reason;
        await CancelInvoiceAsync(db, order.Id, nowUtc);
    }

    private static async Task CancelInvoiceAsync(VMartDbContext db, string orderId, DateTime nowUtc)
    {
        var inv = await db.Invoices.FirstOrDefaultAsync(i => i.OrderId == orderId);
        if (inv != null && inv.Status != DocumentStatuses.Cancelled)
        {
            inv.Status = DocumentStatuses.Cancelled;
            inv.CancelledAtUtc = nowUtc;
        }
    }
}

/// <summary>
/// Hosted job (every minute): (1) marks Created payments older than PaymentGateway:PendingOrderMinutes as Expired
/// (BC-19) and (2) cancels unpaid pay-now orders whose payment window passed (BC-01): stock restored, invoice marked
/// Cancelled, nothing deleted. Orders with a still-open payment are skipped until that payment expires.
/// A capture that arrives after expiry is handled by the webhook (applied if the orders are still open, otherwise
/// NeedsReconciliation).
/// </summary>
public sealed class PendingPaymentExpiryService : BackgroundService
{
    private static readonly TimeSpan Interval = TimeSpan.FromMinutes(1);
    private readonly IServiceScopeFactory _scopes;
    private readonly PaymentGatewayOptions _options;
    private readonly ILogger<PendingPaymentExpiryService> _logger;

    public PendingPaymentExpiryService(IServiceScopeFactory scopes, PaymentGatewayOptions options, ILogger<PendingPaymentExpiryService> logger)
    {
        _scopes = scopes;
        _options = options;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // Small delay so startup (and Development schema creation) completes first.
        try { await Task.Delay(TimeSpan.FromSeconds(20), stoppingToken); } catch (OperationCanceledException) { return; }
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await SweepAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex)
            {
                _logger.LogWarning("Pending payment expiry sweep failed ({ErrorType}); retrying next minute.", ex.GetType().Name);
            }
            try { await Task.Delay(Interval, stoppingToken); } catch (OperationCanceledException) { return; }
        }
    }

    public async Task SweepAsync(CancellationToken ct)
    {
        using var scope = _scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<VMartDbContext>();
        var now = DateTime.UtcNow;
        var cutoff = now - _options.PendingWindow;

        // (1) Expire stale Created gateway payments.
        var staleIds = await db.Payments.Where(p => p.Status == PaymentStatuses.Created && p.CreatedAtUtc <= cutoff)
            .OrderBy(p => p.CreatedAtUtc).Select(p => p.Id).Take(500).ToListAsync(ct);
        if (staleIds.Count > 0)
        {
            var reason = $"Not confirmed by the gateway within {_options.PendingOrderMinutes} minutes.";
            var n = await db.Payments
                .Where(p => staleIds.Contains(p.Id) && p.Status == PaymentStatuses.Created)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(p => p.Status, PaymentStatuses.Expired)
                    .SetProperty(p => p.StatusReason, reason)
                    .SetProperty(p => p.UpdatedAtUtc, now), ct);
            foreach (var id in staleIds)
                db.AuditLogs.Add(new AuditLog { UserId = "SYSTEM", UserRole = "System", Action = "PAYMENT_EXPIRED", EntityType = "Payment", EntityId = id, Details = reason });
            await db.SaveChangesAsync(ct);
            _logger.LogInformation("Expired {Count} stale gateway payments.", n);
        }

        // (2) Cancel unpaid pay-now orders past their window.
        var matIds = await db.MaterialOrders.Where(o => o.PaymentMode == PaymentModes.Now && !o.Paid && o.CancelledAtUtc == null && o.PaymentExpiresAtUtc != null && o.PaymentExpiresAtUtc <= now)
            .OrderBy(o => o.PaymentExpiresAtUtc).Select(o => o.Id).Take(200).ToListAsync(ct);
        foreach (var id in matIds) await ExpireMaterialOrderAsync(db, id, ct);

        var testIds = await db.TestOrders.Where(o => o.PaymentMode == PaymentModes.Now && !o.Paid && o.CancelledAtUtc == null && o.PaymentExpiresAtUtc != null && o.PaymentExpiresAtUtc <= now)
            .OrderBy(o => o.PaymentExpiresAtUtc).Select(o => o.Id).Take(200).ToListAsync(ct);
        foreach (var id in testIds) await ExpireTestOrderAsync(db, id, ct);
    }

    private async Task ExpireMaterialOrderAsync(VMartDbContext db, string id, CancellationToken ct)
    {
        db.ChangeTracker.Clear();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM material_orders WHERE \"Id\" = {id} FOR UPDATE", ct);
        var o = await db.MaterialOrders.Include(x => x.Items).FirstOrDefaultAsync(x => x.Id == id, ct);
        if (o == null || o.Paid || o.CancelledAtUtc != null || o.PaymentMode != PaymentModes.Now) return;
        if (await OrderFinance.HasOpenGatewayPaymentAsync(db, new[] { o.Id }, _options.PendingWindow)) return;
        var now = DateTime.UtcNow;
        await OrderCancellation.CancelMaterialOrderAsync(db, o, CancelReasons.PaymentExpired, now);
        db.AuditLogs.Add(new AuditLog { UserId = "SYSTEM", UserRole = "System", Action = "EXPIRE_PAYNOW_ORDER", EntityType = "MaterialOrder", EntityId = o.Id, Details = $"Total={o.Total};StockRestored=true" });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    private async Task ExpireTestOrderAsync(VMartDbContext db, string id, CancellationToken ct)
    {
        db.ChangeTracker.Clear();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT \"Id\" FROM test_orders WHERE \"Id\" = {id} FOR UPDATE", ct);
        var o = await db.TestOrders.FirstOrDefaultAsync(x => x.Id == id, ct);
        if (o == null || o.Paid || o.CancelledAtUtc != null || o.PaymentMode != PaymentModes.Now) return;
        if (await OrderFinance.HasOpenGatewayPaymentAsync(db, new[] { o.Id }, _options.PendingWindow)) return;
        var now = DateTime.UtcNow;
        await OrderCancellation.CancelTestOrderAsync(db, o, CancelReasons.PaymentExpired, now);
        db.AuditLogs.Add(new AuditLog { UserId = "SYSTEM", UserRole = "System", Action = "EXPIRE_PAYNOW_ORDER", EntityType = "TestOrder", EntityId = o.Id, Details = $"Total={o.Total}" });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }
}
