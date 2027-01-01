using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using VMart.Core.Entities;
using VMart.Infrastructure.Data;

namespace VMart.Infrastructure.Services;

/// <summary>Indian financial year (1 April - 31 March, IST) helpers.</summary>
public static class FinancialYear
{
    private static readonly TimeSpan Ist = TimeSpan.FromHours(5.5); // India has no DST

    /// <summary>"26-27" for any instant between 1 Apr 2026 00:00 IST and 31 Mar 2027 23:59 IST.</summary>
    public static string LabelFor(DateTime utc)
    {
        var ist = DateTime.SpecifyKind(utc, DateTimeKind.Utc).Add(Ist);
        var start = ist.Month >= 4 ? ist.Year : ist.Year - 1;
        return $"{start % 100:D2}-{(start + 1) % 100:D2}";
    }

    public static DateTime ToIst(DateTime utc) => DateTime.SpecifyKind(utc, DateTimeKind.Utc).Add(Ist);
}

/// <summary>
/// Document numbers (BC-03, BC-16).
/// Invoice / credit-note numbers come from the gapless number_series table: one row per (series, FY), incremented
/// with INSERT .. ON CONFLICT DO UPDATE inside the caller's transaction, so the row stays locked until commit and a
/// rolled-back order does not burn a number. Order IDs and login codes use Postgres sequences (gaps allowed).
/// </summary>
public class DocumentNumberService
{
    public const string InvoiceSeries = "INV";
    public const string CreditNoteSeries = "CN";
    /// <summary>GST rule 46(b): consecutive serial number of at most 16 characters (letters, digits, '-' and '/').</summary>
    public const int MaxGstDocumentNumberLength = 16;

    private readonly VMartDbContext _db;
    public string InvoicePrefix { get; }
    public string CreditNotePrefix { get; }

    public DocumentNumberService(VMartDbContext db, IConfiguration config)
    {
        _db = db;
        (InvoicePrefix, CreditNotePrefix) = ReadPrefixes(config);
    }

    public static (string Invoice, string CreditNote) ReadPrefixes(IConfiguration config)
    {
        var inv = (config["Invoice:Prefix"] ?? "").Trim();
        if (inv.Length == 0) inv = "VM";
        var cn = (config["Invoice:CreditNotePrefix"] ?? "").Trim();
        // "CN/26-27/000001" = 15 characters (rule 46/53: at most 16).
        if (cn.Length == 0) cn = "CN";
        return (inv, cn);
    }

    /// <summary>Startup validation of the configured prefixes. Returns errors (empty when fine).</summary>
    public static List<string> Validate(IConfiguration config)
    {
        var errors = new List<string>();
        var (inv, cn) = ReadPrefixes(config);
        var ok = new Regex("^[A-Za-z0-9/-]+$");
        if (!ok.IsMatch(inv)) errors.Add("Invoice:Prefix may contain only letters, digits, '-' and '/'.");
        if (!ok.IsMatch(cn)) errors.Add("Invoice:CreditNotePrefix may contain only letters, digits, '-' and '/'.");
        if (Format(inv, "26-27", 1).Length > MaxGstDocumentNumberLength)
            errors.Add($"Invoice:Prefix is too long: invoice numbers must be at most {MaxGstDocumentNumberLength} characters (e.g. VM/26-27/000001).");
        if (Format(cn, "26-27", 1).Length > MaxGstDocumentNumberLength)
            errors.Add($"Invoice:CreditNotePrefix is too long: credit note numbers must be at most {MaxGstDocumentNumberLength} characters (e.g. CN/26-27/000001).");
        return errors;
    }

    public static string Format(string prefix, string fy, long n) => $"{prefix}/{fy}/{n:D6}";

    public async Task<(string Number, string FinancialYear)> NextInvoiceNumberAsync(DateTime issuedAtUtc)
    {
        var fy = FinancialYear.LabelFor(issuedAtUtc);
        var n = await NextAsync(InvoiceSeries, fy);
        return (Format(InvoicePrefix, fy, n), fy);
    }

