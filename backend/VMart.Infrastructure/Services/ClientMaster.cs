using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using VMart.Core.DTOs;
using VMart.Core.Entities;
using VMart.Core.Interfaces;
using VMart.Core.Validation;
using VMart.Infrastructure.Data;

namespace VMart.Infrastructure.Services;

/// <summary>
/// AVMLabs Client Master settings (BA-06). Keys (names only): ClientMaster:Enabled, ClientMaster:BaseUrl (https),
/// ClientMaster:ApiKey, ClientMaster:ApiKeyHeader (default X-Api-Key), ClientMaster:ClientsPath (default /clients),
/// ClientMaster:SyncIntervalMinutes (0 = no background sync).
/// </summary>
public sealed class ClientMasterOptions
{
    public bool Enabled { get; init; }
    public string? BaseUrl { get; init; }
    public string? ApiKey { get; init; }
    public string ApiKeyHeader { get; init; } = "X-Api-Key";
    public string ClientsPath { get; init; } = "/clients";
    public int SyncIntervalMinutes { get; init; }
    public static readonly TimeSpan Timeout = TimeSpan.FromSeconds(30);

    public bool IsConfigured => Enabled && !string.IsNullOrWhiteSpace(BaseUrl) && !string.IsNullOrWhiteSpace(ApiKey) && Validate().Count == 0;

    public static ClientMasterOptions From(IConfiguration c) => new()
    {
        Enabled = string.Equals(c["ClientMaster:Enabled"], "true", StringComparison.OrdinalIgnoreCase),
        BaseUrl = string.IsNullOrWhiteSpace(c["ClientMaster:BaseUrl"]) ? null : c["ClientMaster:BaseUrl"]!.Trim().TrimEnd('/'),
        ApiKey = string.IsNullOrWhiteSpace(c["ClientMaster:ApiKey"]) ? null : c["ClientMaster:ApiKey"]!.Trim(),
        ApiKeyHeader = string.IsNullOrWhiteSpace(c["ClientMaster:ApiKeyHeader"]) ? "X-Api-Key" : c["ClientMaster:ApiKeyHeader"]!.Trim(),
        ClientsPath = string.IsNullOrWhiteSpace(c["ClientMaster:ClientsPath"]) ? "/clients" : "/" + c["ClientMaster:ClientsPath"]!.Trim().TrimStart('/'),
        SyncIntervalMinutes = int.TryParse(c["ClientMaster:SyncIntervalMinutes"], NumberStyles.None, CultureInfo.InvariantCulture, out var m) ? m : 0
    };

    /// <summary>Errors only when Enabled (a disabled integration is valid; the endpoint returns 503).</summary>
    public List<string> Validate()
    {
        var errors = new List<string>();
        if (!Enabled) return errors;
        if (string.IsNullOrWhiteSpace(BaseUrl) || !Uri.TryCreate(BaseUrl, UriKind.Absolute, out var u) || u.Scheme != Uri.UriSchemeHttps)
            errors.Add("ClientMaster:BaseUrl must be an https:// URL when ClientMaster:Enabled=true.");
        if (string.IsNullOrWhiteSpace(ApiKey)) errors.Add("ClientMaster:ApiKey is required when ClientMaster:Enabled=true.");
        if (!Regex.IsMatch(ApiKeyHeader, "^[A-Za-z0-9-]{1,64}$")) errors.Add("ClientMaster:ApiKeyHeader is not a valid header name.");
        if (ClientsPath.Contains("..") || ClientsPath.Contains("//") || ClientsPath.Contains('?')) errors.Add("ClientMaster:ClientsPath must be a plain path.");
        if (SyncIntervalMinutes < 0 || SyncIntervalMinutes > 10080) errors.Add("ClientMaster:SyncIntervalMinutes must be 0-10080.");
        return errors;
    }
}

