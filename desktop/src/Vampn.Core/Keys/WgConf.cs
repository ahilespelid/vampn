using System.Globalization;
using System.Net;
using System.Text.Json.Nodes;

namespace Vampn.Core.Keys;

/// <summary>
/// Файл .conf AmneziaWG или WireGuard (формат wg-quick). Параметры маскировки AmneziaWG 2.0: Jc, Jmin, Jmax, S1–S4,
/// H1–H4 (число или диапазон «от-до»), I1–I5. AmneziaWG 3.1 (так ставит серверы AmneziaVPN 5): ещё HeaderProtectionKey,
/// ContentPaddingAddition, RekeyAfterTime, RekeyTimeout, RejectAfterTime, KeepaliveTimeout, MaxHandshakeAttempts (число или
/// диапазон), RandomTrailers и DisableCookies (on/off), PersistentKeepalive диапазоном. Без HeaderProtectionKey сервер 3.1
/// не разбирает ни одного пакета, поэтому всё это уходит ядру как есть. Без параметров маскировки это обычный WireGuard:
/// ядро работает с ним тем же endpoint-ом awg.
/// </summary>
public sealed class WgConf
{
    private static readonly string[] IntParams = ["Jc", "Jmin", "Jmax", "S1", "S2", "S3", "S4"];
    private static readonly string[] TextParams = ["H1", "H2", "H3", "H4", "I1", "I2", "I3", "I4", "I5"];

    /// <summary>AmneziaWG 3.1: число или диапазон «от-до». Имя в файле и имя в настройках ядра.</summary>
    internal static readonly (string Conf, string Core)[] RangeParams =
    [
        ("ContentPaddingAddition", "content_padding_addition"),
        ("RekeyAfterTime", "rekey_after_time"),
        ("RekeyTimeout", "rekey_timeout"),
        ("RejectAfterTime", "reject_after_time"),
        ("KeepaliveTimeout", "keepalive_timeout"),
        ("MaxHandshakeAttempts", "max_handshake_attempts"),
    ];

    /// <summary>AmneziaWG 3.1: выключатели on/off.</summary>
    internal static readonly (string Conf, string Core)[] FlagParams =
    [
        ("RandomTrailers", "random_trailers"),
        ("DisableCookies", "disable_cookies"),
    ];

    /// <summary>AmneziaWG 3.1: ключ шифрования заголовков пакетов (32 байта в base64), общий с сервером.</summary>
    internal const string HeaderKeyParam = "HeaderProtectionKey";

    /// <summary>С HeaderProtectionKey каждое из S1–S4 не меньше этого: в этих байтах лежит одноразовое число шифра заголовка.</summary>
    private const int HeaderKeyMinPadding = 12;

    /// <summary>Строки wg-quick для самого компьютера (маршруты, скрипты): на туннель не влияют, приложению не нужны.</summary>
    private static readonly string[] LocalOnly = ["Table", "PreUp", "PostUp", "PreDown", "PostDown", "SaveConfig", "ListenPort", "FwMark"];

    public string PrivateKey { get; private set; } = "";
    public List<string> Address { get; } = new();
    public List<string> Dns { get; } = new();
    public int? Mtu { get; private set; }

    /// <summary>Параметры AmneziaWG как в файле (имя без учёта регистра -> значение): маскировка 2.0 и настройки 3.1.</summary>
    public Dictionary<string, string> Obfuscation { get; } = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>
    /// Строки файла, которых приложение не знает, и ядру они не ушли. Сервер может их требовать, тогда ключ не подключится,
    /// поэтому при добавлении ключа о них говорится (<see cref="UnknownNote"/>).
    /// </summary>
    public List<string> Unknown { get; } = new();

    public string PublicKey { get; private set; } = "";
    public string? PresharedKey { get; private set; }
    public string Host { get; private set; } = "";
    public int Port { get; private set; }
    public int? Keepalive { get; private set; }

    /// <summary>Строка vampn «# vampn-cell N IP primary|backup [ИМЯ]» - номер ячейки, если есть.</summary>
    public int? Cell { get; private set; }

