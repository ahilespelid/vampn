using System.Text.Json;
using System.Text.Json.Nodes;

namespace Vampn.Core.Keys;

/// <summary>
/// Разбор всего, что человек может вставить как ключ: файл .conf (AmneziaWG/WireGuard), vpn:// (AmneziaVPN, vampn),
/// ссылки vless://, vmess://, trojan://, ss://, hysteria2://, tuic://, anytls://, socks://, wireguard:// (по одной в строке),
/// содержимое подписки (base64 или строки), JSON sing-box (outbound или конфиг с outbounds) и JSON Xray.
/// </summary>
public static class KeyParser
{
    private static readonly string[] SingBoxTypes =
        ["vless", "vmess", "trojan", "shadowsocks", "hysteria2", "hysteria", "tuic", "anytls", "socks", "http", "shadowtls", "ssh", "naive", "awg", "wireguard"];

    /// <summary>Ссылка на подписку: её содержимое надо скачать и разобрать <see cref="ParseSubscription"/>.</summary>
    public static bool IsSubscriptionUrl(string text)
    {
        var t = text.Trim();
        return !t.Contains('\n')
            && (t.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || t.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
            && Uri.TryCreate(t, UriKind.Absolute, out _);
    }

    /// <summary>Каждый ключ отдельно: одна строка - один ключ, файл .conf и vpn:// - по одному ключу.</summary>
    public static ParseResult Parse(string text, string? nameHint = null)
    {
        var keys = new List<ParsedKey>();
        var errors = new List<string>();
        text = (text ?? "").Trim().TrimStart('\uFEFF');
        if (text.Length == 0)
        {
            errors.Add("Пусто: вставьте ключ, ссылку или содержимое файла .conf.");
            return new ParseResult(keys, errors);
        }
        if (WgConf.LooksLikeConf(text))
        {
            Try(errors, () =>
            {
                var wg = WgConf.Parse(text);
                var name = nameHint ?? (wg.Cell is { } cell ? $"ячейка {cell}" : wg.Host);
                keys.Add(new ParsedKey(name, [wg.ToServer(name, true)]) { Warnings = wg.UnknownNote() is { } note ? [note] : [] });
            });
            return new ParseResult(keys, errors);
        }
        if (text.StartsWith('{') || text.StartsWith('['))
        {
            Try(errors, () => keys.AddRange(FromJson(text, nameHint)));
            return new ParseResult(keys, errors);
        }
        var lines = SplitLines(text);
        if (lines.Count == 1 && !lines[0].Contains("://") && TryDecodeBase64Text(lines[0]) is { } decoded && decoded.Contains("://"))
        {
            // Содержимое подписки в base64 - это просто несколько ссылок.
            lines = SplitLines(decoded);
        }
        foreach (var line in lines)
        {
            Try(errors, () =>
            {
                if (AmneziaLink.IsLink(line))
                {
                    var key = AmneziaLink.Parse(line);
                    keys.Add(lines.Count == 1 && nameHint is not null ? key with { Name = nameHint } : key);
                }
                else if (ProxyUri.IsProxyUri(line))
                {
                    var key = ProxyUri.Parse(line);
                    keys.Add(lines.Count == 1 && nameHint is not null ? key with { Name = nameHint } : key);
                }
                else if (IsSubscriptionUrl(line))
                {
                    throw new KeyParseException("Это ссылка на подписку: добавьте её кнопкой «подписка», приложение скачает список серверов.");
                }
                else
                {
                    throw new KeyParseException($"Не похоже на ключ: «{Short(line)}».");
                }
            });
        }
        return new ParseResult(keys, errors);
    }

    /// <summary>Подписка - один ключ со всеми её серверами по порядку: служба держит первый работающий.</summary>
    public static ParseResult ParseSubscription(string content, string name)
    {
        var parsed = Parse(content);
        var servers = new List<KeyServer>();
        foreach (var key in parsed.Keys)
        {
            foreach (var s in key.Servers)
            {
                servers.Add(new KeyServer
                {
                    Label = key.Name,
                    Host = s.Host,
                    Primary = servers.Count == 0,
                    Protocol = s.Protocol,
                    Outbound = s.Outbound,
                    Dns = s.Dns,
                });
            }
        }
        var keys = servers.Count > 0 ? new List<ParsedKey> { new(name, servers) { Warnings = parsed.Warnings } } : new List<ParsedKey>();
        var errors = parsed.Errors;
        if (servers.Count == 0 && errors.Count == 0)
        {
            errors.Add("В подписке нет ни одного сервера.");
        }
        return new ParseResult(keys, errors);
    }

    private static IEnumerable<ParsedKey> FromJson(string text, string? nameHint)
    {
        JsonNode? node;
        try
        {
            node = JsonNode.Parse(text);
        }
        catch (JsonException)
        {
            throw new KeyParseException("Это не JSON: проверьте, что скопировано целиком.");
        }
        var list = new List<ParsedKey>();
        switch (node)
        {
            case JsonObject o when o["containers"] is JsonArray:
                // JSON AmneziaVPN без упаковки vpn://
                var packed = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(text));
                list.Add(AmneziaLink.Parse("vpn://" + packed));
                break;
            case JsonObject o when o["outbounds"] is JsonArray arr && arr.OfType<JsonObject>().Any(x => x["protocol"] is not null):
                var xray = XrayConfig.ToServer(o, nameHint ?? "Xray") ?? throw new KeyParseException("В JSON Xray нет поддерживаемого сервера.");
                list.Add(new ParsedKey(nameHint ?? xray.Label, [xray]));
                break;
            case JsonObject o when o["outbounds"] is JsonArray || o["endpoints"] is JsonArray:
                foreach (var item in (o["endpoints"] as JsonArray ?? new JsonArray()).Concat(o["outbounds"] as JsonArray ?? new JsonArray()))
                {
                    if (item is JsonObject ob && FromSingBox(ob, null) is { } k)
                    {
                        list.Add(k);
                    }
                }
                break;
            case JsonObject o:
                list.Add(FromSingBox(o, nameHint) ?? throw new KeyParseException("В JSON нет поддерживаемого outbound sing-box (поле type)."));
                break;
            case JsonArray a:
                foreach (var item in a)
                {
                    if (item is JsonObject ob && FromSingBox(ob, null) is { } k)
                    {
                        list.Add(k);
                    }
                }
                break;
        }
        if (list.Count == 0)
        {
            throw new KeyParseException("В JSON не нашлось ни одного сервера.");
        }
        return list;
    }

