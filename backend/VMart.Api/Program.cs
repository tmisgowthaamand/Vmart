using System;
using System.Security.Claims;
using System.Text;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi.Models;
using VMart.Core.Interfaces;
using VMart.Infrastructure.Data;
using VMart.Infrastructure.Services;

var builder = WebApplication.CreateBuilder(args);

// Database (PostgreSQL) — fail closed in non-Development if missing
var connStr = builder.Configuration.GetConnectionString("DefaultConnection");
if (string.IsNullOrWhiteSpace(connStr))
{
    if (!builder.Environment.IsDevelopment())
        throw new InvalidOperationException("ConnectionStrings:DefaultConnection is required in Production.");
    connStr = "Host=localhost;Port=5432;Database=vmart_dev;Username=postgres;Password=postgres";
}
builder.Services.AddDbContext<VMartDbContext>(opts => opts.UseNpgsql(connStr));

// Rate limiting on auth/OTP endpoints (prevents brute force & SMS pumping)
// IMPORTANT: Always exempt CORS preflight (OPTIONS) and health checks so browsers
// never receive 429 without Access-Control-Allow-Origin headers.
builder.Services.AddRateLimiter(opts =>
{
    opts.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    opts.OnRejected = async (ctx, ct) =>
    {
        ctx.HttpContext.Response.StatusCode = StatusCodes.Status429TooManyRequests;
        ctx.HttpContext.Response.Headers["Retry-After"] = "60";
        ctx.HttpContext.Response.ContentType = "application/json";
        await ctx.HttpContext.Response.WriteAsJsonAsync(
            new { message = "Too many requests. Please wait a moment and try again." }, ct);
    };
    opts.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(httpContext =>
    {
        if (HttpMethods.IsOptions(httpContext.Request.Method) ||
            httpContext.Request.Path.StartsWithSegments("/health") ||
            httpContext.Request.Path.StartsWithSegments("/favicon.ico"))
            return RateLimitPartition.GetNoLimiter("exempt");

        return RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 300,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            });
    });
    opts.AddPolicy("auth", httpContext =>
    {
        if (HttpMethods.IsOptions(httpContext.Request.Method))
            return RateLimitPartition.GetNoLimiter("preflight");
        return RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 20,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            });
    });
    opts.AddPolicy("accounts", httpContext =>
    {
        if (HttpMethods.IsOptions(httpContext.Request.Method))
            return RateLimitPartition.GetNoLimiter("preflight");
        return RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 120,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            });
    });
});

// Services
builder.Services.AddScoped<ITokenService, JwtTokenService>();
builder.Services.AddSingleton<IFileStorageService, LocalPrivateFileStorageService>();
builder.Services.AddScoped<IPaymentGatewayService, PaymentGatewayService>();
builder.Services.AddHttpClient<IOtpSender, TwoFactorOtpSender>();
builder.Services.AddScoped<IClientMasterSync, ClientMasterSyncService>();
builder.Services.AddScoped<IAuditService, AuditService>();
builder.Services.AddSingleton<IInvoicePdfService, SimpleInvoicePdfService>();

// JWT Authentication
var jwtSecret = builder.Configuration["Jwt:Secret"] ?? string.Empty;
if (!builder.Environment.IsDevelopment() &&
    (jwtSecret.Length < 32 || jwtSecret.StartsWith("DEV_ONLY") || jwtSecret.Contains("GENERATE_AT_LEAST")))
    throw new InvalidOperationException("Jwt:Secret must be a strong random secret (>= 32 chars) in Production.");
