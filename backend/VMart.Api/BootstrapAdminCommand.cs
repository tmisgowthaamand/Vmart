using System;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using VMart.Core.Entities;
using VMart.Core.Interfaces;
using VMart.Infrastructure.Data;
using VMart.Infrastructure.Services;

namespace VMart.Api;

/// <summary>
/// One-time creation of the first Admin (BA-30):
/// <c>dotnet VMart.Api.dll bootstrap-admin &lt;USERCODE&gt; &lt;mobile&gt;</c>.
/// Only runs when no Admin exists. Prints a one-time password-setup invite token to the console
/// (use it with POST /api/auth/password/setup), writes an audit row and exits. The Admin has no usable
/// password until the invite is used, and every sign-in then needs password + SMS OTP.
/// </summary>
public static class BootstrapAdminCommand
{
    /// <summary>First command-line argument that triggers the bootstrap.</summary>
    public const string CommandName = "bootstrap-admin";
    private static readonly Regex UserCodePattern = new("^[A-Z0-9][A-Z0-9@._-]{2,99}$", RegexOptions.CultureInvariant);

    /// <summary>True when the process was started with the bootstrap-admin command.</summary>
    public static bool IsInvoked(string[] args) =>
        args.Length > 0 && string.Equals(args[0], CommandName, StringComparison.OrdinalIgnoreCase);

    /// <summary>Runs the bootstrap and returns the process exit code (0 = created, 1 = refused, 2 = bad arguments).</summary>
    public static async Task<int> RunAsync(IServiceProvider services, string[] args)
    {
        if (args.Length != 3)
        {
            Console.Error.WriteLine($"Usage: {CommandName} <USERCODE> <mobile>");
            return 2;
        }

        var userCode = AppUser.NormalizeUserCode(args[1]);
        if (!UserCodePattern.IsMatch(userCode))
        {
            Console.Error.WriteLine("USERCODE must be 3-100 characters: letters, digits, @ . _ - (stored upper-case).");
            return 2;
        }

        var digits = new string(args[2].Where(char.IsDigit).ToArray());
        if (digits.Length == 12 && digits.StartsWith("91", StringComparison.Ordinal)) digits = digits[2..];
        if (digits.Length != 10)
        {
            Console.Error.WriteLine("mobile must be a 10-digit Indian mobile number (optionally prefixed with 91).");
            return 2;
        }

        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<VMartDbContext>();
        var invites = scope.ServiceProvider.GetRequiredService<IPasswordSetupService>();
        var audit = scope.ServiceProvider.GetRequiredService<IAuditService>();

        if (await db.Users.AnyAsync(u => u.Role == UserRoles.Admin))
        {
            Console.Error.WriteLine("An Admin account already exists. Bootstrap refused; use the Admin portal to invite users.");
            return 1;
        }
        if (await db.Users.AnyAsync(u => u.UserCode == userCode))
        {
            Console.Error.WriteLine("That USERCODE is already in use.");
            return 1;
        }

        var admin = new AppUser
        {
            UserCode = userCode,
            // Random unusable hash: the Admin must set a password with the invite token.
            PasswordHash = PasswordPolicy.Hash(SecureTokens.NewUrlToken(32)),
            Role = UserRoles.Admin,
            DisplayName = "Administrator",
            Phone = digits,
            IsActive = true
        };
        db.Users.Add(admin);
        await db.SaveChangesAsync();

        var invite = await invites.CreateInviteAsync(admin.Id, createdByUserId: "SYSTEM");
        await audit.LogAsync("SYSTEM", "System", "ADMIN_BOOTSTRAP", "User", admin.Id,
            $"UserCode={admin.UserCode};InviteExpiresAtUtc={invite.ExpiresAtUtc:O}");

        Console.WriteLine($"Admin {admin.UserCode} created.");
        Console.WriteLine("One-time password setup token (shown once, store nowhere):");
        Console.WriteLine(invite.Token);
        Console.WriteLine($"Expires at {invite.ExpiresAtUtc:O} (UTC). Use it with POST /api/auth/password/setup.");
        return 0;
    }
}
