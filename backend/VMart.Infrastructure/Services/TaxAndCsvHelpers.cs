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

    public static OrderTotalsDto CalculateTotals(IEnumerable<(decimal TaxableAmount, decimal GstRate)> lines, string buyerState, string sellerState)
    {
        var isIntra = string.Equals(buyerState?.Trim(), sellerState?.Trim(), StringComparison.OrdinalIgnoreCase);
        decimal subtotal = 0, tax = 0;
        foreach (var (amt, rate) in lines)
        {
            subtotal += amt;
            tax += amt * rate / 100m;
        }
        subtotal = R2(subtotal);
        tax = R2(tax);
        var cgst = isIntra ? R2(tax / 2m) : 0m;
        var sgst = isIntra ? R2(tax - cgst) : 0m;
        var igst = isIntra ? 0m : tax;
        return new OrderTotalsDto(subtotal, tax, cgst, sgst, igst, R2(subtotal + tax), isIntra);
    }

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

    public static bool IsAllowedMaterialGstSlab(decimal rate) =>
        VMartConstants.MaterialGstSlabs.Any(s => s == rate);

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
