using System;
using System.Globalization;
using System.Net;
using System.Security.Claims;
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
using VMart.Api;
using VMart.Api.Controllers;
using VMart.Core.Interfaces;
using VMart.Infrastructure.Data;
using VMart.Infrastructure.Services;

// BA-14: "export-openapi <path>" writes swagger.json without a database or production secrets, so it runs with the
// Development environment (startup guards are for serving traffic; the command serves nothing and exits).
var exportOpenApi = ExportOpenApiCommand.IsInvoked(args);
var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    Args = args,
    EnvironmentName = exportOpenApi ? Environments.Development : null
});
var isDev = builder.Environment.IsDevelopment();
var config = builder.Configuration;

// ---------------- Startup guards (fail closed outside Development) ----------------
var startupErrors = SecurityKeyProvider.Validate(config, builder.Environment);
if (!isDev)
{
    // BA-08: the account selector lists every lab/outlab login ID; never allowed outside Development.
    if (string.Equals(config["AUTH_ENABLE_ACCOUNT_SELECTOR"], "true", StringComparison.OrdinalIgnoreCase))
        startupErrors.Add("AUTH_ENABLE_ACCOUNT_SELECTOR=true is not allowed outside Development.");
    // BA-10 / C11: unsigned payment webhooks are never accepted, so the secret must exist.
    if (string.IsNullOrWhiteSpace(config["PaymentGateway:WebhookSecret"]))
        startupErrors.Add("PaymentGateway:WebhookSecret is required outside Development.");
    // Login needs SMS OTP.
    if (TwoFactorOtpSender.GetApiKey(config) == null)
        startupErrors.Add("Sms:ApiKey (or SMS_API_KEY) is required outside Development.");
    // BA-28: host header allow-list.
    var allowedHosts = config["AllowedHosts"];
    if (string.IsNullOrWhiteSpace(allowedHosts) || allowedHosts.Split(';').Any(h => h.Trim() == "*"))
        startupErrors.Add("AllowedHosts must list the API host names (semicolon-separated, no '*') outside Development.");
}
// BC-02: payment gateway provider. "None" (default, no gateway named yet) makes online payment return 503;
// "Simulated" is a fake gateway refused outside Development.
var paymentOptions = PaymentGatewayOptions.From(config, builder.Environment);
startupErrors.AddRange(paymentOptions.Validate(builder.Environment));
// BC-03: GST invoice numbers must stay within 16 characters.
startupErrors.AddRange(DocumentNumberService.Validate(config));
// BA-05: private storage provider (Local | S3 | AzureBlob).
var storageOptions = StorageOptions.From(config);
startupErrors.AddRange(storageOptions.Validate(builder.Environment));
// BC-21: report links are short-lived (1-15 minutes, default 5) and single use.
var reportLinkMinutes = 5;
if (!string.IsNullOrWhiteSpace(config["Reports:LinkMinutes"]))
{
    if (!int.TryParse(config["Reports:LinkMinutes"], NumberStyles.None, CultureInfo.InvariantCulture, out reportLinkMinutes) || reportLinkMinutes is < 1 or > 15)
        startupErrors.Add("Reports:LinkMinutes must be a whole number from 1 to 15.");
}
// BA-06: Client Master integration (disabled until AVMLabs provides the API).
var clientMasterOptions = ClientMasterOptions.From(config);
startupErrors.AddRange(clientMasterOptions.Validate());
// Sign-in methods: PasswordOrOtp | PasswordAndOtp (default when missing). Any other value fails startup.
var authLoginOptions = AuthLoginOptions.From(config, startupErrors);
if (startupErrors.Count > 0)
    throw new InvalidOperationException("Startup configuration is invalid: " + string.Join(" ", startupErrors));

// Database (PostgreSQL) — fail closed in non-Development if missing
var connStr = config.GetConnectionString("DefaultConnection");
if (string.IsNullOrWhiteSpace(connStr))
{
    if (!isDev)
        throw new InvalidOperationException("ConnectionStrings:DefaultConnection is required in Production.");
    connStr = "Host=localhost;Port=5432;Database=vmart_dev;Username=postgres;Password=postgres";
}
builder.Services.AddDbContext<VMartDbContext>(opts => opts.UseNpgsql(connStr));

