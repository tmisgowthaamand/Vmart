using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.OpenApi.Writers;
using Swashbuckle.AspNetCore.Swagger;
using VMart.Core.Interfaces;
using VMart.Infrastructure.Data;
using VMart.Infrastructure.Services;

namespace VMart.Api;

/// <summary>
/// <c>dotnet VMart.Api.dll encrypt-pii [--dry-run]</c> (BA-12): re-writes plain legacy values encrypted with
/// Security:PiiEncryptionKey: test_orders.PatientPhone, PatientName, ReferringDoctor, SampleReference and
/// outlabs.BankAccountNumber. Batches of 500, each batch in its
/// own transaction; a row is only updated while it still holds the same plain value, so the command is idempotent and
/// safe to re-run. Writes one ENCRYPT_PII audit row. Exit code 0 = done, 2 = bad arguments.
/// </summary>
public static class EncryptPiiCommand
{
    /// <summary>First command-line argument that triggers the command.</summary>
    public const string CommandName = "encrypt-pii";
    private const int BatchSize = 500;

    /// <summary>True when the process was started with this command.</summary>
    public static bool IsInvoked(string[] args) =>
        args.Length > 0 && string.Equals(args[0], CommandName, StringComparison.OrdinalIgnoreCase);

    private sealed class Row
    {
        public string Id { get; set; } = string.Empty;
        public string Value { get; set; } = string.Empty;
    }

    /// <summary>Runs the migration of plain values and returns the exit code.</summary>
    public static async Task<int> RunAsync(IServiceProvider services, string[] args)
    {
        var extra = args.Skip(1).ToArray();
        if (extra.Any(a => a != "--dry-run"))
        {
            Console.Error.WriteLine($"Usage: {CommandName} [--dry-run]");
            return 2;
        }
        var dryRun = extra.Contains("--dry-run");
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<VMartDbContext>();
        var audit = scope.ServiceProvider.GetRequiredService<IAuditService>();

        var counts = new System.Collections.Generic.List<string>();
        foreach (var column in TestOrderColumns)
        {
            var n = await RunColumnAsync(db, dryRun, "test_orders", column);
            counts.Add($"{column}={n}");
        }
        var accounts = await RunColumnAsync(db, dryRun, "outlabs", "BankAccountNumber");
        counts.Add($"BankAccountNumber={accounts}");

        var summary = string.Join(";", counts);
        if (!dryRun)
            await audit.LogAsync("SYSTEM", "System", "ENCRYPT_PII", "TestOrder", "*", summary);
        Console.WriteLine($"{(dryRun ? "Would encrypt (first batch per column)" : "Encrypted")}: {summary.Replace(";", ", ")}.");
        return 0;
    }

    /// <summary>test_orders PII columns handled by the command (BA-12). Identifiers are constants, never user input.</summary>
    private static readonly string[] TestOrderColumns = { "PatientPhone", "PatientName", "ReferringDoctor", "SampleReference" };

    private static Task<int> RunColumnAsync(VMartDbContext db, bool dryRun, string table, string column)
    {
        if (!(table == "test_orders" && TestOrderColumns.Contains(column)) && !(table == "outlabs" && column == "BankAccountNumber"))
            throw new ArgumentOutOfRangeException(nameof(column));
        // Table/column come from the allow-list above; values are always parameters.
#pragma warning disable EF1002
        var select = $"SELECT \"Id\" AS \"Id\", \"{column}\" AS \"Value\" FROM {table} WHERE \"{column}\" IS NOT NULL AND \"{column}\" <> '' AND \"{column}\" NOT LIKE 'enc:v1:%' ORDER BY \"Id\" LIMIT {BatchSize}";
        var update = $"UPDATE {table} SET \"{column}\" = @p0 WHERE \"Id\" = @p1 AND \"{column}\" = @p2";
        return RunTableAsync(db, dryRun,
            () => db.Database.SqlQueryRaw<Row>(select).ToListAsync(),
            r => db.Database.ExecuteSqlRawAsync(update,
                new Npgsql.NpgsqlParameter("p0", PiiProtector.Protect(r.Value)),
                new Npgsql.NpgsqlParameter("p1", r.Id),
                new Npgsql.NpgsqlParameter("p2", r.Value)));
#pragma warning restore EF1002
    }

    private static async Task<int> RunTableAsync(VMartDbContext db, bool dryRun, Func<Task<System.Collections.Generic.List<Row>>> nextBatch, Func<Row, Task<int>> update)
    {
        var total = 0;
        if (dryRun) return (await nextBatch()).Count; // first batch only; good enough to show work remains
        while (true)
        {
            await using var tx = await db.Database.BeginTransactionAsync();
            var batch = await nextBatch();
            if (batch.Count == 0) break;
            var changed = 0;
            foreach (var r in batch) changed += await update(r);
            await tx.CommitAsync();
            total += changed;
            if (changed == 0) break; // nothing could be changed (concurrent writer): stop instead of looping
        }
        return total;
    }
}

/// <summary>
/// <c>dotnet VMart.Api.dll export-openapi &lt;path&gt;</c> (BA-14): writes the OpenAPI v3 JSON (swagger.json) and exits.
/// Needs no database and no production secrets (runs with the Development environment). Exit code 0 = written, 2 = bad arguments.
/// </summary>
public static class ExportOpenApiCommand
{
    /// <summary>First command-line argument that triggers the export.</summary>
    public const string CommandName = "export-openapi";

    /// <summary>True when the process was started with this command.</summary>
    public static bool IsInvoked(string[] args) =>
        args.Length > 0 && string.Equals(args[0], CommandName, StringComparison.OrdinalIgnoreCase);

    /// <summary>Writes the document to the path in args[1].</summary>
    public static int Run(IServiceProvider services, string[] args)
    {
        if (args.Length != 2 || string.IsNullOrWhiteSpace(args[1]))
        {
            Console.Error.WriteLine($"Usage: {CommandName} <path/to/openapi.json>");
            return 2;
        }
        var doc = services.GetRequiredService<ISwaggerProvider>().GetSwagger("v1");
        var path = Path.GetFullPath(args[1]);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        using (var sw = new StringWriter())
        {
            doc.SerializeAsV3(new OpenApiJsonWriter(sw));
            File.WriteAllText(path, sw.ToString().Replace("\r\n", "\n") + "\n");
        }
        Console.WriteLine($"OpenAPI document written to {path} ({doc.Paths.Count} paths).");
        return 0;
    }
}
