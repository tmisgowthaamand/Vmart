using System.Linq;
using System.Text;
using Microsoft.EntityFrameworkCore.Migrations;
using VMart.Core.Entities;

#nullable disable

namespace VMart.Infrastructure.Migrations
{
    /// <summary>
    /// Data backfill for <see cref="MoneyLogicGstInvoicing"/>. Runs after the new columns and tables exist
    /// and before the unique indexes are created. Existing rows keep their IDs; nothing is deleted except the
    /// old payments.OrderIdsCsv column after its data is copied to payment_orders.
    /// </summary>
    public partial class MoneyLogicGstInvoicing
    {
        private static void Backfill(MigrationBuilder mb)
        {
            // 1. Lab GST state code: GSTIN prefix first, else state name.
            //    Only known GST state codes are taken from the GSTIN (e.g. "00" or "99" are ignored).
            mb.Sql($@"UPDATE labs SET ""StateCode"" = substr(upper(btrim(""Gstin"")), 1, 2)
                     WHERE upper(btrim(""Gstin"")) ~ '^[0-9]{{2}}[A-Z0-9]{{13}}$'
                       AND substr(upper(btrim(""Gstin"")), 1, 2) IN ({ValidCodesSql()});");
            mb.Sql(StateNameCaseSql("labs", "State", "StateCode"));

            // 2. Payments: copy the CSV of order IDs into the payment_orders join table.
            mb.Sql(@"INSERT INTO payment_orders (""PaymentId"", ""OrderId"", ""OrderKind"", ""Amount"")
                     SELECT p.""Id"", btrim(x.oid),
                            CASE WHEN btrim(x.oid) LIKE 'TS-%' THEN 't' ELSE 'm' END,
                            COALESCE(mo.""Total"", tor.""Total"", 0)
                     FROM payments p
                     CROSS JOIN LATERAL unnest(string_to_array(p.""OrderIdsCsv"", ',')) AS x(oid)
                     LEFT JOIN material_orders mo ON mo.""Id"" = btrim(x.oid)
                     LEFT JOIN test_orders tor ON tor.""Id"" = btrim(x.oid)
                     WHERE btrim(x.oid) <> ''
                     ON CONFLICT DO NOTHING;");
            mb.Sql(@"UPDATE payments SET ""GatewayPaymentId"" = NULL WHERE btrim(COALESCE(""GatewayPaymentId"", '')) = '';");
            // The new unique index on GatewayPaymentId would fail on legacy duplicates: keep the earliest row, move the
            // id of later rows into StatusReason and flag them for reconciliation (no payment row is deleted).
            mb.Sql(@"WITH d AS (
                         SELECT ""Id"", ""GatewayPaymentId"",
                                row_number() OVER (PARTITION BY ""GatewayPaymentId"" ORDER BY ""CreatedAtUtc"", ""Id"") AS rn
                         FROM payments WHERE ""GatewayPaymentId"" IS NOT NULL)
                     UPDATE payments p SET
                         ""StatusReason"" = 'Migration: duplicate gateway payment id ' || d.""GatewayPaymentId"" || ' (previous status ' || p.""Status"" || ')',
                         ""Status"" = 'NeedsReconciliation',
                         ""GatewayPaymentId"" = NULL
                     FROM d WHERE d.""Id"" = p.""Id"" AND d.rn > 1;");
            mb.Sql(@"UPDATE payments SET ""Provider"" = 'Legacy', ""UpdatedAtUtc"" = COALESCE(""ConfirmedAtUtc"", ""CreatedAtUtc"");");
            mb.DropColumn(name: "OrderIdsCsv", table: "payments");

            // 3. Existing orders were placed before payment mode was stored: treat paid ones as 'now', unpaid as 'credit'
            //    (they were already accepted and may be in progress, so they are not blocked retroactively).
            mb.Sql(@"UPDATE material_orders SET ""PaymentMode"" = CASE WHEN ""Paid"" THEN 'now' ELSE 'credit' END;");
            mb.Sql(@"UPDATE test_orders SET ""PaymentMode"" = CASE WHEN ""Paid"" THEN 'now' ELSE 'credit' END;");

            // 4. Existing invoices: keep their Id as the legal number, snapshot seller and buyer, derive FY (IST).
            mb.Sql(@"UPDATE invoices i SET
                        ""InvoiceNumber"" = i.""Id"",
                        -- IST wall-clock time, independent of the session TimeZone: (timestamptz AT TIME ZONE 'UTC') is a
                        -- plain UTC timestamp; +05:30 gives IST (India has no DST). FY starts 1 April.
                        ""FinancialYear"" = CASE WHEN extract(month FROM ((i.""IssuedAtUtc"" AT TIME ZONE 'UTC') + interval '5 hours 30 minutes')) >= 4
                              THEN to_char((i.""IssuedAtUtc"" AT TIME ZONE 'UTC') + interval '5 hours 30 minutes', 'YY') || '-' || to_char((i.""IssuedAtUtc"" AT TIME ZONE 'UTC') + interval '5 hours 30 minutes' + interval '1 year', 'YY')
                              ELSE to_char((i.""IssuedAtUtc"" AT TIME ZONE 'UTC') + interval '5 hours 30 minutes' - interval '1 year', 'YY') || '-' || to_char((i.""IssuedAtUtc"" AT TIME ZONE 'UTC') + interval '5 hours 30 minutes', 'YY') END,
                        ""Status"" = 'Issued',
                        ""SellerName"" = COALESCE((SELECT ""Value"" FROM app_settings WHERE ""Key"" = 'SellerName'), 'AVMLabs'),
                        ""SellerAddress"" = COALESCE((SELECT ""Value"" FROM app_settings WHERE ""Key"" = 'SellerAddress'), ''),
                        ""SellerGstin"" = upper(left(COALESCE((SELECT ""Value"" FROM app_settings WHERE ""Key"" = 'SellerGstin'), ''), 15)),
                        ""BuyerName"" = COALESCE(l.""Name"", ''),
                        ""BuyerAddress"" = btrim(COALESCE(l.""City"", '') || ', ' || COALESCE(l.""State"", ''), ', '),
                        ""BuyerGstin"" = upper(left(COALESCE(l.""Gstin"", ''), 15)),
                        ""BuyerStateCode"" = COALESCE(l.""StateCode"", '')
                     FROM invoices i2 LEFT JOIN labs l ON l.""Id"" = i2.""LabId""
                     WHERE i2.""Id"" = i.""Id"";");
            mb.Sql($@"UPDATE invoices SET ""SellerStateCode"" = substr(""SellerGstin"", 1, 2)
                      WHERE ""SellerGstin"" ~ '^[0-9]{{2}}[A-Z0-9]{{13}}$' AND substr(""SellerGstin"", 1, 2) IN ({ValidCodesSql()});");
            mb.Sql(StateNameCaseSql("invoices", "SellerState", "SellerStateCode"));
            mb.Sql(StateNameCaseSql("invoices", "BuyerState", "BuyerStateCode"));
            mb.Sql(@"UPDATE invoices SET ""IsIntraState"" = (""Cgst"" > 0 OR ""Sgst"" > 0) OR
                        (""SellerStateCode"" <> '' AND ""SellerStateCode"" = ""BuyerStateCode"" AND ""Igst"" = 0);");

            // 5. Invoice lines for existing invoices, from the stored order lines (amounts as charged).
            mb.Sql(@"INSERT INTO invoice_lines (""Id"", ""InvoiceId"", ""LineNo"", ""SourceRef"", ""Description"", ""HsnSac"", ""Quantity"",
                        ""UnitPrice"", ""TaxableValue"", ""GstRate"", ""Cgst"", ""Sgst"", ""Igst"", ""TaxAmount"", ""LineTotal"")
                     SELECT replace(gen_random_uuid()::text, '-', ''), i.""Id"",
                            row_number() OVER (PARTITION BY i.""Id"" ORDER BY it.""MaterialId"", it.""Id"")::int,
                            -- Same SourceRef/Description format as new invoices (GstDocuments / LabController).
                            it.""MaterialId"", '[' || it.""MaterialId"" || '] ' || it.""Name"" || ', ' || it.""PackSize"", COALESCE(it.""HsnCode"", ''), it.""Quantity"",
                            it.""UnitPrice"", round(it.""UnitPrice"" * it.""Quantity"", 2), it.""GstRate"",
                            CASE WHEN i.""IsIntraState"" THEN round(it.""TaxAmount"" / 2, 2) ELSE 0 END,
                            CASE WHEN i.""IsIntraState"" THEN it.""TaxAmount"" - round(it.""TaxAmount"" / 2, 2) ELSE 0 END,
                            CASE WHEN i.""IsIntraState"" THEN 0 ELSE it.""TaxAmount"" END,
                            it.""TaxAmount"", round(it.""UnitPrice"" * it.""Quantity"", 2) + it.""TaxAmount""
                     FROM invoices i JOIN material_order_items it ON it.""OrderId"" = i.""OrderId""
                     WHERE i.""OrderKind"" = 'm';");
            mb.Sql(@"INSERT INTO invoice_lines (""Id"", ""InvoiceId"", ""LineNo"", ""SourceRef"", ""Description"", ""HsnSac"", ""Quantity"",
                        ""UnitPrice"", ""TaxableValue"", ""GstRate"", ""Cgst"", ""Sgst"", ""Igst"", ""TaxAmount"", ""LineTotal"")
                     SELECT replace(gen_random_uuid()::text, '-', ''), i.""Id"",
                            row_number() OVER (PARTITION BY i.""Id"" ORDER BY s.""SampleId"")::int,
                            s.""SampleId"", s.""TestName"" || ' (sample ' || s.""SampleId"" || ')', COALESCE(s.""SacCode"", ''), 1,
                            s.""LabPrice"", s.""LabPrice"", s.""GstRate"",
                            CASE WHEN i.""IsIntraState"" THEN round(round(s.""LabPrice"" * s.""GstRate"" / 100, 2) / 2, 2) ELSE 0 END,
                            CASE WHEN i.""IsIntraState"" THEN round(s.""LabPrice"" * s.""GstRate"" / 100, 2) - round(round(s.""LabPrice"" * s.""GstRate"" / 100, 2) / 2, 2) ELSE 0 END,
                            CASE WHEN i.""IsIntraState"" THEN 0 ELSE round(s.""LabPrice"" * s.""GstRate"" / 100, 2) END,
                            round(s.""LabPrice"" * s.""GstRate"" / 100, 2),
                            s.""LabPrice"" + round(s.""LabPrice"" * s.""GstRate"" / 100, 2)
                     FROM invoices i JOIN test_samples s ON s.""OrderId"" = i.""OrderId""
                     WHERE i.""OrderKind"" = 't' AND s.""Status"" >= 0;");

            // 6. Start the new sequences above any existing numeric IDs so new IDs never collide with old ones.
            mb.Sql(SetvalSql("material_order_number_seq", "material_orders", "Id", "MT-"));
            mb.Sql(SetvalSql("test_order_number_seq", "test_orders", "Id", "TS-"));
            mb.Sql(SetvalSql("lab_code_seq", "labs", "ClientCode", "V-"));
            mb.Sql(SetvalSql("outlab_code_seq", "users", "UserCode", "OUT-"));
        }

        /// <summary>'01','02',... SQL list of the known GST state codes.</summary>
        private static string ValidCodesSql() => string.Join(",", GstStates.All.Select(s => $"'{s.Code}'"));

        /// <summary>UPDATE ... SET code = CASE lower(trim(name)) ... for rows where the code is still empty.</summary>
        private static string StateNameCaseSql(string table, string nameColumn, string codeColumn)
        {
            var sb = new StringBuilder();
            sb.Append($"UPDATE {table} SET \"{codeColumn}\" = CASE lower(btrim(\"{nameColumn}\"))");
            foreach (var kv in GstStates.NameToCode.OrderBy(k => k.Key))
                sb.Append($" WHEN '{kv.Key.Replace("'", "''")}' THEN '{kv.Value}'");
            sb.Append($" ELSE \"{codeColumn}\" END WHERE COALESCE(\"{codeColumn}\", '') = '';");
            return sb.ToString();
        }

        private static string SetvalSql(string sequence, string table, string column, string prefix) =>
            $"SELECT setval('{sequence}', GREATEST(1, COALESCE((SELECT max(substr(\"{column}\", {prefix.Length + 1})::bigint) FROM {table} " +
            $"WHERE \"{column}\" ~ '^{prefix}[0-9]{{1,15}}$'), 0)), COALESCE((SELECT max(substr(\"{column}\", {prefix.Length + 1})::bigint) FROM {table} " +
            $"WHERE \"{column}\" ~ '^{prefix}[0-9]{{1,15}}$'), 0) > 0);";
    }
}
