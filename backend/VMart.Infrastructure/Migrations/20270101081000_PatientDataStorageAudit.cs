using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace VMart.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class PatientDataStorageAudit : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "ReportVersion",
                table: "test_samples",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<string>(
                name: "BankAccountLast4",
                table: "outlabs",
                type: "character varying(4)",
                maxLength: 4,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "BankAccountName",
                table: "outlabs",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "BankAccountNumber",
                table: "outlabs",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "BankIfsc",
                table: "outlabs",
                type: "character varying(11)",
                maxLength: 11,
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "ClientMasterSyncedAtUtc",
                table: "labs",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "AdminActive",
                table: "lab_tests",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<bool>(
                name: "AwaitingReview",
                table: "lab_tests",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "OutlabActive",
                table: "lab_tests",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "ReviewRequestedAtUtc",
                table: "lab_tests",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Changes",
                table: "audit_logs",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<string[]>(
                name: "ItemIds",
                table: "audit_logs",
                type: "text[]",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "UserAgent",
                table: "audit_logs",
                type: "character varying(512)",
                maxLength: 512,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "notifications",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    LabId = table.Column<string>(type: "text", nullable: false),
                    Kind = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    Title = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    Message = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: false),
                    EntityType = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    EntityId = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    ReadAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    ReadByUserId = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_notifications", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "outlab_documents",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    OutlabId = table.Column<string>(type: "text", nullable: false),
                    Type = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                    Title = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    ExpiresOnUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    StorageKey = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    FileName = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    ContentType = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    SizeBytes = table.Column<long>(type: "bigint", nullable: false),
                    UploadedByUserId = table.Column<string>(type: "text", nullable: false),
                    UploadedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_outlab_documents", x => x.Id);
                    table.ForeignKey(
                        name: "FK_outlab_documents_outlabs_OutlabId",
                        column: x => x.OutlabId,
                        principalTable: "outlabs",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "report_link_uses",
                columns: table => new
                {
                    TokenHash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    SampleId = table.Column<string>(type: "text", nullable: false),
                    UserId = table.Column<string>(type: "text", nullable: false),
                    ExpiresAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UsedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_report_link_uses", x => x.TokenHash);
                });

            migrationBuilder.CreateTable(
                name: "report_versions",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    SampleId = table.Column<string>(type: "text", nullable: false),
                    VersionNo = table.Column<int>(type: "integer", nullable: false),
                    StorageKey = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    FileName = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    ContentType = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    SizeBytes = table.Column<long>(type: "bigint", nullable: false),
                    Sha256 = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    UploadedByUserId = table.Column<string>(type: "text", nullable: false),
                    UploadedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_report_versions", x => x.Id);
                    table.ForeignKey(
                        name: "FK_report_versions_test_samples_SampleId",
                        column: x => x.SampleId,
                        principalTable: "test_samples",
                        principalColumn: "SampleId",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_test_samples_OutlabId_Status",
                table: "test_samples",
                columns: new[] { "OutlabId", "Status" });

            migrationBuilder.CreateIndex(
                name: "IX_test_orders_LabId_OrderedAtUtc",
                table: "test_orders",
                columns: new[] { "LabId", "OrderedAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_test_orders_OrderedAtUtc",
                table: "test_orders",
                column: "OrderedAtUtc");

            migrationBuilder.CreateIndex(
                name: "IX_material_orders_LabId_OrderedAtUtc",
                table: "material_orders",
                columns: new[] { "LabId", "OrderedAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_material_orders_OrderedAtUtc",
                table: "material_orders",
                column: "OrderedAtUtc");

            migrationBuilder.CreateIndex(
                name: "IX_audit_logs_Action",
                table: "audit_logs",
                column: "Action");

            migrationBuilder.CreateIndex(
                name: "IX_audit_logs_EntityType_EntityId",
                table: "audit_logs",
                columns: new[] { "EntityType", "EntityId" });

            migrationBuilder.CreateIndex(
                name: "IX_notifications_LabId_ReadAtUtc_CreatedAtUtc",
                table: "notifications",
                columns: new[] { "LabId", "ReadAtUtc", "CreatedAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_outlab_documents_OutlabId",
                table: "outlab_documents",
                column: "OutlabId");

            migrationBuilder.CreateIndex(
                name: "IX_report_link_uses_ExpiresAtUtc",
                table: "report_link_uses",
                column: "ExpiresAtUtc");

            migrationBuilder.CreateIndex(
                name: "IX_report_versions_SampleId_VersionNo",
                table: "report_versions",
                columns: new[] { "SampleId", "VersionNo" },
                unique: true);

            // BC-07: keep today's live state. Admin's switch mirrors the old IsActive flag; the outlab switch starts on.
            migrationBuilder.Sql("UPDATE lab_tests SET \"OutlabActive\" = true, \"AdminActive\" = \"IsActive\", \"AwaitingReview\" = false;");
            // BC-08: existing report files become version 1 (hash unknown for legacy files).
            migrationBuilder.Sql(@"INSERT INTO report_versions (""Id"", ""SampleId"", ""VersionNo"", ""StorageKey"", ""FileName"", ""ContentType"", ""SizeBytes"", ""Sha256"", ""UploadedByUserId"", ""UploadedAtUtc"")
SELECT replace(gen_random_uuid()::text, '-', ''), s.""SampleId"", 1, s.""ReportStorageKey"", COALESCE(s.""ReportFileName"", 'report'), COALESCE(s.""ReportContentType"", 'application/octet-stream'), 0, '', 'LEGACY', s.""UpdatedAtUtc""
FROM test_samples s WHERE s.""ReportStorageKey"" IS NOT NULL AND s.""ReportStorageKey"" <> '';");
            migrationBuilder.Sql("UPDATE test_samples SET \"ReportVersion\" = 1 WHERE \"ReportStorageKey\" IS NOT NULL AND \"ReportStorageKey\" <> '';");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "notifications");

            migrationBuilder.DropTable(
                name: "outlab_documents");

            migrationBuilder.DropTable(
                name: "report_link_uses");

            migrationBuilder.DropTable(
                name: "report_versions");

            migrationBuilder.DropIndex(
                name: "IX_test_samples_OutlabId_Status",
                table: "test_samples");

            migrationBuilder.DropIndex(
                name: "IX_test_orders_LabId_OrderedAtUtc",
                table: "test_orders");

            migrationBuilder.DropIndex(
                name: "IX_test_orders_OrderedAtUtc",
                table: "test_orders");

            migrationBuilder.DropIndex(
                name: "IX_material_orders_LabId_OrderedAtUtc",
                table: "material_orders");

            migrationBuilder.DropIndex(
                name: "IX_material_orders_OrderedAtUtc",
                table: "material_orders");

            migrationBuilder.DropIndex(
                name: "IX_audit_logs_Action",
                table: "audit_logs");

            migrationBuilder.DropIndex(
                name: "IX_audit_logs_EntityType_EntityId",
                table: "audit_logs");

            migrationBuilder.DropColumn(
                name: "ReportVersion",
                table: "test_samples");

            migrationBuilder.DropColumn(
                name: "BankAccountLast4",
                table: "outlabs");

            migrationBuilder.DropColumn(
                name: "BankAccountName",
                table: "outlabs");

            migrationBuilder.DropColumn(
                name: "BankAccountNumber",
                table: "outlabs");

            migrationBuilder.DropColumn(
                name: "BankIfsc",
                table: "outlabs");

            migrationBuilder.DropColumn(
                name: "ClientMasterSyncedAtUtc",
                table: "labs");

            migrationBuilder.DropColumn(
                name: "AdminActive",
                table: "lab_tests");

            migrationBuilder.DropColumn(
                name: "AwaitingReview",
                table: "lab_tests");

            migrationBuilder.DropColumn(
                name: "OutlabActive",
                table: "lab_tests");

            migrationBuilder.DropColumn(
                name: "ReviewRequestedAtUtc",
                table: "lab_tests");

            migrationBuilder.DropColumn(
                name: "Changes",
                table: "audit_logs");

            migrationBuilder.DropColumn(
                name: "ItemIds",
                table: "audit_logs");

            migrationBuilder.DropColumn(
                name: "UserAgent",
                table: "audit_logs");
        }
    }
}