/// <summary>
/// HttpClient-based reader for the Client Master. ASSUMED contract (to be confirmed with AVMLabs):
/// GET {BaseUrl}{ClientsPath} with header {ApiKeyHeader}: {ApiKey}; response 200 JSON, either an array of clients or
/// { "items": [ ... ] }. Client fields (case-insensitive): clientCode, name, city, state, stateCode?, gstin?, mobile?,
/// email?, creditLimit? (number or null), isActive (default true).
/// </summary>
public sealed class ClientMasterClient : IClientMasterClient
{
    public const int MaxResponseBytes = 20 * 1024 * 1024;
    public const int MaxRecords = 50000;
    private readonly HttpClient _http;
    private readonly ClientMasterOptions _options;
    private readonly ILogger<ClientMasterClient> _logger;

    public ClientMasterClient(HttpClient http, ClientMasterOptions options, ILogger<ClientMasterClient> logger)
    {
        _http = http;
        _options = options;
        _logger = logger;
        _http.Timeout = ClientMasterOptions.Timeout;
        _http.MaxResponseContentBufferSize = MaxResponseBytes;
    }

    public bool IsConfigured => _options.IsConfigured;

    public async Task<IReadOnlyList<ClientMasterRecord>> FetchClientsAsync(CancellationToken ct = default)
    {
        if (!IsConfigured)
            throw new ClientMasterNotConfiguredException("Client Master integration is not configured (ClientMaster:Enabled, ClientMaster:BaseUrl, ClientMaster:ApiKey).");
        using var req = new HttpRequestMessage(HttpMethod.Get, _options.BaseUrl + _options.ClientsPath);
        req.Headers.TryAddWithoutValidation(_options.ApiKeyHeader, _options.ApiKey);
        req.Headers.Accept.ParseAdd("application/json");
        byte[] body;
        try
        {
            using var res = await _http.SendAsync(req, ct);
            if (!res.IsSuccessStatusCode)
            {
                _logger.LogWarning("Client Master returned HTTP {Status}.", (int)res.StatusCode);
                throw new ClientMasterUnavailableException($"Client Master returned HTTP {(int)res.StatusCode}.");
            }
            body = await res.Content.ReadAsByteArrayAsync(ct);
        }
        catch (ClientMasterUnavailableException) { throw; }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or InvalidOperationException)
        {
            _logger.LogWarning("Client Master request failed ({ErrorType}).", ex.GetType().Name);
            throw new ClientMasterUnavailableException("Client Master could not be reached.");
        }
        return Parse(body);
    }

    /// <summary>Parses the assumed JSON contract. Throws <see cref="ClientMasterUnavailableException"/> when the shape is wrong.</summary>
    public static IReadOnlyList<ClientMasterRecord> Parse(byte[] body)
    {
        try
        {
            using var doc = JsonDocument.Parse(body, new JsonDocumentOptions { MaxDepth = 16 });
            var root = doc.RootElement;
            JsonElement items;
            if (root.ValueKind == JsonValueKind.Array) items = root;
            else if (root.ValueKind == JsonValueKind.Object && TryGet(root, "items", out var it) && it.ValueKind == JsonValueKind.Array) items = it;
            else throw new ClientMasterUnavailableException("Client Master response is not a JSON array or { items: [] }.");
            if (items.GetArrayLength() > MaxRecords) throw new ClientMasterUnavailableException($"Client Master returned more than {MaxRecords} records.");

            var list = new List<ClientMasterRecord>();
            foreach (var e in items.EnumerateArray())
            {
                if (e.ValueKind != JsonValueKind.Object) continue;
                decimal? credit = null;
                if (TryGet(e, "creditLimit", out var cl))
                {
                    if (cl.ValueKind == JsonValueKind.Number && cl.TryGetDecimal(out var d)) credit = d;
                    else if (cl.ValueKind == JsonValueKind.String && decimal.TryParse(cl.GetString(), NumberStyles.Number, CultureInfo.InvariantCulture, out var ds)) credit = ds;
                }
                var active = true;
                if (TryGet(e, "isActive", out var ia))
                    active = ia.ValueKind != JsonValueKind.False && !(ia.ValueKind == JsonValueKind.String && string.Equals(ia.GetString(), "false", StringComparison.OrdinalIgnoreCase));
                list.Add(new ClientMasterRecord(
                    Str(e, "clientCode") ?? string.Empty, Str(e, "name") ?? string.Empty, Str(e, "city") ?? string.Empty, Str(e, "state") ?? string.Empty,
                    Str(e, "stateCode"), Str(e, "gstin"), Str(e, "mobile"), Str(e, "email"), credit, active));
            }
            return list;
        }
        catch (JsonException)
        {
            throw new ClientMasterUnavailableException("Client Master response is not valid JSON.");
        }
    }

    private static bool TryGet(JsonElement obj, string name, out JsonElement value)
    {
        foreach (var p in obj.EnumerateObject())
            if (string.Equals(p.Name, name, StringComparison.OrdinalIgnoreCase)) { value = p.Value; return true; }
        value = default;
        return false;
    }

    private static string? Str(JsonElement obj, string name)
    {
        if (!TryGet(obj, name, out var v)) return null;
        return v.ValueKind switch
        {
            JsonValueKind.String => v.GetString()?.Trim(),
            JsonValueKind.Number => v.GetRawText(),
            _ => null
        };
    }
}

