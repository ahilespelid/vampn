using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Text;

namespace Vampn.Core.Routing;

/// <summary>Проверка и приведение значений записей: домен, IP/подсеть, программа -> выражения для ядра.</summary>
public static class RuleValues
{
    private static readonly IdnMapping Idn = new();

    /// <summary>
    /// Домен из того, что вставил человек: «https://www.YouTube.com/watch?v=1» -> «www.youtube.com»,
    /// «*.youtube.com» и «.youtube.com» -> «youtube.com». Совпадение по суффиксу: youtube.com берёт и m.youtube.com.
    /// </summary>
    public static string? NormalizeDomain(string raw)
    {
        var s = raw.Trim().ToLowerInvariant();
        var scheme = s.IndexOf("://", StringComparison.Ordinal);
        if (scheme >= 0)
        {
            s = s[(scheme + 3)..];
        }
        var cut = s.IndexOfAny(['/', '?', '#']);
        if (cut >= 0)
        {
            s = s[..cut];
        }
        var at = s.LastIndexOf('@');
        if (at >= 0)
        {
            s = s[(at + 1)..];
        }
        if (s.Contains(':') && !s.Contains("::"))
        {
            s = s[..s.IndexOf(':')];
        }
        s = s.TrimStart('*').Trim('.');
        if (s.Length == 0 || s.Contains(' ') || IPAddress.TryParse(s, out _))
        {
            return null;
        }
        try
        {
            s = Idn.GetAscii(s);
        }
        catch (ArgumentException)
        {
            return null;
        }
        return s.Split('.').All(label => label.Length is > 0 and <= 63) && s.Contains('.') ? s : null;
    }

    /// <summary>IP или подсеть: «1.2.3.4» -> «1.2.3.4/32», «2001:db8::1» -> «/128», «10.0.0.0/8» как есть.</summary>
    public static string? NormalizeCidr(string raw)
    {
        var s = raw.Trim();
        var slash = s.IndexOf('/');
        var ipPart = slash < 0 ? s : s[..slash];
        if (!IPAddress.TryParse(ipPart, out var ip))
        {
            return null;
        }
        var max = ip.AddressFamily == AddressFamily.InterNetwork ? 32 : 128;
        var prefix = max;
        if (slash >= 0 && (!int.TryParse(s[(slash + 1)..], NumberStyles.Integer, CultureInfo.InvariantCulture, out prefix) || prefix < 0 || prefix > max))
        {
            return null;
        }
        return $"{ip}/{prefix}";
    }

    /// <summary>
    /// Выражение (RE2, как в Go) для правила ядра process_path_regex.
    /// Windows: путь без учёта регистра «(?i)^C:\\...\\app\.exe$» или только имя «(?i)\\app\.exe$».
    /// macOS: программа .app целиком вместе с её вспомогательными процессами «^/Applications/App\.app/».
    /// </summary>
    public static string AppRegex(string value, bool windows)
    {
        var v = value.Trim();
        if (windows)
        {
            v = v.Replace('/', '\\');
            return v.Contains('\\') ? "(?i)^" + Escape(v) + "$" : "(?i)\\\\" + Escape(v) + "$";
        }
        if (v.EndsWith(".app", StringComparison.OrdinalIgnoreCase) || v.EndsWith(".app/", StringComparison.OrdinalIgnoreCase))
        {
            return "^" + Escape(v.TrimEnd('/')) + "/";
        }
        return v.Contains('/') ? "^" + Escape(v) + "$" : "/" + Escape(v) + "$";
    }

    /// <summary>Экранирование для RE2: только метасимволы (пробел и прочее RE2 не любит экранированными).</summary>
    public static string Escape(string text)
    {
        var sb = new StringBuilder(text.Length + 8);
        foreach (var c in text)
        {
            if ("\\.+*?()|[]{}^$".Contains(c))
            {
                sb.Append('\\');
            }
            sb.Append(c);
        }
        return sb.ToString();
    }

    /// <summary>Имя программы для показа: «Telegram» из «C:\...\Telegram.exe» или «/Applications/Telegram.app».</summary>
    public static string AppTitle(string value)
    {
        var v = value.Trim().TrimEnd('/', '\\');
        var name = v[(v.LastIndexOfAny(['/', '\\']) + 1)..];
        foreach (var ext in new[] { ".exe", ".app" })
        {
            if (name.EndsWith(ext, StringComparison.OrdinalIgnoreCase))
            {
                name = name[..^ext.Length];
            }
        }
        return name.Length > 0 ? name : value;
    }
}
