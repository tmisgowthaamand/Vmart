using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using VMart.Core.DTOs;
using VMart.Core.Entities;
using VMart.Core.Interfaces;
using VMart.Infrastructure.Data;
using VMart.Infrastructure.Services;

namespace VMart.Api.Controllers;

/// <summary>Order DTO mapping and GST document download shared by the Admin and Lab controllers.</summary>
internal static class BillingSupport
{
    public sealed record OrderFinanceContext(
        Dictionary<string, (string Id, string Number)> Invoices,
        Dictionary<string, OrderFinance.CreditInfo> Credits)
    {
        public static async Task<OrderFinanceContext> LoadAsync(VMartDbContext db, IEnumerable<string> orderIds)
        {
            var ids = orderIds.ToList();
            return new OrderFinanceContext(await OrderFinance.InvoicesByOrderAsync(db, ids), await OrderFinance.CreditNotesByOrderAsync(db, ids));
        }
    }

    public static OrderTotalsDto Totals(decimal sub, decimal cgst, decimal sgst, decimal igst, decimal total) =>
        new(sub, TaxAndCsvHelpers.R2(cgst + sgst + igst), cgst, sgst, igst, total, igst == 0);

    public static MaterialOrderDto MapMaterialOrder(MaterialOrder o, string labName, OrderFinanceContext f)
    {
        var inv = f.Invoices.TryGetValue(o.Id, out var i) ? i : default;
        var cn = f.Credits.TryGetValue(o.Id, out var c) ? c : new OrderFinance.CreditInfo(0, 0);
        return new MaterialOrderDto(
            o.Id, o.LabId, labName, o.OrderedAtUtc, o.Status,
            o.CancelledAtUtc.HasValue ? "Cancelled" : TaxAndCsvHelpers.GetMaterialOrderStatusLabel(o.Status),
            o.Paid, o.PaymentMethod, o.PoNumber,
            Totals(o.Subtotal, o.Cgst, o.Sgst, o.Igst, o.Total),
            o.Items.Select(it => new MaterialOrderItemDto(it.MaterialId, it.Name, it.PackSize, it.HsnCode, it.Quantity, it.UnitPrice, it.GstRate, it.TaxAmount, it.LineTotal)).ToList(),
            o.PaymentMode,
            OrderFinance.PaymentStatusOf(o.Paid, o.PaymentMode, o.CancelledAtUtc, o.CancelReason),
            inv.Id, inv.Number,
            OrderFinance.AmountDueOf(o.Paid, o.CancelledAtUtc, o.Total, cn.ReducingDue),
            cn.All, o.PaymentExpiresAtUtc, o.CancelledAtUtc);
    }

    public static TestOrderForLabDto MapTestOrderForLab(TestOrder o, string labName, Dictionary<string, string> outs, OrderFinanceContext f)
    {
        var inv = f.Invoices.TryGetValue(o.Id, out var i) ? i : default;
        var cn = f.Credits.TryGetValue(o.Id, out var c) ? c : new OrderFinance.CreditInfo(0, 0);
        return new TestOrderForLabDto(
            o.Id, o.LabId, labName, o.OrderedAtUtc, o.Paid, o.PaymentMethod,
            o.CancelledAtUtc.HasValue ? "Cancelled" : TaxAndCsvHelpers.GetTestOrderStatusLabel(o.Samples),
            o.PatientName, o.PatientAge, o.PatientSex, o.PatientPhone, o.SampleReference, o.ReferringDoctor,
            Totals(o.Subtotal, o.Cgst, o.Sgst, o.Igst, o.Total),
            o.Samples.Select(s => new TestSampleForLabDto(
                s.SampleId, s.TestName, s.SampleAndStorage, s.SacCode, s.GstRate,
                s.OutlabId, outs.GetValueOrDefault(s.OutlabId, ""), s.LabPrice,
                s.Status, TaxAndCsvHelpers.GetSampleStatusLabel(s.Status), s.RejectionReason,
                s.ResultSummary, !string.IsNullOrEmpty(s.ReportStorageKey) || !string.IsNullOrEmpty(s.ResultSummary)
            )).ToList(),
            o.PaymentMode,
            OrderFinance.PaymentStatusOf(o.Paid, o.PaymentMode, o.CancelledAtUtc, o.CancelReason),
            inv.Id, inv.Number,
            OrderFinance.AmountDueOf(o.Paid, o.CancelledAtUtc, o.Total, cn.ReducingDue),
            cn.All, o.PaymentExpiresAtUtc, o.CancelledAtUtc);
    }