/// <summary>
/// Upserts b2b labs and their Lab login users from the Client Master (BA-06), in one transaction:
/// match by ClientCode (trimmed, upper-case); GSTIN/state validated with <see cref="GstStates.ResolveChecked"/>;
/// credit limit changed only when the feed sends one; new users get a one-time password invite; b2b labs missing
/// from a non-empty feed are deactivated and their sessions revoked. Admin-created labs are never touched.
/// </summary>
public sealed class ClientMasterSyncService : IClientMasterSync
{
    public const int MaxErrors = 200;
    private static readonly Regex CodePattern = new("^[A-Z0-9][A-Z0-9/_.-]{0,49}$", RegexOptions.CultureInvariant);
    private readonly VMartDbContext _db;
    private readonly IClientMasterClient _client;
    private readonly IPasswordSetupService _invites;
    private readonly IAuditService _audit;
    private readonly ILogger<ClientMasterSyncService> _logger;

    public ClientMasterSyncService(VMartDbContext db, IClientMasterClient client, IPasswordSetupService invites, IAuditService audit, ILogger<ClientMasterSyncService> logger)
    {
        _db = db;
        _client = client;
        _invites = invites;
        _audit = audit;
        _logger = logger;
    }

    private sealed record ValidRecord(string Code, string Name, string City, string State, string StateCode, string Gstin, string? Mobile, string? Email, decimal? CreditLimit, bool IsActive);

    public async Task<ClientMasterSyncResult> SyncB2BClientsAsync(string actorUserId, CancellationToken ct = default)
    {
        var records = await _client.FetchClientsAsync(ct);
        var errors = new List<string>();
        void Err(string m) { if (errors.Count < MaxErrors) errors.Add(m); }
        int created = 0, updated = 0, deactivated = 0, skipped = 0;

        // 1. Validate the feed.
        var allCodes = new HashSet<string>(StringComparer.Ordinal);
        var valid = new List<ValidRecord>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var r in records)
        {
            var code = AppUser.NormalizeUserCode(r.ClientCode);
            if (code.Length > 0) allCodes.Add(code);
            if (!CodePattern.IsMatch(code)) { skipped++; Err($"{Show(r.ClientCode)}: client code must be 1-50 letters/digits (/ _ . - allowed)."); continue; }
            if (!seen.Add(code)) { skipped++; Err($"{code}: duplicate client code in the feed."); continue; }
            var name = (r.Name ?? "").Trim();
            if (name.Length is 0 or > 200) { skipped++; Err($"{code}: name is required (max 200)."); continue; }
            var city = (r.City ?? "").Trim();
            var state = (r.State ?? "").Trim();
            if (city.Length > 100 || state.Length > 100) { skipped++; Err($"{code}: city/state too long (max 100)."); continue; }
            var (stateCode, stateError) = GstStates.ResolveChecked(r.Gstin, r.StateCode, state);
            if (stateError != null) { skipped++; Err($"{code}: {stateError}"); continue; }
            if (r.CreditLimit is < 0 or > 100000000) { skipped++; Err($"{code}: credit limit out of range."); continue; }
            var mobile = InputRules.NormalizeIndianMobile(r.Mobile);
            if (mobile == null && !string.IsNullOrWhiteSpace(r.Mobile)) Err($"{code}: mobile is not a valid Indian mobile; stored empty (the user cannot receive an OTP until fixed).");
            var email = string.IsNullOrWhiteSpace(r.Email) || r.Email.Trim().Length > 200 || !r.Email.Contains('@') ? null : r.Email.Trim();
            valid.Add(new ValidRecord(code, name, city, state, stateCode!, (r.Gstin ?? "").Trim().ToUpperInvariant(), mobile, email,
                r.CreditLimit.HasValue ? TaxAndCsvHelpers.R2(r.CreditLimit.Value) : null, r.IsActive));
        }

