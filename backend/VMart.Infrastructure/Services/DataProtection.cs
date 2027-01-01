using System;
using System.Security.Cryptography;
using System.Text;

namespace VMart.Infrastructure.Services;

/// <summary>
/// AES-256-GCM encryption of patient PII columns (BA-12). Used by the EF value converter on TestOrder.PatientPhone.
/// Stored form: "enc:v1:" + base64(nonce[12] | ciphertext | tag[16]). Values without the prefix are legacy plain text
/// and are returned unchanged (the encrypt-pii command re-writes them encrypted). Empty strings stay empty.
/// Static because EF builds value converters once per model; configured at startup from Security:PiiEncryptionKey.
/// </summary>
public static class PiiProtector
{
    public const string Prefix = "enc:v1:";
    private const int NonceSize = 12;
    private const int TagSize = 16;
    private static readonly byte[] Aad = Encoding.ASCII.GetBytes("vmart/pii/v1");
    private static byte[]? _key;

    /// <summary>True once <see cref="Configure"/> has run.</summary>
    public static bool IsConfigured => _key != null;

    /// <summary>Sets the 32-byte key. Called once at startup.</summary>
    public static void Configure(byte[] key)
    {
        if (key == null || key.Length != 32) throw new ArgumentException("PII key must be 32 bytes.", nameof(key));
        _key = (byte[])key.Clone();
    }

    /// <summary>True when the stored value is in the encrypted format.</summary>
    public static bool IsProtected(string? value) => value != null && value.StartsWith(Prefix, StringComparison.Ordinal);

    public static string Protect(string value)
    {
        if (string.IsNullOrEmpty(value) || IsProtected(value)) return value ?? string.Empty;
        var key = _key ?? throw new InvalidOperationException("PII encryption key is not configured.");
        var plain = Encoding.UTF8.GetBytes(value);
        var output = new byte[NonceSize + plain.Length + TagSize];
        var nonce = output.AsSpan(0, NonceSize);
        RandomNumberGenerator.Fill(nonce);
        using var aes = new AesGcm(key, TagSize);
        aes.Encrypt(nonce, plain, output.AsSpan(NonceSize, plain.Length), output.AsSpan(NonceSize + plain.Length, TagSize), Aad);
        return Prefix + Convert.ToBase64String(output);
    }

    public static string Unprotect(string value)
    {
        if (!IsProtected(value)) return value ?? string.Empty;
        var key = _key ?? throw new InvalidOperationException("PII encryption key is not configured.");
        var data = Convert.FromBase64String(value.Substring(Prefix.Length));
        if (data.Length < NonceSize + TagSize) throw new CryptographicException("Encrypted value is too short.");
        var cipherLen = data.Length - NonceSize - TagSize;
        var plain = new byte[cipherLen];
        using var aes = new AesGcm(key, TagSize);
        aes.Decrypt(data.AsSpan(0, NonceSize), data.AsSpan(NonceSize, cipherLen), data.AsSpan(NonceSize + cipherLen, TagSize), plain, Aad);
        return Encoding.UTF8.GetString(plain);
    }
}

/// <summary>
/// AES-256-GCM encryption of stored files (BA-12). Format v1: "VMEF" | 0x01 | nonce[12] | tag[16] | ciphertext.
/// Files that do not start with the header (uploaded before this change) are returned as they are.
/// </summary>
public sealed class FileCipher
{
    private static readonly byte[] Magic = { (byte)'V', (byte)'M', (byte)'E', (byte)'F', 0x01 };
    private static readonly byte[] Aad = Encoding.ASCII.GetBytes("vmart/file/v1");
    private const int NonceSize = 12;
    private const int TagSize = 16;
    private readonly byte[] _key;

    public FileCipher(byte[] key)
    {
        if (key == null || key.Length != 32) throw new ArgumentException("File key must be 32 bytes.", nameof(key));
        _key = (byte[])key.Clone();
    }

    public static bool IsEncrypted(ReadOnlySpan<byte> data) => data.Length >= Magic.Length && data[..Magic.Length].SequenceEqual(Magic);

    public byte[] Encrypt(ReadOnlySpan<byte> plain)
    {
        var headerLen = Magic.Length + NonceSize + TagSize;
        var output = new byte[headerLen + plain.Length];
        Magic.CopyTo(output, 0);
        var nonce = output.AsSpan(Magic.Length, NonceSize);
        RandomNumberGenerator.Fill(nonce);
        using var aes = new AesGcm(_key, TagSize);
        aes.Encrypt(nonce, plain, output.AsSpan(headerLen), output.AsSpan(Magic.Length + NonceSize, TagSize), Aad);
        return output;
    }

    /// <summary>Decrypts a v1 file; returns legacy (unencrypted) content unchanged.</summary>
    public byte[] DecryptOrPassThrough(byte[] stored)
    {
        if (!IsEncrypted(stored)) return stored;
        var headerLen = Magic.Length + NonceSize + TagSize;
        if (stored.Length < headerLen) throw new CryptographicException("Encrypted file is truncated.");
        var plain = new byte[stored.Length - headerLen];
        using var aes = new AesGcm(_key, TagSize);
        aes.Decrypt(stored.AsSpan(Magic.Length, NonceSize), stored.AsSpan(headerLen), stored.AsSpan(Magic.Length + NonceSize, TagSize), plain, Aad);
        return plain;
    }
}
