using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using VMart.Core.Entities;
using VMart.Infrastructure.Services;

namespace VMart.Infrastructure.Data;

public static class VMartSeeder
{
    public static async Task SeedAsync(VMartDbContext db)
    {
        if (await db.Categories.AnyAsync()) return;

        db.AppSettings.AddRange(
            new AppSetting { Key = "SellerName", Value = VMartConstants.DefaultSellerName },
            new AppSetting { Key = "SellerState", Value = VMartConstants.DefaultSellerState },
            new AppSetting { Key = "SellerGstin", Value = VMartConstants.DefaultSellerGstin },
            new AppSetting { Key = "SellerAddress", Value = VMartConstants.DefaultSellerAddress },
            new AppSetting { Key = "LogoUrl", Value = VMartConstants.DefaultLogoUrl }
        );

        db.Categories.AddRange(
            new Category { Id = "blood", Name = "Blood collection", Color = "#a987e0" },
            new Category { Id = "reag", Name = "Reagents and kits", Color = "#ea4b4b" },
            new Category { Id = "equip", Name = "Analysers and equipment", Color = "#4c9be8" },
            new Category { Id = "rapid", Name = "Rapid tests", Color = "#f5bd1f" },
            new Category { Id = "qc", Name = "Controls and calibrators", Color = "#45b36b" },
            new Category { Id = "micro", Name = "Microbiology", Color = "#f08a3c" },
            new Category { Id = "plast", Name = "Plastics and glassware", Color = "#aeb6c2" },
            new Category { Id = "ppe", Name = "PPE and safety", Color = "#58c7d8" },
            new Category { Id = "cold", Name = "Cold chain and transport", Color = "#7db7ff" },
            new Category { Id = "waste", Name = "Waste, labels, stationery", Color = "#e87bb0" }
        );

        var mats = new List<Material>
        {
            new() { Id = "m1", CategoryId = "blood", Name = "EDTA K2 vacuum tube, 3 mL", PackSize = "100 tubes", HsnCode = "3926", GstRate = 5, PriceExclGst = 480, Stock = 860 },
            new() { Id = "m2", CategoryId = "blood", Name = "Serum gel tube, 5 mL", PackSize = "100 tubes", HsnCode = "3926", GstRate = 5, PriceExclGst = 720, Stock = 430 },
            new() { Id = "m3", CategoryId = "blood", Name = "Sodium citrate tube, 2.7 mL", PackSize = "100 tubes", HsnCode = "3926", GstRate = 5, PriceExclGst = 690, Stock = 95 },
            new() { Id = "m4", CategoryId = "blood", Name = "Safety needle, 21G", PackSize = "50 needles", HsnCode = "9018", GstRate = 5, PriceExclGst = 420, Stock = 1200 },
            new() { Id = "m5", CategoryId = "reag", Name = "HbA1c reagent kit", PackSize = "200 tests", HsnCode = "3822", GstRate = 5, PriceExclGst = 14500, Stock = 34 },
            new() { Id = "m6", CategoryId = "reag", Name = "Lipid profile reagent set", PackSize = "4 × 250 tests", HsnCode = "3822", GstRate = 5, PriceExclGst = 11800, Stock = 21 },
            new() { Id = "m7", CategoryId = "reag", Name = "TSH ELISA kit", PackSize = "96 wells", HsnCode = "3822", GstRate = 5, PriceExclGst = 5200, Stock = 0 },
            new() { Id = "m8", CategoryId = "equip", Name = "Haematology analyser, 5-part", PackSize = "1 unit", HsnCode = "9027", GstRate = 18, PriceExclGst = 685000, Stock = 2 },
            new() { Id = "m9", CategoryId = "equip", Name = "Bench centrifuge, 24-place", PackSize = "1 unit", HsnCode = "8421", GstRate = 18, PriceExclGst = 46500, Stock = 6 },
            new() { Id = "m10", CategoryId = "rapid", Name = "Dengue NS1/IgG/IgM rapid test", PackSize = "25 tests", HsnCode = "3822", GstRate = 5, PriceExclGst = 3250, Stock = 140 },
            new() { Id = "m11", CategoryId = "rapid", Name = "Malaria antigen rapid test", PackSize = "25 tests", HsnCode = "3822", GstRate = 5, PriceExclGst = 1450, Stock = 260 },
            new() { Id = "m12", CategoryId = "qc", Name = "Chemistry control, two levels", PackSize = "12 × 5 mL", HsnCode = "3822", GstRate = 5, PriceExclGst = 9800, Stock = 17 },
            new() { Id = "m13", CategoryId = "qc", Name = "Haematology control, three levels", PackSize = "3 × 3 mL", HsnCode = "3822", GstRate = 5, PriceExclGst = 7400, Stock = 5 },
            new() { Id = "m14", CategoryId = "micro", Name = "Blood agar plates", PackSize = "20 plates", HsnCode = "3821", GstRate = 5, PriceExclGst = 640, Stock = 88 },
            new() { Id = "m15", CategoryId = "micro", Name = "Sterile transport swab", PackSize = "100 swabs", HsnCode = "3821", GstRate = 5, PriceExclGst = 950, Stock = 310 },
            new() { Id = "m16", CategoryId = "plast", Name = "Filter pipette tips, 200 µL", PackSize = "960 tips", HsnCode = "3926", GstRate = 18, PriceExclGst = 2100, Stock = 540 },
            new() { Id = "m17", CategoryId = "plast", Name = "Microscope slides, frosted", PackSize = "72 slides", HsnCode = "7017", GstRate = 18, PriceExclGst = 160, Stock = 900 },
            new() { Id = "m18", CategoryId = "ppe", Name = "Nitrile gloves, medium", PackSize = "100 gloves", HsnCode = "4015", GstRate = 5, PriceExclGst = 340, Stock = 2200 },
            new() { Id = "m19", CategoryId = "ppe", Name = "Disposable lab coat", PackSize = "10 coats", HsnCode = "6210", GstRate = 5, PriceExclGst = 780, Stock = 300 },
            new() { Id = "m20", CategoryId = "cold", Name = "Sample transport box, 2–8 °C", PackSize = "1 box, 12 L", HsnCode = "3923", GstRate = 18, PriceExclGst = 2850, Stock = 25 },
            new() { Id = "m21", CategoryId = "waste", Name = "Sharps container, 5 L", PackSize = "10 containers", HsnCode = "3926", GstRate = 18, PriceExclGst = 1250, Stock = 410 },
            new() { Id = "m22", CategoryId = "waste", Name = "Thermal barcode labels, 50 × 25 mm", PackSize = "5,000 labels", HsnCode = "4821", GstRate = 18, PriceExclGst = 890, Stock = 620 }
        };
        db.Materials.AddRange(mats);

        var labs = new List<Lab>
        {
            new() { Id = "l1", Name = "Demo Diagnostics", City = "Hyderabad", State = "Telangana", Source = "b2b", ClientCode = "C-1021", Phone = "90000 00001", Gstin = "36AAAAA0000A1Z5", CreditLimit = 150000 },
            new() { Id = "l2", Name = "Demo Path Lab", City = "Pune", State = "Maharashtra", Source = "b2b", ClientCode = "C-1088", Phone = "90000 00002", Gstin = "27AAAAA0000A1Z5", CreditLimit = 75000 },
            new() { Id = "l3", Name = "Demo Clinic Lab", City = "Chennai", State = "Tamil Nadu", Source = "admin", ClientCode = "V-0001", Phone = "90000 00003", Gstin = "33AAAAA0000A1Z5", CreditLimit = 0 }
        };
        db.Labs.AddRange(labs);

        var outs = new List<Outlab>
        {
            new() { Id = "o1", Name = "Outlab One", City = "Mumbai", State = "Maharashtra", Accreditation = "NABL", Phone = "90000 00011" },
            new() { Id = "o2", Name = "Outlab Two", City = "Bengaluru", State = "Karnataka", Accreditation = "NABL, CAP", Phone = "90000 00012" },
            new() { Id = "o3", Name = "Outlab Three", City = "Hyderabad", State = "Telangana", Accreditation = "NABL", Phone = "90000 00013" }
        };
        db.Outlabs.AddRange(outs);

        var tests = new List<LabTest>
        {
            new() { Id = "t1", OutlabId = "o1", Name = "HBV viral load (PCR)", Department = "Molecular", SampleAndStorage = "EDTA plasma, 2–8 °C", TatDays = 2, OutlabRate = 2400, LabPrice = 3100 },
            new() { Id = "t2", OutlabId = "o1", Name = "HLA-B27 (PCR)", Department = "Molecular", SampleAndStorage = "EDTA blood, 2–8 °C", TatDays = 3, OutlabRate = 1300, LabPrice = 1750 },
            new() { Id = "t3", OutlabId = "o1", Name = "BCR-ABL quantitative", Department = "Oncology", SampleAndStorage = "EDTA blood, 2–8 °C", TatDays = 5, OutlabRate = 4200, LabPrice = 5400 },
            new() { Id = "t4", OutlabId = "o1", Name = "Biopsy histopathology", Department = "Histopathology", SampleAndStorage = "Tissue in 10% formalin, room temp", TatDays = 4, OutlabRate = 650, LabPrice = 900 },
            new() { Id = "t5", OutlabId = "o1", Name = "IHC panel, ER/PR/HER2", Department = "Histopathology", SampleAndStorage = "Paraffin block, room temp", TatDays = 6, OutlabRate = 3300, LabPrice = 4200 },
            new() { Id = "t6", OutlabId = "o1", Name = "TB interferon-gamma release", Department = "Immunology", SampleAndStorage = "IGRA tube set, as per kit", TatDays = 3, OutlabRate = 1650, LabPrice = 2150 },
            new() { Id = "t7", OutlabId = "o2", Name = "HBV viral load (PCR)", Department = "Molecular", SampleAndStorage = "EDTA plasma, 2–8 °C", TatDays = 3, OutlabRate = 2150, LabPrice = 2850 },
            new() { Id = "t8", OutlabId = "o2", Name = "Karyotyping, peripheral blood", Department = "Genetics", SampleAndStorage = "Sodium heparin blood, room temp", TatDays = 12, OutlabRate = 2600, LabPrice = 3400 },
            new() { Id = "t9", OutlabId = "o2", Name = "Whole exome sequencing", Department = "Genetics", SampleAndStorage = "EDTA blood, 2–8 °C", TatDays = 28, OutlabRate = 21000, LabPrice = 26500 },
            new() { Id = "t10", OutlabId = "o2", Name = "Newborn metabolic screen", Department = "Biochemical genetics", SampleAndStorage = "Dried blood spot card, room temp", TatDays = 5, OutlabRate = 1900, LabPrice = 2500 },
            new() { Id = "t11", OutlabId = "o2", Name = "Heavy metals panel", Department = "Toxicology", SampleAndStorage = "Trace-element EDTA blood, 2–8 °C", TatDays = 6, OutlabRate = 2700, LabPrice = 3450 },
            new() { Id = "t12", OutlabId = "o3", Name = "ANA profile (immunoblot)", Department = "Immunology", SampleAndStorage = "Serum, 2–8 °C", TatDays = 2, OutlabRate = 2800, LabPrice = 3600 },
            new() { Id = "t13", OutlabId = "o3", Name = "Biopsy histopathology", Department = "Histopathology", SampleAndStorage = "Tissue in 10% formalin, room temp", TatDays = 3, OutlabRate = 700, LabPrice = 980 },
            new() { Id = "t14", OutlabId = "o3", Name = "HLA-B27 (PCR)", Department = "Molecular", SampleAndStorage = "EDTA blood, 2–8 °C", TatDays = 4, OutlabRate = 1150, LabPrice = 1600 },
            new() { Id = "t15", OutlabId = "o3", Name = "TB interferon-gamma release", Department = "Immunology", SampleAndStorage = "IGRA tube set, as per kit", TatDays = 2, OutlabRate = 1800, LabPrice = null }
        };
        db.LabTests.AddRange(tests);

        // Demo login accounts (password for local dev: VMart@123)
        var devHash = BCrypt.Net.BCrypt.HashPassword("VMart@123");
        db.Users.AddRange(
            new AppUser { Id = "u-admin", UserCode = "admin@avmlabs.com", PasswordHash = devHash, Role = UserRoles.Admin, DisplayName = "AVMLabs Admin", Email = "admin@avmlabs.com" },
            new AppUser { Id = "u-l1", UserCode = "C-1021", PasswordHash = devHash, Role = UserRoles.Lab, DisplayName = "Demo Diagnostics, Hyderabad", LabId = "l1", Phone = "90000 00001" },
            new AppUser { Id = "u-l2", UserCode = "C-1088", PasswordHash = devHash, Role = UserRoles.Lab, DisplayName = "Demo Path Lab, Pune", LabId = "l2", Phone = "90000 00002" },
            new AppUser { Id = "u-l3", UserCode = "V-0001", PasswordHash = devHash, Role = UserRoles.Lab, DisplayName = "Demo Clinic Lab, Chennai", LabId = "l3", Phone = "90000 00003" },
            new AppUser { Id = "u-o1", UserCode = "OUT-001", PasswordHash = devHash, Role = UserRoles.Outlab, DisplayName = "Outlab One, Mumbai", OutlabId = "o1", Phone = "90000 00011" },
            new AppUser { Id = "u-o2", UserCode = "OUT-002", PasswordHash = devHash, Role = UserRoles.Outlab, DisplayName = "Outlab Two, Bengaluru", OutlabId = "o2", Phone = "90000 00012" },
            new AppUser { Id = "u-o3", UserCode = "OUT-003", PasswordHash = devHash, Role = UserRoles.Outlab, DisplayName = "Outlab Three, Hyderabad", OutlabId = "o3", Phone = "90000 00013" }
        );

        var now = DateTime.UtcNow;
        var sellerState = VMartConstants.DefaultSellerState;
        MaterialOrder MakeMatOrder(string id, string labId, int daysAgo, int status, bool paid, params (string matId, int qty)[] lines)
        {
            var lab = labs.First(l => l.Id == labId);
            var items = lines.Select(line =>
            {
                var m = mats.First(x => x.Id == line.matId);
                var sub = TaxAndCsvHelpers.R2(m.PriceExclGst * line.qty);
                var tax = TaxAndCsvHelpers.R2(sub * m.GstRate / 100m);
                return new MaterialOrderItem
                {
                    OrderId = id, MaterialId = m.Id, Name = m.Name, PackSize = m.PackSize,
                    HsnCode = m.HsnCode, Quantity = line.qty, UnitPrice = m.PriceExclGst,
                    GstRate = m.GstRate, TaxAmount = tax, LineTotal = TaxAndCsvHelpers.R2(sub + tax)
                };
            }).ToList();
            var tot = TaxAndCsvHelpers.CalculateTotals(items.Select(i => (i.UnitPrice * i.Quantity, i.GstRate)), lab.State, sellerState);
            return new MaterialOrder
            {
                Id = id, LabId = labId, OrderedAtUtc = now.AddDays(-daysAgo), Status = status, Paid = paid,
                PaymentMethod = paid ? "UPI" : null, BuyerState = lab.State,
                Subtotal = tot.Subtotal, Cgst = tot.Cgst, Sgst = tot.Sgst, Igst = tot.Igst, Total = tot.Total, Items = items
            };
        }

        TestOrder MakeTestOrder(string id, string labId, int daysAgo, bool paid, string patName, int age, string sex, string ph, string pRef, string dr, params (string testId, int s, string res)[] lines)
        {
            var lab = labs.First(l => l.Id == labId);
            var samples = lines.Select((line, idx) =>
            {
                var t = tests.First(x => x.Id == line.testId);
                return new TestSample
                {
                    SampleId = $"{id.Replace("TS-", "S")}-{idx + 1}", OrderId = id, TestId = t.Id,
                    OutlabId = t.OutlabId, TestName = t.Name, SampleAndStorage = t.SampleAndStorage,
                    SacCode = t.SacCode, GstRate = t.GstRate, LabPrice = t.LabPrice ?? 0, OutlabRate = t.OutlabRate,
                    Status = line.s, ResultSummary = line.res
                };
            }).ToList();
            var tot = TaxAndCsvHelpers.CalculateTotals(samples.Where(s => s.Status >= 0).Select(s => (s.LabPrice, s.GstRate)), lab.State, sellerState);
            return new TestOrder
            {
                Id = id, LabId = labId, OrderedAtUtc = now.AddDays(-daysAgo), Paid = paid,
                PaymentMethod = paid ? "Net banking" : null, BuyerState = lab.State,
                PatientName = patName, PatientAge = age, PatientSex = sex, PatientPhone = ph,
                SampleReference = pRef, ReferringDoctor = dr, PatientConsentGiven = true,
                Subtotal = tot.Subtotal, Cgst = tot.Cgst, Sgst = tot.Sgst, Igst = tot.Igst, Total = tot.Total, Samples = samples
            };
        }

        var matOrders = new[]
        {
            MakeMatOrder("MT-2013", "l1", 0, 0, false, ("m5", 1), ("m12", 1)),
            MakeMatOrder("MT-2011", "l1", 2, 3, false, ("m1", 10), ("m18", 20)),
            MakeMatOrder("MT-2008", "l3", 8, 4, true, ("m10", 2), ("m21", 1)),
            MakeMatOrder("MT-2005", "l1", 15, 4, true, ("m16", 2), ("m17", 10))
        };

        var testOrders = new[]
        {
            MakeTestOrder("TS-2014", "l1", 0, false, "Demo Patient A", 42, "Female", "90000 10001", "P-4410", "Dr Demo", ("t1", 0, ""), ("t12", 0, "")),
            MakeTestOrder("TS-2012", "l2", 1, true, "Demo Patient B", 35, "Male", "90000 10002", "P-0187", "Dr Demo", ("t2", 3, "")),
            MakeTestOrder("TS-2009", "l1", 6, true, "Demo Patient C", 58, "Male", "90000 10003", "P-4362", "Dr Demo", ("t4", 4, "See report"), ("t1", 4, "Not detected")),
            MakeTestOrder("TS-2004", "l3", 16, true, "Demo Patient D", 29, "Female", "90000 10004", "P-0933", "Dr Demo", ("t8", 2, ""))
        };

        db.MaterialOrders.AddRange(matOrders);
        db.TestOrders.AddRange(testOrders);

        foreach (var mo in matOrders)
        {
            db.Invoices.Add(new Invoice
            {
                Id = $"INV-{mo.Id}", OrderKind = "m", OrderId = mo.Id, LabId = mo.LabId,
                SellerState = sellerState, BuyerState = mo.BuyerState,
                Subtotal = mo.Subtotal, Cgst = mo.Cgst, Sgst = mo.Sgst, Igst = mo.Igst, Total = mo.Total,
                Paid = mo.Paid, PaymentMethod = mo.PaymentMethod, IssuedAtUtc = mo.OrderedAtUtc
            });
        }

        foreach (var to in testOrders)
        {
            db.Invoices.Add(new Invoice
            {
                Id = $"INV-{to.Id}", OrderKind = "t", OrderId = to.Id, LabId = to.LabId,
                SellerState = sellerState, BuyerState = to.BuyerState,
                Subtotal = to.Subtotal, Cgst = to.Cgst, Sgst = to.Sgst, Igst = to.Igst, Total = to.Total,
                Paid = to.Paid, PaymentMethod = to.PaymentMethod, IssuedAtUtc = to.OrderedAtUtc
            });
        }

        await db.SaveChangesAsync();
    }
}
