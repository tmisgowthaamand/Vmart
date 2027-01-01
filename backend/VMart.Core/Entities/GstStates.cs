using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace VMart.Core.Entities;

/// <summary>
/// Indian GST state codes (BC-13). Intra-state supply = seller code equals buyer (place of supply) code.
/// Source: GSTN state code list (01-38 and 97 "Other Territory"). 25 (Daman and Diu) is kept for old GSTINs;
/// it was merged into 26 in 2020. 28 is the pre-2014 Andhra Pradesh code; the state name resolves to 37.
/// </summary>
public static class GstStates
{
    public sealed record GstState(string Code, string Name);

    public static readonly IReadOnlyList<GstState> All = new List<GstState>
    {
        new("01", "Jammu and Kashmir"),
        new("02", "Himachal Pradesh"),
        new("03", "Punjab"),
        new("04", "Chandigarh"),
        new("05", "Uttarakhand"),
        new("06", "Haryana"),
        new("07", "Delhi"),
        new("08", "Rajasthan"),
        new("09", "Uttar Pradesh"),
        new("10", "Bihar"),
        new("11", "Sikkim"),
        new("12", "Arunachal Pradesh"),
        new("13", "Nagaland"),
        new("14", "Manipur"),
        new("15", "Mizoram"),
        new("16", "Tripura"),
        new("17", "Meghalaya"),
        new("18", "Assam"),
        new("19", "West Bengal"),
        new("20", "Jharkhand"),
        new("21", "Odisha"),
        new("22", "Chhattisgarh"),
        new("23", "Madhya Pradesh"),
        new("24", "Gujarat"),
        new("25", "Daman and Diu"),
        new("26", "Dadra and Nagar Haveli and Daman and Diu"),
        new("27", "Maharashtra"),
        new("28", "Andhra Pradesh (Old)"),
        new("29", "Karnataka"),
        new("30", "Goa"),
        new("31", "Lakshadweep"),
        new("32", "Kerala"),
        new("33", "Tamil Nadu"),
        new("34", "Puducherry"),
        new("35", "Andaman and Nicobar Islands"),
        new("36", "Telangana"),
        new("37", "Andhra Pradesh"),
        new("38", "Ladakh"),
        new("97", "Other Territory"),
    };

    /// <summary>Lower-case state name / common abbreviation → code. Used for name lookups and the migration backfill.</summary>
    public static readonly IReadOnlyDictionary<string, string> NameToCode = BuildNameMap();

    private static Dictionary<string, string> BuildNameMap()
    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var s in All)
        {
            if (s.Code == "28") continue; // "Andhra Pradesh" resolves to 37
            map[s.Name.ToLowerInvariant()] = s.Code;
        }
        void Alias(string code, params string[] names) { foreach (var n in names) map[n] = code; }
        Alias("01", "j&k", "jammu & kashmir", "jk");
        Alias("02", "hp");
        Alias("03", "pb");
        Alias("04", "ch");
        Alias("05", "uttaranchal", "uk");
        Alias("06", "hr");
        Alias("07", "new delhi", "nct of delhi", "dl");
        Alias("08", "rj");
        Alias("09", "up");
        Alias("10", "br");
        Alias("11", "sk");
        Alias("12", "ar");
        Alias("13", "nl");
        Alias("14", "mn");
        Alias("15", "mz");
        Alias("16", "tr");
        Alias("17", "ml");
        Alias("18", "as");
        Alias("19", "wb");
        Alias("20", "jh");
        Alias("21", "orissa", "od", "or");
        Alias("22", "chattisgarh", "cg");
        Alias("23", "mp");
        Alias("24", "gj");
        Alias("26", "dadra and nagar haveli", "dnh", "dd");
        Alias("27", "mh");
        Alias("29", "ka");
        Alias("30", "ga");
        Alias("31", "ld");
        Alias("32", "kl");
        Alias("33", "tn");
        Alias("34", "pondicherry", "py");
        Alias("35", "andaman & nicobar islands", "andaman and nicobar", "an");
        Alias("36", "ts", "tg");
        Alias("37", "ap");
        Alias("38", "la");
        return map;
    }

    public static bool IsValidCode(string? code) => !string.IsNullOrWhiteSpace(code) && All.Any(s => s.Code == code.Trim());

    public static string? NameOf(string? code) => All.FirstOrDefault(s => s.Code == (code ?? string.Empty).Trim())?.Name;

    /// <summary>Code for a state name or abbreviation (case-insensitive, trimmed), or null.</summary>
    public static string? CodeFromName(string? stateName)
    {
        var key = Regex.Replace((stateName ?? string.Empty).Trim().ToLowerInvariant(), @"\s+", " ");
        return key.Length > 0 && NameToCode.TryGetValue(key, out var c) ? c : null;
    }

    private static readonly Regex GstinPattern = new("^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$", RegexOptions.Compiled);
    private const string GstinCharset = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

    /// <summary>GSTIN format + check digit + known state code.</summary>
    public static bool IsValidGstin(string? gstin)
    {
        var g = (gstin ?? string.Empty).Trim().ToUpperInvariant();
        if (!GstinPattern.IsMatch(g) || !IsValidCode(g[..2])) return false;
        var sum = 0;
        for (var i = 0; i < 14; i++)
        {
            var v = GstinCharset.IndexOf(g[i]);
            var p = v * (i % 2 == 0 ? 1 : 2);
            sum += p / 36 + p % 36;
        }
        var check = GstinCharset[(36 - sum % 36) % 36];
        return g[14] == check;
    }

    /// <summary>State code from the first two digits of a GSTIN, or null.</summary>
    public static string? CodeFromGstin(string? gstin)
    {
        var g = (gstin ?? string.Empty).Trim();
        return g.Length >= 2 && char.IsDigit(g[0]) && char.IsDigit(g[1]) && IsValidCode(g[..2]) ? g[..2] : null;
    }

    /// <summary>
    /// Resolves and cross-checks a buyer/seller GST state code (BC-13): GSTIN format + check digit, explicit code,
    /// and state name must agree. Returns the code or a user-facing error. Used by Admin edits and the Client Master sync.
    /// </summary>
    public static (string? Code, string? Error) ResolveChecked(string? gstin, string? stateCode, string? state)
    {
        var g = (gstin ?? "").Trim().ToUpperInvariant();
        if (g.Length > 0 && !IsValidGstin(g))
            return (null, "GSTIN is not valid (15 characters, valid state code and check digit).");
        var fromGstin = CodeFromGstin(g);
        var explicitCode = (stateCode ?? "").Trim();
        if (explicitCode.Length > 0 && !IsValidCode(explicitCode))
            return (null, "State code must be a 2-digit GST state code (e.g. 36 for Telangana).");
        if (fromGstin != null && explicitCode.Length > 0 && explicitCode != fromGstin)
            return (null, $"State code {explicitCode} does not match the GSTIN (state code {fromGstin}).");
        var code = Resolve(g, explicitCode, state);
        if (code == null)
            return (null, "State is not a recognised Indian state/UT. Use the full state name or provide the 2-digit GST state code.");
        var fromName = CodeFromName(state);
        if (fromName != null && fromName != code && !(fromName == "37" && code == "28"))
            return (null, $"State '{state}' does not match GST state code {code} ({NameOf(code)}).");
        return (code, null);
    }

    /// <summary>GSTIN first, then explicit code, then state name.</summary>
    public static string? Resolve(string? gstin, string? explicitCode, string? stateName) =>
        CodeFromGstin(gstin)
        ?? (IsValidCode(explicitCode) ? explicitCode!.Trim() : null)
        ?? CodeFromName(stateName);
}
