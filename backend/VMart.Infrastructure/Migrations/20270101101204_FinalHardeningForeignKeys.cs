using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace VMart.Infrastructure.Migrations
{
    /// <summary>
    /// BC-17: foreign keys with ON DELETE RESTRICT between orders/invoices/payments/users/tests and labs/outlabs, and
    /// test_orders -&gt; test_samples changed from CASCADE to RESTRICT. New constraints are added NOT VALID, so legacy orphan
    /// rows do not make the migration fail; every new or changed FK value is checked from now on. After cleaning any
    /// orphans, run ALTER TABLE ... VALIDATE CONSTRAINT ... (see API_CHANGES.md). BC-18: material_orders.CancelNote.
    /// Does not read or write materials, material_photos or categories.
    /// </summary>
    public partial class FinalHardeningForeignKeys : Migration
    {
        private static readonly (string Table, string Column, string RefTable, string Name)[] NewForeignKeys =
        {
            ("material_orders", "LabId", "labs", "FK_material_orders_labs_LabId"),
            ("test_orders", "LabId", "labs", "FK_test_orders_labs_LabId"),
            ("invoices", "LabId", "labs", "FK_invoices_labs_LabId"),
            ("payments", "LabId", "labs", "FK_payments_labs_LabId"),
            ("lab_tests", "OutlabId", "outlabs", "FK_lab_tests_outlabs_OutlabId"),
            ("test_samples", "OutlabId", "outlabs", "FK_test_samples_outlabs_OutlabId"),
            ("test_samples", "TestId", "lab_tests", "FK_test_samples_lab_tests_TestId"),
            ("users", "LabId", "labs", "FK_users_labs_LabId"),
            ("users", "OutlabId", "outlabs", "FK_users_outlabs_OutlabId"),
        };

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "CancelNote",
                table: "material_orders",
                type: "character varying(300)",
                maxLength: 300,
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_users_LabId",
                table: "users",
                column: "LabId");

            migrationBuilder.CreateIndex(
                name: "IX_users_OutlabId",
                table: "users",
                column: "OutlabId");

            migrationBuilder.CreateIndex(
                name: "IX_test_samples_TestId",
                table: "test_samples",
                column: "TestId");

            // The existing CASCADE constraint guaranteed the data, so the RESTRICT replacement is added validated.
            migrationBuilder.Sql(
                "ALTER TABLE test_samples DROP CONSTRAINT \"FK_test_samples_test_orders_OrderId\", " +
                "ADD CONSTRAINT \"FK_test_samples_test_orders_OrderId\" FOREIGN KEY (\"OrderId\") REFERENCES test_orders (\"Id\") ON DELETE RESTRICT;");

            foreach (var fk in NewForeignKeys)
            {
                migrationBuilder.Sql(
                    $"ALTER TABLE {fk.Table} ADD CONSTRAINT \"{fk.Name}\" FOREIGN KEY (\"{fk.Column}\") REFERENCES {fk.RefTable} (\"Id\") ON DELETE RESTRICT NOT VALID;");
            }
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            foreach (var fk in NewForeignKeys)
                migrationBuilder.Sql($"ALTER TABLE {fk.Table} DROP CONSTRAINT IF EXISTS \"{fk.Name}\";");

            migrationBuilder.Sql(
                "ALTER TABLE test_samples DROP CONSTRAINT \"FK_test_samples_test_orders_OrderId\", " +
                "ADD CONSTRAINT \"FK_test_samples_test_orders_OrderId\" FOREIGN KEY (\"OrderId\") REFERENCES test_orders (\"Id\") ON DELETE CASCADE;");

            migrationBuilder.DropIndex(
                name: "IX_users_LabId",
                table: "users");

            migrationBuilder.DropIndex(
                name: "IX_users_OutlabId",
                table: "users");

            migrationBuilder.DropIndex(
                name: "IX_test_samples_TestId",
                table: "test_samples");

            migrationBuilder.DropColumn(
                name: "CancelNote",
                table: "material_orders");
        }
    }
}
