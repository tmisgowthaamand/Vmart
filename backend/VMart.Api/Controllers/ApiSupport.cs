using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using VMart.Core.DTOs;
using VMart.Core.Entities;
using VMart.Core.Interfaces;
using VMart.Core.Validation;
using VMart.Infrastructure.Services;

namespace VMart.Api.Controllers;

/// <summary>Report download link settings (BC-21): lifetime from Reports:LinkMinutes (1-15, default 5). Links are single use.</summary>
/// <param name="Ttl">Link lifetime.</param>
public sealed record ReportLinkOptions(TimeSpan Ttl);

/// <summary>Upload size limits (BC-30): multipart request up to 11 MB, file up to 10 MB (checked with a clear message).</summary>
public static class UploadLimits
{
    /// <summary>Whole multipart request (11 MB).</summary>
    public const long MaxRequestBytes = 11L * 1024 * 1024;
    /// <summary>Single file (10 MB).</summary>
    public const long MaxFileBytes = 10L * 1024 * 1024;
    /// <summary>Logo file (1 MB).</summary>
    public const long MaxLogoBytes = 1L * 1024 * 1024;
    /// <summary>User-facing message for files over 10 MB.</summary>
    public const string FileTooLarge = "File size must not exceed 10 MB.";
}

/// <summary>IP (after forwarded headers) and User-Agent of the current request for audit rows.</summary>
internal sealed class HttpRequestInfo : IRequestInfo
{
    private readonly IHttpContextAccessor _accessor;
    public HttpRequestInfo(IHttpContextAccessor accessor) => _accessor = accessor;
    public string? IpAddress => _accessor.HttpContext?.Connection.RemoteIpAddress?.ToString();
    public string? UserAgent
    {
        get
        {
            var ua = _accessor.HttpContext?.Request.Headers.UserAgent.ToString();
            return string.IsNullOrWhiteSpace(ua) ? null : ua;
        }
    }
}

/// <summary>Optional paging for list endpoints (BC-11). Without page/pageSize the first 1000 rows are returned (compatible with old clients).</summary>
internal static class Paging
{
    public const int CompatibilityCap = 1000;
    public const int MaxPageSize = 200;
    public const int DefaultPageSize = 50;
    public const string TotalHeader = "X-Total-Count";

    /// <summary>Counts, sets X-Total-Count and returns the requested page. The query must already be ordered.</summary>
    public static async Task<List<T>> ToPageAsync<T>(this IQueryable<T> query, int? page, int? pageSize, HttpResponse response)
    {
        var total = await query.CountAsync();
        response.Headers[TotalHeader] = total.ToString(CultureInfo.InvariantCulture);
        if (page == null && pageSize == null) return await query.Take(CompatibilityCap).ToListAsync();
        var size = Math.Clamp(pageSize ?? DefaultPageSize, 1, MaxPageSize);
        var p = Math.Max(page ?? 1, 1);
        return await query.Skip((p - 1) * size).Take(size).ToListAsync();
    }

    /// <summary>In-memory variant for lists that are already bounded.</summary>
    public static List<T> ToPage<T>(this IEnumerable<T> items, int? page, int? pageSize, HttpResponse response)
    {
        var list = items as IList<T> ?? items.ToList();
        response.Headers[TotalHeader] = list.Count.ToString(CultureInfo.InvariantCulture);
        if (page == null && pageSize == null) return list.Take(CompatibilityCap).ToList();
        var size = Math.Clamp(pageSize ?? DefaultPageSize, 1, MaxPageSize);
        var p = Math.Max(page ?? 1, 1);
        return list.Skip((p - 1) * size).Take(size).ToList();
    }

    /// <summary>ILIKE pattern "%q%" with % _ \ escaped.</summary>
    public static string Contains(string q) =>
        "%" + q.Trim().Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "%";
}

/// <summary>CSV import rules (BC-26): max 5,000 rows, field length caps, formula-like cells rejected, per-row errors (max 100).</summary>
internal sealed class CsvImportSession
{
    public const int MaxRows = 5000;
    public const int MaxErrors = 100;
    private readonly List<ImportRowError> _errors = new();
    public int Skipped { get; private set; }
    public List<ImportRowError> Errors => _errors;

