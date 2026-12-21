using System.Buffers.Binary;
using System.IO.Compression;
using System.Text;
using System.Text.Json.Nodes;

namespace Vampn.Core.Tests;

/// <summary>Ключи в том виде, в каком их выдаёт vampn (шаблон render() в server/vampn/vampn) и другие клиенты.</summary>
internal static class Samples
{
    public const string PrivKey = "4C9tV8m8vZb0pXWQ0yS2s3Y2cmVkYWN0ZWRrZXlBQUE=";
    public const string PubKey = "bFz1t2sY8Qy0p8VQm0pKZ3c2ZXJ2ZXJwdWJrZXlCQkI=";
    public const string Psk = "Rk5v3mGd0bH5rZQ3aW5wc2tyZWRhY3RlZGtleUNDQ0M=";

    /// <summary>.conf ячейки vampn: параметры AmneziaWG 2.0 как у install.sh (H1–H4 диапазоны, S3/S4, I1 «QUIC»).</summary>
    public static string VampnConf(string ip = "77.233.213.217", int port = 38445, int cell = 4, bool primary = true) => $"""
        # vampn-cell {cell} {ip} {(primary ? "primary" : "backup")}
        [Interface]
        PrivateKey = {PrivKey}
        Address = 10.77.12.5/32
        DNS = 1.1.1.1, 9.9.9.9
        MTU = 1376
        Jc = 6
        Jmin = 55
        Jmax = 870
        S1 = 37
        S2 = 81
        S3 = 22
        S4 = 9
        H1 = 1000000-1050000000
        H2 = 1060000000-1110000000
        H3 = 1120000000-1170000000
        H4 = 1180000000-1230000000
        I1 = <b 0xc30000000108><r 8><b 0x0000449e><r 1150>

        [Peer]
        PublicKey = {PubKey}
        PresharedKey = {Psk}
        AllowedIPs = 0.0.0.0/0, ::/0
        Endpoint = {ip}:{port}
        PersistentKeepalive = 25
        """;

    /// <summary>Ключ шифрования заголовков (HeaderProtectionKey): 32 байта в base64, как PrivateKey.</summary>
    public const string HeaderKey = "aGVhZGVycHJvdGVjdGlvbmtleXJlZGFjdGVkQUFBQUE=";

    /// <summary>
    /// .conf сервера AmneziaWG 3.1, каким его отдаёт AmneziaVPN 5 (client/server_scripts/awg/template.conf и значения из
    /// awgInstaller.cpp): H1–H4 = 1..4, S1–S4 = 12, HeaderProtectionKey, сроки диапазонами, выключатели on, DNS - подстановками
    /// (их AmneziaVPN заполняет при подключении), PersistentKeepalive диапазоном, MTU в файле нет.
    /// </summary>
    public static string Amnezia31Conf(string ip = "203.0.113.61", int port = 55424, string trailers = "on", string extra = "") => $"""
        [Interface]
        Address = 10.8.1.3/32
        DNS = $PRIMARY_DNS, $SECONDARY_DNS
        PrivateKey = {PrivKey}
        Jc = 5
        Jmin = 10
        Jmax = 50
        S1 = 12
        S2 = 12
        S3 = 12
        S4 = 12
        H1 = 1
        H2 = 2
        H3 = 3
        H4 = 4
        HeaderProtectionKey = {HeaderKey}
        RekeyAfterTime = 100-120
        RekeyTimeout = 3-7
        RejectAfterTime = 150-180
        KeepaliveTimeout = 5-15
        MaxHandshakeAttempts = 15-20
        RandomTrailers = {trailers}
        DisableCookies = on
        {extra}

        [Peer]
        PublicKey = {PubKey}
        PresharedKey = {Psk}
        AllowedIPs = 0.0.0.0/0, ::/0
        Endpoint = {ip}:{port}
        PersistentKeepalive = 25-35
        """;

    /// <summary>vpn:// из AmneziaVPN 5 для сервера AmneziaWG 3.1: «Поделиться» -> «Для приложения AmneziaVPN».</summary>
    public static string Amnezia31Link(string? conf = null, bool withConf = true)
    {
        var last = new JsonObject
        {
            ["Jc"] = "5", ["Jmin"] = "10", ["Jmax"] = "50", ["S1"] = "12", ["S2"] = "12", ["S3"] = "12", ["S4"] = "12",
            ["H1"] = "1", ["H2"] = "2", ["H3"] = "3", ["H4"] = "4",
            ["HeaderProtectionKey"] = HeaderKey,
            ["RekeyAfterTime"] = "100-120", ["RekeyTimeout"] = "3-7", ["RejectAfterTime"] = "150-180",
            ["KeepaliveTimeout"] = "5-15", ["MaxHandshakeAttempts"] = "15-20",
            ["RandomTrailers"] = "on", ["DisableCookies"] = "on",
            ["client_ip"] = "10.8.1.3",
            ["client_priv_key"] = PrivKey,
            ["client_pub_key"] = PubKey,
            ["clientId"] = PubKey,
            ["hostName"] = "203.0.113.61",
            ["port"] = 55424,
            ["mtu"] = "1376",
            ["psk_key"] = Psk,
            ["server_pub_key"] = PubKey,
            ["allowed_ips"] = new JsonArray("0.0.0.0/0", "::/0"),
            ["persistent_keep_alive"] = "25-35",
        };
        if (withConf)
        {
            last["config"] = conf ?? Amnezia31Conf();
        }
        var awg = new JsonObject
        {
            ["port"] = "55424",
            ["transport_proto"] = "udp",
            ["protocol_version"] = "3.1",
            ["HeaderProtectionKey"] = HeaderKey,
            ["last_config"] = last.ToJsonString(),
        };
        var doc = new JsonObject
        {
            ["containers"] = new JsonArray(new JsonObject { ["container"] = "amnezia-awg2", ["awg"] = awg }),
            ["defaultContainer"] = "amnezia-awg2",
            ["description"] = "Сервер 1",
            ["dns1"] = "1.1.1.1",
            ["dns2"] = "1.0.0.1",
            ["hostName"] = "203.0.113.61",
        };
        return Pack(doc);
    }

