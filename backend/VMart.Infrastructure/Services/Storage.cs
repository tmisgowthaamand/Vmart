using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Amazon;
using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;
using Azure;
using Azure.Storage.Blobs;
using Azure.Storage.Blobs.Models;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using VMart.Core.Interfaces;

namespace VMart.Infrastructure.Services;

/// <summary>
/// Private storage configuration (BA-05). Keys (names only):
/// Storage:Provider (Local | S3 | AzureBlob, default Local), Storage:AllowLocalInProduction (true only with a persistent disk),
/// Storage:PrivateRoot (Local), Storage:S3:BucketName, Storage:S3:Region, Storage:S3:ServiceUrl (S3-compatible endpoint, https),
/// Storage:S3:AccessKeyId, Storage:S3:SecretAccessKey (omit both to use the default AWS credential chain / IAM role),
/// Storage:S3:ForcePathStyle, Storage:S3:ServerSideEncryption (AES256 default | None for endpoints without SSE), Storage:S3:KeyPrefix,
/// Storage:AzureBlob:ConnectionString, Storage:AzureBlob:ContainerName.
/// </summary>
public sealed class StorageOptions
{
    public const string Local = "Local";
    public const string S3 = "S3";
    public const string AzureBlob = "AzureBlob";

    public string Provider { get; init; } = Local;
    public bool AllowLocalInProduction { get; init; }
    public string? PrivateRoot { get; init; }
    public string? S3BucketName { get; init; }
    public string? S3Region { get; init; }
    public string? S3ServiceUrl { get; init; }
    public string? S3AccessKeyId { get; init; }
    public string? S3SecretAccessKey { get; init; }
    public bool S3ForcePathStyle { get; init; }
    public string S3ServerSideEncryption { get; init; } = "AES256";
    public string S3KeyPrefix { get; init; } = string.Empty;
    public string? AzureConnectionString { get; init; }
    public string? AzureContainerName { get; init; }

    public static StorageOptions From(IConfiguration config)
    {
        static string? V(IConfiguration c, string k) => string.IsNullOrWhiteSpace(c[k]) ? null : c[k]!.Trim();
        var provider = V(config, "Storage:Provider") ?? Local;
        provider = new[] { Local, S3, AzureBlob }.FirstOrDefault(p => string.Equals(p, provider, StringComparison.OrdinalIgnoreCase)) ?? provider;
        var prefix = (V(config, "Storage:S3:KeyPrefix") ?? string.Empty).Trim('/');
        return new StorageOptions
        {
            Provider = provider,
            AllowLocalInProduction = string.Equals(config["Storage:AllowLocalInProduction"], "true", StringComparison.OrdinalIgnoreCase),
            PrivateRoot = V(config, "Storage:PrivateRoot"),
            S3BucketName = V(config, "Storage:S3:BucketName"),
            S3Region = V(config, "Storage:S3:Region"),
            S3ServiceUrl = V(config, "Storage:S3:ServiceUrl"),
            S3AccessKeyId = V(config, "Storage:S3:AccessKeyId"),
            S3SecretAccessKey = V(config, "Storage:S3:SecretAccessKey"),
            S3ForcePathStyle = string.Equals(config["Storage:S3:ForcePathStyle"], "true", StringComparison.OrdinalIgnoreCase),
            S3ServerSideEncryption = V(config, "Storage:S3:ServerSideEncryption") ?? "AES256",
            S3KeyPrefix = prefix.Length == 0 ? string.Empty : prefix + "/",
            AzureConnectionString = V(config, "Storage:AzureBlob:ConnectionString"),
            AzureContainerName = V(config, "Storage:AzureBlob:ContainerName")
        };
    }

