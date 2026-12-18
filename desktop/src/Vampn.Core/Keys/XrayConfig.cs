using System.Globalization;
using System.Text.Json.Nodes;

namespace Vampn.Core.Keys;

/// <summary>JSON Xray (контейнер amnezia-xray в ключе vpn://, или вставленный вручную): первый outbound vless/vmess/trojan/shadowsocks.</summary>
public static class XrayConfig
{
    public static KeyServer? ToServer(JsonObject config, string name)
    {
        foreach (var node in config["outbounds"] as JsonArray ?? new JsonArray())
        {
            if (node is not JsonObject ob)
            {
                continue;
            }
            var protocol = AmneziaLink.Str(ob["protocol"]) ?? "";
            if (protocol is not ("vless" or "vmess" or "trojan" or "shadowsocks"))
            {
                continue;
            }
            return Convert(protocol, ob, name);
        }
        return null;
    }

    private static KeyServer Convert(string protocol, JsonObject ob, string name)
    {
        var settings = ob["settings"] as JsonObject ?? new JsonObject();
        string host;
        int port;
        JsonObject result;
        if (protocol is "vless" or "vmess")
        {
            var vnext = (settings["vnext"] as JsonArray)?.FirstOrDefault() as JsonObject
                ?? throw new KeyParseException($"В настройках Xray нет сервера {protocol} (vnext).");
            host = AmneziaLink.Str(vnext["address"]) ?? "";
            port = ToInt(vnext["port"]);
            var user = (vnext["users"] as JsonArray)?.FirstOrDefault() as JsonObject ?? new JsonObject();
            result = new JsonObject
            {
                ["type"] = protocol,
                ["server"] = host,
                ["server_port"] = port,
                ["uuid"] = AmneziaLink.Str(user["id"]) ?? "",
                ["packet_encoding"] = "xudp",
            };
            if (protocol == "vless" && AmneziaLink.Str(user["flow"]) is { Length: > 0 } flow)
            {
                result["flow"] = flow;
            }
            if (protocol == "vmess")
            {
                result["security"] = AmneziaLink.Str(user["security"]) ?? "auto";
                result["alter_id"] = ToInt(user["alterId"]);
            }
        }
        else
        {
            var server = (settings["servers"] as JsonArray)?.FirstOrDefault() as JsonObject
                ?? throw new KeyParseException($"В настройках Xray нет сервера {protocol} (servers).");
            host = AmneziaLink.Str(server["address"]) ?? "";
            port = ToInt(server["port"]);
            result = protocol == "trojan"
                ? new JsonObject { ["type"] = "trojan", ["server"] = host, ["server_port"] = port, ["password"] = AmneziaLink.Str(server["password"]) ?? "" }
                : new JsonObject
                {
                    ["type"] = "shadowsocks",
                    ["server"] = host,
                    ["server_port"] = port,
                    ["method"] = AmneziaLink.Str(server["method"]) ?? "",
                    ["password"] = AmneziaLink.Str(server["password"]) ?? "",
                };
        }
        if (host.Length == 0 || port <= 0)
        {
            throw new KeyParseException("В настройках Xray нет адреса или порта сервера.");
        }

        // streamSettings -> те же параметры, что в ссылках, и общий код TLS/транспорта.
        var stream = ob["streamSettings"] as JsonObject ?? new JsonObject();
        var query = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var security = AmneziaLink.Str(stream["security"]) ?? "none";
        var reality = stream["realitySettings"] as JsonObject;
        var tls = stream["tlsSettings"] as JsonObject;
        if (reality is not null)
        {
            Put(query, "sni", reality["serverName"]);
            Put(query, "pbk", reality["publicKey"]);
            Put(query, "sid", reality["shortId"]);
            Put(query, "fp", reality["fingerprint"]);
        }
        if (tls is not null)
        {
            Put(query, "sni", tls["serverName"]);
            Put(query, "fp", tls["fingerprint"]);
            if (tls["alpn"] is JsonArray alpn)
            {
                query["alpn"] = string.Join(',', alpn.Select(a => a?.ToString()));
            }
            if (tls["allowInsecure"]?.ToString() is "true")
            {
                query["allowInsecure"] = "1";
            }
        }
        var network = AmneziaLink.Str(stream["network"]) ?? "tcp";
        if (stream["wsSettings"] is JsonObject ws)
        {
            Put(query, "path", ws["path"]);
            Put(query, "host", (ws["headers"] as JsonObject)?["Host"] ?? ws["host"]);
        }
        if (stream["grpcSettings"] is JsonObject grpc)
        {
            Put(query, "serviceName", grpc["serviceName"]);
        }
        if (stream["httpupgradeSettings"] is JsonObject hu)
        {
            Put(query, "path", hu["path"]);
            Put(query, "host", hu["host"]);
        }
        var parts = new ProxyUri.Parts(protocol, "", host, port, "", query, name);
        ProxyUri.AddTls(result, security, parts, defaultTls: protocol == "trojan");
        ProxyUri.AddTransport(result, network, parts);
        var proto = protocol switch
        {
            "vless" => "VLESS",
            "vmess" => "VMess",
            "trojan" => "Trojan",
            _ => "Shadowsocks",
        };
        return new KeyServer { Label = name, Host = host, Primary = true, Protocol = proto, Outbound = result };
    }

    private static void Put(Dictionary<string, string> q, string key, JsonNode? value)
    {
        if (AmneziaLink.Str(value) is { Length: > 0 } s)
        {
            q[key] = s;
        }
    }

    private static int ToInt(JsonNode? node) =>
        int.TryParse(node?.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var v) ? v : 0;
}