    public const string PlainWg = $"""
        [Interface]
        PrivateKey = {PrivKey}
        Address = 10.0.0.2/32, fd00::2/128
        DNS = 8.8.8.8

        [Peer]
        PublicKey = {PubKey}
        AllowedIPs = 0.0.0.0/0
        Endpoint = [2001:db8::1]:51820
        """;

    /// <summary>vpn:// так же, как vpn_link() в vampn: JSON -> qCompress(…, 8) -> base64url без «=».</summary>
    public static string VpnLink(string conf, string description = "vampn4-anna", string container = "amnezia-awg2")
    {
        var last = new JsonObject
        {
            ["config"] = conf,
            ["hostName"] = "77.233.213.217",
            ["port"] = 38445,
            ["client_priv_key"] = PrivKey,
            ["server_pub_key"] = PubKey,
            ["psk_key"] = Psk,
            ["H1"] = "1000000-1050000000",
        };
        var awg = new JsonObject
        {
            ["port"] = "38445",
            ["transport_proto"] = "udp",
            ["protocol_version"] = "2",
            ["last_config"] = last.ToJsonString(),
        };
        var doc = new JsonObject
        {
            ["containers"] = new JsonArray(new JsonObject { ["container"] = container, ["awg"] = awg }),
            ["defaultContainer"] = container,
            ["description"] = description,
            ["dns1"] = "1.1.1.1",
            ["dns2"] = "9.9.9.9",
            ["hostName"] = "77.233.213.217",
        };
        return Pack(doc);
    }

    /// <summary>JSON -> qCompress(…, 8) -> base64url без «=»: так упаковывают ключ и vampn, и AmneziaVPN.</summary>
    private static string Pack(JsonObject doc)
    {
        var raw = Encoding.UTF8.GetBytes(doc.ToJsonString());
        using var ms = new MemoryStream();
        var len = new byte[4];
        BinaryPrimitives.WriteInt32BigEndian(len, raw.Length);
        ms.Write(len);
        using (var z = new ZLibStream(ms, CompressionLevel.Optimal, leaveOpen: true))
        {
            z.Write(raw);
        }
        return "vpn://" + Convert.ToBase64String(ms.ToArray()).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    public const string VlessReality =
        "vless://0b4f3e88-9a3e-4a2c-8c3b-1d2e3f4a5b6c@203.0.113.10:443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.microsoft.com&fp=chrome&pbk=SbVKOEMjK0sIlbwg4akyBg5mL5KZwwB-ed4eEE7YnRc&sid=6ba85179e30d4fc2&type=tcp#%D0%A4%D0%B8%D0%BD%D0%BB%D1%8F%D0%BD%D0%B4%D0%B8%D1%8F";

    public const string VlessWs =
        "vless://0b4f3e88-9a3e-4a2c-8c3b-1d2e3f4a5b6c@cdn.example.com:443?security=tls&type=ws&path=%2Fws%3Fed%3D2048&host=cdn.example.com&sni=cdn.example.com#ws";

    public static string Vmess()
    {
        var j = new JsonObject
        {
            ["v"] = "2",
            ["ps"] = "vmess-test",
            ["add"] = "198.51.100.7",
            ["port"] = "8443",
            ["id"] = "0b4f3e88-9a3e-4a2c-8c3b-1d2e3f4a5b6c",
            ["aid"] = "0",
            ["net"] = "grpc",
            ["path"] = "grpc-svc",
            ["tls"] = "tls",
            ["sni"] = "vm.example.com",
        };
        return "vmess://" + Convert.ToBase64String(Encoding.UTF8.GetBytes(j.ToJsonString()));
    }

    public const string Trojan = "trojan://secret-pass@tr.example.com:443?sni=tr.example.com&type=grpc&serviceName=tro#trojan";
    public const string SsSip002 = "ss://Y2hhY2hhMjAtaWV0Zi1wb2x5MTMwNTpwYXNzd29yZA@192.0.2.5:8388#ss-new";
    public const string SsLegacy = "ss://YWVzLTI1Ni1nY206cGFzc0AxOTIuMC4yLjY6ODM4OA==#ss-old";
    public const string Hy2 = "hysteria2://authpass@hy.example.com:8443/?sni=hy.example.com&obfs=salamander&obfs-password=obfspw&insecure=1#hy2";
    public const string Tuic = "tuic://0b4f3e88-9a3e-4a2c-8c3b-1d2e3f4a5b6c:tuicpass@tuic.example.com:443?congestion_control=bbr&alpn=h3&sni=tuic.example.com#tuic";
    public const string AnyTls = "anytls://atpass@at.example.com:443?sni=at.example.com#anytls";
    public const string Socks = "socks://dXNlcjpwYXNz@127.0.0.1:1080#socks";
    public const string WgUri = $"wireguard://{PrivKey}@198.51.100.9:51820?publickey={PubKey}&address=10.66.0.2/32&mtu=1280#wg";
}
