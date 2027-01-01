using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
using VMart.Core.Entities;
using VMart.Core.Interfaces;

namespace VMart.Infrastructure.Services;

/// <summary>
/// GST tax invoice and credit note PDFs (BC-14) rendered with QuestPDF (Community licence) ONLY from the issued
/// snapshot (BC-04): multi-page line table with HSN/SAC, qty, rate, taxable value, GST rate, CGST/SGST or IGST,
/// rate-wise tax summary, total, amount in words (Indian numbering) and the authorised signatory block.
/// </summary>
public sealed class GstPdfService : IInvoicePdfService
{
    static GstPdfService()
    {
        QuestPDF.Settings.License = LicenseType.Community;
        // Do not throw on a character missing from the font (e.g. unusual names); it renders as a box instead.
        QuestPDF.Settings.CheckIfAllTextGlyphsAreAvailable = false;
    }

    private sealed record Party(string Name, string Address, string Gstin, string State, string StateCode);
    private sealed record Line(int No, string Description, string HsnSac, decimal Qty, decimal Rate, decimal Taxable, decimal GstRate, decimal Cgst, decimal Sgst, decimal Igst, decimal Total);
    private sealed record Doc(
        string Title, string NumberLabel, string Number, DateTime IssuedAtUtc, string? Reference, string? Status,
        Party Seller, Party Buyer, bool IsIntra, IReadOnlyList<Line> Lines,
        decimal Subtotal, decimal Cgst, decimal Sgst, decimal Igst, decimal Total, IReadOnlyList<string> Notes);

    public byte[] RenderInvoice(Invoice inv, IReadOnlyList<InvoiceLine> lines, decimal creditNoted)
    {
        var notes = new List<string>();
        if (inv.Status == DocumentStatuses.Cancelled)
            notes.Add($"This invoice was CANCELLED on {Ist(inv.CancelledAtUtc ?? inv.IssuedAtUtc):dd MMM yyyy}.");
        if (creditNoted > 0)
            notes.Add($"Credit notes issued against this invoice: Rs. {AmountInWords.Money(creditNoted)}.");
        notes.Add(inv.Paid ? $"Payment received{(string.IsNullOrWhiteSpace(inv.PaymentMethod) ? "" : " via " + inv.PaymentMethod)}." : "Payment due.");
        notes.Add("Reverse charge: No.");

        var doc = new Doc("TAX INVOICE", "Invoice No.", inv.InvoiceNumber, inv.IssuedAtUtc, $"Order: {inv.OrderId}",
            inv.Status == DocumentStatuses.Cancelled ? "CANCELLED" : null,
            new Party(inv.SellerName, inv.SellerAddress, inv.SellerGstin, inv.SellerState, inv.SellerStateCode),
            new Party(inv.BuyerName, inv.BuyerAddress, inv.BuyerGstin, inv.BuyerState, inv.BuyerStateCode),
            inv.IsIntraState,
            lines.OrderBy(l => l.LineNo).Select(l => new Line(l.LineNo, l.Description, l.HsnSac, l.Quantity, l.UnitPrice, l.TaxableValue, l.GstRate, l.Cgst, l.Sgst, l.Igst, l.LineTotal)).ToList(),
            inv.Subtotal, inv.Cgst, inv.Sgst, inv.Igst, inv.Total, notes);
        return Render(doc);
    }

    public byte[] RenderCreditNote(CreditNote cn, IReadOnlyList<CreditNoteLine> lines)
    {
        var notes = new List<string>
        {
            $"Reason: {cn.Reason}",
            cn.AppliedAs == CreditNoteApplications.LabCredit
                ? "The original invoice was paid; this amount is credited to the buyer's account."
                : "This amount reduces the amount payable against the original invoice."
        };
        var doc = new Doc("CREDIT NOTE", "Credit Note No.", cn.CreditNoteNumber, cn.IssuedAtUtc,
            $"Against invoice {cn.InvoiceNumber} (order {cn.OrderId})", null,
            new Party(cn.SellerName, cn.SellerAddress, cn.SellerGstin, cn.SellerState, cn.SellerStateCode),
            new Party(cn.BuyerName, cn.BuyerAddress, cn.BuyerGstin, cn.BuyerState, cn.BuyerStateCode),
            cn.IsIntraState,
            lines.OrderBy(l => l.LineNo).Select(l => new Line(l.LineNo, l.Description, l.HsnSac, l.Quantity, l.UnitPrice, l.TaxableValue, l.GstRate, l.Cgst, l.Sgst, l.Igst, l.LineTotal)).ToList(),
            cn.Subtotal, cn.Cgst, cn.Sgst, cn.Igst, cn.Total, notes);
        return Render(doc);
    }

