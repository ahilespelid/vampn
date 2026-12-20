using System.Text.Json;
using System.Text.RegularExpressions;

namespace Vampn.Core.Api;

/// <summary>
/// Код передачи ключа vampn из того, что дали: QR-код или ссылка (vampn://share/КОД, https://…/share/КОД, https://…/#share/КОД),
/// текст файла .vampn ({"format":"vampn-key","code":"vampn://share/…"}) или сам код. Как shareCodeFrom в мобильном vampn.
/// </summary>
public static partial class ShareCode
{
    public const string Prefix = "vampn://share/";

    [GeneratedRegex(@"^https?://[^/\s]+/(?:#)?share/([A-Za-z0-9_-]{16,64})/?$")]
    private static partial Regex Link();

    [GeneratedRegex(@"^[A-Za-z0-9_-]{16,64}$")]
    private static partial Regex Token();

    public static string? From(string? text)
    {
        var value = (text ?? "").Trim();
        if (value.StartsWith('{'))
        {
            try
            {
                using var doc = JsonDocument.Parse(value);
                var root = doc.RootElement;
                value = root.TryGetProperty("format", out var f) && f.GetString() == "vampn-key"
                        && root.TryGetProperty("code", out var c) && c.ValueKind == JsonValueKind.String
                    ? c.GetString()!.Trim()
                    : "";
            }
            catch (JsonException)
            {
                return null;
            }
        }
        var link = Link().Match(value);
        if (link.Success)
        {
            value = link.Groups[1].Value;
        }
        if (value.StartsWith(Prefix, StringComparison.Ordinal))
        {
            value = value[Prefix.Length..];
        }
        value = value.Trim('/');
        return Token().IsMatch(value) ? value : null;
    }

    /// <summary>Ссылка для друга: с vampn на Android откроет приложение, без него - кабинет на сайте.</summary>
    public static string WebLink(string server, string code) =>
        server.TrimEnd('/') + "/share/" + (code.StartsWith(Prefix, StringComparison.Ordinal) ? code[Prefix.Length..] : code);
}