    public async Task<(string Number, string FinancialYear)> NextCreditNoteNumberAsync(DateTime issuedAtUtc)
    {
        var fy = FinancialYear.LabelFor(issuedAtUtc);
        var n = await NextAsync(CreditNoteSeries, fy);
        return (Format(CreditNotePrefix, fy, n), fy);
    }

    private async Task<long> NextAsync(string series, string fy)
    {
        if (_db.Database.CurrentTransaction == null)
            throw new InvalidOperationException("Document numbers must be assigned inside the issuing transaction.");
        var rows = await _db.Database.SqlQuery<long>(
            $"INSERT INTO number_series (\"Series\", \"FinancialYear\", \"LastValue\") VALUES ({series}, {fy}, 1) ON CONFLICT (\"Series\", \"FinancialYear\") DO UPDATE SET \"LastValue\" = number_series.\"LastValue\" + 1 RETURNING \"LastValue\" AS \"Value\"")
            .ToListAsync();
        return rows.Single();
    }

    public async Task<long> NextSequenceValueAsync(string sequenceName)
    {
        // sequenceName is always one of the VMartDbContext *Seq constants (never user input).
        if (sequenceName is not (VMartDbContext.MaterialOrderSeq or VMartDbContext.TestOrderSeq or VMartDbContext.LabCodeSeq or VMartDbContext.OutlabCodeSeq))
            throw new ArgumentOutOfRangeException(nameof(sequenceName));
#pragma warning disable EF1002 // constant identifier from the allow-list above
        var rows = await _db.Database.SqlQueryRaw<long>($"SELECT nextval('{sequenceName}') AS \"Value\"").ToListAsync();
#pragma warning restore EF1002
        return rows.Single();
    }

    public async Task<string> NextMaterialOrderIdAsync() => $"MT-{await NextSequenceValueAsync(VMartDbContext.MaterialOrderSeq):D6}";
    public async Task<string> NextTestOrderIdAsync() => $"TS-{await NextSequenceValueAsync(VMartDbContext.TestOrderSeq):D6}";
    public async Task<string> NextLabCodeAsync() => $"V-{await NextSequenceValueAsync(VMartDbContext.LabCodeSeq):D6}";
    public async Task<string> NextOutlabCodeAsync() => $"OUT-{await NextSequenceValueAsync(VMartDbContext.OutlabCodeSeq):D6}";
}

/// <summary>Seller details read from app_settings at the moment a document is issued.</summary>
public sealed record SellerProfile(string Name, string Address, string Gstin, string State, string StateCode)
{
    public static async Task<SellerProfile> LoadAsync(VMartDbContext db)
    {
        var dict = await db.AppSettings.AsNoTracking().ToDictionaryAsync(s => s.Key, s => s.Value);
        var name = dict.GetValueOrDefault("SellerName", VMartConstants.DefaultSellerName);
        var addr = dict.GetValueOrDefault("SellerAddress", VMartConstants.DefaultSellerAddress);
        var gstin = (dict.GetValueOrDefault("SellerGstin", VMartConstants.DefaultSellerGstin) ?? "").Trim().ToUpperInvariant();
        var state = dict.GetValueOrDefault("SellerState", VMartConstants.DefaultSellerState);
        var code = GstStates.Resolve(gstin, dict.GetValueOrDefault("SellerStateCode"), state) ?? string.Empty;
        return new SellerProfile(name, addr, gstin, state, code);
    }
}

/// <summary>Builds invoice and credit-note snapshots (BC-04, BC-05) using the single rounding method (BC-25).</summary>
public static class GstDocuments
{
    public static string BuyerAddressOf(Lab lab) =>
        string.Join(", ", new[] { lab.City, lab.State }.Where(s => !string.IsNullOrWhiteSpace(s)));

    /// <summary>Buyer state code: stored code, else GSTIN, else state name.</summary>
    public static string BuyerStateCodeOf(Lab lab) =>
        GstStates.Resolve(lab.Gstin, lab.StateCode, lab.State) ?? string.Empty;

