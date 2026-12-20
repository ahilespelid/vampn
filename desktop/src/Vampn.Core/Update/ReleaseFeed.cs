using System.Text.Json;

namespace Vampn.Core.Update;

/// <summary>
/// Выпуски десктопа на GitHub: тег desktop-vX.Y.Z, в выпуске установщики и SHA256SUMS (их собирает desktop-release.yml).
/// </summary>
public static class UpdatePlatform
{
    public const string Repo = "ahilespelid/vampn";
    public const string TagPrefix = "desktop-v";
    public const string SumsName = "SHA256SUMS";

    /// <summary>Сборка этой машины: win-x64, osx-arm64 или osx-x64; null - для этой системы выпусков нет.</summary>
    public static string? Current =>
        OperatingSystem.IsWindows() ? "win-x64"
        : OperatingSystem.IsMacOS() ? System.Runtime.InteropServices.RuntimeInformation.ProcessArchitecture == System.Runtime.InteropServices.Architecture.Arm64 ? "osx-arm64" : "osx-x64"
        : null;

    /// <summary>Имя файла в выпуске: как его называют windows.yml (Inno Setup) и build-pkg.sh.</summary>
    public static string AssetName(AppVersion v, string platform) => platform switch
    {
        "win-x64" => $"vampn-setup-{v}.exe",
        "osx-arm64" or "osx-x64" => $"vampn-{v}-{platform}.pkg",
        _ => throw new ArgumentException($"нет выпусков для «{platform}»", nameof(platform)),
    };

    public static string ReleasesUrl => $"https://api.github.com/repos/{Repo}/releases?per_page=30";

    /// <summary>Платформа в API сервера vampn (/v1/app/latest): windows, macos-arm64, macos-x64.</summary>
    public static string ServerPlatform(string platform) => platform switch
    {
        "win-x64" => "windows",
        "osx-arm64" => "macos-arm64",
        "osx-x64" => "macos-x64",
        _ => platform,
    };
}

/// <summary>Новая версия, которую можно поставить: файл для этой машины и контрольные суммы выпуска.</summary>
public sealed class UpdateCandidate
{
    public AppVersion Version { get; init; }
    public string Tag { get; init; } = "";
    public string Title { get; init; } = "";
    public string Notes { get; init; } = "";
    public string PageUrl { get; init; } = "";
    public string AssetName { get; init; } = "";
    public string AssetUrl { get; init; } = "";
    public long AssetSize { get; init; }
    /// <summary>SHA-256, который GitHub сам посчитал при загрузке файла (поле digest), если он есть.</summary>
    public string? AssetDigest { get; init; }
    public string SumsUrl { get; init; } = "";
    /// <summary>
    /// Выпуск пришёл через сервер vampn (GitHub не открылся): сервер уже сверил файл с SHA256SUMS выпуска,
    /// его сумма - здесь, файл качается с сервера и сверяется с ней.
    /// </summary>
    public string? ServerSha256 { get; init; }
}

public static class ReleaseFeed
{
    private const int NotesMax = 2000;

    /// <summary>
    /// Из ответа GET /repos/{Repo}/releases - самый новый выпуск десктопа новее current, в котором есть файл для platform и SHA256SUMS.
    /// Черновики, предварительные выпуски, чужие теги и выпуски без нужных файлов пропускаются. Нет такого - null.
    /// </summary>
    public static UpdateCandidate? Pick(string json, AppVersion current, string platform)
    {
        using var doc = JsonDocument.Parse(json);
        if (doc.RootElement.ValueKind != JsonValueKind.Array)
        {
            throw new InvalidDataException(Message(doc.RootElement) ?? "GitHub вернул не список выпусков");
        }
        UpdateCandidate? best = null;
        foreach (var r in doc.RootElement.EnumerateArray())
        {
            if (Bool(r, "draft") || Bool(r, "prerelease"))
            {
                continue;
            }
            var tag = Str(r, "tag_name") ?? "";
            if (!tag.StartsWith(UpdatePlatform.TagPrefix, StringComparison.Ordinal)
                || !AppVersion.TryParse(tag[UpdatePlatform.TagPrefix.Length..], out var v)
                || v <= current || (best is not null && v <= best.Version))
            {
                continue;
            }
            var want = UpdatePlatform.AssetName(v, platform);
            JsonElement? asset = null, sums = null;
            if (r.TryGetProperty("assets", out var assets) && assets.ValueKind == JsonValueKind.Array)
            {
                foreach (var a in assets.EnumerateArray())
                {
                    var name = Str(a, "name");
                    if (name == want)
                    {
                        asset = a;
                    }
                    else if (name == UpdatePlatform.SumsName)
                    {
                        sums = a;
                    }
                }
            }
            if (asset is not { } f || sums is not { } s || Str(f, "browser_download_url") is not { } url || Str(s, "browser_download_url") is not { } sumsUrl
                || !IsGitHubHttps(url) || !IsGitHubHttps(sumsUrl))
            {
                continue;
            }
            var notes = Str(r, "body") ?? "";
            best = new UpdateCandidate
            {
                Version = v,
                Tag = tag,
                Title = Str(r, "name") is { Length: > 0 } t ? t : tag,
                Notes = notes.Length > NotesMax ? notes[..NotesMax] + "…" : notes,
                PageUrl = Str(r, "html_url") ?? "",
                AssetName = want,
                AssetUrl = url,
                AssetSize = f.TryGetProperty("size", out var size) && size.TryGetInt64(out var n) ? n : 0,
                AssetDigest = Digest(Str(f, "digest")),
                SumsUrl = sumsUrl,
            };
        }
        return best;
    }

    /// <summary>Файлы выпуска качаются только с GitHub по https (ссылка ведёт на github.com, оттуда - на его хранилище).</summary>
    private static bool IsGitHubHttps(string url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme == Uri.UriSchemeHttps
        && (u.Host == "github.com" || u.Host.EndsWith(".githubusercontent.com", StringComparison.Ordinal));

    /// <summary>«sha256:HEX» -> hex в нижнем регистре; другое - null.</summary>
    private static string? Digest(string? digest) =>
        digest is { Length: 71 } && digest.StartsWith("sha256:", StringComparison.Ordinal) && Sha256Sums.IsHex(digest[7..]) ? digest[7..].ToLowerInvariant() : null;

    private static string? Message(JsonElement e) => e.ValueKind == JsonValueKind.Object ? Str(e, "message") : null;

    private static string? Str(JsonElement e, string name) =>
        e.TryGetProperty(name, out var p) && p.ValueKind == JsonValueKind.String ? p.GetString() : null;

    private static bool Bool(JsonElement e, string name) => e.TryGetProperty(name, out var p) && p.ValueKind == JsonValueKind.True;
}

/// <summary>Файл SHA256SUMS (как пишет sha256sum): «HEX  имя» или «HEX *имя» в строке.</summary>
public static class Sha256Sums
{
    public static Dictionary<string, string> Parse(string text)
    {
        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var raw in text.Split('\n'))
        {
            var line = raw.TrimEnd('\r').Trim();
            if (line.Length < 66 || line.StartsWith('#'))
            {
                continue;
            }
            var hex = line[..64];
            var rest = line[64..];
            if (!IsHex(hex) || rest.Length < 2 || rest[0] != ' ')
            {
                continue;
            }
            var name = rest[1] is ' ' or '*' ? rest[2..] : rest[1..];
            if (name.Length > 0)
            {
                result[name] = hex.ToLowerInvariant();
            }
        }
        return result;
    }

    public static bool IsHex(string s) => s.Length == 64 && s.All(char.IsAsciiHexDigit);
}