    private static ParsedKey? FromSingBox(JsonObject ob, string? nameHint)
    {
        var type = AmneziaLink.Str(ob["type"]) ?? "";
        if (!SingBoxTypes.Contains(type))
        {
            return null;
        }
        var copy = (JsonObject)ob.DeepClone();
        var name = nameHint ?? AmneziaLink.Str(copy["tag"]) ?? $"{type} {AmneziaLink.Str(copy["server"])}";
        copy.Remove("tag");
        copy.Remove("detour");
        var proto = type switch
        {
            "awg" => "AmneziaWG",
            "wireguard" => "WireGuard",
            "vless" => "VLESS",
            "vmess" => "VMess",
            "trojan" => "Trojan",
            "shadowsocks" => "Shadowsocks",
            "hysteria2" => "Hysteria2",
            "hysteria" => "Hysteria",
            "tuic" => "TUIC",
            "anytls" => "AnyTLS",
            "socks" => "SOCKS",
            "http" => "HTTP",
            _ => type,
        };
        var host = AmneziaLink.Str(copy["server"]) ?? ((copy["peers"] as JsonArray)?.FirstOrDefault() as JsonObject)?["address"]?.ToString();
        return new ParsedKey(name, [new KeyServer { Label = name, Host = host, Primary = true, Protocol = proto, Outbound = copy }]);
    }

    private static List<string> SplitLines(string text) =>
        text.Replace("\r", "").Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Where(l => !l.StartsWith('#') && !l.StartsWith("//"))
            .ToList();

    private static string? TryDecodeBase64Text(string text)
    {
        try
        {
            return ProxyUri.DecodeBase64(text);
        }
        catch (FormatException)
        {
            return null;
        }
    }

    private static void Try(List<string> errors, Action action)
    {
        try
        {
            action();
        }
        catch (KeyParseException e)
        {
            errors.Add(e.Message);
        }
    }

    private static string Short(string line) => line.Length > 48 ? line[..48] + "…" : line;
}