    public static Invoice BuildInvoice(string orderKind, string orderId, Lab lab, SellerProfile seller,
        string number, string fy, DateTime issuedAtUtc, IReadOnlyList<TaxAndCsvHelpers.TaxLineResult> lines, bool isIntra)
    {
        var inv = new Invoice
        {
            Id = $"INV-{orderId}",
            InvoiceNumber = number,
            FinancialYear = fy,
            OrderKind = orderKind,
            OrderId = orderId,
            LabId = lab.Id,
            Status = DocumentStatuses.Issued,
            SellerName = seller.Name,
            SellerAddress = seller.Address,
            SellerGstin = seller.Gstin,
            SellerState = seller.State,
            SellerStateCode = seller.StateCode,
            BuyerName = lab.Name,
            BuyerAddress = BuyerAddressOf(lab),
            BuyerGstin = (lab.Gstin ?? "").Trim().ToUpperInvariant(),
            BuyerState = lab.State,
            BuyerStateCode = BuyerStateCodeOf(lab),
            IsIntraState = isIntra,
            IssuedAtUtc = issuedAtUtc,
        };
        var n = 1;
        foreach (var l in lines)
        {
            inv.Lines.Add(new InvoiceLine
            {
                InvoiceId = inv.Id, LineNo = n++, SourceRef = l.Input.SourceRef, Description = l.Input.Description,
                HsnSac = l.Input.HsnSac, Quantity = l.Input.Quantity, UnitPrice = l.Input.UnitPrice,
                TaxableValue = l.TaxableValue, GstRate = l.Input.GstRate, Cgst = l.Cgst, Sgst = l.Sgst, Igst = l.Igst,
                TaxAmount = l.TaxAmount, LineTotal = l.LineTotal
            });
        }
        var t = TaxAndCsvHelpers.SumTotals(inv.Lines.Select(x => (x.TaxableValue, x.Cgst, x.Sgst, x.Igst)), isIntra);
        inv.Subtotal = t.Subtotal; inv.Cgst = t.Cgst; inv.Sgst = t.Sgst; inv.Igst = t.Igst; inv.Total = t.Total;
        return inv;
    }

    /// <summary>
    /// Credit note that reverses the given invoice lines exactly (same taxable value and tax split as issued).
    /// Seller/buyer details are copied from the invoice snapshot.
    /// </summary>
    public static CreditNote BuildCreditNote(Invoice inv, IEnumerable<InvoiceLine> reversedLines, string number, string fy,
        string reason, string appliedAs, string? userId, string? role, DateTime issuedAtUtc)
    {
        var cn = new CreditNote
        {
            CreditNoteNumber = number, FinancialYear = fy, InvoiceId = inv.Id, InvoiceNumber = inv.InvoiceNumber,
            OrderKind = inv.OrderKind, OrderId = inv.OrderId, LabId = inv.LabId, Reason = reason, AppliedAs = appliedAs,
            SellerName = inv.SellerName, SellerAddress = inv.SellerAddress, SellerGstin = inv.SellerGstin,
            SellerState = inv.SellerState, SellerStateCode = inv.SellerStateCode,
            BuyerName = inv.BuyerName, BuyerAddress = inv.BuyerAddress, BuyerGstin = inv.BuyerGstin,
            BuyerState = inv.BuyerState, BuyerStateCode = inv.BuyerStateCode, IsIntraState = inv.IsIntraState,
            CreatedByUserId = userId, CreatedByRole = role, IssuedAtUtc = issuedAtUtc
        };
        var n = 1;
        foreach (var l in reversedLines)
        {
            cn.Lines.Add(new CreditNoteLine
            {
                CreditNoteId = cn.Id, LineNo = n++, SourceRef = l.SourceRef, Description = l.Description, HsnSac = l.HsnSac,
                Quantity = l.Quantity, UnitPrice = l.UnitPrice, TaxableValue = l.TaxableValue, GstRate = l.GstRate,
                Cgst = l.Cgst, Sgst = l.Sgst, Igst = l.Igst, TaxAmount = l.TaxAmount, LineTotal = l.LineTotal
            });
        }
        var t = TaxAndCsvHelpers.SumTotals(cn.Lines.Select(x => (x.TaxableValue, x.Cgst, x.Sgst, x.Igst)), inv.IsIntraState);
        cn.Subtotal = t.Subtotal; cn.Cgst = t.Cgst; cn.Sgst = t.Sgst; cn.Igst = t.Igst; cn.Total = t.Total;
        return cn;
    }
}