    public static InvoiceDto MapInvoice(Invoice i, OrderFinance.CreditInfo? cn) => new(
        i.Id, i.OrderKind, i.OrderId, i.LabId, i.SellerState, i.BuyerState, i.IsIntraState,
        i.Subtotal, i.Cgst, i.Sgst, i.Igst, i.Total, i.Paid, i.PaymentMethod, i.IssuedAtUtc,
        i.InvoiceNumber, i.Status, i.SellerStateCode, i.BuyerStateCode, cn?.All ?? 0,
        OrderFinance.AmountDueOf(i.Paid, i.Status == DocumentStatuses.Cancelled ? i.CancelledAtUtc ?? i.IssuedAtUtc : null, i.Total, cn?.ReducingDue ?? 0));

    public static CreditNoteDto MapCreditNote(CreditNote c, string labName) => new(
        c.Id, c.CreditNoteNumber, c.InvoiceId, c.InvoiceNumber, c.OrderKind, c.OrderId, c.LabId, labName, c.Reason, c.AppliedAs,
        c.IsIntraState, c.Subtotal, c.Cgst, c.Sgst, c.Igst, c.Total, c.IssuedAtUtc,
        c.Lines.OrderBy(l => l.LineNo).Select(l => new CreditNoteLineDto(l.LineNo, l.SourceRef, l.Description, l.HsnSac, l.Quantity, l.UnitPrice, l.TaxableValue, l.GstRate, l.Cgst, l.Sgst, l.Igst, l.LineTotal)).ToList());

    public const string SellerGstinMissing = "Seller GSTIN is not configured. Admin must set it in Settings before GST documents can be downloaded.";
    public const string SellerGstinMissingForIssue = "Orders cannot be placed right now because the seller GSTIN is not configured. Please contact AVMLabs.";

    /// <summary>
    /// Pre-checks before an order + invoice is issued (BC-14, BC-02):
    /// Production refuses (409) while the seller GSTIN setting is empty; other environments issue and the PDF prints
    /// "Seller GSTIN pending". Pay-now orders need a configured gateway (503), so no unpayable order is created.
    /// </summary>
    public static ActionResult? CheckCanIssue(ControllerBase c, SellerProfile seller, Microsoft.Extensions.Hosting.IHostEnvironment env,
        string paymentMode, PaymentGatewayOptions payOptions)
    {
        if (string.IsNullOrWhiteSpace(seller.Gstin))
        {
            if (Microsoft.Extensions.Hosting.HostEnvironmentEnvExtensions.IsProduction(env))
                return c.Conflict(new { message = SellerGstinMissingForIssue });
            c.HttpContext.RequestServices.GetRequiredService<Microsoft.Extensions.Logging.ILoggerFactory>()
                .CreateLogger("VMart.Billing")
                .LogWarning("Seller GSTIN is not configured; issuing a GST document anyway because the environment is {Environment} (Production refuses).", env.EnvironmentName);
            c.Response.Headers["X-VMart-Warning"] = "seller-gstin-missing";
        }
        if (paymentMode == PaymentModes.Now && !payOptions.IsConfigured)
            return c.StatusCode(Microsoft.AspNetCore.Http.StatusCodes.Status503ServiceUnavailable, new { message = PaymentGatewayOptions.NotConfiguredMessage });
        return null;
    }

    /// <summary>
    /// A document issued while the seller GSTIN setting was empty gets the GSTIN filled in once (the only permitted
    /// change to an issued snapshot), and only when the GSTIN's state code matches the state code used at issue.
    /// Returns an error message (409) or null.
    /// </summary>
    private static async Task<string?> EnsureSellerGstinAsync(VMartDbContext db, IAuditService audit, string userId, string role, string? ip,
        bool isProduction, string entityType, string entityId, Func<string> getGstin, Func<string> getCode, Action<string, string> set)
    {
        if (!string.IsNullOrWhiteSpace(getGstin())) return null;
        var seller = await SellerProfile.LoadAsync(db);
        // Non-Production: render with "Seller GSTIN pending". Production: only legacy documents can get here (new ones
        // are refused at issue), and they are not downloadable until the GSTIN is configured.
        if (string.IsNullOrWhiteSpace(seller.Gstin)) return isProduction ? SellerGstinMissing : null;
        var code = GstStates.CodeFromGstin(seller.Gstin) ?? string.Empty;
        var issuedCode = getCode();
        if (!string.IsNullOrWhiteSpace(issuedCode) && code != issuedCode)
            return $"The configured seller GSTIN (state code {code}) does not match the seller state code {issuedCode} used on this document. Contact Accounts.";
        set(seller.Gstin, string.IsNullOrWhiteSpace(issuedCode) ? code : issuedCode);
        await db.SaveChangesAsync();
        await audit.LogAsync(userId, role, "DOCUMENT_SELLER_GSTIN_FILLED", entityType, entityId, $"Gstin={seller.Gstin}", ip);
        return null;
    }