    /// <summary>Startup validation. Never returns secret values.</summary>
    public List<string> Validate(IHostEnvironment env)
    {
        var errors = new List<string>();
        switch (Provider)
        {
            case Local:
                if (!env.IsDevelopment() && !AllowLocalInProduction)
                    errors.Add("Storage:Provider=Local is refused outside Development. Use S3 or AzureBlob, or set Storage:AllowLocalInProduction=true only with a persistent disk mounted at Storage:PrivateRoot.");
                if (!env.IsDevelopment() && AllowLocalInProduction && string.IsNullOrWhiteSpace(PrivateRoot))
                    errors.Add("Storage:PrivateRoot must point at the persistent disk when Storage:AllowLocalInProduction=true.");
                break;
            case S3:
                if (string.IsNullOrWhiteSpace(S3BucketName)) errors.Add("Storage:S3:BucketName is required for Storage:Provider=S3.");
                if (string.IsNullOrWhiteSpace(S3Region) && string.IsNullOrWhiteSpace(S3ServiceUrl))
                    errors.Add("Storage:S3:Region (AWS) or Storage:S3:ServiceUrl (S3-compatible) is required for Storage:Provider=S3.");
                if (!string.IsNullOrWhiteSpace(S3ServiceUrl) &&
                    (!Uri.TryCreate(S3ServiceUrl, UriKind.Absolute, out var u) || (u.Scheme != Uri.UriSchemeHttps && !env.IsDevelopment())))
                    errors.Add("Storage:S3:ServiceUrl must be an https:// URL.");
                if (string.IsNullOrWhiteSpace(S3AccessKeyId) != string.IsNullOrWhiteSpace(S3SecretAccessKey))
                    errors.Add("Storage:S3:AccessKeyId and Storage:S3:SecretAccessKey must be set together (or both omitted to use the IAM role).");
                if (S3ServerSideEncryption is not ("AES256" or "None"))
                    errors.Add("Storage:S3:ServerSideEncryption must be AES256 or None.");
                break;
            case AzureBlob:
                if (string.IsNullOrWhiteSpace(AzureConnectionString)) errors.Add("Storage:AzureBlob:ConnectionString is required for Storage:Provider=AzureBlob.");
                if (string.IsNullOrWhiteSpace(AzureContainerName)) errors.Add("Storage:AzureBlob:ContainerName is required for Storage:Provider=AzureBlob.");
                break;
            default:
                errors.Add("Storage:Provider must be Local, S3 or AzureBlob.");
                break;
        }
        return errors;
    }
}

/// <summary>Storage key format shared by every provider: "folder/&lt;32 hex&gt;.ext".</summary>
public static class StorageKeys
{
    private static readonly Regex KeyPattern = new("^[A-Za-z0-9_-]{1,40}/[a-f0-9]{32}(\\.[a-z0-9]{1,8})?$", RegexOptions.CultureInvariant);

    public static string NewKey(string folder, string fileName)
    {
        var safeFolder = new string((folder ?? string.Empty).Where(c => char.IsAsciiLetterOrDigit(c) || c == '-' || c == '_').Take(40).ToArray());
        if (safeFolder.Length == 0) safeFolder = "files";
        var ext = new string(Path.GetExtension(fileName ?? string.Empty).ToLowerInvariant().Where(c => c == '.' || char.IsAsciiLetterOrDigit(c)).Take(9).ToArray());
        if (ext.Length < 2 || ext[0] != '.' || ext.Count(c => c == '.') != 1) ext = string.Empty;
        return $"{safeFolder}/{Guid.NewGuid():N}{ext}";
    }

    /// <summary>True for keys created by <see cref="NewKey"/> (no traversal, no absolute paths).</summary>
    public static bool IsValid(string? key) => !string.IsNullOrWhiteSpace(key) && KeyPattern.IsMatch(key);

    public static string Require(string? key) =>
        IsValid(key) ? key! : throw new UnauthorizedAccessException("Invalid storage path.");
}

/// <summary>Local disk provider (Development, or Production on a persistent disk). Keeps the path-traversal guard.</summary>
public sealed class LocalFileStorageProvider : IFileStorageProvider
{
    private readonly string _root;

    public LocalFileStorageProvider(StorageOptions options, IHostEnvironment env)
    {
        _root = string.IsNullOrWhiteSpace(options.PrivateRoot)
            ? Path.GetFullPath(Path.Combine(env.ContentRootPath, "..", "private_storage"))
            : Path.GetFullPath(options.PrivateRoot);
        Directory.CreateDirectory(_root);
    }

    public string ProviderName => StorageOptions.Local;

    public async Task<string> SavePrivateFileAsync(string folder, string fileName, Stream content)
    {
        var key = StorageKeys.NewKey(folder, fileName);
        var full = ResolveSafePath(key);
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        await using var fs = new FileStream(full, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        await content.CopyToAsync(fs);
        return key;
    }

    public Task<(Stream Content, string FileName)?> OpenPrivateFileAsync(string storageKey)
    {
        var full = ResolveSafePath(storageKey);
        if (!File.Exists(full)) return Task.FromResult<(Stream, string)?>(null);
        Stream s = File.OpenRead(full);
        return Task.FromResult<(Stream, string)?>((s, Path.GetFileName(full)));
    }

    public Task DeleteIfExistsAsync(string? storageKey)
    {
        if (string.IsNullOrWhiteSpace(storageKey)) return Task.CompletedTask;
        var full = ResolveSafePath(storageKey);
        if (File.Exists(full)) File.Delete(full);
        return Task.CompletedTask;
    }

    private string ResolveSafePath(string key)
    {
        // Legacy keys (folder/guid.ext) pass this guard too; anything with traversal or an absolute path is refused.
        if (string.IsNullOrWhiteSpace(key) || Path.IsPathRooted(key) || key.Contains("..") || key.Contains('\\') || key.Contains(':'))
            throw new UnauthorizedAccessException("Invalid storage path.");
        var rootWithSep = _root.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
        var full = Path.GetFullPath(Path.Combine(_root, key.Replace('/', Path.DirectorySeparatorChar)));
        if (!full.StartsWith(rootWithSep, StringComparison.OrdinalIgnoreCase))
            throw new UnauthorizedAccessException("Invalid storage path.");
        return full;
    }
}

/// <summary>AWS S3 or any S3-compatible API (Storage:S3:ServiceUrl). Objects are written with server-side encryption AES256.</summary>
public sealed class S3FileStorageProvider : IFileStorageProvider, IDisposable
{
    private readonly AmazonS3Client _client;
    private readonly StorageOptions _o;