    /// <summary>Reads the file; returns rows with their 1-based line number (header = line 1) or an error message.</summary>
    public static async Task<(List<(int Row, List<string> Cells)>? Rows, string? Error)> ReadAsync(IFormFile? file)
    {
        if (file == null || file.Length == 0) return (null, "CSV file is required.");
        if (file.Length > UploadLimits.MaxFileBytes) return (null, UploadLimits.FileTooLarge);
        using var sr = new StreamReader(file.OpenReadStream());
        var parsed = TaxAndCsvHelpers.ParseCsv(await sr.ReadToEndAsync());
        var rows = parsed.Select((r, i) => (Row: i + 1, Cells: r)).Skip(1).Where(r => r.Cells.Any(c => !string.IsNullOrWhiteSpace(c))).ToList();
        if (rows.Count > MaxRows) return (null, $"The file has {rows.Count} data rows; the maximum is {MaxRows}. Split it into smaller files.");
        return (rows, null);
    }

    /// <summary>Records a skipped row.</summary>
    public void Skip(int row, string message)
    {
        Skipped++;
        if (_errors.Count < MaxErrors) _errors.Add(new ImportRowError(row, message));
    }

    /// <summary>Trims cells and checks formula-like content and length caps (maxLengths[i] for column i). Returns the trimmed cells or null (row skipped).</summary>
    public List<string>? Clean(int row, List<string> cells, int minColumns, IReadOnlyList<int> maxLengths)
    {
        if (cells.Count < minColumns) { Skip(row, $"Expected at least {minColumns} columns."); return null; }
        var result = new List<string>(cells.Count);
        for (var i = 0; i < cells.Count; i++)
        {
            var raw = cells[i] ?? string.Empty;
            if (InputRules.IsFormulaLike(raw)) { Skip(row, $"Column {i + 1} starts with = + - @ or a control character (spreadsheet formula); remove it."); return null; }
            var v = raw.Trim();
            var max = i < maxLengths.Count ? maxLengths[i] : 300;
            if (v.Length > max) { Skip(row, $"Column {i + 1} is longer than {max} characters."); return null; }
            result.Add(v);
        }
        return result;
    }

    /// <summary>Builds the import response.</summary>
    public ImportResultDto Result(int imported, string? extra = null) =>
        new(imported, Skipped, $"{imported} imported, {Skipped} skipped." + (string.IsNullOrEmpty(extra) ? "" : " " + extra), _errors);
}

/// <summary>Audit before/after snapshots (BC-09). Only fields the Admin can already see; never secrets.</summary>
internal static class Snap
{
    public static object Material(Material m) => new { m.Id, m.Name, m.CategoryId, m.PackSize, m.HsnCode, m.GstRate, m.PriceExclGst, m.Stock, m.IsActive };
    public static object Lab(Lab l) => new { l.Id, l.Name, l.City, l.State, l.StateCode, l.Gstin, l.Phone, l.CreditLimit, l.IsActive, l.Source, l.ClientCode };
    public static object Outlab(Outlab o) => new { o.Id, o.Name, o.City, o.State, o.Accreditation, o.Phone, o.IsActive, o.BankAccountName, BankAccount = Mask(o.BankAccountLast4), o.BankIfsc };
    public static object Test(LabTest t) => new { t.Id, t.OutlabId, t.Name, t.Department, t.SampleAndStorage, t.SacCode, t.GstRate, t.TatDays, t.OutlabRate, t.LabPrice, t.IsActive, t.OutlabActive, t.AdminActive, t.AwaitingReview };
    /// <summary>Outlab-side audit snapshot without the lab price.</summary>
    public static object OutlabTest(LabTest t) => new { t.Id, t.OutlabId, t.Name, t.Department, t.SampleAndStorage, t.TatDays, t.OutlabRate, t.OutlabActive, t.AwaitingReview, t.IsActive };
    public static string? Mask(string? last4) => string.IsNullOrEmpty(last4) ? null : "XXXXXX" + last4;
}