    public static async Task<IActionResult> InvoicePdfAsync(ControllerBase c, VMartDbContext db, IInvoicePdfService pdf, IAuditService audit,
        Invoice inv, string userId, string role)
    {
        var ip = c.HttpContext.Connection.RemoteIpAddress?.ToString();
        var err = await EnsureSellerGstinAsync(db, audit, userId, role, ip, IsProduction(c), "Invoice", inv.Id,
            () => inv.SellerGstin, () => inv.SellerStateCode, (g, code) => { inv.SellerGstin = g; inv.SellerStateCode = code; });
        if (err != null) return c.Conflict(new { message = err });

        var lines = await db.InvoiceLines.AsNoTracking().Where(l => l.InvoiceId == inv.Id).OrderBy(l => l.LineNo).ToListAsync();
        var credited = await db.CreditNotes.Where(x => x.InvoiceId == inv.Id).SumAsync(x => (decimal?)x.Total) ?? 0m;
        var bytes = pdf.RenderInvoice(inv, lines, credited);
        await audit.LogAsync(userId, role, "DOWNLOAD_INVOICE", "Invoice", inv.Id, inv.InvoiceNumber, ip);
        return c.File(bytes, "application/pdf", $"{SafeFileName(inv.InvoiceNumber, inv.Id)}.pdf");
    }

    public static async Task<IActionResult> CreditNotePdfAsync(ControllerBase c, VMartDbContext db, IInvoicePdfService pdf, IAuditService audit,
        CreditNote cn, string userId, string role)
    {
        var ip = c.HttpContext.Connection.RemoteIpAddress?.ToString();
        var err = await EnsureSellerGstinAsync(db, audit, userId, role, ip, IsProduction(c), "CreditNote", cn.Id,
            () => cn.SellerGstin, () => cn.SellerStateCode, (g, code) => { cn.SellerGstin = g; cn.SellerStateCode = code; });
        if (err != null) return c.Conflict(new { message = err });

        var lines = await db.CreditNoteLines.AsNoTracking().Where(l => l.CreditNoteId == cn.Id).OrderBy(l => l.LineNo).ToListAsync();
        var bytes = pdf.RenderCreditNote(cn, lines);
        await audit.LogAsync(userId, role, "DOWNLOAD_CREDIT_NOTE", "CreditNote", cn.Id, cn.CreditNoteNumber, ip);
        return c.File(bytes, "application/pdf", $"{SafeFileName(cn.CreditNoteNumber, cn.Id)}.pdf");
    }

    private static bool IsProduction(ControllerBase c) =>
        Microsoft.Extensions.Hosting.HostEnvironmentEnvExtensions.IsProduction(
            c.HttpContext.RequestServices.GetRequiredService<Microsoft.Extensions.Hosting.IHostEnvironment>());

    private static string SafeFileName(string number, string fallback)
    {
        var s = new string((string.IsNullOrWhiteSpace(number) ? fallback : number).Select(ch => char.IsLetterOrDigit(ch) || ch == '-' ? ch : '_').ToArray());
        return s.Length == 0 ? "document" : s;
    }

    /// <summary>Resolves a lab's GST state code or returns a user-facing error.</summary>
    public static (string? Code, string? Error) ResolveLabStateCode(string? gstin, string? stateCode, string state)
    {
        var g = (gstin ?? "").Trim().ToUpperInvariant();
        if (g.Length > 0 && !GstStates.IsValidGstin(g))
            return (null, "GSTIN is not valid (15 characters, valid state code and check digit).");
        var fromGstin = GstStates.CodeFromGstin(g);
        var explicitCode = (stateCode ?? "").Trim();
        if (explicitCode.Length > 0 && !GstStates.IsValidCode(explicitCode))
            return (null, "State code must be a 2-digit GST state code (e.g. 36 for Telangana).");
        if (fromGstin != null && explicitCode.Length > 0 && explicitCode != fromGstin)
            return (null, $"State code {explicitCode} does not match the GSTIN (state code {fromGstin}).");
        var code = GstStates.Resolve(g, explicitCode, state);
        if (code == null)
            return (null, "State is not a recognised Indian state/UT. Use the full state name or provide the 2-digit GST state code.");
        var fromName = GstStates.CodeFromName(state);
        if (fromName != null && fromName != code && !(fromName == "37" && code == "28"))
            return (null, $"State '{state}' does not match GST state code {code} ({GstStates.NameOf(code)}).");
        return (code, null);
    }
}
