using System.Globalization;
using System.Net;
using System.Text.Json.Nodes;

namespace Vampn.Core.Keys;

/// <summary>
/// Файл .conf AmneziaWG или WireGuard (формат wg-quick). Параметры маскировки AmneziaWG 2.0: Jc, Jmin, Jmax, S1–S4,
/// H1–H4 (число или диапазон «от-до»), I1–I5. Без них это обычный WireGuard: ядро работает с ним тем же endpoint-ом awg.
/// </summary>
public sealed class WgConf
{
    private static readonly string[] IntParams = ["Jc", "Jmin", "Jmax", "S1", "S2", "S3", "S4"];
    private static readonly string[] TextParams = ["H1", "H2", "H3", "H4", "I1", "I2", "I3", "I4", "I5"];

    public string PrivateKey { get; private set; } = "";
    public List<string> Address { get; } = new();
    public List<string> Dns { get; } = new();
    public int? Mtu { get; private set; }

    /// <summary>Параметры маскировки AmneziaWG как в файле (имя без учёта регистра -> значение).</summary>
    public Dictionary<string, string> Obfuscation { get; } = new(StringComparer.OrdinalIgnoreCase);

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
                if (IntParams.Contains(key, StringComparer.OrdinalIgnoreCase) || TextParams.Contains(key, StringComparer.OrdinalIgnoreCase))
                {
                    if (value.Length > 0)
                    {
                        Obfuscation[key] = value;
                    }
                }
                break;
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
                if (int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var ka) && ka > 0)
                {
                    Keepalive = ka;
                }
                break;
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
    }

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
