using SkiaSharp;
using ZXing;

namespace Vampn.App.Platform;

/// <summary>QR-код ключа: прочитать с картинки (скриншот письма vampn, фото экрана телефона) и нарисовать свой.</summary>
internal static class QrImage
{
    /// <summary>PNG с QR-кодом text: тёмные модули на светлом, с полями (его сканирует телефон).</summary>
    public static byte[] Encode(string text, int size = 560)
    {
        var writer = new BarcodeWriterPixelData
        {
            Format = BarcodeFormat.QR_CODE,
            Options = new ZXing.QrCode.QrCodeEncodingOptions { Width = size, Height = size, Margin = 2, CharacterSet = "UTF-8" },
        };
        var data = writer.Write(text);
        var info = new SKImageInfo(data.Width, data.Height, SKColorType.Bgra8888, SKAlphaType.Premul);
        using var bitmap = new SKBitmap(info);
        System.Runtime.InteropServices.Marshal.Copy(data.Pixels, 0, bitmap.GetPixels(), data.Pixels.Length);
        using var image = SKImage.FromBitmap(bitmap);
        using var png = image.Encode(SKEncodedImageFormat.Png, 100);
        return png.ToArray();
    }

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