/// <summary>Amount due, payment status and open-payment checks shared by all controllers and the expiry job.</summary>
public static class OrderFinance
{
    public static string PaymentStatusOf(bool paid, string paymentMode, DateTime? cancelledAtUtc, string? cancelReason)
    {
        if (cancelledAtUtc.HasValue)
            return cancelReason == CancelReasons.PaymentExpired ? OrderPaymentStatuses.Expired : OrderPaymentStatuses.Cancelled;
        if (paid) return OrderPaymentStatuses.Paid;
        return paymentMode == PaymentModes.Now ? OrderPaymentStatuses.Pending : OrderPaymentStatuses.Due;
    }

    /// <summary>Invoice total minus credit notes that reduce the due; 0 when paid or cancelled. Never negative.</summary>
    public static decimal AmountDueOf(bool paid, DateTime? cancelledAtUtc, decimal total, decimal creditReducingDue) =>
        paid || cancelledAtUtc.HasValue ? 0m : Math.Max(0m, TaxAndCsvHelpers.R2(total - creditReducingDue));

    public sealed record CreditInfo(decimal All, decimal ReducingDue);

    public static async Task<Dictionary<string, CreditInfo>> CreditNotesByOrderAsync(VMartDbContext db, IEnumerable<string> orderIds)
    {
        var ids = orderIds.Distinct().ToList();
        if (ids.Count == 0) return new();
        var rows = await db.CreditNotes.AsNoTracking().Where(c => ids.Contains(c.OrderId))
            .GroupBy(c => c.OrderId)
            .Select(g => new
            {
                g.Key,
                All = g.Sum(x => x.Total),
                Due = g.Where(x => x.AppliedAs == CreditNoteApplications.ReducesDue).Sum(x => x.Total)
            })
            .ToListAsync();
        return rows.ToDictionary(r => r.Key, r => new CreditInfo(r.All, r.Due));
    }

    public static async Task<Dictionary<string, (string Id, string Number)>> InvoicesByOrderAsync(VMartDbContext db, IEnumerable<string> orderIds)
    {
        var ids = orderIds.Distinct().ToList();
        if (ids.Count == 0) return new();
        var rows = await db.Invoices.AsNoTracking().Where(i => ids.Contains(i.OrderId))
            .Select(i => new { i.OrderId, i.Id, i.InvoiceNumber }).ToListAsync();
        return rows.ToDictionary(r => r.OrderId, r => (r.Id, r.InvoiceNumber));
    }

    /// <summary>Sum of amount due on unpaid, not-cancelled orders of the given payment mode (null = both), per lab.</summary>
    public static async Task<Dictionary<string, decimal>> DueByLabAsync(VMartDbContext db, string? paymentMode, string? labId = null)
    {
        var mat = db.MaterialOrders.AsNoTracking().Where(o => !o.Paid && o.CancelledAtUtc == null);
        var tst = db.TestOrders.AsNoTracking().Where(o => !o.Paid && o.CancelledAtUtc == null);
        if (paymentMode != null) { mat = mat.Where(o => o.PaymentMode == paymentMode); tst = tst.Where(o => o.PaymentMode == paymentMode); }
        if (labId != null) { mat = mat.Where(o => o.LabId == labId); tst = tst.Where(o => o.LabId == labId); }

        var orders = await mat.Select(o => new { o.Id, o.LabId, o.Total })
            .Concat(tst.Select(o => new { o.Id, o.LabId, o.Total }))
            .ToListAsync();
        var credits = await CreditNotesByOrderAsync(db, orders.Select(o => o.Id));
        return orders.GroupBy(o => o.LabId).ToDictionary(
            g => g.Key,
            g => TaxAndCsvHelpers.R2(g.Sum(o => Math.Max(0m, o.Total - (credits.TryGetValue(o.Id, out var c) ? c.ReducingDue : 0m)))));
    }

