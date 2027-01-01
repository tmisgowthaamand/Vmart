using System;
using System.ComponentModel.DataAnnotations;
using System.Linq;
using System.Text.RegularExpressions;
using VMart.Core.Entities;

namespace VMart.Core.Validation;

/// <summary>Shared input rules (BC-12, BC-23, BC-26). Used by DTO attributes, controllers and CSV imports.</summary>
public static class InputRules
{
    /// <summary>HSN: 4, 6 or 8 digits.</summary>
    public const string HsnPattern = @"^\d{4}(\d{2}){0,2}$";
    /// <summary>SAC: 6 digits starting with 99.</summary>
    public const string SacPattern = @"^99\d{4}$";
    /// <summary>Indian mobile after normalisation: 10 digits starting 6-9.</summary>
    public const string MobilePattern = @"^[6-9]\d{9}$";
    /// <summary>IFSC: 4 letters, 0, 6 letters/digits.</summary>
    public const string IfscPattern = @"^[A-Z]{4}0[A-Z0-9]{6}$";
    /// <summary>Bank account number: 9-18 digits.</summary>
    public const string BankAccountPattern = @"^\d{9,18}$";
    public const string SexPattern = "^(Female|Male|Other)$";
    public const int MaxRejectionOtherText = 300;

    private static readonly Regex Hsn = new(HsnPattern, RegexOptions.CultureInvariant);
    private static readonly Regex Sac = new(SacPattern, RegexOptions.CultureInvariant);
    private static readonly Regex Mobile = new(MobilePattern, RegexOptions.CultureInvariant);
    private static readonly Regex Ifsc = new(IfscPattern, RegexOptions.CultureInvariant);
    private static readonly Regex BankAccount = new(BankAccountPattern, RegexOptions.CultureInvariant);

    /// <summary>True for an empty value (HSN is optional) or a 4/6/8-digit HSN.</summary>
    public static bool IsValidHsn(string? value) => string.IsNullOrWhiteSpace(value) || Hsn.IsMatch(value.Trim());

    /// <summary>True for an empty value (default SAC is used) or a 99xxxx SAC.</summary>
    public static bool IsValidSac(string? value) => string.IsNullOrWhiteSpace(value) || Sac.IsMatch(value.Trim());

    public static bool IsValidIfsc(string? value) => !string.IsNullOrWhiteSpace(value) && Ifsc.IsMatch(value.Trim().ToUpperInvariant());

    public static bool IsValidBankAccount(string? value) => !string.IsNullOrWhiteSpace(value) && BankAccount.IsMatch(value.Trim());

    /// <summary>
    /// Normalises an Indian mobile number: spaces, dashes, dots and brackets removed, then a leading +91, 91 (12 digits)
    /// or 0 (11 digits) stripped. Returns the 10-digit number, or null when the result is not ^[6-9]\d{9}$.
    /// </summary>
    public static string? NormalizeIndianMobile(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var s = new string(value.Trim().Where(c => !(c is ' ' or '-' or '.' or '(' or ')')).ToArray());
        if (s.StartsWith("+91", StringComparison.Ordinal)) s = s[3..];
        else if (s.Length == 12 && s.StartsWith("91", StringComparison.Ordinal)) s = s[2..];
        else if (s.Length == 11 && s.StartsWith('0')) s = s[1..];
        return Mobile.IsMatch(s) ? s : null;
    }

    /// <summary>
    /// CSV injection guard for imports (BC-26): a cell is rejected when, after leading spaces and one optional leading
    /// apostrophe, it starts with = + - @ tab or CR. The cell is not "repaired" (the apostrophe is never stripped).
    /// </summary>
    public static bool IsFormulaLike(string? cell)
    {
        if (string.IsNullOrEmpty(cell)) return false;
        var s = cell.TrimStart(' ');
        if (s.StartsWith('\'')) s = s[1..];
        return s.Length > 0 && "=+-@\t\r".IndexOf(s[0]) >= 0;
    }