if (string.IsNullOrEmpty(jwtSecret))
    jwtSecret = "DEV_ONLY_REPLACE_IN_PRODUCTION_VMART_SECRET_KEY_32CHARS!";

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(opts =>
    {
        opts.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ClockSkew = TimeSpan.FromSeconds(30),
            ValidIssuer = builder.Configuration["Jwt:Issuer"] ?? "VMart.Api",
            ValidAudience = builder.Configuration["Jwt:Audience"] ?? "VMart.Client",
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtSecret))
        };
        opts.Events = new JwtBearerEvents
        {
            OnTokenValidated = async ctx =>
            {
                var userId = ctx.Principal?.FindFirstValue(ClaimTypes.NameIdentifier);
                if (string.IsNullOrEmpty(userId))
                {
                    ctx.Fail("Missing user identifier.");
                    return;
                }
                var db = ctx.HttpContext.RequestServices.GetRequiredService<VMartDbContext>();
                var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId);
                if (user == null || !user.IsActive)
                {
                    ctx.Fail("User account is deactivated.");
                    return;
                }
                if (user.Role == VMart.Core.Entities.UserRoles.Lab && !string.IsNullOrEmpty(user.LabId))
                {
                    var active = await db.Labs.AsNoTracking().AnyAsync(l => l.Id == user.LabId && l.IsActive);
                    if (!active) ctx.Fail("Linked lab is deactivated.");
                }
                else if (user.Role == VMart.Core.Entities.UserRoles.Outlab && !string.IsNullOrEmpty(user.OutlabId))
                {
                    var active = await db.Outlabs.AsNoTracking().AnyAsync(o => o.Id == user.OutlabId && o.IsActive);
                    if (!active) ctx.Fail("Linked outlab is deactivated.");
                }
            }
        };
    });

builder.Services.AddAuthorization();
builder.Services.AddHealthChecks();
builder.Services.AddControllers();

// CORS (restricted to configured frontend origins; trim trailing slashes; cache preflight 1h)
var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>()?
    .Where(o => !string.IsNullOrWhiteSpace(o))
    .Select(o => o.Trim().TrimEnd('/'))
    .Distinct(StringComparer.OrdinalIgnoreCase)
    .ToArray();
if (!builder.Environment.IsDevelopment() && (allowedOrigins == null || allowedOrigins.Length == 0 || allowedOrigins.Any(o => o.Contains("localhost", StringComparison.OrdinalIgnoreCase))))
    throw new InvalidOperationException("Cors:AllowedOrigins must be set to your live frontend domain in Production without localhost.");
allowedOrigins ??= new[] { "http://localhost:3000" };
builder.Services.AddCors(opts =>
{
    opts.AddPolicy("VMartFrontend", p =>
        p.WithOrigins(allowedOrigins)
         .AllowAnyHeader()
         .AllowAnyMethod()
         .AllowCredentials()
         .SetPreflightMaxAge(TimeSpan.FromHours(1)));
});

// Swagger / OpenAPI with Bearer JWT
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new OpenApiInfo
    {
        Title = "VMart API",
        Version = "v1",
        Description = "REST API for AVMLabs VMart (Admin, Lab, Outlab) with GST (18% on tests/services, per-item on materials), private report links, and audit logging."
    });
    var xmlPath = System.IO.Path.Combine(AppContext.BaseDirectory, "VMart.Api.xml");
    if (System.IO.File.Exists(xmlPath)) c.IncludeXmlComments(xmlPath);
    c.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
    {
        Name = "Authorization",
        Type = SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT",
        In = ParameterLocation.Header,
        Description = "Enter your JWT access token from /api/auth/login"
    });
    c.AddSecurityRequirement(new OpenApiSecurityRequirement
    {
        {
            new OpenApiSecurityScheme { Reference = new OpenApiReference { Type = ReferenceType.SecurityScheme, Id = "Bearer" } },
            Array.Empty<string>()
        }
    });
});

var app = builder.Build();

var fwdOpts = new ForwardedHeadersOptions
{
    ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto,
    ForwardLimit = 2
};
// Behind managed cloud TLS proxies (e.g., Render), trust the single immediate proxy hop
if (!app.Environment.IsDevelopment())
{
    fwdOpts.KnownNetworks.Clear();
    fwdOpts.KnownProxies.Clear();
}
app.UseForwardedHeaders(fwdOpts);

app.UseExceptionHandler(errApp =>
{
    errApp.Run(async ctx =>
    {
        ctx.Response.StatusCode = StatusCodes.Status500InternalServerError;
        ctx.Response.ContentType = "application/problem+json";
        await ctx.Response.WriteAsJsonAsync(new
        {
            type = "https://tools.ietf.org/html/rfc7231#section-6.6.1",
            title = "An unexpected server error occurred.",
            status = 500
        });
    });
});

