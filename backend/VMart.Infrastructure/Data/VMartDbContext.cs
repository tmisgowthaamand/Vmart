using Microsoft.EntityFrameworkCore;
using VMart.Core.Entities;

namespace VMart.Infrastructure.Data;

public class VMartDbContext : DbContext
{
    public VMartDbContext(DbContextOptions<VMartDbContext> options) : base(options) { }

    public override int SaveChanges(bool acceptAllChangesOnSuccess)
    {
        NormalizeUserCodes();
        return base.SaveChanges(acceptAllChangesOnSuccess);
    }

    public override Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        NormalizeUserCodes();
        return base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
    }

    /// <summary>BA-20: every write stores UserCode trimmed and upper-cased so lookups compare on one canonical value.</summary>
    private void NormalizeUserCodes()
    {
        foreach (var entry in ChangeTracker.Entries<AppUser>())
        {
            if (entry.State is EntityState.Added or EntityState.Modified)
            {
                var normalized = AppUser.NormalizeUserCode(entry.Entity.UserCode);
                if (!string.Equals(entry.Entity.UserCode, normalized, StringComparison.Ordinal))
                    entry.Entity.UserCode = normalized;
            }
        }
    }

    public DbSet<AppUser> Users => Set<AppUser>();
    public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();
    public DbSet<OtpCode> OtpCodes => Set<OtpCode>();
    public DbSet<MfaTicket> MfaTickets => Set<MfaTicket>();
    public DbSet<PasswordSetupToken> PasswordSetupTokens => Set<PasswordSetupToken>();
    public DbSet<Category> Categories => Set<Category>();
    public DbSet<Material> Materials => Set<Material>();
    public DbSet<MaterialPhoto> MaterialPhotos => Set<MaterialPhoto>();
    public DbSet<Lab> Labs => Set<Lab>();
    public DbSet<Outlab> Outlabs => Set<Outlab>();
    public DbSet<LabTest> LabTests => Set<LabTest>();
    public DbSet<MaterialOrder> MaterialOrders => Set<MaterialOrder>();
    public DbSet<MaterialOrderItem> MaterialOrderItems => Set<MaterialOrderItem>();
    public DbSet<TestOrder> TestOrders => Set<TestOrder>();
    public DbSet<TestSample> TestSamples => Set<TestSample>();
    public DbSet<Invoice> Invoices => Set<Invoice>();
    public DbSet<Payment> Payments => Set<Payment>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
    public DbSet<AppSetting> AppSettings => Set<AppSetting>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        base.OnModelCreating(b);

        b.Entity<AppUser>(e =>
        {
            // UserCode is always stored normalised (trim + upper, see SaveChanges), so this unique
            // index is on the normalised value. The check constraint enforces it for raw SQL writes too.
            e.ToTable("users", t => t.HasCheckConstraint("CK_users_UserCode_normalized", "\"UserCode\" = upper(btrim(\"UserCode\"))"));
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.UserCode).IsUnique();
            e.Property(x => x.UserCode).HasMaxLength(100);
            e.Property(x => x.Role).HasMaxLength(20);
        });

        b.Entity<RefreshToken>(e =>
        {
            e.ToTable("refresh_tokens");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.TokenHash);
            e.HasIndex(x => x.UserId);
        });

        b.Entity<OtpCode>(e =>
        {
            e.ToTable("otp_codes");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.UserId);
            e.HasIndex(x => new { x.UserId, x.CreatedAtUtc });
            e.HasIndex(x => x.TicketId);
            e.Property(x => x.Purpose).HasMaxLength(16);
        });

        b.Entity<MfaTicket>(e =>
        {
            e.ToTable("mfa_tickets");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.TicketHash).IsUnique();
            e.HasIndex(x => x.UserId);
            e.Property(x => x.TicketHash).HasMaxLength(64);
            e.Property(x => x.Purpose).HasMaxLength(16);
        });

        b.Entity<PasswordSetupToken>(e =>
        {
            e.ToTable("password_setup_tokens");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.TokenHash).IsUnique();
            e.HasIndex(x => x.UserId);
            e.Property(x => x.TokenHash).HasMaxLength(64);
        });

        b.Entity<Category>(e =>
        {
            e.ToTable("categories");
            e.HasKey(x => x.Id);
        });

        b.Entity<Material>(e =>
        {
            e.ToTable("materials");
            e.HasKey(x => x.Id);
            e.Property(x => x.GstRate).HasPrecision(5, 2);
            e.Property(x => x.PriceExclGst).HasPrecision(18, 2);
            e.HasIndex(x => x.CategoryId);
            e.HasMany(x => x.Photos).WithOne().HasForeignKey(p => p.MaterialId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<MaterialPhoto>(e =>
        {
            e.ToTable("material_photos");
            e.HasKey(x => x.Id);
        });

        b.Entity<Lab>(e =>
        {
            e.ToTable("labs");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.ClientCode).IsUnique();
            e.Property(x => x.CreditLimit).HasPrecision(18, 2);
        });

        b.Entity<Outlab>(e =>
        {
            e.ToTable("outlabs");
            e.HasKey(x => x.Id);
        });

        b.Entity<LabTest>(e =>
        {
            e.ToTable("lab_tests");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.OutlabId);
            e.Property(x => x.GstRate).HasPrecision(5, 2);
            e.Property(x => x.OutlabRate).HasPrecision(18, 2);
            e.Property(x => x.LabPrice).HasPrecision(18, 2);
        });

        b.Entity<MaterialOrder>(e =>
        {
            e.ToTable("material_orders");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.LabId);
            e.Property(x => x.Subtotal).HasPrecision(18, 2);
            e.Property(x => x.Cgst).HasPrecision(18, 2);
            e.Property(x => x.Sgst).HasPrecision(18, 2);
            e.Property(x => x.Igst).HasPrecision(18, 2);
            e.Property(x => x.Total).HasPrecision(18, 2);
            e.HasMany(x => x.Items).WithOne().HasForeignKey(i => i.OrderId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<MaterialOrderItem>(e =>
        {
            e.ToTable("material_order_items");
            e.HasKey(x => x.Id);
            e.Property(x => x.UnitPrice).HasPrecision(18, 2);
            e.Property(x => x.GstRate).HasPrecision(5, 2);
            e.Property(x => x.TaxAmount).HasPrecision(18, 2);
            e.Property(x => x.LineTotal).HasPrecision(18, 2);
        });

        b.Entity<TestOrder>(e =>
        {
            e.ToTable("test_orders");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.LabId);
            e.Property(x => x.Subtotal).HasPrecision(18, 2);
            e.Property(x => x.Cgst).HasPrecision(18, 2);
            e.Property(x => x.Sgst).HasPrecision(18, 2);
            e.Property(x => x.Igst).HasPrecision(18, 2);
            e.Property(x => x.Total).HasPrecision(18, 2);
            e.HasMany(x => x.Samples).WithOne().HasForeignKey(s => s.OrderId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<TestSample>(e =>
        {
            e.ToTable("test_samples");
            e.HasKey(x => x.SampleId);
            e.HasIndex(x => x.OutlabId);
            e.HasIndex(x => x.OrderId);
            e.Property(x => x.GstRate).HasPrecision(5, 2);
            e.Property(x => x.LabPrice).HasPrecision(18, 2);
            e.Property(x => x.OutlabRate).HasPrecision(18, 2);
        });

        b.Entity<Invoice>(e =>
        {
            e.ToTable("invoices");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.LabId);
            e.HasIndex(x => x.OrderId).IsUnique();
            e.Property(x => x.Subtotal).HasPrecision(18, 2);
            e.Property(x => x.Cgst).HasPrecision(18, 2);
            e.Property(x => x.Sgst).HasPrecision(18, 2);
            e.Property(x => x.Igst).HasPrecision(18, 2);
            e.Property(x => x.Total).HasPrecision(18, 2);
        });

        b.Entity<Payment>(e =>
        {
            e.ToTable("payments");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.GatewayOrderId).IsUnique();
            e.Property(x => x.Amount).HasPrecision(18, 2);
        });

        b.Entity<AuditLog>(e =>
        {
            e.ToTable("audit_logs");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.CreatedAtUtc);
            e.HasIndex(x => x.UserId);
        });

        b.Entity<AppSetting>(e =>
        {
            e.ToTable("app_settings");
            e.HasKey(x => x.Key);
        });
    }
}
