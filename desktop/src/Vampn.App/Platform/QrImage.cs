using SkiaSharp;
using ZXing;

namespace Vampn.App.Platform;

/// <summary>QR-код ключа с картинки (скриншот письма vampn, фото экрана телефона).</summary>
internal static class QrImage
{
    public static string? Decode(string path)
    {
        using var source = SKBitmap.Decode(path);
        if (source is null)
        {
            return null;
        }
        // Слишком большие фото уменьшаем: QR читается лучше, а память не тратится.
        var scale = Math.Min(1.0, 1600.0 / Math.Max(source.Width, source.Height));
        var info = new SKImageInfo((int)(source.Width * scale), (int)(source.Height * scale), SKColorType.Bgra8888, SKAlphaType.Premul);
        using var bitmap = new SKBitmap(info);
        source.ScalePixels(bitmap, SKFilterQuality.Medium);
        var bytes = bitmap.Bytes;
        var lum = new RGBLuminanceSource(bytes, bitmap.Width, bitmap.Height, RGBLuminanceSource.BitmapFormat.BGRA32);
        var reader = new BarcodeReaderGeneric
        {
            AutoRotate = true,
            Options = { TryHarder = true, PossibleFormats = [BarcodeFormat.QR_CODE] },
        };
        return reader.Decode(lum)?.Text;
    }
}
