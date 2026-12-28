using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;

namespace Vampn.Core.Routing;

/// <summary>Проверка и приведение значений записей: домен, IP/подсеть, программа -> выражения для ядра.</summary>
public static partial class RuleValues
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
    /// Программа из Microsoft Store - весь её пакет, см. <see cref="PackageRegex"/>. Номер версии в имени папки («app-1.0.9») - любой:
    /// после обновления запись продолжает работать.
    /// macOS: программа .app целиком вместе с её вспомогательными процессами «^/Applications/App\.app/».
    /// </summary>
    public static string AppRegex(string value, bool windows)
    {
        var v = value.Trim();
        if (windows)
        {
            v = v.Replace('/', '\\');
            if (!v.Contains('\\'))
            {
                return "(?i)\\\\" + Escape(v) + "$";
            }
            return PackageRegex(v) ?? "(?i)^" + string.Join("\\\\", v.Split('\\').Select(VersionedPart).SkipLast(1).Append(FilePart(v))) + "$";
        }
        if (v.EndsWith(".app", StringComparison.OrdinalIgnoreCase) || v.EndsWith(".app/", StringComparison.OrdinalIgnoreCase))
        {
            return MacAppRegex(v.TrimEnd('/'));
        }
        return v.Contains('/') ? "^" + Escape(v) + "$" : "/" + Escape(v) + "$";
    }

    /// <summary>
    /// Программа из Microsoft Store лежит в «WindowsApps\Имя_версия_x64__издатель»: папка меняется с каждым обновлением, а рядом с главным
    /// файлом работают другие процессы (codex.exe у Codex). Поэтому запись берёт весь пакет любой версии, его среду выполнения
    /// (отдельный пакет «Имя...Runtime...») и программы из его папок данных «Имя_издатель» (движок Claude Code у Claude).
    /// null - это не программа из Store.
    /// </summary>
    private static string? PackageRegex(string path)
    {
        var m = StorePackage().Match(path);
        if (!m.Success)
        {
            return null;
        }
        var name = Escape(m.Groups["name"].Value);
        var publisher = Escape(m.Groups["publisher"].Value);
        return $@"(?i)^[a-z]:\\(?:.*\\)?WindowsApps\\(?:{name}_[^\\]*_{publisher}|{name}[a-z]*Runtime[^\\]*)\\|^[a-z]:\\.*\\{name}_{publisher}\\";
    }

    [GeneratedRegex(@"\\WindowsApps\\(?<name>[^\\_]+)_\d[^\\]*_(?<publisher>[a-z0-9]+)\\", RegexOptions.IgnoreCase)]
    private static partial Regex StorePackage();

    /// <summary>
    /// Имя файла программы. Ярлык сайта-приложения (Telegram, YouTube) из браузера ведёт на запускалку «*_proxy.exe», а в сеть ходит сам
    /// браузер из той же папки: запись берёт и его, иначе она не действует. Отделить одно такое приложение от браузера нельзя, процесс у них один.
    /// </summary>
    private static string FilePart(string path)
    {
        var file = path[(path.LastIndexOf('\\') + 1)..];
        return file.ToLowerInvariant() switch
        {
            "browser_proxy.exe" => @"browser(?:_proxy)?\.exe",
            "msedge_proxy.exe" => @"msedge(?:_proxy)?\.exe",
            "chrome_proxy.exe" => @"(?:chrome(?:_proxy)?|brave)\.exe",   // Brave кладёт запускалку с именем Chrome
            _ => Escape(file),
        };
    }

    /// <summary>
    /// Программа macOS - вся её папка .app. Два исключения, у которых в сеть ходит процесс из другого места:
    /// - Safari: сеть у системного com.apple.WebKit.Networking, а сам Safari лежит в /System/.../Cryptexes, /Applications/Safari.app - ссылка туда
    ///   (проверено на macOS 15). Этот же процесс обслуживает страницы внутри других программ, отделить их нельзя;
    /// - сайт-приложение из браузера («Chrome Apps.localized/Telegram.app»): в сеть ходит сам браузер.
    /// </summary>
    private static string MacAppRegex(string app)
    {
        if (app.EndsWith("/Applications/Safari.app", StringComparison.OrdinalIgnoreCase))
        {
            const string system = "^/System/(?:Library|Cryptexes|Volumes/Preboot/Cryptexes)/";
            return @"^/Applications/Safari\.app/|" + system + @".*(?:/Applications/Safari\.app/|/com\.apple\.(?:WebKit\.Networking|Safari\.SearchHelper)\.xpc/)";
        }
        var own = "^" + Escape(app) + "/";
        var m = BrowserApps().Match(app);
        if (!m.Success)
        {
            return own;
        }
        var browser = m.Groups["name"].Value switch
        {
            "Chrome" => "Google Chrome",
            "Edge" => "Microsoft Edge",
            var name => name,
        };
        return own + "|/Applications/" + Escape(browser) + @"\.app/";
    }

    [GeneratedRegex(@"/Applications/(?<name>[^/]+) Apps(?:\.localized)?/[^/]+\.app$")]
    private static partial Regex BrowserApps();

    private static string VersionedPart(string part)
    {
        var m = VersionFolder().Match(part);
        return m.Success ? Escape(m.Groups["prefix"].Value) + @"\d[^\\]*" : Escape(part);
    }

    [GeneratedRegex(@"^(?<prefix>(?:app-|v)?)\d+(?:\.\d+)+$", RegexOptions.IgnoreCase)]
    private static partial Regex VersionFolder();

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