// Security headers
app.Use(async (ctx, next) =>
{
    ctx.Response.Headers["X-Content-Type-Options"] = "nosniff";
    ctx.Response.Headers["X-Frame-Options"] = "DENY";
    ctx.Response.Headers["Referrer-Policy"] = "no-referrer";
    if (!ctx.Request.Path.StartsWithSegments("/swagger"))
        ctx.Response.Headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'";
    if (ctx.Request.Path.StartsWithSegments("/api"))
        ctx.Response.Headers["Cache-Control"] = "no-store";
    await next();
});

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI(c => c.SwaggerEndpoint("/swagger/v1/swagger.json", "VMart API v1"));

    // Auto-create schema & seed sample data in Development when PostgreSQL is reachable
    try
    {
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<VMartDbContext>();
        var creator = db.Database.GetService<Microsoft.EntityFrameworkCore.Storage.IRelationalDatabaseCreator>();
        try
        {
            await db.Database.ExecuteSqlRawAsync("SELECT 1 FROM categories LIMIT 1");
        }
        catch
        {
            await creator.CreateTablesAsync();
        }
        await VMartSeeder.SeedAsync(db);
    }
    catch (Exception ex)
    {
        app.Logger.LogWarning(ex, "Could not auto-connect to PostgreSQL on startup. Verify ConnectionStrings:DefaultConnection.");
    }
}
else
{
    app.UseHsts();
}

if (app.Environment.IsDevelopment() || !string.IsNullOrEmpty(builder.Configuration["ASPNETCORE_HTTPS_PORT"]))
    app.UseHttpsRedirection();
app.UseCors("VMartFrontend");
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();

// Live API request & status logging for Render Logs (never logs bodies, tokens, OTPs, or PII)
app.Use(async (ctx, next) =>
{
    var sw = System.Diagnostics.Stopwatch.StartNew();
    try
    {
        await next();
    }
    finally
    {
        sw.Stop();
        var userRole = ctx.User?.FindFirstValue(ClaimTypes.Role) ?? "Anon";
        var userId = ctx.User?.FindFirstValue(ClaimTypes.NameIdentifier) ?? "-";
        var path = ctx.Request.Path.Value ?? string.Empty;
        var isApi = path.StartsWith("/api", StringComparison.OrdinalIgnoreCase);
        var level = ctx.Response.StatusCode >= 500
            ? Microsoft.Extensions.Logging.LogLevel.Error
            : ctx.Response.StatusCode >= 400 && (isApi || ctx.Response.StatusCode != 404)
                ? Microsoft.Extensions.Logging.LogLevel.Warning
                : Microsoft.Extensions.Logging.LogLevel.Information;
        app.Logger.Log(level, "API {Method} {Path} -> {StatusCode} ({ElapsedMs}ms) [{Role}:{UserId}]",
            ctx.Request.Method, path, ctx.Response.StatusCode, sw.ElapsedMilliseconds, userRole, userId);
    }
});

app.MapHealthChecks("/health");
app.MapGet("/favicon.ico", () => Microsoft.AspNetCore.Http.Results.NoContent());
app.MapMethods("/", new[] { "GET", "HEAD" }, () => Microsoft.AspNetCore.Http.Results.Ok(new
{
    service = "VMart API",
    version = "v1",
    status = "Running",
    health = "/health",
    api = "/api/settings"
}));
app.MapGet("/api/settings", async (VMartDbContext db) =>
{
    var dict = await db.AppSettings.ToDictionaryAsync(s => s.Key, s => s.Value);
    var gstRaw = dict.GetValueOrDefault("DefaultTestGstRate", VMart.Core.Entities.VMartConstants.TestDefaultGst.ToString());
    var gstRate = decimal.TryParse(gstRaw, out var parsedGst) ? parsedGst : VMart.Core.Entities.VMartConstants.TestDefaultGst;
    return Microsoft.AspNetCore.Http.Results.Ok(new
    {
        sellerName = dict.GetValueOrDefault("SellerName", VMart.Core.Entities.VMartConstants.DefaultSellerName),
        sellerState = dict.GetValueOrDefault("SellerState", VMart.Core.Entities.VMartConstants.DefaultSellerState),
        logoUrl = dict.GetValueOrDefault("LogoUrl", VMart.Core.Entities.VMartConstants.DefaultLogoUrl),
        defaultTestGstRate = gstRate,
        defaultTestSacCode = dict.GetValueOrDefault("DefaultTestSacCode", VMart.Core.Entities.VMartConstants.TestDefaultSac)
    });
});
app.MapControllers();

app.Run();
