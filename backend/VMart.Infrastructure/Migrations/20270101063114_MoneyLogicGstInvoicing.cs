using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace VMart.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class MoneyLogicGstInvoicing : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateSequence(
                name: "lab_code_seq");

            migrationBuilder.CreateSequence(
                name: "material_order_number_seq");

            migrationBuilder.CreateSequence(
                name: "outlab_code_seq");

            migrationBuilder.CreateSequence(
                name: "test_order_number_seq");

            migrationBuilder.AddColumn<string>(
                name: "CancelReason",
                table: "test_orders",
                type: "character varying(40)",
                maxLength: 40,
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "CancelledAtUtc",
                table: "test_orders",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "PaymentExpiresAtUtc",
                table: "test_orders",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "PaymentMode",
                table: "test_orders",
                type: "character varying(10)",
                maxLength: 10,
                nullable: false,
                defaultValue: "credit");

            migrationBuilder.AlterColumn<string>(
                name: "Status",
                table: "payments",
                type: "character varying(24)",
                maxLength: 24,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "text");

            migrationBuilder.AddColumn<DateTime>(
                name: "PaidOnUtc",
                table: "payments",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Provider",
                table: "payments",
                type: "character varying(20)",
                maxLength: 20,
                nullable: false,
                defaultValue: "Legacy");

            migrationBuilder.AddColumn<string>(
                name: "RecordedByUserId",
                table: "payments",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Reference",
                table: "payments",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "StatusReason",
                table: "payments",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "UpdatedAtUtc",
                table: "payments",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "CancelReason",
                table: "material_orders",
                type: "character varying(40)",
                maxLength: 40,
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "CancelledAtUtc",
                table: "material_orders",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "PaymentExpiresAtUtc",
                table: "material_orders",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "PaymentMode",
                table: "material_orders",
                type: "character varying(10)",
                maxLength: 10,
                nullable: false,
                defaultValue: "credit");

            migrationBuilder.AddColumn<decimal>(
                name: "CreditBalance",
                table: "labs",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.AddColumn<string>(
                name: "StateCode",
                table: "labs",
                type: "character varying(2)",
                maxLength: 2,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "BuyerAddress",
                table: "invoices",
                type: "text",
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "BuyerGstin",
                table: "invoices",
                type: "character varying(15)",
                maxLength: 15,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "BuyerName",
                table: "invoices",
                type: "text",
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "BuyerStateCode",
                table: "invoices",
                type: "character varying(2)",
                maxLength: 2,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<DateTime>(
                name: "CancelledAtUtc",
                table: "invoices",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "FinancialYear",
                table: "invoices",
                type: "character varying(5)",
                maxLength: 5,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "InvoiceNumber",
                table: "invoices",
                type: "character varying(40)",
                maxLength: 40,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<bool>(
                name: "IsIntraState",
                table: "invoices",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "SellerAddress",
                table: "invoices",
                type: "text",
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "SellerGstin",
                table: "invoices",
                type: "character varying(15)",
                maxLength: 15,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "SellerName",
                table: "invoices",
                type: "text",
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "SellerStateCode",
                table: "invoices",
                type: "character varying(2)",
                maxLength: 2,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "Status",
                table: "invoices",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "Issued");

            migrationBuilder.CreateTable(
                name: "credit_notes",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    CreditNoteNumber = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    FinancialYear = table.Column<string>(type: "character varying(5)", maxLength: 5, nullable: false),
                    InvoiceId = table.Column<string>(type: "text", nullable: false),
                    InvoiceNumber = table.Column<string>(type: "text", nullable: false),
                    OrderKind = table.Column<string>(type: "text", nullable: false),
                    OrderId = table.Column<string>(type: "text", nullable: false),
                    LabId = table.Column<string>(type: "text", nullable: false),
                    Reason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                    AppliedAs = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    SellerName = table.Column<string>(type: "text", nullable: false),
                    SellerAddress = table.Column<string>(type: "text", nullable: false),
                    SellerGstin = table.Column<string>(type: "character varying(15)", maxLength: 15, nullable: false),
                    SellerState = table.Column<string>(type: "text", nullable: false),
                    SellerStateCode = table.Column<string>(type: "character varying(2)", maxLength: 2, nullable: false),
                    BuyerName = table.Column<string>(type: "text", nullable: false),
                    BuyerAddress = table.Column<string>(type: "text", nullable: false),
                    BuyerGstin = table.Column<string>(type: "character varying(15)", maxLength: 15, nullable: false),
                    BuyerState = table.Column<string>(type: "text", nullable: false),
                    BuyerStateCode = table.Column<string>(type: "character varying(2)", maxLength: 2, nullable: false),
                    IsIntraState = table.Column<bool>(type: "boolean", nullable: false),
                    Subtotal = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    Cgst = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    Sgst = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    Igst = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    Total = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    CreatedByUserId = table.Column<string>(type: "text", nullable: true),
                    CreatedByRole = table.Column<string>(type: "text", nullable: true),
                    IssuedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_credit_notes", x => x.Id);
                    table.ForeignKey(
                        name: "FK_credit_notes_invoices_InvoiceId",
                        column: x => x.InvoiceId,
                        principalTable: "invoices",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "invoice_lines",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    InvoiceId = table.Column<string>(type: "text", nullable: false),
                    LineNo = table.Column<int>(type: "integer", nullable: false),
                    SourceRef = table.Column<string>(type: "text", nullable: false),
                    Description = table.Column<string>(type: "text", nullable: false),
                    HsnSac = table.Column<string>(type: "text", nullable: false),
                    Quantity = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: false),
                    UnitPrice = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    TaxableValue = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    GstRate = table.Column<decimal>(type: "numeric(5,2)", precision: 5, scale: 2, nullable: false),
                    Cgst = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    Sgst = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    Igst = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    TaxAmount = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    LineTotal = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_invoice_lines", x => x.Id);
                    table.ForeignKey(
                        name: "FK_invoice_lines_invoices_InvoiceId",
                        column: x => x.InvoiceId,
                        principalTable: "invoices",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "number_series",
                columns: table => new
                {
                    Series = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    FinancialYear = table.Column<string>(type: "character varying(5)", maxLength: 5, nullable: false),
                    LastValue = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_number_series", x => new { x.Series, x.FinancialYear });
                });

            migrationBuilder.CreateTable(
                name: "outlab_settlements",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    OutlabId = table.Column<string>(type: "text", nullable: false),
                    Amount = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    Reference = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    PaidOnUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    RecordedByUserId = table.Column<string>(type: "text", nullable: false),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_outlab_settlements", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "payment_orders",
                columns: table => new
                {
                    PaymentId = table.Column<string>(type: "text", nullable: false),
                    OrderId = table.Column<string>(type: "text", nullable: false),
                    OrderKind = table.Column<string>(type: "character varying(1)", maxLength: 1, nullable: false),
                    Amount = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_payment_orders", x => new { x.PaymentId, x.OrderId });
                    table.ForeignKey(
                        name: "FK_payment_orders_payments_PaymentId",
                        column: x => x.PaymentId,
                        principalTable: "payments",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "credit_note_lines",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    CreditNoteId = table.Column<string>(type: "text", nullable: false),
                    LineNo = table.Column<int>(type: "integer", nullable: false),
                    SourceRef = table.Column<string>(type: "text", nullable: false),
                    Description = table.Column<string>(type: "text", nullable: false),
                    HsnSac = table.Column<string>(type: "text", nullable: false),
                    Quantity = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: false),
                    UnitPrice = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    TaxableValue = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    GstRate = table.Column<decimal>(type: "numeric(5,2)", precision: 5, scale: 2, nullable: false),
                    Cgst = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    Sgst = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    Igst = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    TaxAmount = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    LineTotal = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_credit_note_lines", x => x.Id);
                    table.ForeignKey(
                        name: "FK_credit_note_lines_credit_notes_CreditNoteId",
                        column: x => x.CreditNoteId,
                        principalTable: "credit_notes",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            Backfill(migrationBuilder);

            migrationBuilder.CreateIndex(
                name: "IX_test_orders_PaymentMode_Paid_CancelledAtUtc",
                table: "test_orders",
                columns: new[] { "PaymentMode", "Paid", "CancelledAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_payments_GatewayPaymentId",
                table: "payments",
                column: "GatewayPaymentId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_payments_LabId",
                table: "payments",
                column: "LabId");

            migrationBuilder.CreateIndex(
                name: "IX_payments_Status_CreatedAtUtc",
                table: "payments",
                columns: new[] { "Status", "CreatedAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_material_orders_PaymentMode_Paid_CancelledAtUtc",
                table: "material_orders",
                columns: new[] { "PaymentMode", "Paid", "CancelledAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_invoices_InvoiceNumber",
                table: "invoices",
                column: "InvoiceNumber",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_credit_note_lines_CreditNoteId_LineNo",
                table: "credit_note_lines",
                columns: new[] { "CreditNoteId", "LineNo" });

            migrationBuilder.CreateIndex(
                name: "IX_credit_note_lines_SourceRef",
                table: "credit_note_lines",
                column: "SourceRef");

            migrationBuilder.CreateIndex(
                name: "IX_credit_notes_CreditNoteNumber",
                table: "credit_notes",
                column: "CreditNoteNumber",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_credit_notes_InvoiceId",
                table: "credit_notes",
                column: "InvoiceId");

            migrationBuilder.CreateIndex(
                name: "IX_credit_notes_LabId",
                table: "credit_notes",
                column: "LabId");

            migrationBuilder.CreateIndex(
                name: "IX_credit_notes_OrderId",
                table: "credit_notes",
                column: "OrderId");

            migrationBuilder.CreateIndex(
                name: "IX_invoice_lines_InvoiceId_LineNo",
                table: "invoice_lines",
                columns: new[] { "InvoiceId", "LineNo" });

            migrationBuilder.CreateIndex(
                name: "IX_invoice_lines_SourceRef",
                table: "invoice_lines",
                column: "SourceRef");

            migrationBuilder.CreateIndex(
                name: "IX_outlab_settlements_OutlabId",
                table: "outlab_settlements",
                column: "OutlabId");

            migrationBuilder.CreateIndex(
                name: "IX_payment_orders_OrderId",
                table: "payment_orders",
                column: "OrderId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "credit_note_lines");

            migrationBuilder.DropTable(
                name: "invoice_lines");

            migrationBuilder.DropTable(
                name: "number_series");

            migrationBuilder.DropTable(
                name: "outlab_settlements");

            migrationBuilder.DropTable(
                name: "payment_orders");

            migrationBuilder.DropTable(
                name: "credit_notes");

            migrationBuilder.DropIndex(
                name: "IX_test_orders_PaymentMode_Paid_CancelledAtUtc",
                table: "test_orders");

            migrationBuilder.DropIndex(
                name: "IX_payments_GatewayPaymentId",
                table: "payments");

            migrationBuilder.DropIndex(
                name: "IX_payments_LabId",
                table: "payments");

            migrationBuilder.DropIndex(
                name: "IX_payments_Status_CreatedAtUtc",
                table: "payments");

            migrationBuilder.DropIndex(
                name: "IX_material_orders_PaymentMode_Paid_CancelledAtUtc",
                table: "material_orders");

            migrationBuilder.DropIndex(
                name: "IX_invoices_InvoiceNumber",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "CancelReason",
                table: "test_orders");

            migrationBuilder.DropColumn(
                name: "CancelledAtUtc",
                table: "test_orders");

            migrationBuilder.DropColumn(
                name: "PaymentExpiresAtUtc",
                table: "test_orders");

            migrationBuilder.DropColumn(
                name: "PaymentMode",
                table: "test_orders");

            migrationBuilder.DropColumn(
                name: "PaidOnUtc",
                table: "payments");

            migrationBuilder.DropColumn(
                name: "Provider",
                table: "payments");

            migrationBuilder.DropColumn(
                name: "RecordedByUserId",
                table: "payments");

            migrationBuilder.DropColumn(
                name: "Reference",
                table: "payments");

            migrationBuilder.DropColumn(
                name: "StatusReason",
                table: "payments");

            migrationBuilder.DropColumn(
                name: "UpdatedAtUtc",
                table: "payments");

            migrationBuilder.DropColumn(
                name: "CancelReason",
                table: "material_orders");

            migrationBuilder.DropColumn(
                name: "CancelledAtUtc",
                table: "material_orders");

            migrationBuilder.DropColumn(
                name: "PaymentExpiresAtUtc",
                table: "material_orders");

            migrationBuilder.DropColumn(
                name: "PaymentMode",
                table: "material_orders");

            migrationBuilder.DropColumn(
                name: "CreditBalance",
                table: "labs");

            migrationBuilder.DropColumn(
                name: "StateCode",
                table: "labs");

            migrationBuilder.DropColumn(
                name: "BuyerAddress",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "BuyerGstin",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "BuyerName",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "BuyerStateCode",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "CancelledAtUtc",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "FinancialYear",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "InvoiceNumber",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "IsIntraState",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "SellerAddress",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "SellerGstin",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "SellerName",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "SellerStateCode",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "Status",
                table: "invoices");

            migrationBuilder.DropSequence(
                name: "lab_code_seq");

            migrationBuilder.DropSequence(
                name: "material_order_number_seq");

            migrationBuilder.DropSequence(
                name: "outlab_code_seq");

            migrationBuilder.DropSequence(
                name: "test_order_number_seq");

            migrationBuilder.AlterColumn<string>(
                name: "Status",
                table: "payments",
                type: "text",
                nullable: false,
                oldClrType: typeof(string),
                oldType: "character varying(24)",
                oldMaxLength: 24);

            migrationBuilder.AddColumn<string>(
                name: "OrderIdsCsv",
                table: "payments",
                type: "text",
                nullable: false,
                defaultValue: "");
        }
    }
}