// ---------------- Rate limiting (BA-03, BA-21) ----------------
// Named policies are partitioned by user id when authenticated, else by client IP.
// CORS preflight (OPTIONS) and health checks are always exempt so browsers never get a 429 without CORS headers.
static string UserOrIpKey(HttpContext ctx)
{
    var uid = ctx.User?.FindFirstValue(ClaimTypes.NameIdentifier);
    return !string.IsNullOrEmpty(uid) ? "u:" + uid : "ip:" + (ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown");
}
static RateLimitPartition<string> FixedPerUserOrIp(HttpContext ctx, int permitPerMinute)
{
    if (HttpMethods.IsOptions(ctx.Request.Method))
        return RateLimitPartition.GetNoLimiter("preflight");
    return RateLimitPartition.GetFixedWindowLimiter(UserOrIpKey(ctx), _ => new FixedWindowRateLimiterOptions
    {
        PermitLimit = permitPerMinute,
        Window = TimeSpan.FromMinutes(1),
        QueueLimit = 0
    });
}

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
    // login / otp / password endpoints; AuthController adds a second limiter keyed by the submitted user code.
    opts.AddPolicy(RateLimitPolicies.Auth, ctx => FixedPerUserOrIp(ctx, 20));
    opts.AddPolicy(RateLimitPolicies.Accounts, ctx => FixedPerUserOrIp(ctx, 120));
    opts.AddPolicy(RateLimitPolicies.Payments, ctx => FixedPerUserOrIp(ctx, 10));
    opts.AddPolicy(RateLimitPolicies.Uploads, ctx => FixedPerUserOrIp(ctx, 20));
    opts.AddPolicy(RateLimitPolicies.Exports, ctx => FixedPerUserOrIp(ctx, 5));
    opts.AddPolicy(RateLimitPolicies.Webhook, ctx => FixedPerUserOrIp(ctx, 120));
});

// ---------------- Services ----------------
// One validated source for every signing/HMAC key (BA-19, BA-27). Constructing it here fails startup on weak secrets.
var securityKeys = new SecurityKeyProvider(config, builder.Environment);
// BA-12: data encryption keys (PII columns and stored files). Required outside Development.
var (dataKeys, dataKeyErrors) = DataProtectionKeys.Resolve(config, builder.Environment, securityKeys.JwtSigningKey);
if (dataKeys == null)
    throw new InvalidOperationException("Startup configuration is invalid: " + string.Join(" ", dataKeyErrors));