    /// <summary>
    /// Rejection reason: one of <see cref="VMartConstants.RejectionReasons"/> (case-insensitive) or "Other: &lt;text&gt;"
    /// with 1-300 characters of text. Returns the canonical reason, or null when invalid.
    /// </summary>
    public static string? NormalizeRejectionReason(string? reason)
    {
        if (string.IsNullOrWhiteSpace(reason)) return null;
        var r = reason.Trim();
        var listed = VMartConstants.RejectionReasons.FirstOrDefault(x => string.Equals(x, r, StringComparison.OrdinalIgnoreCase));
        if (listed != null) return listed;
        if (!r.StartsWith(VMartConstants.OtherRejectionPrefix, StringComparison.OrdinalIgnoreCase)) return null;
        var text = r[VMartConstants.OtherRejectionPrefix.Length..].Trim();
        if (text.Length == 0 || text.Length > MaxRejectionOtherText) return null;
        return $"{VMartConstants.OtherRejectionPrefix} {text}";
    }

    /// <summary>User-facing rule text for rejection reasons.</summary>
    public static string RejectionReasonMessage =>
        $"Rejection reason must be one of: {string.Join(", ", VMartConstants.RejectionReasons)}; or \"{VMartConstants.OtherRejectionPrefix} <text>\" (max {MaxRejectionOtherText} characters).";

    /// <summary>
    /// Sample status rule (BC-23). Status moves exactly one step (Ordered 0 -&gt; Collected 1 -&gt; Received 2 -&gt; In testing 3);
    /// Report ready (4) only through the report upload; reject (-1) from any open stage. No-op updates are refused.
    /// Returns null when allowed, else the user-facing reason.
    /// </summary>
    public static string? CheckSampleTransition(int current, int requested)
    {
        if (current < 0) return "Rejected samples cannot be updated.";
        if (current >= VMartConstants.SampleStatusReportReady) return "Report is already uploaded for this sample.";
        if (requested == current) return "The sample already has this status.";
        if (requested < 0) return requested == VMartConstants.SampleStatusRejected ? null : "Unknown status.";
        if (requested >= VMartConstants.SampleStatusReportReady) return "Upload the report to set Report ready.";
        if (requested < current) return "Sample status cannot move backwards.";
        if (requested != current + 1)
            return $"Sample status can only move one step at a time (next: {VMartConstants.SampleStatuses[current + 1]}).";
        return null;
    }

    /// <summary>Logo URL: https:// absolute URL, or a relative path under /api/ (e.g. /api/settings/logo). Empty = default logo.</summary>
    public static bool IsValidLogoUrl(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return true;
        var v = value.Trim();
        if (v.StartsWith("/api/", StringComparison.Ordinal))
            return !v.Contains("..", StringComparison.Ordinal) && !v.Contains("//", StringComparison.Ordinal) && !v.Any(char.IsWhiteSpace);
        return Uri.TryCreate(v, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps && string.IsNullOrEmpty(uri.UserInfo);
    }
}

/// <summary>Validates an optional Indian mobile number (see <see cref="InputRules.NormalizeIndianMobile"/>). Combine with [Required] when mandatory.</summary>
[AttributeUsage(AttributeTargets.Property | AttributeTargets.Parameter | AttributeTargets.Field)]
public sealed class IndianMobileAttribute : ValidationAttribute
{
    /// <summary>Creates the attribute with the default message.</summary>
    public IndianMobileAttribute() : base("{0} must be a 10-digit Indian mobile number (starting 6-9; +91 or 0 prefix allowed).") { }

    /// <inheritdoc />
    public override bool IsValid(object? value) =>
        value is null || value is string s && (string.IsNullOrWhiteSpace(s) || InputRules.NormalizeIndianMobile(s) != null);
}

/// <summary>Validates an optional logo URL (https:// or /api/...).</summary>
[AttributeUsage(AttributeTargets.Property | AttributeTargets.Parameter | AttributeTargets.Field)]
public sealed class LogoUrlAttribute : ValidationAttribute
{
    /// <summary>Creates the attribute with the default message.</summary>
    public LogoUrlAttribute() : base("{0} must be an https:// URL or a relative /api/ path.") { }

    /// <inheritdoc />
    public override bool IsValid(object? value) => value is null || value is string s && InputRules.IsValidLogoUrl(s);
}
