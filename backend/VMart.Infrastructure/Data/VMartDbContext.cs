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
    public DbSet<PaymentOrder> PaymentOrders => Set<PaymentOrder>();
    public DbSet<InvoiceLine> InvoiceLines => Set<InvoiceLine>();
    public DbSet<CreditNote> CreditNotes => Set<CreditNote>();
    public DbSet<CreditNoteLine> CreditNoteLines => Set<CreditNoteLine>();
    public DbSet<NumberSeries> NumberSeries => Set<NumberSeries>();
    public DbSet<OutlabSettlement> OutlabSettlements => Set<OutlabSettlement>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
    public DbSet<ReportVersion> ReportVersions => Set<ReportVersion>();
    public DbSet<Notification> Notifications => Set<Notification>();
    public DbSet<OutlabDocument> OutlabDocuments => Set<OutlabDocument>();
    public DbSet<ReportLinkUse> ReportLinkUses => Set<ReportLinkUse>();
    public DbSet<AppSetting> AppSettings => Set<AppSetting>();

    /// <summary>Postgres sequences for order IDs and login codes (BC-03, BC-16). Gaps are fine for these.</summary>
    public const string MaterialOrderSeq = "material_order_number_seq";
    public const string TestOrderSeq = "test_order_number_seq";
    public const string LabCodeSeq = "lab_code_seq";
    public const string OutlabCodeSeq = "outlab_code_seq";

    /// <summary>EF value converters for PII columns (BA-12). See <see cref="VMart.Infrastructure.Services.PiiProtector"/>.</summary>
    private static readonly Microsoft.EntityFrameworkCore.Storage.ValueConversion.ValueConverter<string, string> PiiConverter =
        new(v => VMart.Infrastructure.Services.PiiProtector.Protect(v), v => VMart.Infrastructure.Services.PiiProtector.Unprotect(v));
    private static readonly Microsoft.EntityFrameworkCore.Storage.ValueConversion.ValueConverter<string?, string?> PiiNullableConverter =
        new(v => v == null ? null : VMart.Infrastructure.Services.PiiProtector.Protect(v), v => v == null ? null : VMart.Infrastructure.Services.PiiProtector.Unprotect(v));

    protected override void OnModelCreating(ModelBuilder b)
    {
        base.OnModelCreating(b);

        b.HasSequence<long>(MaterialOrderSeq).StartsAt(1).IncrementsBy(1);
        b.HasSequence<long>(TestOrderSeq).StartsAt(1).IncrementsBy(1);
        b.HasSequence<long>(LabCodeSeq).StartsAt(1).IncrementsBy(1);
        b.HasSequence<long>(OutlabCodeSeq).StartsAt(1).IncrementsBy(1);

        b.Entity<AppUser>(e =>
        {
            // UserCode is always stored normalised (trim + upper, see SaveChanges), so this unique
            // index is on the normalised value. The check constraint enforces it for raw SQL writes too.
            e.ToTable("users", t => t.HasCheckConstraint("CK_users_UserCode_normalized", "\"UserCode\" = upper(btrim(\"UserCode\"))"));
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.UserCode).IsUnique();
            e.Property(x => x.UserCode).HasMaxLength(100);
            e.Property(x => x.Role).HasMaxLength(20);
            // BC-17: referential integrity (created NOT VALID in the migration so legacy orphans do not block it).
            e.HasOne<Lab>().WithMany().HasForeignKey(x => x.LabId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Outlab>().WithMany().HasForeignKey(x => x.OutlabId).OnDelete(DeleteBehavior.Restrict);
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
            // BC-15: optimistic concurrency on Postgres xmin (system column, no schema change).
            e.Property(x => x.Version).IsRowVersion();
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
            e.Property(x => x.CreditBalance).HasPrecision(18, 2);
            e.Property(x => x.StateCode).HasMaxLength(2);
            e.Property(x => x.Version).IsRowVersion();
        });

        b.Entity<Outlab>(e =>
        {
            e.ToTable("outlabs");
            e.HasKey(x => x.Id);
            e.Property(x => x.BankAccountName).HasMaxLength(200);
            e.Property(x => x.BankAccountLast4).HasMaxLength(4);
            e.Property(x => x.BankIfsc).HasMaxLength(11);
            // Full account number encrypted at rest (AES-256-GCM, Security:PiiEncryptionKey).
            e.Property(x => x.BankAccountNumber).HasConversion(PiiNullableConverter);
        });

        b.Entity<LabTest>(e =>
        {
            e.ToTable("lab_tests");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.OutlabId);
            e.Property(x => x.GstRate).HasPrecision(5, 2);
            e.Property(x => x.OutlabRate).HasPrecision(18, 2);
            e.Property(x => x.LabPrice).HasPrecision(18, 2);
            e.HasOne<Outlab>().WithMany().HasForeignKey(x => x.OutlabId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<MaterialOrder>(e =>
        {
            e.ToTable("material_orders");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.LabId);
            e.HasIndex(x => new { x.LabId, x.OrderedAtUtc });
            e.HasIndex(x => x.OrderedAtUtc);
            e.Property(x => x.Version).IsRowVersion();
            e.HasIndex(x => new { x.PaymentMode, x.Paid, x.CancelledAtUtc });
            e.Property(x => x.PaymentMode).HasMaxLength(10);
            e.Property(x => x.CancelReason).HasMaxLength(40);
            e.Property(x => x.CancelNote).HasMaxLength(300);
            e.Property(x => x.Subtotal).HasPrecision(18, 2);
            e.Property(x => x.Cgst).HasPrecision(18, 2);
            e.Property(x => x.Sgst).HasPrecision(18, 2);
            e.Property(x => x.Igst).HasPrecision(18, 2);
            e.Property(x => x.Total).HasPrecision(18, 2);
            e.HasMany(x => x.Items).WithOne().HasForeignKey(i => i.OrderId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<Lab>().WithMany().HasForeignKey(x => x.LabId).OnDelete(DeleteBehavior.Restrict);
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
            e.HasIndex(x => new { x.LabId, x.OrderedAtUtc });
            e.HasIndex(x => x.OrderedAtUtc);
            e.Property(x => x.Version).IsRowVersion();
            // BA-12: patient mobile, name, referring doctor and sample reference encrypted at rest (AES-256-GCM, random
            // nonce, so no SQL search/sort on them); plain legacy values are still read (encrypt-pii re-writes them).
            e.Property(x => x.PatientPhone).HasConversion(PiiConverter);
            e.Property(x => x.PatientName).HasConversion(PiiConverter);
            e.Property(x => x.ReferringDoctor).HasConversion(PiiConverter);
            e.Property(x => x.SampleReference).HasConversion(PiiConverter);
            e.HasIndex(x => new { x.PaymentMode, x.Paid, x.CancelledAtUtc });
            e.Property(x => x.PaymentMode).HasMaxLength(10);
            e.Property(x => x.CancelReason).HasMaxLength(40);
            e.Property(x => x.Subtotal).HasPrecision(18, 2);
            e.Property(x => x.Cgst).HasPrecision(18, 2);
            e.Property(x => x.Sgst).HasPrecision(18, 2);
            e.Property(x => x.Igst).HasPrecision(18, 2);
            e.Property(x => x.Total).HasPrecision(18, 2);
            // BC-17: orders are never deleted (soft cancel), so deleting an order must not silently delete its samples.
            e.HasMany(x => x.Samples).WithOne().HasForeignKey(s => s.OrderId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Lab>().WithMany().HasForeignKey(x => x.LabId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<TestSample>(e =>
        {
            e.ToTable("test_samples");
            e.HasKey(x => x.SampleId);
            e.HasIndex(x => x.OutlabId);
            e.HasIndex(x => x.OrderId);
            e.HasIndex(x => new { x.OutlabId, x.Status });
            e.Property(x => x.Version).IsRowVersion();
            e.Property(x => x.GstRate).HasPrecision(5, 2);
            e.Property(x => x.LabPrice).HasPrecision(18, 2);
            e.Property(x => x.OutlabRate).HasPrecision(18, 2);
            e.HasOne<Outlab>().WithMany().HasForeignKey(x => x.OutlabId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<LabTest>().WithMany().HasForeignKey(x => x.TestId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<Invoice>(e =>
        {
            e.ToTable("invoices");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.LabId);
            e.HasIndex(x => x.OrderId).IsUnique();
            e.HasIndex(x => x.InvoiceNumber).IsUnique();
            e.Property(x => x.InvoiceNumber).HasMaxLength(40);
            e.Property(x => x.FinancialYear).HasMaxLength(5);
            e.Property(x => x.Status).HasMaxLength(16);
            e.Property(x => x.SellerStateCode).HasMaxLength(2);
            e.Property(x => x.BuyerStateCode).HasMaxLength(2);
            e.Property(x => x.SellerGstin).HasMaxLength(15);
            e.Property(x => x.BuyerGstin).HasMaxLength(15);
            e.Property(x => x.Subtotal).HasPrecision(18, 2);
            e.Property(x => x.Cgst).HasPrecision(18, 2);
            e.Property(x => x.Sgst).HasPrecision(18, 2);
            e.Property(x => x.Igst).HasPrecision(18, 2);
            e.Property(x => x.Total).HasPrecision(18, 2);
            e.HasMany(x => x.Lines).WithOne().HasForeignKey(l => l.InvoiceId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Lab>().WithMany().HasForeignKey(x => x.LabId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<InvoiceLine>(e =>
        {
            e.ToTable("invoice_lines");
            e.HasKey(x => x.Id);
            e.HasIndex(x => new { x.InvoiceId, x.LineNo });
            e.HasIndex(x => x.SourceRef);
            e.Property(x => x.Quantity).HasPrecision(18, 3);
            e.Property(x => x.UnitPrice).HasPrecision(18, 2);
            e.Property(x => x.TaxableValue).HasPrecision(18, 2);
            e.Property(x => x.GstRate).HasPrecision(5, 2);
            e.Property(x => x.Cgst).HasPrecision(18, 2);
            e.Property(x => x.Sgst).HasPrecision(18, 2);
            e.Property(x => x.Igst).HasPrecision(18, 2);
            e.Property(x => x.TaxAmount).HasPrecision(18, 2);
            e.Property(x => x.LineTotal).HasPrecision(18, 2);
        });

        b.Entity<CreditNote>(e =>
        {
            e.ToTable("credit_notes");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.CreditNoteNumber).IsUnique();
            e.HasIndex(x => x.InvoiceId);
            e.HasIndex(x => x.OrderId);
            e.HasIndex(x => x.LabId);
            e.Property(x => x.CreditNoteNumber).HasMaxLength(40);
            e.Property(x => x.FinancialYear).HasMaxLength(5);
            e.Property(x => x.AppliedAs).HasMaxLength(16);
            e.Property(x => x.Reason).HasMaxLength(300);
            e.Property(x => x.SellerStateCode).HasMaxLength(2);
            e.Property(x => x.BuyerStateCode).HasMaxLength(2);
            e.Property(x => x.SellerGstin).HasMaxLength(15);
            e.Property(x => x.BuyerGstin).HasMaxLength(15);
            e.Property(x => x.Subtotal).HasPrecision(18, 2);
            e.Property(x => x.Cgst).HasPrecision(18, 2);
            e.Property(x => x.Sgst).HasPrecision(18, 2);
            e.Property(x => x.Igst).HasPrecision(18, 2);
            e.Property(x => x.Total).HasPrecision(18, 2);
            e.HasOne<Invoice>().WithMany().HasForeignKey(x => x.InvoiceId).OnDelete(DeleteBehavior.Restrict);
            e.HasMany(x => x.Lines).WithOne().HasForeignKey(l => l.CreditNoteId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<CreditNoteLine>(e =>
        {
            e.ToTable("credit_note_lines");
            e.HasKey(x => x.Id);
            e.HasIndex(x => new { x.CreditNoteId, x.LineNo });
            e.HasIndex(x => x.SourceRef);
            e.Property(x => x.Quantity).HasPrecision(18, 3);
            e.Property(x => x.UnitPrice).HasPrecision(18, 2);
            e.Property(x => x.TaxableValue).HasPrecision(18, 2);
            e.Property(x => x.GstRate).HasPrecision(5, 2);
            e.Property(x => x.Cgst).HasPrecision(18, 2);
            e.Property(x => x.Sgst).HasPrecision(18, 2);
            e.Property(x => x.Igst).HasPrecision(18, 2);
            e.Property(x => x.TaxAmount).HasPrecision(18, 2);
            e.Property(x => x.LineTotal).HasPrecision(18, 2);
        });

        b.Entity<NumberSeries>(e =>
        {
            e.ToTable("number_series");
            e.HasKey(x => new { x.Series, x.FinancialYear });
            e.Property(x => x.Series).HasMaxLength(16);
            e.Property(x => x.FinancialYear).HasMaxLength(5);
        });

        b.Entity<Payment>(e =>
        {
            e.ToTable("payments");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.GatewayOrderId).IsUnique();
            // BC-06: webhook idempotency; Postgres allows many NULLs in a unique index.
            e.HasIndex(x => x.GatewayPaymentId).IsUnique();
            e.HasIndex(x => new { x.Status, x.CreatedAtUtc });
            e.HasIndex(x => x.LabId);
            e.Property(x => x.Amount).HasPrecision(18, 2);
            e.Property(x => x.Provider).HasMaxLength(20);
            e.Property(x => x.Status).HasMaxLength(24);
            e.Property(x => x.Reference).HasMaxLength(100);
            e.HasMany(x => x.Orders).WithOne().HasForeignKey(o => o.PaymentId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Lab>().WithMany().HasForeignKey(x => x.LabId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<PaymentOrder>(e =>
        {
            e.ToTable("payment_orders");
            e.HasKey(x => new { x.PaymentId, x.OrderId });
            e.HasIndex(x => x.OrderId);
            e.Property(x => x.OrderKind).HasMaxLength(1);
            e.Property(x => x.Amount).HasPrecision(18, 2);
        });

        b.Entity<OutlabSettlement>(e =>
        {
            e.ToTable("outlab_settlements");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.OutlabId);
            e.Property(x => x.Amount).HasPrecision(18, 2);
            e.Property(x => x.Reference).HasMaxLength(100);
        });

        b.Entity<AuditLog>(e =>
        {
            e.ToTable("audit_logs");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.CreatedAtUtc);
            e.HasIndex(x => x.UserId);
            e.HasIndex(x => new { x.EntityType, x.EntityId });
            e.HasIndex(x => x.Action);
            e.Property(x => x.UserAgent).HasMaxLength(512);
            e.Property(x => x.ItemIds).HasColumnType("text[]");
            e.Property(x => x.Changes).HasColumnType("jsonb");
        });

        b.Entity<ReportVersion>(e =>
        {
            e.ToTable("report_versions");
            e.HasKey(x => x.Id);
            e.HasIndex(x => new { x.SampleId, x.VersionNo }).IsUnique();
            e.Property(x => x.StorageKey).HasMaxLength(200);
            e.Property(x => x.FileName).HasMaxLength(255);
            e.Property(x => x.ContentType).HasMaxLength(100);
            e.Property(x => x.Sha256).HasMaxLength(64);
            e.HasOne<TestSample>().WithMany().HasForeignKey(x => x.SampleId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<Notification>(e =>
        {
            e.ToTable("notifications");
            e.HasKey(x => x.Id);
            e.HasIndex(x => new { x.LabId, x.ReadAtUtc, x.CreatedAtUtc });
            e.Property(x => x.Kind).HasMaxLength(40);
            e.Property(x => x.Title).HasMaxLength(200);
            e.Property(x => x.Message).HasMaxLength(1000);
            e.Property(x => x.EntityType).HasMaxLength(40);
            e.Property(x => x.EntityId).HasMaxLength(100);
        });

        b.Entity<OutlabDocument>(e =>
        {
            e.ToTable("outlab_documents");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.OutlabId);
            e.Property(x => x.Type).HasMaxLength(30);
            e.Property(x => x.Title).HasMaxLength(200);
            e.Property(x => x.StorageKey).HasMaxLength(200);
            e.Property(x => x.FileName).HasMaxLength(255);
            e.Property(x => x.ContentType).HasMaxLength(100);
            e.HasOne<Outlab>().WithMany().HasForeignKey(x => x.OutlabId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<ReportLinkUse>(e =>
        {
            e.ToTable("report_link_uses");
            e.HasKey(x => x.TokenHash);
            e.Property(x => x.TokenHash).HasMaxLength(64);
            e.HasIndex(x => x.ExpiresAtUtc);
        });

        b.Entity<AppSetting>(e =>
        {
            e.ToTable("app_settings");
            e.HasKey(x => x.Key);
        });
    }
}