    private static DateTime Ist(DateTime utc) => FinancialYear.ToIst(utc);
    private static string M(decimal v) => AmountInWords.Money(v);
    private static string Q(decimal v) => v == Math.Floor(v) ? v.ToString("0", CultureInfo.InvariantCulture) : v.ToString("0.###", CultureInfo.InvariantCulture);
    private static string Pct(decimal v) => v.ToString("0.##", CultureInfo.InvariantCulture) + "%";
    private static string StateWithCode(string state, string code) =>
        string.IsNullOrWhiteSpace(code) ? state : $"{state} (State code {code})";

    private static byte[] Render(Doc d)
    {
        return Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Size(PageSizes.A4);
                page.Margin(28);
                page.DefaultTextStyle(x => x.FontSize(8.5f));

                page.Header().Column(h =>
                {
                    h.Item().Row(r =>
                    {
                        r.RelativeItem().Column(c =>
                        {
                            c.Item().Text(d.Seller.Name).FontSize(15).Bold();
                            c.Item().Text(d.Seller.Address);
                            // Empty only outside Production (Production refuses to issue/download without it).
                            c.Item().Text($"GSTIN: {(string.IsNullOrWhiteSpace(d.Seller.Gstin) ? "Seller GSTIN pending" : d.Seller.Gstin)}");
                            c.Item().Text($"State: {StateWithCode(d.Seller.State, d.Seller.StateCode)}");
                        });
                        r.ConstantItem(210).AlignRight().Column(c =>
                        {
                            c.Item().AlignRight().Text(d.Title).FontSize(14).Bold();
                            if (d.Status != null) c.Item().AlignRight().Text(d.Status).FontSize(12).Bold().FontColor(Colors.Red.Darken2);
                            c.Item().AlignRight().Text($"{d.NumberLabel} {d.Number}").Bold();
                            c.Item().AlignRight().Text($"Date: {Ist(d.IssuedAtUtc):dd MMM yyyy}");
                            if (d.Reference != null) c.Item().AlignRight().Text(d.Reference);
                        });
                    });
                    h.Item().PaddingVertical(6).LineHorizontal(0.75f);
                });

                page.Content().Column(col =>
                {
                    col.Spacing(8);
                    col.Item().Row(r =>
                    {
                        r.RelativeItem().Column(c =>
                        {
                            c.Item().Text("Bill to").Bold();
                            c.Item().Text(d.Buyer.Name).Bold();
                            if (!string.IsNullOrWhiteSpace(d.Buyer.Address)) c.Item().Text(d.Buyer.Address);
                            c.Item().Text($"GSTIN: {(string.IsNullOrWhiteSpace(d.Buyer.Gstin) ? "Unregistered" : d.Buyer.Gstin)}");
                            c.Item().Text($"State: {StateWithCode(d.Buyer.State, d.Buyer.StateCode)}");
                        });
                        r.ConstantItem(210).AlignRight().Column(c =>
                        {
                            c.Item().AlignRight().Text($"Place of supply: {StateWithCode(d.Buyer.State, d.Buyer.StateCode)}");
                            c.Item().AlignRight().Text(d.IsIntra ? "Intra-state supply (CGST + SGST)" : "Inter-state supply (IGST)");
                        });
                    });

                    col.Item().Table(t =>
                    {
                        t.ColumnsDefinition(c =>
                        {
                            c.ConstantColumn(18);   // #
                            c.RelativeColumn(4);    // description
                            c.ConstantColumn(48);   // HSN/SAC
                            c.ConstantColumn(30);   // qty
                            c.ConstantColumn(52);   // rate
                            c.ConstantColumn(58);   // taxable
                            c.ConstantColumn(30);   // gst %
                            if (d.IsIntra) { c.ConstantColumn(46); c.ConstantColumn(46); }
                            else c.ConstantColumn(52);
                            c.ConstantColumn(60);   // total
                        });
                        t.Header(h =>
                        {
                            void H(string s, bool right = false)
                            {
                                var cell = h.Cell().Background(Colors.Grey.Lighten3).BorderBottom(0.5f).Padding(3);
                                (right ? cell.AlignRight() : cell).Text(s).Bold();
                            }
                            H("#"); H("Description"); H("HSN/SAC"); H("Qty", true); H("Rate", true); H("Taxable value", true); H("GST", true);
                            if (d.IsIntra) { H("CGST", true); H("SGST", true); } else H("IGST", true);
                            H("Amount", true);
                        });
                        foreach (var l in d.Lines)
                        {
                            void C(string s, bool right = false)
                            {
                                var cell = t.Cell().BorderBottom(0.25f).BorderColor(Colors.Grey.Lighten2).Padding(3);
                                (right ? cell.AlignRight() : cell).Text(s);
                            }
                            C(l.No.ToString(CultureInfo.InvariantCulture)); C(l.Description); C(l.HsnSac); C(Q(l.Qty), true); C(M(l.Rate), true);
                            C(M(l.Taxable), true); C(Pct(l.GstRate), true);
                            if (d.IsIntra) { C(M(l.Cgst), true); C(M(l.Sgst), true); } else C(M(l.Igst), true);
                            C(M(l.Total), true);
                        }
                    });

                    // Rate-wise tax summary.
                    col.Item().Row(r =>
                    {
                        r.RelativeItem().Column(c =>
                        {
                            c.Item().Text("Tax summary by rate").Bold();
                            c.Item().Table(t =>
                            {
                                t.ColumnsDefinition(cd =>
                                {
                                    cd.ConstantColumn(40); cd.RelativeColumn();
                                    if (d.IsIntra) { cd.RelativeColumn(); cd.RelativeColumn(); } else cd.RelativeColumn();
                                    cd.RelativeColumn();
                                });
                                t.Header(h =>
                                {
                                    void H(string s) => h.Cell().Background(Colors.Grey.Lighten3).Padding(2).AlignRight().Text(s).Bold();
                                    H("Rate"); H("Taxable");
                                    if (d.IsIntra) { H("CGST"); H("SGST"); } else H("IGST");
                                    H("Total tax");
                                });
                                foreach (var g in d.Lines.GroupBy(l => l.GstRate).OrderBy(g => g.Key))
                                {
                                    void C(string s) => t.Cell().Padding(2).AlignRight().Text(s);
                                    C(Pct(g.Key)); C(M(g.Sum(x => x.Taxable)));
                                    if (d.IsIntra) { C(M(g.Sum(x => x.Cgst))); C(M(g.Sum(x => x.Sgst))); } else C(M(g.Sum(x => x.Igst)));
                                    C(M(g.Sum(x => x.Cgst + x.Sgst + x.Igst)));
                                }
                            });
                        });
                        r.ConstantItem(24);
                        r.ConstantItem(200).Column(c =>
                        {
                            void T(string label, decimal v, bool bold = false)
                            {
                                c.Item().Row(rr =>
                                {
                                    var a = rr.RelativeItem().Text(label);
                                    var b = rr.ConstantItem(90).AlignRight().Text($"Rs. {M(v)}");
                                    if (bold) { a.Bold(); b.Bold(); }
                                });
                            }
                            T("Taxable value", d.Subtotal);
                            if (d.IsIntra) { T("CGST", d.Cgst); T("SGST", d.Sgst); } else T("IGST", d.Igst);
                            c.Item().PaddingVertical(2).LineHorizontal(0.5f);
                            T("Total", d.Total, true);
                        });
                    });

                    col.Item().Text($"Amount in words: {AmountInWords.Inr(d.Total)}").Italic();
                    foreach (var n in d.Notes) col.Item().Text(n);

                    col.Item().PaddingTop(24).AlignRight().Column(c =>
                    {
                        c.Item().AlignRight().Text($"For {d.Seller.Name}").Bold();
                        c.Item().Height(30);
                        c.Item().AlignRight().Text("Authorised signatory");
                    });
                });

                page.Footer().Row(r =>
                {
                    r.RelativeItem().Text("Computer-generated document.").FontSize(7).FontColor(Colors.Grey.Darken1);
                    r.RelativeItem().AlignRight().Text(x =>
                    {
                        x.DefaultTextStyle(s => s.FontSize(7));
                        x.Span("Page ");
                        x.CurrentPageNumber();
                        x.Span(" of ");
                        x.TotalPages();
                    });
                });
            });
        }).GeneratePdf();
    }
}