    public S3FileStorageProvider(StorageOptions options)
    {
        _o = options;
        var cfg = new AmazonS3Config();
        if (!string.IsNullOrWhiteSpace(options.S3ServiceUrl))
        {
            cfg.ServiceURL = options.S3ServiceUrl;
            if (!string.IsNullOrWhiteSpace(options.S3Region)) cfg.AuthenticationRegion = options.S3Region;
        }
        else
        {
            cfg.RegionEndpoint = RegionEndpoint.GetBySystemName(options.S3Region);
        }
        cfg.ForcePathStyle = options.S3ForcePathStyle;
        _client = string.IsNullOrWhiteSpace(options.S3AccessKeyId)
            ? new AmazonS3Client(cfg)
            : new AmazonS3Client(new BasicAWSCredentials(options.S3AccessKeyId, options.S3SecretAccessKey), cfg);
    }

    public string ProviderName => StorageOptions.S3;

    private string ObjectKey(string key) => _o.S3KeyPrefix + StorageKeys.Require(key);

    public async Task<string> SavePrivateFileAsync(string folder, string fileName, Stream content)
    {
        var key = StorageKeys.NewKey(folder, fileName);
        var req = new PutObjectRequest
        {
            BucketName = _o.S3BucketName,
            Key = ObjectKey(key),
            InputStream = content,
            AutoCloseStream = false,
            ContentType = "application/octet-stream"
        };
        if (_o.S3ServerSideEncryption == "AES256") req.ServerSideEncryptionMethod = ServerSideEncryptionMethod.AES256;
        await _client.PutObjectAsync(req);
        return key;
    }

    public async Task<(Stream Content, string FileName)?> OpenPrivateFileAsync(string storageKey)
    {
        try
        {
            using var res = await _client.GetObjectAsync(_o.S3BucketName, ObjectKey(storageKey));
            var ms = new MemoryStream();
            await res.ResponseStream.CopyToAsync(ms);
            ms.Position = 0;
            return (ms, Path.GetFileName(storageKey));
        }
        catch (AmazonS3Exception ex) when (ex.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }
    }

    public async Task DeleteIfExistsAsync(string? storageKey)
    {
        if (string.IsNullOrWhiteSpace(storageKey)) return;
        await _client.DeleteObjectAsync(_o.S3BucketName, ObjectKey(storageKey));
    }

    public void Dispose() => _client.Dispose();
}

/// <summary>Azure Blob Storage provider (private container; Azure encrypts at rest, files are additionally AES-GCM encrypted).</summary>
public sealed class AzureBlobFileStorageProvider : IFileStorageProvider
{
    private readonly BlobContainerClient _container;

    public AzureBlobFileStorageProvider(StorageOptions options)
    {
        _container = new BlobContainerClient(options.AzureConnectionString, options.AzureContainerName);
    }

    public string ProviderName => StorageOptions.AzureBlob;

    public async Task<string> SavePrivateFileAsync(string folder, string fileName, Stream content)
    {
        var key = StorageKeys.NewKey(folder, fileName);
        await _container.GetBlobClient(key).UploadAsync(content, new BlobUploadOptions
        {
            HttpHeaders = new BlobHttpHeaders { ContentType = "application/octet-stream" },
            // Never overwrite: keys are new GUIDs, so an existing blob means something is wrong.
            Conditions = new BlobRequestConditions { IfNoneMatch = ETag.All }
        });
        return key;
    }

    public async Task<(Stream Content, string FileName)?> OpenPrivateFileAsync(string storageKey)
    {
        try
        {
            var res = await _container.GetBlobClient(StorageKeys.Require(storageKey)).DownloadContentAsync();
            return (new MemoryStream(res.Value.Content.ToArray()), Path.GetFileName(storageKey));
        }
        catch (RequestFailedException ex) when (ex.Status == 404)
        {
            return null;
        }
    }

