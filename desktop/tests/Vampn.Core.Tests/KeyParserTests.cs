using System.Text;
using System.Text.Json.Nodes;
using Vampn.Core.Api;
using Vampn.Core.Keys;

namespace Vampn.Core.Tests;

public class KeyParserTests
{
    [Fact]
    public void VampnConf_AwgParamsGoToEndpoint()
    {
        var wg = WgConf.Parse(Samples.VampnConf());
        Assert.True(wg.IsAmnezia);
        Assert.Equal(4, wg.Cell);
        Assert.True(wg.CellPrimary);
        Assert.Equal("77.233.213.217", wg.Host);
        Assert.Equal(38445, wg.Port);
        Assert.Equal("1.1.1.1", wg.FirstDns());

        var ob = wg.ToOutbound();
        Assert.Equal("awg", (string?)ob["type"]);
        Assert.Equal(Samples.PrivKey, (string?)ob["private_key"]);
        Assert.Equal(1376, (int)ob["mtu"]!);
        Assert.Equal(6, (int)ob["jc"]!);
        Assert.Equal(22, (int)ob["s3"]!);
        Assert.Equal(9, (int)ob["s4"]!);
        Assert.Equal("1000000-1050000000", (string?)ob["h1"]);
        Assert.Equal("<b 0xc30000000108><r 8><b 0x0000449e><r 1150>", (string?)ob["i1"]);
        var peer = ob["peers"]![0]!.AsObject();
        Assert.Equal("77.233.213.217", (string?)peer["address"]);
        Assert.Equal(38445, (int)peer["port"]!);
        Assert.Equal(Samples.Psk, (string?)peer["preshared_key"]);
        Assert.Equal(25, (int)peer["persistent_keepalive_interval"]!);
        Assert.Equal(new[] { "0.0.0.0/0", "::/0" }, peer["allowed_ips"]!.AsArray().Select(x => (string?)x));
    }

    [Fact]
    public void PlainWireGuard_Ipv6Endpoint()
    {
        var wg = WgConf.Parse(Samples.PlainWg);
        Assert.False(wg.IsAmnezia);
        Assert.Equal("WireGuard", wg.ProtocolName);
        Assert.Equal("2001:db8::1", wg.Host);
        Assert.Equal(51820, wg.Port);
        var ob = wg.ToOutbound();
        Assert.Null(ob["jc"]);
        Assert.Null(ob["peers"]![0]!["preshared_key"]);
        Assert.Equal(new[] { "10.0.0.2/32", "fd00::2/128" }, ob["address"]!.AsArray().Select(x => (string?)x));
    }

    [Theory]
    [InlineData("[Interface]\nAddress = 10.0.0.2/32\n[Peer]\nPublicKey = x\nEndpoint = 1.2.3.4:5", "PrivateKey")]
    [InlineData("[Interface]\nPrivateKey = x\nAddress = 10.0.0.2/32\n[Peer]\nPublicKey = y", "Endpoint")]
    [InlineData("[Interface]\nPrivateKey = x\nAddress = 10.0.0.2/32\nJc = много\n[Peer]\nPublicKey = y\nEndpoint = 1.2.3.4:5", "Jc")]
    public void BrokenConf_ExplainsWhat(string text, string word)
    {
        var e = Assert.Throws<KeyParseException>(() => WgConf.Parse(text));
        Assert.Contains(word, e.Message);
    }

    [Fact]
    public void VpnLink_LikeVampnMail()
    {
        var link = Samples.VpnLink(Samples.VampnConf());
        var key = AmneziaLink.Parse(link);
        Assert.Equal("vampn4-anna", key.Name);
        var s = Assert.Single(key.Servers);
        Assert.Equal("AmneziaWG", s.Protocol);
        Assert.Equal("77.233.213.217", (string?)s.Outbound["peers"]![0]!["address"]);
        Assert.Equal("1180000000-1230000000", (string?)s.Outbound["h4"]);
    }

    [Fact]
    public void Parse_DetectsEachFormat()
    {
        var text = string.Join('\n', Samples.VlessReality, Samples.VlessWs, Samples.Vmess(), Samples.Trojan, Samples.SsSip002, Samples.SsLegacy,
            Samples.Hy2, Samples.Tuic, Samples.AnyTls, Samples.Socks, Samples.WgUri, Samples.VpnLink(Samples.VampnConf()));
        var r = KeyParser.Parse(text);
        Assert.Empty(r.Errors);
        Assert.Equal(new[] { "VLESS", "VLESS", "VMess", "Trojan", "Shadowsocks", "Shadowsocks", "Hysteria2", "TUIC", "AnyTLS", "SOCKS", "WireGuard", "AmneziaWG" },
            r.Keys.Select(k => k.Servers[0].Protocol));
    }

    [Fact]
    public void VlessReality_Fields()
    {
        var key = ProxyUri.Parse(Samples.VlessReality);
        Assert.Equal("Финляндия", key.Name);
        var ob = key.Servers[0].Outbound;
        Assert.Equal("xtls-rprx-vision", (string?)ob["flow"]);
        Assert.Equal("www.microsoft.com", (string?)ob["tls"]!["server_name"]);
        Assert.Equal("SbVKOEMjK0sIlbwg4akyBg5mL5KZwwB-ed4eEE7YnRc", (string?)ob["tls"]!["reality"]!["public_key"]);
        Assert.Equal("6ba85179e30d4fc2", (string?)ob["tls"]!["reality"]!["short_id"]);
        Assert.Equal("chrome", (string?)ob["tls"]!["utls"]!["fingerprint"]);
        Assert.Null(ob["transport"]);
    }

