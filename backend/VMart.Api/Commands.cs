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
/// Security:PiiEncryptionKey: test_orders.PatientPhone and outlabs.BankAccountNumber. Batches of 500, each batch in its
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

        var phones = await RunTableAsync(db, dryRun,
            () => db.Database.SqlQuery<Row>($"SELECT \"Id\" AS \"Id\", \"PatientPhone\" AS \"Value\" FROM test_orders WHERE \"PatientPhone\" <> '' AND \"PatientPhone\" NOT LIKE 'enc:v1:%' ORDER BY \"Id\" LIMIT {BatchSize}").ToListAsync(),
            r => db.Database.ExecuteSqlInterpolatedAsync($"UPDATE test_orders SET \"PatientPhone\" = {PiiProtector.Protect(r.Value)} WHERE \"Id\" = {r.Id} AND \"PatientPhone\" = {r.Value}"));
        var accounts = await RunTableAsync(db, dryRun,
            () => db.Database.SqlQuery<Row>($"SELECT \"Id\" AS \"Id\", \"BankAccountNumber\" AS \"Value\" FROM outlabs WHERE \"BankAccountNumber\" IS NOT NULL AND \"BankAccountNumber\" <> '' AND \"BankAccountNumber\" NOT LIKE 'enc:v1:%' ORDER BY \"Id\" LIMIT {BatchSize}").ToListAsync(),
            r => db.Database.ExecuteSqlInterpolatedAsync($"UPDATE outlabs SET \"BankAccountNumber\" = {PiiProtector.Protect(r.Value)} WHERE \"Id\" = {r.Id} AND \"BankAccountNumber\" = {r.Value}"));

        if (!dryRun)
            await audit.LogAsync("SYSTEM", "System", "ENCRYPT_PII", "TestOrder", "*", $"PatientPhones={phones};BankAccounts={accounts}");
        Console.WriteLine($"{(dryRun ? "Would encrypt" : "Encrypted")}: {phones} patient phone(s), {accounts} bank account number(s).");
        return 0;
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