        var now = DateTime.UtcNow;
        var changedLabIds = new List<string>();
        var invites = new List<PasswordInviteResult>();
        await using var tx = await _db.Database.BeginTransactionAsync(ct);

        var codes = valid.Select(v => v.Code).ToList();
        var labsByCode = await _db.Labs.Where(l => codes.Contains(l.ClientCode) || l.Source == "b2b").ToListAsync(ct);
        var labLookup = labsByCode.ToDictionary(l => l.ClientCode, StringComparer.Ordinal);
        var labIds = labsByCode.Select(l => l.Id).ToList();
        var users = await _db.Users.Where(u => (u.LabId != null && labIds.Contains(u.LabId)) || codes.Contains(u.UserCode)).ToListAsync(ct);

        // 2. Upsert.
        foreach (var v in valid)
        {
            if (labLookup.TryGetValue(v.Code, out var lab))
            {
                if (lab.Source != "b2b") { skipped++; Err($"{v.Code}: a lab created by Admin already uses this code; not changed."); continue; }
                var wasActive = lab.IsActive;
                var changed = lab.Name != v.Name || lab.City != v.City || lab.State != v.State || lab.StateCode != v.StateCode || lab.Gstin != v.Gstin ||
                              (v.Mobile != null && lab.Phone != v.Mobile) || (v.CreditLimit.HasValue && lab.CreditLimit != v.CreditLimit.Value) || lab.IsActive != v.IsActive;
                lab.Name = v.Name; lab.City = v.City; lab.State = v.State; lab.StateCode = v.StateCode; lab.Gstin = v.Gstin;
                if (v.Mobile != null) lab.Phone = v.Mobile;
                if (v.CreditLimit.HasValue) lab.CreditLimit = v.CreditLimit.Value; // never touched when the feed omits it
                lab.IsActive = v.IsActive;
                lab.ClientMasterSyncedAtUtc = now;

                var user = users.FirstOrDefault(u => u.LabId == lab.Id && u.Role == UserRoles.Lab);
                if (user == null)
                {
                    if (users.Any(u => u.UserCode == v.Code)) { Err($"{v.Code}: login ID is used by another account; lab updated without a login."); }
                    else if (v.IsActive)
                    {
                        user = NewUser(v, lab);
                        _db.Users.Add(user);
                        users.Add(user);
                        await _db.SaveChangesAsync(ct);
                        invites.Add(await _invites.CreateInviteAsync(user.Id, actorUserId));
                        changed = true;
                    }
                }
                else
                {
                    user.DisplayName = $"{v.Name}, {v.City}";
                    if (v.Mobile != null) user.Phone = v.Mobile;
                    if (v.Email != null) user.Email = v.Email;
                }

                if (wasActive && !v.IsActive) { deactivated++; await RevokeSessionsAsync(lab.Id, ct); }
                else if (changed) updated++;
                if (changed) changedLabIds.Add(lab.Id);
            }
            else
            {
                if (!v.IsActive) { skipped++; Err($"{v.Code}: inactive in Client Master; not created."); continue; }
                if (users.Any(u => u.UserCode == v.Code)) { skipped++; Err($"{v.Code}: login ID is already used by another account; not created."); continue; }
                var newLab = new Lab
                {
                    Id = $"l{Guid.NewGuid():N}"[..10], Name = v.Name, City = v.City, State = v.State, StateCode = v.StateCode, Gstin = v.Gstin,
                    Phone = v.Mobile ?? string.Empty, CreditLimit = v.CreditLimit ?? 0m, Source = "b2b", ClientCode = v.Code, IsActive = true,
                    ClientMasterSyncedAtUtc = now
                };
                _db.Labs.Add(newLab);
                labLookup[v.Code] = newLab;
                var user = NewUser(v, newLab);
                _db.Users.Add(user);
                users.Add(user);
                await _db.SaveChangesAsync(ct);
                invites.Add(await _invites.CreateInviteAsync(user.Id, actorUserId));
                created++;
                changedLabIds.Add(newLab.Id);
            }
        }

