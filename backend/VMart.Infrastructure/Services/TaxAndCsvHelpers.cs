using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using VMart.Core.DTOs;
using VMart.Core.Entities;

namespace VMart.Infrastructure.Services;

public static class TaxAndCsvHelpers
{
    public static decimal R2(decimal value) => Math.Round(value, 2, MidpointRounding.AwayFromZero);

    /// <summary>Intra-state supply when both 2-digit GST state codes are known and equal (BC-13).</summary>
    public static bool IsIntraState(string? sellerStateCode, string? buyerStateCode) =>
        !string.IsNullOrWhiteSpace(sellerStateCode) && !string.IsNullOrWhiteSpace(buyerStateCode) &&
        string.Equals(sellerStateCode.Trim(), buyerStateCode.Trim(), StringComparison.Ordinal);

    public sealed record TaxLineInput(string SourceRef, string Description, string HsnSac, decimal Quantity, decimal UnitPrice, decimal GstRate);

    public sealed record TaxLineResult(TaxLineInput Input, decimal TaxableValue, decimal Cgst, decimal Sgst, decimal Igst, decimal TaxAmount, decimal LineTotal);

    /// <summary>
    /// The ONE GST rounding method used for orders, invoices and credit notes (BC-25):
    /// 1. taxable value per line = round2(unit price x quantity);
    /// 2. tax per line = round2(taxable x rate / 100);
    /// 3. intra-state: CGST = round2(line tax / 2), SGST = line tax - CGST; inter-state: IGST = line tax;
    /// 4. header values (subtotal, CGST, SGST, IGST, total) = plain sums of the rounded line values.
    /// Rounding is half away from zero. Because the header is a sum of lines, lines always add up to the invoice.
    /// </summary>
    public static (List<TaxLineResult> Lines, OrderTotalsDto Totals) ComputeTax(IEnumerable<TaxLineInput> lines, bool isIntraState)
    {
        var results = new List<TaxLineResult>();
        foreach (var l in lines)
        {
            var taxable = R2(l.UnitPrice * l.Quantity);
            var tax = R2(taxable * l.GstRate / 100m);
            decimal cgst = 0, sgst = 0, igst = 0;
            if (isIntraState) { cgst = R2(tax / 2m); sgst = tax - cgst; }
            else igst = tax;
            results.Add(new TaxLineResult(l, taxable, cgst, sgst, igst, tax, taxable + tax));
        }
        return (results, SumTotals(results.Select(r => (r.TaxableValue, r.Cgst, r.Sgst, r.Igst)), isIntraState));
    }

    public static OrderTotalsDto SumTotals(IEnumerable<(decimal Taxable, decimal Cgst, decimal Sgst, decimal Igst)> lines, bool isIntraState)
    {
        decimal sub = 0, c = 0, s = 0, i = 0;
        foreach (var l in lines) { sub += l.Taxable; c += l.Cgst; s += l.Sgst; i += l.Igst; }
        return new OrderTotalsDto(sub, c + s + i, c, s, i, sub + c + s + i, isIntraState);
    }

    public static bool IsAllowedGstSlab(decimal rate) => VMartConstants.GstSlabs.Any(s => s == rate);

    /// <summary>Test/service GST rate check (C5).</summary>
    public static bool IsAllowedServiceGstRate(decimal rate) => VMartConstants.ServiceGstRates.Any(s => s == rate);

    public static string GetMaterialOrderStatusLabel(int status) =>
        status >= 0 && status < VMartConstants.MaterialOrderStatuses.Length
            ? VMartConstants.MaterialOrderStatuses[status]
            : "Placed";

    public static string GetSampleStatusLabel(int status) =>
        status < 0 ? "Rejected"
        : status < VMartConstants.SampleStatuses.Length ? VMartConstants.SampleStatuses[status]
        : "Ordered";

    public static string GetTestOrderStatusLabel(IEnumerable<TestSample> samples)
    {
        var active = samples.Where(s => s.Status >= 0).ToList();
        if (!active.Any()) return "Rejected";
        if (active.All(s => s.Status == 4)) return "Reports ready";
        return GetSampleStatusLabel(active.Min(s => s.Status));
    }

    /// <summary>Builds UTF-8 BOM CSV with formula-injection neutralization (=, +, -, @, tab, CR, LF, leading spaces).</summary>
    public static byte[] BuildCsvBytes(IEnumerable<IEnumerable<object?>> rows)
    {
        var sb = new StringBuilder();
        foreach (var row in rows)
        {
            var cells = row.Select(c =>
            {
                var s = Convert.ToString(c) ?? string.Empty;
                var trimmed = s.TrimStart();
                if (trimmed.Length > 0 && "=+-@\t\r\n".IndexOf(trimmed[0]) >= 0) s = "'" + s;
                return "\"" + s.Replace("\"", "\"\"") + "\"";
            });
            sb.Append(string.Join(",", cells)).Append("\r\n");
        }
        var bom = Encoding.UTF8.GetPreamble();
        var body = Encoding.UTF8.GetBytes(sb.ToString());
        return bom.Concat(body).ToArray();
    }

    public static bool IsAllowedMaterialGstSlab(decimal rate) => IsAllowedGstSlab(rate);

    public static bool HasValidMagicBytes(System.IO.Stream stream, string ext, out string safeContentType)
    {
        safeContentType = "application/octet-stream";
        if (!stream.CanSeek) return false;
        var pos = stream.Position;
        var header = new byte[8];
        var read = stream.Read(header, 0, header.Length);
        stream.Position = pos;
        if (read < 4) return false;

        if (ext == ".pdf" && header[0] == 0x25 && header[1] == 0x50 && header[2] == 0x44 && header[3] == 0x46)
        {
            safeContentType = "application/pdf";
            return true;
        }
        if ((ext == ".jpg" || ext == ".jpeg") && header[0] == 0xFF && header[1] == 0xD8 && header[2] == 0xFF)
        {
            safeContentType = "image/jpeg";
            return true;
        }
        if (ext == ".png" && read >= 8 &&
            header[0] == 0x89 && header[1] == 0x50 && header[2] == 0x4E && header[3] == 0x47 &&
            header[4] == 0x0D && header[5] == 0x0A && header[6] == 0x1A && header[7] == 0x0A)
        {
            safeContentType = "image/png";
            return true;
        }
        return false;
    }

    public static List<List<string>> ParseCsv(string content)
    {
        var clean = content.TrimStart('\uFEFF');
        var rows = new List<List<string>> { new() };
        var cur = new StringBuilder();
        var inQuotes = false;

        for (var i = 0; i < clean.Length; i++)
        {
            var ch = clean[i];
            if (inQuotes)
            {
                if (ch == '"')
                {
                    if (i + 1 < clean.Length && clean[i + 1] == '"') { cur.Append('"'); i++; }
                    else inQuotes = false;
                }
                else cur.Append(ch);
            }
            else if (ch == '"') inQuotes = true;
            else if (ch == ',') { rows[^1].Add(cur.ToString()); cur.Clear(); }
            else if (ch == '\n') { rows[^1].Add(cur.ToString().TrimEnd('\r')); cur.Clear(); rows.Add(new()); }
            else cur.Append(ch);
        }
        rows[^1].Add(cur.ToString());
        return rows;
    }
}