    public async Task DeleteIfExistsAsync(string? storageKey)
    {
        if (string.IsNullOrWhiteSpace(storageKey)) return;
        await _container.GetBlobClient(StorageKeys.Require(storageKey)).DeleteIfExistsAsync();
    }
}

/// <summary>
/// The registered <see cref="IFileStorageService"/> (BA-12): encrypts every new file with <see cref="FileCipher"/>
/// (AES-256-GCM, Security:FileEncryptionKey) before handing it to the provider, and decrypts on read.
/// Legacy files stored before this change (no VMEF header) are returned unchanged.
/// </summary>
public sealed class EncryptingFileStorageService : IFileStorageService
{
    /// <summary>Largest file accepted by the wrapper (uploads are capped at 10 MB by the controllers).</summary>
    public const long MaxFileBytes = 25L * 1024 * 1024;
    private readonly IFileStorageProvider _provider;
    private readonly FileCipher _cipher;

    public EncryptingFileStorageService(IFileStorageProvider provider, FileCipher cipher)
    {
        _provider = provider;
        _cipher = cipher;
    }

    public string ProviderName => _provider.ProviderName;

    public async Task<string> SavePrivateFileAsync(string folder, string fileName, Stream content)
    {
        using var ms = new MemoryStream();
        await content.CopyToAsync(ms);
        if (ms.Length > MaxFileBytes) throw new InvalidOperationException("File is too large.");
        var encrypted = _cipher.Encrypt(ms.GetBuffer().AsSpan(0, (int)ms.Length));
        using var enc = new MemoryStream(encrypted, writable: false);
        return await _provider.SavePrivateFileAsync(folder, fileName, enc);
    }

    public async Task<(Stream Content, string FileName)?> OpenPrivateFileAsync(string storageKey)
    {
        var file = await _provider.OpenPrivateFileAsync(storageKey);
        if (file == null) return null;
        byte[] stored;
        await using (var s = file.Value.Content)
        using (var ms = new MemoryStream())
        {
            await s.CopyToAsync(ms);
            stored = ms.ToArray();
        }
        return (new MemoryStream(_cipher.DecryptOrPassThrough(stored), writable: false), file.Value.FileName);
    }

    public Task DeleteIfExistsAsync(string? storageKey) => _provider.DeleteIfExistsAsync(storageKey);
}

/// <summary>
/// Resolves the 32-byte data keys (BA-12): Security:PiiEncryptionKey and Security:FileEncryptionKey, base64 of 32 random
/// bytes, required outside Development and different from each other. Development may derive stable dev keys from the
/// JWT signing key (a warning is logged); those keys must never protect real data.
/// </summary>
public sealed record DataProtectionKeys(byte[] PiiKey, byte[] FileKey, IReadOnlyList<string> Warnings)
{
    public const string PiiKeyName = "Security:PiiEncryptionKey";
    public const string FileKeyName = "Security:FileEncryptionKey";
    private static readonly byte[] Salt = Encoding.UTF8.GetBytes("vmart/dev-data-keys/v1");

    public static (DataProtectionKeys? Keys, List<string> Errors) Resolve(IConfiguration config, IHostEnvironment env, byte[] devSeed)
    {
        var errors = new List<string>();
        var warnings = new List<string>();
        byte[]? Read(string name, string label)
        {
            var raw = config[name];
            if (string.IsNullOrWhiteSpace(raw))
            {
                if (!env.IsDevelopment()) { errors.Add($"{name} is required outside Development (base64 of 32 random bytes)."); return null; }
                warnings.Add($"{name} not set; using a derived DEVELOPMENT key. Never use it for real data.");
                return HKDF.DeriveKey(HashAlgorithmName.SHA256, devSeed, 32, Salt, Encoding.UTF8.GetBytes(label));
            }
            try
            {
                var k = Convert.FromBase64String(raw.Trim());
                if (k.Length == 32) return k;
            }
            catch (FormatException) { }
            errors.Add($"{name} must be base64 of exactly 32 bytes.");
            return null;
        }
        var pii = Read(PiiKeyName, "vmart/dev-pii/v1");
        var file = Read(FileKeyName, "vmart/dev-file/v1");
        if (pii != null && file != null && CryptographicOperations.FixedTimeEquals(pii, file))
            errors.Add($"{PiiKeyName} and {FileKeyName} must be different keys.");
        return errors.Count > 0 || pii == null || file == null ? (null, errors) : (new DataProtectionKeys(pii, file, warnings), errors);
    }
}
