using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Vampn.Core.Keys;

/// <summary>
/// Ссылки на серверы других протоколов (как в v2rayN, Hiddify, NekoBox): vless://, vmess://, trojan://, ss://,
/// hysteria2:// (hy2://), tuic://, anytls://, socks://, wireguard://. Каждая превращается в outbound sing-box.
/// </summary>
public static class ProxyUri
{
    public static readonly string[] Schemes =
        ["vless", "vmess", "trojan", "ss", "hysteria2", "hy2", "tuic", "anytls", "socks", "socks5", "wireguard", "wg"];

    public static bool IsProxyUri(string line)
    {
        var colon = line.IndexOf("://", StringComparison.Ordinal);
        return colon > 0 && Schemes.Contains(line[..colon].ToLowerInvariant());
    }

    public static ParsedKey Parse(string line)
    {
        line = line.Trim();
        var scheme = line[..line.IndexOf("://", StringComparison.Ordinal)].ToLowerInvariant();
        return scheme switch
        {
            "vmess" => ParseVmess(line),
            "ss" => ParseShadowsocks(line),
            _ => ParseGeneric(scheme, Split(line)),
        };
    }

    // ---------- разбор адреса ----------

    internal sealed record Parts(string Scheme, string User, string Host, int Port, string Path, Dictionary<string, string> Query, string Name);

    internal static Parts Split(string line)
    {
        var sep = line.IndexOf("://", StringComparison.Ordinal);
        var scheme = line[..sep].ToLowerInvariant();
        var rest = line[(sep + 3)..];
        var name = "";
        var hash = rest.IndexOf('#');
        if (hash >= 0)
        {
            name = Uri.UnescapeDataString(rest[(hash + 1)..].Replace('+', ' ')).Trim();
            rest = rest[..hash];
        }
        var query = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var q = rest.IndexOf('?');
        if (q >= 0)
        {
            foreach (var pair in rest[(q + 1)..].Split('&', StringSplitOptions.RemoveEmptyEntries))
            {
                var eq = pair.IndexOf('=');
                var k = Uri.UnescapeDataString(eq < 0 ? pair : pair[..eq]);
                var v = eq < 0 ? "" : Uri.UnescapeDataString(pair[(eq + 1)..]);
                query[k] = v;
            }
            rest = rest[..q];
        }
        var path = "";
        var slash = rest.IndexOf('/');
        if (slash >= 0)
        {
            path = rest[slash..];
            rest = rest[..slash];
        }
        var user = "";
        var at = rest.LastIndexOf('@');
        if (at >= 0)
        {
            user = Uri.UnescapeDataString(rest[..at]);
            rest = rest[(at + 1)..];
        }
        string host;
        int port;
        if (rest.Length == 0)
        {
            throw new KeyParseException($"В ссылке {scheme}:// нет адреса сервера.");
        }
        (host, port) = WgConf.SplitEndpoint(rest);
        return new Parts(scheme, user, host, port, path, query, name);
    }

    // ---------- протоколы ----------

