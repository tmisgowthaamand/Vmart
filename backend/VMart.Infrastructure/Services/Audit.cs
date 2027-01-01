using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using VMart.Core.Entities;
using VMart.Core.Interfaces;
using VMart.Infrastructure.Data;

namespace VMart.Infrastructure.Services;

/// <summary>
/// Writes audit_logs rows (BC-09, BC-10, BA-24). IP and User-Agent come from the current request (IP after the
/// forwarded-headers middleware) unless given. ItemIds is a text[] of the records exposed or changed; Changes is
/// jsonb {"before": ..., "after": ...}. Callers must never pass secrets, tokens or passwords.
/// </summary>
public class AuditService : IAuditService
{
    public const int MaxUserAgent = 512;
    public const int MaxItemIds = 10000;
    public const int MaxDetails = 4000;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = false };

    private readonly VMartDbContext _db;
    private readonly IRequestInfo? _request;

    public AuditService(VMartDbContext db, IRequestInfo? request = null)
    {
        _db = db;
        _request = request;
    }

    public Task LogAsync(string userId, string role, string action, string entityType, string entityId, string? details = null, string? ipAddress = null) =>
        LogAsync(new AuditEntry(userId, role, action, entityType, entityId, details, IpAddress: ipAddress));

    public async Task LogAsync(AuditEntry entry)
    {
        var ids = entry.ItemIds?.Where(x => !string.IsNullOrEmpty(x)).Distinct(StringComparer.Ordinal).ToArray();
        var details = entry.Details;
        if (ids != null && ids.Length > MaxItemIds)
        {
            details = $"{details};ItemIdsTruncatedFrom={ids.Length}".TrimStart(';');
            ids = ids.Take(MaxItemIds).ToArray();
        }
        if (details != null && details.Length > MaxDetails) details = details[..MaxDetails];

        var ua = _request?.UserAgent;
        if (ua != null && ua.Length > MaxUserAgent) ua = ua[..MaxUserAgent];

        _db.AuditLogs.Add(new AuditLog
        {
            UserId = entry.UserId,
            UserRole = entry.Role,
            Action = entry.Action,
            EntityType = entry.EntityType,
            EntityId = entry.EntityId,
            Details = details,
            IpAddress = entry.IpAddress ?? _request?.IpAddress,
            UserAgent = ua,
            ItemIds = ids is { Length: > 0 } ? ids : null,
            Changes = entry.Before == null && entry.After == null ? null : JsonSerializer.Serialize(new { before = entry.Before, after = entry.After }, Json),
            CreatedAtUtc = DateTime.UtcNow
        });
        await _db.SaveChangesAsync();
    }
}

/// <summary>Default report-ready alert sender: does nothing until an SMS/e-mail provider is chosen (BC-08 pending).</summary>
public sealed class NoopNotificationSender : IExternalNotificationSender
{
    public bool IsConfigured => false;
    public Task SendReportReadyAsync(string labId, string sampleId, string testName, CancellationToken ct = default) => Task.CompletedTask;
}
