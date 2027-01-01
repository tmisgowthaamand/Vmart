using System;
using System.IO;
using SkiaSharp;

namespace VMart.Infrastructure.Services;

/// <summary>
/// BC-24: decodes an uploaded JPEG/PNG and encodes it again with SkiaSharp (MIT licence), so the stored file carries
/// only pixels: EXIF (GPS, camera, timestamps), XMP, comments and any trailing bytes are dropped. The EXIF orientation is
/// applied to the pixels first so photos keep their visible rotation. Decompression bombs are refused by a pixel limit
/// read from the header before decoding. The caller keeps its own type/magic-byte/size checks.
/// </summary>
public static class ImageSanitizer
{
    /// <summary>Largest accepted image (width x height), about 40 megapixels.</summary>
    public const long MaxPixels = 40_000_000;
    /// <summary>JPEG quality used for the re-encoded file.</summary>
    public const int JpegQuality = 90;

    /// <summary>
    /// Returns the re-encoded image in the same format (image/jpeg or image/png), or null when the bytes are not a
    /// decodable image of that type or are too large.
    /// </summary>
    public static byte[]? Reencode(byte[] input, string contentType)
    {
        var format = contentType switch
        {
            "image/jpeg" => SKEncodedImageFormat.Jpeg,
            "image/png" => SKEncodedImageFormat.Png,
            _ => (SKEncodedImageFormat?)null
        };
        if (format == null || input.Length == 0) return null;
        try
        {
            using var data = SKData.CreateCopy(input);
            using var codec = SKCodec.Create(data);
            if (codec == null || codec.EncodedFormat != format.Value) return null;
            var info = codec.Info;
            if (info.Width <= 0 || info.Height <= 0 || (long)info.Width * info.Height > MaxPixels) return null;

            using var decoded = SKBitmap.Decode(codec);
            if (decoded == null) return null;
            using var oriented = ApplyOrientation(decoded, codec.EncodedOrigin);
            using var image = SKImage.FromBitmap(oriented ?? decoded);
            using var encoded = image.Encode(format.Value, format == SKEncodedImageFormat.Jpeg ? JpegQuality : 100);
            return encoded?.ToArray();
        }
        catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or IOException)
        {
            return null;
        }
    }

    /// <summary>Returns a new bitmap with the EXIF orientation applied, or null when no change is needed.</summary>
    private static SKBitmap? ApplyOrientation(SKBitmap src, SKEncodedOrigin origin)
    {
        if (origin == SKEncodedOrigin.TopLeft) return null;
        float w = src.Width, h = src.Height;
        var swap = origin is SKEncodedOrigin.LeftTop or SKEncodedOrigin.RightTop or SKEncodedOrigin.RightBottom or SKEncodedOrigin.LeftBottom;
        // x' = ScaleX*x + SkewX*y + TransX ; y' = SkewY*x + ScaleY*y + TransY
        var m = origin switch
        {
            SKEncodedOrigin.TopRight => new SKMatrix(-1, 0, w, 0, 1, 0, 0, 0, 1),
            SKEncodedOrigin.BottomRight => new SKMatrix(-1, 0, w, 0, -1, h, 0, 0, 1),
            SKEncodedOrigin.BottomLeft => new SKMatrix(1, 0, 0, 0, -1, h, 0, 0, 1),
            SKEncodedOrigin.LeftTop => new SKMatrix(0, 1, 0, 1, 0, 0, 0, 0, 1),
            SKEncodedOrigin.RightTop => new SKMatrix(0, -1, h, 1, 0, 0, 0, 0, 1),
            SKEncodedOrigin.RightBottom => new SKMatrix(0, -1, h, -1, 0, w, 0, 0, 1),
            SKEncodedOrigin.LeftBottom => new SKMatrix(0, 1, 0, -1, 0, w, 0, 0, 1),
            _ => SKMatrix.Identity
        };
        var result = new SKBitmap(swap ? src.Height : src.Width, swap ? src.Width : src.Height, src.ColorType, src.AlphaType);
        using var canvas = new SKCanvas(result);
        canvas.Clear(SKColors.Transparent);
        canvas.SetMatrix(m);
        using var image = SKImage.FromBitmap(src);
        canvas.DrawImage(image, 0, 0, SKSamplingOptions.Default);
        canvas.Flush();
        return result;
    }
}