    [Fact]
    public void VlessWs_PathAndHost()
    {
        var ob = ProxyUri.Parse(Samples.VlessWs).Servers[0].Outbound;
        Assert.Equal("ws", (string?)ob["transport"]!["type"]);
        Assert.Equal("/ws?ed=2048", (string?)ob["transport"]!["path"]);
        Assert.Equal("cdn.example.com", (string?)ob["transport"]!["headers"]!["Host"]);
    }

    [Fact]
    public void Shadowsocks_BothForms()
    {
        var a = ProxyUri.Parse(Samples.SsSip002).Servers[0].Outbound;
        Assert.Equal("chacha20-ietf-poly1305", (string?)a["method"]);
        Assert.Equal("password", (string?)a["password"]);
        var b = ProxyUri.Parse(Samples.SsLegacy).Servers[0].Outbound;
        Assert.Equal("aes-256-gcm", (string?)b["method"]);
        Assert.Equal("192.0.2.6", (string?)b["server"]);
        Assert.Equal(8388, (int)b["server_port"]!);
    }

    [Fact]
    public void Xhttp_IsExplained()
    {
        var r = KeyParser.Parse("vless://id@h.example:443?security=tls&type=xhttp#x");
        Assert.Empty(r.Keys);
        Assert.Contains("XHTTP", Assert.Single(r.Errors));
    }

    [Fact]
    public void Base64Subscription_IsSplit()
    {
        var content = Convert.ToBase64String(Encoding.UTF8.GetBytes(Samples.Trojan + "\n" + Samples.Hy2 + "\n"));
        var r = KeyParser.ParseSubscription(content, "моя подписка");
        var key = Assert.Single(r.Keys);
        Assert.Equal("моя подписка", key.Name);
        Assert.Equal(2, key.Servers.Count);
        Assert.True(key.Servers[0].Primary);
        Assert.False(key.Servers[1].Primary);
    }

    [Fact]
    public void SingBoxJson_AndXrayJson()
    {
        var sb = KeyParser.Parse("""{"type":"vless","tag":"de","server":"de.example","server_port":443,"uuid":"0b4f3e88-9a3e-4a2c-8c3b-1d2e3f4a5b6c"}""");
        Assert.Equal("de", Assert.Single(sb.Keys).Name);
        Assert.Null(sb.Keys[0].Servers[0].Outbound["tag"]);

        var xray = """
            {"outbounds":[{"protocol":"vless","settings":{"vnext":[{"address":"x.example","port":443,"users":[{"id":"0b4f3e88-9a3e-4a2c-8c3b-1d2e3f4a5b6c","flow":"xtls-rprx-vision"}]}]},
             "streamSettings":{"network":"tcp","security":"reality","realitySettings":{"serverName":"www.apple.com","publicKey":"SbVKOEMjK0sIlbwg4akyBg5mL5KZwwB-ed4eEE7YnRc","shortId":"ab","fingerprint":"firefox"}}}]}
            """;
        var x = Assert.Single(KeyParser.Parse(xray, "amnezia xray").Keys);
        var ob = x.Servers[0].Outbound;
        Assert.Equal("vless", (string?)ob["type"]);
        Assert.Equal("www.apple.com", (string?)ob["tls"]!["server_name"]);
        Assert.Equal("firefox", (string?)ob["tls"]!["utls"]!["fingerprint"]);
    }

    [Fact]
    public void Garbage_IsReported()
    {
        var r = KeyParser.Parse("привет, это не ключ");
        Assert.Empty(r.Keys);
        Assert.Single(r.Errors);
    }

    [Fact]
    public void AccountToken_CellsPrimaryFirst()
    {
        var token = new KeyToken("anna", null, null,
        [
            new KeyConf(5, "203.0.113.50", false, Samples.VampnConf("203.0.113.50", 40000, 5, false)),
            new KeyConf(4, "77.233.213.217", true, Samples.VampnConf()),
        ]);
        var key = AccountKeys.FromToken(token, "vampn4-anna");
        Assert.Equal("acc:anna", key.Id);
        Assert.Equal("vampn4-anna", key.Name);
        Assert.Equal(2, key.Servers.Count);
        Assert.Equal("ячейка 5", key.Servers[0].Label);
        Assert.Equal("ячейка 4 · основная", key.Servers[1].Label);
        Assert.True(key.Servers[1].Primary);
    }

    [Fact]
    public void AccountToken_CellNumbersAndNames()
    {
        var token = new KeyToken("anna", null, null,
        [
            new KeyConf(4, "77.233.213.217", true, Samples.VampnConf(), "vampn_4"),
            new KeyConf(5, "203.0.113.50", false, Samples.VampnConf("203.0.113.50", 40000, 5, false), "ams-main"),
            new KeyConf(6, "203.0.113.60", false, Samples.VampnConf("203.0.113.60", 40000, 6, false)),
        ]);
        var key = AccountKeys.FromToken(token, null);
        Assert.Equal("ячейка 4 · vampn_4 · основная", key.Servers[0].Label);
        Assert.Equal("ячейка 5 · ams-main", key.Servers[1].Label);
        Assert.Equal("ячейка 6", key.Servers[2].Label);   // старый сервер без имени
        Assert.Equal(new int?[] { 4, 5, 6 }, key.Servers.Select(s => s.Cell).ToArray());
        Assert.Equal("ams-main", key.Servers[1].CellName);
        Assert.Null(key.Servers[2].CellName);
        Assert.Equal(5, key.Servers[1].Clone().Cell);
    }

    [Fact]
    public void AccountToken_FallsBackToLink()
    {
        var token = new KeyToken("anna", Samples.VpnLink(Samples.VampnConf()), null, null);
        var key = AccountKeys.FromToken(token, null);
        Assert.Equal("anna", key.Name);
        Assert.Single(key.Servers);
    }
}