PiiProtector.Configure(dataKeys.PiiKey);
builder.Services.AddSingleton(securityKeys);
builder.Services.AddSingleton<ISecretHasher>(securityKeys);
builder.Services.AddSingleton<AuthUserCodeRateLimiter>();
builder.Services.AddSingleton(authLoginOptions);
builder.Services.AddScoped<ITokenService, JwtTokenService>();
builder.Services.AddScoped<IPasswordSetupService, PasswordSetupService>();
builder.Services.AddSingleton(storageOptions);
switch (storageOptions.Provider)
{
    case StorageOptions.S3: builder.Services.AddSingleton<IFileStorageProvider, S3FileStorageProvider>(); break;
    case StorageOptions.AzureBlob: builder.Services.AddSingleton<IFileStorageProvider, AzureBlobFileStorageProvider>(); break;
    default: builder.Services.AddSingleton<IFileStorageProvider, LocalFileStorageProvider>(); break;
}
// Every file is AES-256-GCM encrypted before it reaches the provider; legacy plain files are still readable.
var fileCipher = new FileCipher(dataKeys.FileKey);
builder.Services.AddSingleton<IFileStorageService>(sp => new EncryptingFileStorageService(sp.GetRequiredService<IFileStorageProvider>(), fileCipher));
builder.Services.AddSingleton(new ReportLinkOptions(TimeSpan.FromMinutes(reportLinkMinutes)));
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<IRequestInfo, HttpRequestInfo>();
builder.Services.AddSingleton<IExternalNotificationSender, NoopNotificationSender>();
builder.Services.AddSingleton(paymentOptions);
if (paymentOptions.Provider == VMart.Core.Entities.PaymentProviders.Simulated)
{
    // Development only (guarded above and in the SimulatedPaymentGateway constructor).
    builder.Services.AddScoped<IPaymentGatewayService, SimulatedPaymentGateway>();
}
else
{
    // Real gateway adapter goes here once the company names the gateway (register it with a non-logging HttpClient).
    builder.Services.AddScoped<IPaymentGatewayService, NotConfiguredPaymentGateway>();
}
builder.Services.AddScoped<DocumentNumberService>();
// BC-01 / BC-19: expires stale Created payments and unpaid pay-now orders every minute.
builder.Services.AddHostedService<PendingPaymentExpiryService>();
// BA-17: the 2Factor URL contains the API key and OTP, so never log this client's requests.
builder.Services.AddHttpClient<IOtpSender, TwoFactorOtpSender>().RemoveAllLoggers();
builder.Services.AddSingleton(clientMasterOptions);
builder.Services.AddHttpClient<IClientMasterClient, ClientMasterClient>();
builder.Services.AddScoped<IClientMasterSync, ClientMasterSyncService>();
if (clientMasterOptions.SyncIntervalMinutes > 0)
    builder.Services.AddHostedService<ClientMasterSyncHostedService>();
builder.Services.AddScoped<IAuditService, AuditService>();
builder.Services.AddSingleton<IInvoicePdfService, GstPdfService>();

// ---------------- JWT Authentication ----------------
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
            ValidIssuer = config["Jwt:Issuer"] ?? "VMart.Api",
            ValidAudience = config["Jwt:Audience"] ?? "VMart.Client",
            IssuerSigningKey = new SymmetricSecurityKey(securityKeys.JwtSigningKey)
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
                // BA-18: logout / password change bump TokenVersion, which invalidates earlier access tokens.
                var tv = ctx.Principal?.FindFirstValue(JwtTokenService.TokenVersionClaim);
                if (!int.TryParse(tv, NumberStyles.None, CultureInfo.InvariantCulture, out var version) || version != user.TokenVersion)
                {
                    ctx.Fail("Token has been revoked.");
                    return;
                }
                if (user.LockoutEndUtc.HasValue && user.LockoutEndUtc.Value > DateTime.UtcNow)
                {
                    ctx.Fail("User account is locked.");
                    return;
                }
                // BA-24: a Lab/Outlab user must be linked to an active lab/outlab.
                if (user.Role == VMart.Core.Entities.UserRoles.Lab)
                {
                    var active = !string.IsNullOrEmpty(user.LabId) &&
                                 await db.Labs.AsNoTracking().AnyAsync(l => l.Id == user.LabId && l.IsActive);
                    if (!active) ctx.Fail("Linked lab is deactivated.");
                }
                else if (user.Role == VMart.Core.Entities.UserRoles.Outlab)
                {
                    var active = !string.IsNullOrEmpty(user.OutlabId) &&
                                 await db.Outlabs.AsNoTracking().AnyAsync(o => o.Id == user.OutlabId && o.IsActive);
                    if (!active) ctx.Fail("Linked outlab is deactivated.");
                }
                else if (user.Role != VMart.Core.Entities.UserRoles.Admin)
                {
                    ctx.Fail("Unknown role.");
                }
            }
        };
    });

builder.Services.AddAuthorization();
builder.Services.AddHealthChecks();
builder.Services.AddControllers();
// BC-30: multipart bodies up to 11 MB (files are checked against 10 MB with a clear message in the controllers).
builder.Services.Configure<Microsoft.AspNetCore.Http.Features.FormOptions>(o => o.MultipartBodyLengthLimit = UploadLimits.MaxRequestBytes);

// BA-23: HSTS for one year including subdomains (applied outside Development).
builder.Services.AddHsts(o =>
{
    o.MaxAge = TimeSpan.FromDays(365);
    o.IncludeSubDomains = true;
});