    public bool? CellPrimary { get; private set; }

    /// <summary>Сколько секций [Peer] было в файле (ядро берёт первую).</summary>
    public int PeerCount { get; private set; }

    public bool IsAmnezia => Obfuscation.Count > 0;

    public string ProtocolName => IsAmnezia ? "AmneziaWG" : "WireGuard";

    public static bool LooksLikeConf(string text) =>
        text.Contains("[Interface]", StringComparison.OrdinalIgnoreCase) && text.Contains("[Peer]", StringComparison.OrdinalIgnoreCase);

    public static WgConf Parse(string text)
    {
        var conf = new WgConf();
        string section = "";
        foreach (var rawLine in text.Replace("\r", "").Split('\n'))
        {
            var line = rawLine.Trim();
            if (line.Length == 0)
            {
                continue;
            }
            if (line.StartsWith('#') || line.StartsWith(';'))
            {
                conf.ReadComment(line);
                continue;
            }
            if (line.StartsWith('[') && line.EndsWith(']'))
            {
                section = line[1..^1].Trim().ToLowerInvariant();
                if (section == "peer")
                {
                    conf.PeerCount++;
                }
                continue;
            }
            var eq = line.IndexOf('=');
            if (eq <= 0)
            {
                continue;
            }
            var key = line[..eq].Trim();
            var value = line[(eq + 1)..].Trim();
            if (section == "interface")
            {
                conf.ReadInterface(key, value);
            }
            else if (section == "peer" && conf.PeerCount == 1)
            {
                conf.ReadPeer(key, value);
            }
        }
        conf.Validate();
        return conf;
    }