    /// <summary>Credit exposure that counts against Lab.CreditLimit: unpaid credit-mode orders minus credit notes.</summary>
    public static async Task<decimal> CreditDueAsync(VMartDbContext db, string labId) =>
        (await DueByLabAsync(db, PaymentModes.Credit, labId)).GetValueOrDefault(labId);

    /// <summary>Created gateway payments younger than the pending window block new payments, cancel and rejection (BC-06, BC-19).</summary>
    public static IQueryable<Payment> OpenGatewayPayments(VMartDbContext db, IEnumerable<string> orderIds, TimeSpan window)
    {
        var ids = orderIds.Distinct().ToList();
        var cutoff = DateTime.UtcNow - window;
        return db.Payments.Where(p => p.Status == PaymentStatuses.Created && p.CreatedAtUtc > cutoff &&
                                      db.PaymentOrders.Any(po => po.PaymentId == p.Id && ids.Contains(po.OrderId)));
    }

    public static Task<bool> HasOpenGatewayPaymentAsync(VMartDbContext db, IEnumerable<string> orderIds, TimeSpan window) =>
        OpenGatewayPayments(db, orderIds, window).AnyAsync();
}

/// <summary>Amount in words with Indian numbering (crore, lakh, thousand).</summary>
public static class AmountInWords
{
    private static readonly string[] Ones =
    {
        "Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
        "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"
    };
    private static readonly string[] Tens = { "", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety" };

    /// <summary>e.g. 123456.78 → "Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Seventy Eight Paise Only".</summary>
    public static string Inr(decimal amount)
    {
        amount = Math.Abs(TaxAndCsvHelpers.R2(amount));
        var rupees = (long)Math.Floor(amount);
        var paise = (int)Math.Round((amount - rupees) * 100m);
        var sb = new StringBuilder("Rupees ");
        sb.Append(rupees == 0 ? "Zero" : Words(rupees));
        if (paise > 0) sb.Append(" and ").Append(Words(paise)).Append(" Paise");
        sb.Append(" Only");
        return sb.ToString();
    }

    private static string Words(long n)
    {
        var parts = new List<string>();
        void Add(long value, string unit)
        {
            if (value > 0) parts.Add(BelowThousand((int)value) + (unit.Length > 0 ? " " + unit : ""));
        }
        var crore = n / 10_000_000; n %= 10_000_000;
        var lakh = n / 100_000; n %= 100_000;
        var thousand = n / 1000; n %= 1000;
        if (crore > 0) parts.Add((crore >= 1000 ? Words(crore) : BelowThousand((int)crore)) + " Crore");
        Add(lakh, "Lakh");
        Add(thousand, "Thousand");
        Add(n, "");
        return string.Join(" ", parts);
    }

    private static string BelowThousand(int n)
    {
        var parts = new List<string>();
        if (n >= 100) { parts.Add(Ones[n / 100] + " Hundred"); n %= 100; }
        if (n >= 20) { parts.Add(Tens[n / 10] + (n % 10 > 0 ? " " + Ones[n % 10] : "")); }
        else if (n > 0) parts.Add(Ones[n]);
        return string.Join(" ", parts);
    }

    // Built by hand so it also works with invariant globalization (no ICU) in containers.
    private static readonly NumberFormatInfo IndianFormat = CreateIndianFormat();
    private static NumberFormatInfo CreateIndianFormat()
    {
        var f = (NumberFormatInfo)CultureInfo.InvariantCulture.NumberFormat.Clone();
        f.NumberGroupSizes = new[] { 3, 2 };
        return f;
    }

    /// <summary>12,34,567.89 (Indian digit grouping).</summary>
    public static string Money(decimal v) => v.ToString("N2", IndianFormat);
}
