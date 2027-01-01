using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace VMart.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AuthMfaLockoutHardening : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "FailedLoginCount",
                table: "users",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "LockoutCount",
                table: "users",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<DateTime>(
                name: "LockoutEndUtc",
                table: "users",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "PasswordChangedAtUtc",
                table: "users",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "TokenVersion",
                table: "users",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<string>(
                name: "Purpose",
                table: "otp_codes",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "TicketId",
                table: "otp_codes",
                type: "text",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "mfa_tickets",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    UserId = table.Column<string>(type: "text", nullable: false),
                    TicketHash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    Purpose = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    AttemptCount = table.Column<int>(type: "integer", nullable: false),
                    ExpiresAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UsedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_mfa_tickets", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "password_setup_tokens",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    UserId = table.Column<string>(type: "text", nullable: false),
                    TokenHash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    CreatedByUserId = table.Column<string>(type: "text", nullable: true),
                    ExpiresAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UsedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_password_setup_tokens", x => x.Id);
                });

            // BA-20: normalise existing login IDs. If two users differ only by case/whitespace, the existing
            // unique index makes this UPDATE fail; resolve those duplicates by hand before re-running.
            migrationBuilder.Sql("UPDATE users SET \"UserCode\" = upper(btrim(\"UserCode\")) WHERE \"UserCode\" <> upper(btrim(\"UserCode\"));");
            // Old OTP rows are not bound to an MFA ticket and can never be used again.
            migrationBuilder.Sql("UPDATE otp_codes SET \"Used\" = true WHERE \"Used\" = false;");

            migrationBuilder.AddCheckConstraint(
                name: "CK_users_UserCode_normalized",
                table: "users",
                sql: "\"UserCode\" = upper(btrim(\"UserCode\"))");

            migrationBuilder.CreateIndex(
                name: "IX_otp_codes_TicketId",
                table: "otp_codes",
                column: "TicketId");

            migrationBuilder.CreateIndex(
                name: "IX_otp_codes_UserId_CreatedAtUtc",
                table: "otp_codes",
                columns: new[] { "UserId", "CreatedAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_mfa_tickets_TicketHash",
                table: "mfa_tickets",
                column: "TicketHash",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_mfa_tickets_UserId",
                table: "mfa_tickets",
                column: "UserId");

            migrationBuilder.CreateIndex(
                name: "IX_password_setup_tokens_TokenHash",
                table: "password_setup_tokens",
                column: "TokenHash",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_password_setup_tokens_UserId",
                table: "password_setup_tokens",
                column: "UserId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "mfa_tickets");

            migrationBuilder.DropTable(
                name: "password_setup_tokens");

            migrationBuilder.DropCheckConstraint(
                name: "CK_users_UserCode_normalized",
                table: "users");

            migrationBuilder.DropIndex(
                name: "IX_otp_codes_TicketId",
                table: "otp_codes");

            migrationBuilder.DropIndex(
                name: "IX_otp_codes_UserId_CreatedAtUtc",
                table: "otp_codes");

            migrationBuilder.DropColumn(
                name: "FailedLoginCount",
                table: "users");

            migrationBuilder.DropColumn(
                name: "LockoutCount",
                table: "users");

            migrationBuilder.DropColumn(
                name: "LockoutEndUtc",
                table: "users");

            migrationBuilder.DropColumn(
                name: "PasswordChangedAtUtc",
                table: "users");

            migrationBuilder.DropColumn(
                name: "TokenVersion",
                table: "users");

            migrationBuilder.DropColumn(
                name: "Purpose",
                table: "otp_codes");

            migrationBuilder.DropColumn(
                name: "TicketId",
                table: "otp_codes");
        }
    }
}