// ---------------- CORS (BA-22) ----------------
var allowedOrigins = config.GetSection("Cors:AllowedOrigins").Get<string[]>()?
    .Where(o => !string.IsNullOrWhiteSpace(o))
    .Select(o => o.Trim().TrimEnd('/'))
    .Distinct(StringComparer.OrdinalIgnoreCase)
    .ToArray();
if (!isDev)
{
    if (allowedOrigins == null || allowedOrigins.Length == 0)
        throw new InvalidOperationException("Cors:AllowedOrigins must be set to the live frontend origin(s) outside Development.");
    foreach (var origin in allowedOrigins)
    {
        if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps)
            throw new InvalidOperationException("Cors:AllowedOrigins must use https:// origins outside Development.");
        var host = uri.IdnHost.Trim('[', ']');
        if (uri.IsLoopback || string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase) ||
            host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase) ||
            (IPAddress.TryParse(host, out var ip) && (IPAddress.IsLoopback(ip) || ip.Equals(IPAddress.Any) || ip.Equals(IPAddress.IPv6Any))))
            throw new InvalidOperationException("Cors:AllowedOrigins must not contain localhost or loopback addresses outside Development.");
    }
}
allowedOrigins ??= new[] { "http://localhost:3000" };
// FC-04: credentialed CORS (refresh cookie) needs explicit origins; a wildcard is never allowed with AllowCredentials.
if (allowedOrigins.Any(o => o.Contains('*')))
    throw new InvalidOperationException("Cors:AllowedOrigins must list exact origins (no '*') because the API allows credentials (refresh cookie).");
var cookieErrors = new List<string>();
var authCookieOptions = AuthCookieOptions.From(config, isDev, allowedOrigins, cookieErrors);
if (cookieErrors.Count > 0)
    throw new InvalidOperationException("Startup configuration is invalid: " + string.Join(" ", cookieErrors));
builder.Services.AddSingleton(authCookieOptions);
builder.Services.AddCors(opts =>
{
    opts.AddPolicy("VMartFrontend", p =>
        p.WithOrigins(allowedOrigins)
         .AllowAnyHeader()
         .AllowAnyMethod()
         .AllowCredentials()
         // BC-11: paging total and billing warning must be readable by the browser.
         .WithExposedHeaders("X-Total-Count", "X-Unread-Count", "X-VMart-Warning", "Content-Disposition")
         .SetPreflightMaxAge(TimeSpan.FromHours(1)));
});

// Cross-Origin-Resource-Policy value (BA-23). "same-site" by default; set "cross-origin" only if the frontend is on another site and embeds API resources.
var corp = config["Security:CrossOriginResourcePolicy"];
if (string.IsNullOrWhiteSpace(corp)) corp = "same-site";
if (corp is not ("same-origin" or "same-site" or "cross-origin"))
    throw new InvalidOperationException("Security:CrossOriginResourcePolicy must be same-origin, same-site or cross-origin.");