    private static ParsedKey ParseGeneric(string scheme, Parts p)
    {
        JsonObject ob;
        string proto;
        switch (scheme)
        {
            case "vless":
                proto = "VLESS";
                ob = new JsonObject
                {
                    ["type"] = "vless",
                    ["server"] = p.Host,
                    ["server_port"] = p.Port,
                    ["uuid"] = Need(p.User, "в ссылке vless:// нет UUID"),
                    ["packet_encoding"] = "xudp",
                };
                if (Q(p, "flow") is { Length: > 0 } flow)
                {
                    ob["flow"] = flow;
                }
                AddTls(ob, Q(p, "security"), p, defaultTls: false);
                AddTransport(ob, Q(p, "type") ?? "tcp", p);
                break;
            case "trojan":
                proto = "Trojan";
                ob = new JsonObject
                {
                    ["type"] = "trojan",
                    ["server"] = p.Host,
                    ["server_port"] = p.Port,
                    ["password"] = Need(p.User, "в ссылке trojan:// нет пароля"),
                };
                AddTls(ob, Q(p, "security") ?? "tls", p, defaultTls: true);
                AddTransport(ob, Q(p, "type") ?? "tcp", p);
                break;
            case "hysteria2":
            case "hy2":
                proto = "Hysteria2";
                ob = new JsonObject
                {
                    ["type"] = "hysteria2",
                    ["server"] = p.Host,
                    ["server_port"] = p.Port,
                    ["password"] = p.User,
                };
                if (Q(p, "obfs") is { Length: > 0 } obfs)
                {
                    ob["obfs"] = new JsonObject { ["type"] = obfs, ["password"] = Q(p, "obfs-password") ?? "" };
                }
                ob["tls"] = TlsObject(p, Q(p, "sni") ?? Q(p, "peer"), alpnDefault: "h3");
                break;
            case "tuic":
                proto = "TUIC";
                var colon = p.User.IndexOf(':');
                if (colon <= 0)
                {
                    throw new KeyParseException("В ссылке tuic:// нужен UUID:пароль перед @.");
                }
                ob = new JsonObject
                {
                    ["type"] = "tuic",
                    ["server"] = p.Host,
                    ["server_port"] = p.Port,
                    ["uuid"] = p.User[..colon],
                    ["password"] = p.User[(colon + 1)..],
                    ["congestion_control"] = Q(p, "congestion_control") ?? "bbr",
                    ["udp_relay_mode"] = Q(p, "udp_relay_mode") ?? "native",
                };
                ob["tls"] = TlsObject(p, Q(p, "sni"), alpnDefault: "h3");
                break;
            case "anytls":
                proto = "AnyTLS";
                ob = new JsonObject
                {
                    ["type"] = "anytls",
                    ["server"] = p.Host,
                    ["server_port"] = p.Port,
                    ["password"] = Need(p.User, "в ссылке anytls:// нет пароля"),
                };
                ob["tls"] = TlsObject(p, Q(p, "sni"), alpnDefault: null);
                break;
            case "socks":
            case "socks5":
                proto = "SOCKS";
                ob = new JsonObject
                {
                    ["type"] = "socks",
                    ["server"] = p.Host,
                    ["server_port"] = p.Port,
                    ["version"] = "5",
                };
                var user = DecodeMaybeBase64(p.User);
                var c = user.IndexOf(':');
                if (c > 0)
                {
                    ob["username"] = user[..c];
                    ob["password"] = user[(c + 1)..];
                }
                break;
            case "wireguard":
            case "wg":
                return ParseWireguardUri(p);
            default:
                throw new KeyParseException($"Ссылки {scheme}:// пока не поддерживаются.");
        }
        var name = p.Name.Length > 0 ? p.Name : $"{proto} {p.Host}";
        return new ParsedKey(name, [new KeyServer { Label = name, Host = p.Host, Primary = true, Protocol = proto, Outbound = ob }]);
    }

