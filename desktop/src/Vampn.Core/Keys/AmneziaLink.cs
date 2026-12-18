using System.Buffers.Binary;
using System.IO.Compression;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Vampn.Core.Keys;

/// <summary>
/// Ключ AmneziaVPN «vpn://...»: base64url от qCompress(JSON). Так их выдаёт и vampn (письмо и приложение), и само AmneziaVPN.
/// Внутри containers: amnezia-awg / amnezia-awg2 / amnezia-wireguard (в last_config лежит .conf) и amnezia-xray (JSON Xray).
/// </summary>
public static class AmneziaLink
{
    public static bool IsLink(string text) => text.TrimStart().StartsWith("vpn://", StringComparison.OrdinalIgnoreCase);

    public static ParsedKey Parse(string link)
    {
        var json = DecodeJson(link.Trim()[6..]);
        JsonObject root;
        try
        {
            root = JsonNode.Parse(json)!.AsObject();
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException)
        {
            throw new KeyParseException("Ключ vpn:// не разобрался: внутри не JSON AmneziaVPN.");
        }
        var name = Str(root["description"]) is { Length: > 0 } d ? d : Str(root["hostName"]) is { Length: > 0 } h ? h : "Amnezia";
        var preferred = Str(root["defaultContainer"]);
        var servers = new List<KeyServer>();
        var problems = new List<string>();
        var containers = root["containers"] as JsonArray ?? new JsonArray();
        var ordered = containers.OfType<JsonObject>()
            .OrderBy(c => Str(c["container"]) == preferred ? 0 : 1)
            .ToList();
        foreach (var c in ordered)
        {
            var kind = Str(c["container"]) ?? "";
            foreach (var (prop, value) in c)
            {
                if (prop == "container" || value is not JsonObject proto || Str(proto["last_config"]) is not { Length: > 0 } last)
                {
                    continue;
                }
                try
                {
                    var server = FromLastConfig(kind, last, servers.Count == 0, name);
                    if (server is not null)
                    {
                        servers.Add(server);
                    }
                }
                catch (KeyParseException e)
                {
                    problems.Add(e.Message);
                }
            }
        }
        if (servers.Count == 0)
        {
            throw new KeyParseException(problems.Count > 0
                ? problems[0]
                : "В ключе vpn:// нет протокола, который понимает приложение (AmneziaWG, WireGuard или Xray).");
        }
        return new ParsedKey(name, servers);
    }

    private static KeyServer? FromLastConfig(string kind, string lastConfig, bool primary, string name)
    {
        JsonObject last;
        try
        {
            last = JsonNode.Parse(lastConfig)!.AsObject();
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException)
        {
            // Иногда в last_config лежит сам .conf текстом.
            if (WgConf.LooksLikeConf(lastConfig))
            {
                return WgConf.Parse(lastConfig).ToServer(name, primary);
            }
            throw new KeyParseException($"Не разобрать настройки контейнера {kind}.");
        }
        if (Str(last["config"]) is { } conf && WgConf.LooksLikeConf(conf))
        {
            var wg = WgConf.Parse(FillTemplate(conf, last));
            return wg.ToServer(name, primary);
        }
        if (last["outbounds"] is JsonArray)
        {
            var server = XrayConfig.ToServer(last, name);
            return server is null ? null : new KeyServer
            {
                Label = server.Label,
                Host = server.Host,
                Primary = primary,
                Protocol = server.Protocol,
                Outbound = server.Outbound,
            };
        }
        if (kind.Contains("awg", StringComparison.OrdinalIgnoreCase) || kind.Contains("wireguard", StringComparison.OrdinalIgnoreCase))
        {
            return FromFields(last, name, primary);
        }
        return null;
    }

    /// <summary>
    /// В экспорте AmneziaVPN в .conf бывают подстановки $PRIMARY_SERVER_IP и т. п. (их заполняет само приложение) -
    /// подставляем из полей last_config.
    /// </summary>
    private static string FillTemplate(string conf, JsonObject last)
    {
        var host = Str(last["hostName"]);
        if (host is { Length: > 0 })
        {
            conf = conf.Replace("$PRIMARY_SERVER_IP", host).Replace("$SERVER_IP_ADDRESS", host);
        }
        return conf;
    }

    /// <summary>Старые экспорты без готового .conf: собрать его из отдельных полей.</summary>
    private static KeyServer FromFields(JsonObject last, string name, bool primary)
    {
        string? S(string k) => Str(last[k]);
        var sb = new StringBuilder("[Interface]\n");
        sb.Append("PrivateKey = ").Append(S("client_priv_key")).Append('\n');
        sb.Append("Address = ").Append(S("client_ip")).Append('\n');
        if (S("mtu") is { Length: > 0 } mtu)
        {
            sb.Append("MTU = ").Append(mtu).Append('\n');
        }
        foreach (var p in new[] { "Jc", "Jmin", "Jmax", "S1", "S2", "S3", "S4", "H1", "H2", "H3", "H4", "I1", "I2", "I3", "I4", "I5" })
        {
            if (S(p) is { Length: > 0 } v)
            {
                sb.Append(p).Append(" = ").Append(v).Append('\n');
            }
        }
        sb.Append("[Peer]\nPublicKey = ").Append(S("server_pub_key")).Append('\n');
        if (S("psk_key") is { Length: > 0 } psk)
        {
            sb.Append("PresharedKey = ").Append(psk).Append('\n');
        }
        sb.Append("Endpoint = ").Append(S("hostName")).Append(':').Append(S("port")).Append('\n');
        return WgConf.Parse(sb.ToString()).ToServer(name, primary);
    }

    internal static string DecodeJson(string payload)
    {
        byte[] bytes;
        try
        {
            var s = payload.Trim().Replace('-', '+').Replace('_', '/');
            s = s.PadRight(s.Length + (4 - s.Length % 4) % 4, '=');
            bytes = Convert.FromBase64String(s);
        }
        catch (FormatException)
        {
            throw new KeyParseException("Ключ vpn:// повреждён: после vpn:// должен идти base64.");
        }
        // qCompress: 4 байта длины (big-endian), затем поток zlib.
        if (bytes.Length > 6 && bytes[4] == 0x78)
        {
            try
            {
                var expected = BinaryPrimitives.ReadInt32BigEndian(bytes);
                using var input = new MemoryStream(bytes, 4, bytes.Length - 4);
                using var z = new ZLibStream(input, CompressionMode.Decompress);
                using var output = new MemoryStream(Math.Clamp(expected, 0, 1 << 24));
                z.CopyTo(output);
                return Encoding.UTF8.GetString(output.ToArray());
            }
            catch (InvalidDataException)
            {
                // не zlib - пробуем как обычный JSON ниже
            }
        }
        return Encoding.UTF8.GetString(bytes);
    }

    internal static string? Str(JsonNode? node) => node is JsonValue v && v.TryGetValue<string>(out var s) ? s : node?.ToString();
}
