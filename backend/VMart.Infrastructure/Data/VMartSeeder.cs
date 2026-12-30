using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using VMart.Core.Entities;

namespace VMart.Infrastructure.Data;

/// <summary>
/// Minimal structural bootstrap for a brand-new empty database.
/// Contains NO hardcoded users, passwords, labs, outlabs, materials, tests,
/// orders, patients, doctors, phone numbers, or invoices.
/// All operational data lives strictly in PostgreSQL and is managed via the REST API.
/// </summary>
public static class VMartSeeder
{
    public static async Task SeedAsync(VMartDbContext db)
    {
        if (await db.Categories.AnyAsync()) return;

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

        await db.SaveChangesAsync();
    }
}