        // 3. Deactivate b2b labs missing from a non-empty feed (invalid rows still count as "present").
        if (valid.Count > 0)
        {
            foreach (var lab in labsByCode.Where(l => l.Source == "b2b" && l.IsActive && !allCodes.Contains(l.ClientCode)))
            {
                lab.IsActive = false;
                lab.ClientMasterSyncedAtUtc = now;
                await RevokeSessionsAsync(lab.Id, ct);
                deactivated++;
                changedLabIds.Add(lab.Id);
            }
        }

        await _db.SaveChangesAsync(ct);
        await _audit.LogAsync(new AuditEntry(actorUserId, actorUserId == "SYSTEM" ? "System" : UserRoles.Admin, "CLIENT_MASTER_SYNC", "Lab", "*",
            $"Feed={records.Count};Created={created};Updated={updated};Deactivated={deactivated};Skipped={skipped};Errors={errors.Count};Invites={invites.Count}",
            ItemIds: changedLabIds));
        await tx.CommitAsync(ct);
        _logger.LogInformation("Client Master sync: {Created} created, {Updated} updated, {Deactivated} deactivated, {Skipped} skipped.", created, updated, deactivated, skipped);
        return new ClientMasterSyncResult(created, updated, deactivated, skipped, errors, invites);
    }

    private static AppUser NewUser(ValidRecord v, Lab lab) => new()
    {
        UserCode = v.Code,
        PasswordHash = PasswordPolicy.Hash(SecureTokens.NewUrlToken(32)),
        Role = UserRoles.Lab,
        DisplayName = $"{v.Name}, {v.City}",
        Phone = v.Mobile,
        Email = v.Email,
        LabId = lab.Id,
        IsActive = true
    };

    private async Task RevokeSessionsAsync(string labId, CancellationToken ct)
    {
        var labUsers = await _db.Users.Where(u => u.LabId == labId).ToListAsync(ct);
        var ids = labUsers.Select(u => u.Id).ToList();
        foreach (var u in labUsers) u.TokenVersion++;
        var tokens = await _db.RefreshTokens.Where(t => ids.Contains(t.UserId) && !t.IsRevoked).ToListAsync(ct);
        foreach (var t in tokens) t.IsRevoked = true;
    }

    private static string Show(string? code)
    {
        var c = (code ?? "").Trim();
        return c.Length == 0 ? "(empty code)" : c.Length > 50 ? c[..50] + "..." : c;
    }
}

/// <summary>Optional background sync every ClientMaster:SyncIntervalMinutes (0 = off). Invites from background runs are not shown; Admin re-issues them.</summary>
public sealed class ClientMasterSyncHostedService : BackgroundService
{
    private readonly IServiceScopeFactory _scopes;
    private readonly ClientMasterOptions _options;
    private readonly ILogger<ClientMasterSyncHostedService> _logger;

    public ClientMasterSyncHostedService(IServiceScopeFactory scopes, ClientMasterOptions options, ILogger<ClientMasterSyncHostedService> logger)
    {
        _scopes = scopes;
        _options = options;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (_options.SyncIntervalMinutes <= 0 || !_options.IsConfigured) return;
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(_options.SyncIntervalMinutes));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                using var scope = _scopes.CreateScope();
                var sync = scope.ServiceProvider.GetRequiredService<IClientMasterSync>();
                var r = await sync.SyncB2BClientsAsync("SYSTEM", stoppingToken);
                if (r.Invites is { Count: > 0 })
                    _logger.LogWarning("Client Master background sync created {Count} new lab users; Admin must send them password invites.", r.Invites.Count);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception ex)
            {
                _logger.LogError("Client Master background sync failed ({ErrorType}).", ex.GetType().Name);
            }
        }
    }
}