    private static ParsedKey ParseVmess(string line)
    {
        var body = line["vmess://".Length..].Trim();
        var hash = body.IndexOf('#');
        if (hash >= 0)
        {
            body = body[..hash];
        }
        JsonObject j;
        try
        {
            j = JsonNode.Parse(DecodeBase64(body))!.AsObject();
        }
        catch (Exception e) when (e is FormatException or JsonException or InvalidOperationException)
        {
            throw new KeyParseException("Ссылка vmess:// не разобралась: внутри должен быть JSON в base64.");
        }
        string S(string k) => j[k]?.ToString() ?? "";
        var host = S("add");
        if (host.Length == 0 || !int.TryParse(S("port"), NumberStyles.Integer, CultureInfo.InvariantCulture, out var port))
        {
            throw new KeyParseException("В ссылке vmess:// нет адреса или порта сервера.");
        }
        var ob = new JsonObject
        {
            ["type"] = "vmess",
            ["server"] = host,
            ["server_port"] = port,
            ["uuid"] = S("id"),
            ["security"] = S("scy") is { Length: > 0 } scy ? scy : "auto",
            ["alter_id"] = int.TryParse(S("aid"), out var aid) ? aid : 0,
            ["packet_encoding"] = "xudp",
        };
        var query = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            ["sni"] = S("sni"),
            ["host"] = S("host"),
            ["path"] = S("path"),
            ["alpn"] = S("alpn"),
            ["fp"] = S("fp"),
            ["serviceName"] = S("path"),
            ["headerType"] = S("type"),
        };
        var p = new Parts("vmess", "", host, port, "", query, S("ps"));
        AddTls(ob, S("tls") is "tls" ? "tls" : "none", p, defaultTls: false);
        AddTransport(ob, S("net") is { Length: > 0 } net ? net : "tcp", p);
        var name = S("ps") is { Length: > 0 } ps ? ps : $"VMess {host}";
        return new ParsedKey(name, [new KeyServer { Label = name, Host = host, Primary = true, Protocol = "VMess", Outbound = ob }]);
    }

    private static ParsedKey ParseShadowsocks(string line)
    {
        var body = line["ss://".Length..];
        var name = "";
        var hash = body.IndexOf('#');
        if (hash >= 0)
        {
            name = Uri.UnescapeDataString(body[(hash + 1)..]).Trim();
            body = body[..hash];
        }
        // Старый вид: ss://base64(method:password@host:port)
        if (!body.Contains('@'))
        {
            var q0 = body.IndexOf('?');
            var decoded = DecodeBase64(q0 >= 0 ? body[..q0] : body);
            body = decoded + (q0 >= 0 ? body[q0..] : "");
        }
        var p = Split("ss://" + body);
        var userInfo = p.User.Contains(':') ? p.User : DecodeBase64(p.User);
        var colon = userInfo.IndexOf(':');
        if (colon <= 0)
        {
            throw new KeyParseException("В ссылке ss:// нужен метод:пароль.");
        }
        var ob = new JsonObject
        {
            ["type"] = "shadowsocks",
            ["server"] = p.Host,
            ["server_port"] = p.Port,
            ["method"] = userInfo[..colon],
            ["password"] = userInfo[(colon + 1)..],
        };
        if (Q(p, "plugin") is { Length: > 0 } plugin)
        {
            var semi = plugin.IndexOf(';');
            var pluginName = semi < 0 ? plugin : plugin[..semi];
            ob["plugin"] = pluginName switch
            {
                "simple-obfs" or "obfs-local" => "obfs-local",
                _ => pluginName,
            };
            if (semi >= 0)
            {
                ob["plugin_opts"] = plugin[(semi + 1)..];
            }
        }
        name = name.Length > 0 ? name : $"Shadowsocks {p.Host}";
        return new ParsedKey(name, [new KeyServer { Label = name, Host = p.Host, Primary = true, Protocol = "Shadowsocks", Outbound = ob }]);
    }

    private static ParsedKey ParseWireguardUri(Parts p)
    {
        // wireguard://ПРИВАТНЫЙ_КЛЮЧ@host:port?publickey=..&address=10.0.0.2/32&mtu=1280&presharedkey=..
        var conf = new StringBuilder();
        conf.Append("[Interface]\nPrivateKey = ").Append(p.User).Append('\n');
        conf.Append("Address = ").Append(Q(p, "address") ?? Q(p, "ip") ?? "").Append('\n');
        if (Q(p, "mtu") is { Length: > 0 } mtu)
        {
            conf.Append("MTU = ").Append(mtu).Append('\n');
        }
        conf.Append("[Peer]\nPublicKey = ").Append(Q(p, "publickey") ?? Q(p, "public_key") ?? "").Append('\n');
        if ((Q(p, "presharedkey") ?? Q(p, "psk")) is { Length: > 0 } psk)
        {
            conf.Append("PresharedKey = ").Append(psk).Append('\n');
        }
        conf.Append("Endpoint = ").Append(p.Host.Contains(':') ? $"[{p.Host}]" : p.Host).Append(':').Append(p.Port).Append('\n');
        var wg = WgConf.Parse(conf.ToString());
        var name = p.Name.Length > 0 ? p.Name : $"WireGuard {p.Host}";
        return new ParsedKey(name, [wg.ToServer(name, true)]);
    }

    // ---------- TLS и транспорт (общие и для JSON Xray) ----------

    internal static void AddTls(JsonObject ob, string? security, Parts p, bool defaultTls)
    {
        security = (security ?? (defaultTls ? "tls" : "none")).ToLowerInvariant();
        if (security is "none" or "")
        {
            return;
        }
        var tls = TlsObject(p, Q(p, "sni") ?? Q(p, "peer"), alpnDefault: null);
        if (security == "reality")
        {
            tls["reality"] = new JsonObject
            {
                ["enabled"] = true,
                ["public_key"] = Need(Q(p, "pbk") ?? "", "в ссылке с security=reality нет pbk (открытый ключ)"),
                ["short_id"] = Q(p, "sid") ?? "",
            };
            tls["utls"] = new JsonObject { ["enabled"] = true, ["fingerprint"] = Q(p, "fp") is { Length: > 0 } fp ? fp : "chrome" };
        }
        ob["tls"] = tls;
    }

    internal static JsonObject TlsObject(Parts p, string? sni, string? alpnDefault)
    {
        var tls = new JsonObject { ["enabled"] = true, ["server_name"] = sni is { Length: > 0 } ? sni : p.Host };
        var insecure = Q(p, "allowInsecure") ?? Q(p, "insecure") ?? Q(p, "allow_insecure");
        if (insecure is "1" or "true")
        {
            tls["insecure"] = true;
        }
        var alpn = Q(p, "alpn") is { Length: > 0 } a ? a : alpnDefault;
        if (alpn is { Length: > 0 })
        {
            var arr = new JsonArray();
            foreach (var x in alpn.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                arr.Add(x);
            }
            tls["alpn"] = arr;
        }
        if (Q(p, "fp") is { Length: > 0 } fp && fp != "none")
        {
            tls["utls"] = new JsonObject { ["enabled"] = true, ["fingerprint"] = fp };
        }
        return tls;
    }

    internal static void AddTransport(JsonObject ob, string type, Parts p)
    {
        switch (type.ToLowerInvariant())
        {
            case "tcp":
            case "raw":
            case "":
                return;
            case "ws":
            case "websocket":
                var ws = new JsonObject { ["type"] = "ws", ["path"] = Q(p, "path") is { Length: > 0 } path ? path : "/" };
                if (Q(p, "host") is { Length: > 0 } host)
                {
                    ws["headers"] = new JsonObject { ["Host"] = host };
                }
                ob["transport"] = ws;
                return;
            case "grpc":
                ob["transport"] = new JsonObject { ["type"] = "grpc", ["service_name"] = Q(p, "serviceName") ?? Q(p, "path") ?? "" };
                return;
            case "http":
            case "h2":
                var http = new JsonObject { ["type"] = "http", ["path"] = Q(p, "path") is { Length: > 0 } hp ? hp : "/" };
                if (Q(p, "host") is { Length: > 0 } hh)
                {
                    http["host"] = new JsonArray(hh);
                }
                ob["transport"] = http;
                return;
            case "httpupgrade":
                ob["transport"] = new JsonObject
                {
                    ["type"] = "httpupgrade",
                    ["host"] = Q(p, "host") ?? "",
                    ["path"] = Q(p, "path") is { Length: > 0 } up ? up : "/",
                };
                return;
            case "xhttp":
            case "splithttp":
                throw new KeyParseException("Транспорт XHTTP пока не поддерживается ядром (amnezia-box). Попросите у сервера ссылку с tcp, ws, grpc или httpupgrade.");
            default:
                throw new KeyParseException($"Транспорт «{type}» не поддерживается ядром.");
        }
    }

    internal static string? Q(Parts p, string key) => p.Query.TryGetValue(key, out var v) ? v : null;

    private static string Need(string value, string message) =>
        value.Length > 0 ? value : throw new KeyParseException(char.ToUpper(message[0]) + message[1..] + ".");

    internal static string DecodeBase64(string text)
    {
        var s = text.Trim().Replace('-', '+').Replace('_', '/').Replace("\n", "").Replace("\r", "");
        s = s.PadRight(s.Length + (4 - s.Length % 4) % 4, '=');
        return Encoding.UTF8.GetString(Convert.FromBase64String(s));
    }

    private static string DecodeMaybeBase64(string text)
    {
        if (text.Contains(':'))
        {
            return text;
        }
        try
        {
            return DecodeBase64(text);
        }
        catch (FormatException)
        {
            return text;
        }
    }
}