    private void ReadComment(string line)
    {
        // # vampn-cell 4 77.233.213.217 primary
        var parts = line.TrimStart('#', ';', ' ').Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length >= 2 && parts[0] == "vampn-cell" && int.TryParse(parts[1], out var cell))
        {
            Cell = cell;
            if (parts.Length >= 4)
            {
                CellPrimary = parts[3] == "primary";
            }
        }
    }

    private void ReadInterface(string key, string value)
    {
        switch (key.ToLowerInvariant())
        {
            case "privatekey":
                PrivateKey = value;
                break;
            case "address":
                Address.AddRange(SplitList(value));
                break;
            case "dns":
                Dns.AddRange(SplitList(value));
                break;
            case "mtu":
                if (int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var mtu) && mtu > 0)
                {
                    Mtu = mtu;
                }
                break;
            default:
                if (IsProtocolParam(key))
                {
                    if (value.Length > 0)
                    {
                        Obfuscation[key] = value;
                    }
                }
                else if (!LocalOnly.Contains(key, StringComparer.OrdinalIgnoreCase))
                {
                    NoteUnknown(key);
                }
                break;
        }
    }

    private static bool IsProtocolParam(string key) =>
        IntParams.Contains(key, StringComparer.OrdinalIgnoreCase)
        || TextParams.Contains(key, StringComparer.OrdinalIgnoreCase)
        || key.Equals(HeaderKeyParam, StringComparison.OrdinalIgnoreCase)
        || RangeParams.Any(p => p.Conf.Equals(key, StringComparison.OrdinalIgnoreCase))
        || FlagParams.Any(p => p.Conf.Equals(key, StringComparison.OrdinalIgnoreCase));

    private void NoteUnknown(string key)
    {
        if (!Unknown.Contains(key, StringComparer.OrdinalIgnoreCase))
        {
            Unknown.Add(key);
        }
    }

    private void ReadPeer(string key, string value)
    {
        switch (key.ToLowerInvariant())
        {
            case "publickey":
                PublicKey = value;
                break;
            case "presharedkey":
                PresharedKey = value.Length > 0 ? value : null;
                break;
            case "endpoint":
                (Host, Port) = SplitEndpoint(value);
                break;
            case "persistentkeepalive":
                // «25» или диапазон «25-35» (AmneziaWG 3.1). Ядро принимает одно число - берём нижнюю границу.
                if (TryRange(value, out var ka, out _) && ka is > 0 and <= ushort.MaxValue)
                {
                    Keepalive = (int)ka;
                }
                break;
            case "allowedips":
                break;
            default:
                NoteUnknown(key);
                break;
        }
    }

    /// <summary>Число или диапазон «от-до» так же, как их читает ядро (UintRange): целые без знака, «до» не меньше «от».</summary>
    internal static bool TryRange(string value, out uint from, out uint to)
    {
        from = to = 0;
        var parts = value.Split('-');
        if (parts.Length is < 1 or > 2 || !uint.TryParse(parts[0].Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out from))
        {
            return false;
        }
        to = from;
        return parts.Length == 1 || (uint.TryParse(parts[1].Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out to) && to >= from);
    }

    /// <summary>Выключатель AmneziaWG 3.1: on/off (так пишет AmneziaVPN), true/false, 1/0, yes/no.</summary>
    internal static bool TryFlag(string value, out bool on)
    {
        switch (value.Trim().ToLowerInvariant())
        {
            case "on" or "true" or "1" or "yes":
                on = true;
                return true;
            case "off" or "false" or "0" or "no":
                on = false;
                return true;
            default:
                on = false;
                return false;
        }
    }

    private void Validate()
    {
        if (PrivateKey.Length == 0)
        {
            throw new KeyParseException("В файле .conf нет PrivateKey.");
        }
        if (PeerCount == 0 || PublicKey.Length == 0)
        {
            throw new KeyParseException("В файле .conf нет сервера: секции [Peer] с PublicKey.");
        }
        if (Host.Length == 0 || Port <= 0)
        {
            throw new KeyParseException("В файле .conf нет адреса сервера (Endpoint = адрес:порт).");
        }
        if (Address.Count == 0)
        {
            throw new KeyParseException("В файле .conf нет адреса туннеля (Address).");
        }
        foreach (var name in IntParams)
        {
            if (Obfuscation.TryGetValue(name, out var v) && !int.TryParse(v, NumberStyles.Integer, CultureInfo.InvariantCulture, out _))
            {
                throw new KeyParseException($"В файле .conf параметр {name} должен быть числом, а там «{v}».");
            }
        }
        foreach (var (name, _) in RangeParams)
        {
            if (Obfuscation.TryGetValue(name, out var v) && !TryRange(v, out _, out _))
            {
                throw new KeyParseException($"В файле .conf параметр {name} должен быть числом или диапазоном «от-до», а там «{v}».");
            }
        }
        foreach (var (name, _) in FlagParams)
        {
            if (Obfuscation.TryGetValue(name, out var v) && !TryFlag(v, out _))
            {
                throw new KeyParseException($"В файле .conf параметр {name} должен быть on или off, а там «{v}».");
            }
        }
        if (Obfuscation.TryGetValue(HeaderKeyParam, out var headerKey))
        {
            if (!IsKey32(headerKey))
            {
                throw new KeyParseException($"В файле .conf параметр {HeaderKeyParam} должен быть ключом: 32 байта в base64.");
            }
            // Иначе ядро откажется поднять туннель, а вместе с ним не запустится весь VPN.
            foreach (var name in new[] { "S1", "S2", "S3", "S4" })
            {
                var padding = Obfuscation.TryGetValue(name, out var v) ? int.Parse(v, CultureInfo.InvariantCulture) : 0;
                if (padding < HeaderKeyMinPadding)
                {
                    throw new KeyParseException(
                        $"В файле .conf есть {HeaderKeyParam}, с ним {name} должен быть не меньше {HeaderKeyMinPadding}, а там {padding}.");
                }
            }
        }
    }

    private static bool IsKey32(string value)
    {
        var buffer = new byte[48];
        return Convert.TryFromBase64String(value.Trim(), buffer, out var written) && written == 32;
    }

    /// <summary>Фраза для человека о строках ключа, которых приложение не знает; null - таких нет.</summary>
    public string? UnknownNote() => Unknown.Count == 0
        ? null
        : $"В ключе есть параметры, которых приложение не знает: {string.Join(", ", Unknown)}. Если ключ не подключится, причина, скорее всего, в них.";

    internal static (string Host, int Port) SplitEndpoint(string value)
    {
        value = value.Trim();
        string host;
        string port;
        if (value.StartsWith('['))
        {
            var close = value.IndexOf(']');
            if (close < 0 || close + 2 > value.Length || value[close + 1] != ':')
            {
                throw new KeyParseException($"Не разобрать адрес сервера «{value}».");
            }
            host = value[1..close];
            port = value[(close + 2)..];
        }
        else
        {
            var colon = value.LastIndexOf(':');
            if (colon <= 0)
            {
                throw new KeyParseException($"В адресе сервера «{value}» нет порта.");
            }
            host = value[..colon];
            port = value[(colon + 1)..];
        }
        if (!int.TryParse(port, NumberStyles.Integer, CultureInfo.InvariantCulture, out var p) || p <= 0 || p > 65535)
        {
            throw new KeyParseException($"Порт сервера «{port}» не число от 1 до 65535.");
        }
        return (host, p);
    }

    private static IEnumerable<string> SplitList(string value) =>
        value.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    /// <summary>
    /// Endpoint для ядра (type awg, amnezia-box). allowed_ips всегда весь интернет: что идёт через ключ,
    /// решают маршруты приложения, а не список в файле.
    /// </summary>
    public JsonObject ToOutbound()
    {
        var address = new JsonArray();
        foreach (var a in Address)
        {
            address.Add(WithPrefix(a));
        }
        var ep = new JsonObject
        {
            ["type"] = "awg",
            ["private_key"] = PrivateKey,
            ["address"] = address,
        };
        if (Mtu is { } mtu)
        {
            ep["mtu"] = mtu;
        }
        foreach (var name in IntParams)
        {
            if (Obfuscation.TryGetValue(name, out var v))
            {
                ep[name.ToLowerInvariant()] = int.Parse(v, CultureInfo.InvariantCulture);
            }
        }
        foreach (var name in TextParams)
        {
            if (Obfuscation.TryGetValue(name, out var v))
            {
                ep[name.ToLowerInvariant()] = v;
            }
        }
        if (Obfuscation.TryGetValue(HeaderKeyParam, out var headerKey))
        {
            ep["header_protection_key"] = headerKey.Trim();
        }
        foreach (var (name, core) in RangeParams)
        {
            if (Obfuscation.TryGetValue(name, out var v))
            {
                ep[core] = v.Replace(" ", "");
            }
        }
        foreach (var (name, core) in FlagParams)
        {
            if (Obfuscation.TryGetValue(name, out var v) && TryFlag(v, out var on) && on)
            {
                ep[core] = true;
            }
        }
        var peer = new JsonObject
        {
            ["address"] = Host,
            ["port"] = Port,
            ["public_key"] = PublicKey,
            ["allowed_ips"] = new JsonArray("0.0.0.0/0", "::/0"),
            ["persistent_keepalive_interval"] = Keepalive ?? 25,
        };
        if (PresharedKey is { } psk)
        {
            peer["preshared_key"] = psk;
        }
        ep["peers"] = new JsonArray(peer);
        return ep;
    }

    /// <summary>Первый IPv4 из строки DNS = ... (через ключ имена разрешаются им), иначе null.</summary>
    public string? FirstDns() =>
        Dns.FirstOrDefault(d => IPAddress.TryParse(d, out var ip) && ip.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork);

    public KeyServer ToServer(string label, bool primary) => new()
    {
        Label = label,
        Host = Host,
        Primary = primary,
        Protocol = ProtocolName,
        Outbound = ToOutbound(),
        Dns = FirstDns(),
        Cell = Cell is > 0 ? Cell : null,
    };

    private static string WithPrefix(string address)
    {
        if (address.Contains('/'))
        {
            return address;
        }
        return IPAddress.TryParse(address, out var ip) && ip.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6
            ? address + "/128"
            : address + "/32";
    }
}