// Swagger / OpenAPI with Bearer JWT
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new OpenApiInfo
    {
        Title = "VMart API",
        Version = "v1",
        Description = "REST API for AVMLabs VMart (Admin, Lab, Outlab). Sign-in depends on Auth:LoginMode (GET /api/settings returns loginMode). PasswordOrOtp: POST /api/auth/login (user ID + password) returns tokens, or POST /api/auth/otp/request (user ID) then POST /api/auth/otp/verify (MFA ticket + SMS OTP). PasswordAndOtp: POST /api/auth/login returns an MFA ticket, then POST /api/auth/otp/verify."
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
        Description = "Enter the access token from /api/auth/login (PasswordOrOtp mode) or /api/auth/otp/verify"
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

foreach (var w in dataKeys.Warnings) app.Logger.LogWarning("{Warning}", w);
if (storageOptions.Provider == StorageOptions.Local && !app.Environment.IsDevelopment())
    app.Logger.LogWarning("Storage:Provider=Local in {Environment}: files live on the local disk at Storage:PrivateRoot; make sure it is a persistent, backed-up disk.", app.Environment.EnvironmentName);

if (exportOpenApi)
{
    Environment.ExitCode = ExportOpenApiCommand.Run(app.Services, args);
    return;
}
// BA-12: re-writes plain legacy patient phones / bank account numbers encrypted, then exits.
if (EncryptPiiCommand.IsInvoked(args))
{
    Environment.ExitCode = await EncryptPiiCommand.RunAsync(app.Services, args);
    return;
}

if (securityKeys.UsingEphemeralDevKey)
    app.Logger.LogWarning("Jwt:Secret not set in Development; using a random per-process signing key (tokens end on restart).");

// BA-30: one-time Admin bootstrap. Runs and exits without starting the web server.
if (BootstrapAdminCommand.IsInvoked(args))
{
    Environment.ExitCode = await BootstrapAdminCommand.RunAsync(app.Services, args);
    return;
}

// ---------------- Forwarded headers (BA-04) ----------------
// Only one proxy hop is honoured. If ForwardedHeaders:KnownNetworks (CIDR list) is set, only those proxies are trusted.
// Otherwise, outside Development, the single immediate hop (Render's proxy) is trusted; with ForwardLimit = 1 only the
// right-most X-Forwarded-For entry (added by that proxy) is used, so client-supplied values are ignored.
var fwdOpts = new ForwardedHeadersOptions
{
    ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto,
    ForwardLimit = 1
};
var knownNetworks = config.GetSection("ForwardedHeaders:KnownNetworks").Get<string[]>()?
    .Where(n => !string.IsNullOrWhiteSpace(n)).Select(n => n.Trim()).ToArray() ?? Array.Empty<string>();
if (knownNetworks.Length > 0)
{
    fwdOpts.KnownNetworks.Clear();
    fwdOpts.KnownProxies.Clear();
    foreach (var cidr in knownNetworks)
    {
        var parts = cidr.Split('/');
        if (parts.Length != 2 || !IPAddress.TryParse(parts[0], out var prefix) ||
            !int.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out var len) ||
            len < 0 || len > (prefix.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6 ? 128 : 32))
            throw new InvalidOperationException($"ForwardedHeaders:KnownNetworks entry '{cidr}' is not a valid CIDR.");
        fwdOpts.KnownNetworks.Add(new Microsoft.AspNetCore.HttpOverrides.IPNetwork(prefix, len));
    }
}
else if (!app.Environment.IsDevelopment())
{
    fwdOpts.KnownNetworks.Clear();
    fwdOpts.KnownProxies.Clear();
}
app.UseForwardedHeaders(fwdOpts);

app.UseExceptionHandler(errApp =>
{
    errApp.Run(async ctx =>
    {
        // BC-27: concurrent edits (row version) and unique-key duplicates are conflicts, not server errors.
        var error = ctx.Features.Get<Microsoft.AspNetCore.Diagnostics.IExceptionHandlerFeature>()?.Error;
        string? conflict = error switch
        {
            DbUpdateConcurrencyException => "This record was changed by someone else at the same time. Reload and try again.",
            DbUpdateException { InnerException: Npgsql.PostgresException { SqlState: Npgsql.PostgresErrorCodes.UniqueViolation } } =>
                "A record with the same identifier already exists.",
            _ => null
        };
        if (conflict != null)
        {
            ctx.Response.StatusCode = StatusCodes.Status409Conflict;
            ctx.Response.ContentType = "application/json";
            await ctx.Response.WriteAsJsonAsync(new { message = conflict });
            return;
        }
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
    ctx.Response.Headers["Permissions-Policy"] = "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()";
    ctx.Response.Headers["Cross-Origin-Resource-Policy"] = corp;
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

app.UseCors("VMartFrontend");
if (!app.Environment.IsDevelopment() && !string.IsNullOrEmpty(config["ASPNETCORE_HTTPS_PORT"]))
    app.UseHttpsRedirection();
// Authentication runs before the rate limiter so named policies can partition by user id.
app.UseAuthentication();
app.UseRateLimiter();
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
app.MapControllers();

app.Run();
