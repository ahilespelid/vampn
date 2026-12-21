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
    public void Amnezia31Conf_EverythingTheServerNeedsGoesToEndpoint()
    {
        var wg = WgConf.Parse(Samples.Amnezia31Conf());
        Assert.True(wg.IsAmnezia);
        Assert.Empty(wg.Unknown);
        Assert.Null(wg.UnknownNote());
        Assert.Null(wg.FirstDns());

        var ob = wg.ToOutbound();
        // Без этого ключа сервер 3.1 не разбирает ни одного пакета: рукопожатия нет, «серверы ключа не отвечают».
        Assert.Equal(Samples.HeaderKey, (string?)ob["header_protection_key"]);
        Assert.Equal("100-120", (string?)ob["rekey_after_time"]);
        Assert.Equal("3-7", (string?)ob["rekey_timeout"]);
        Assert.Equal("150-180", (string?)ob["reject_after_time"]);
        Assert.Equal("5-15", (string?)ob["keepalive_timeout"]);
        Assert.Equal("15-20", (string?)ob["max_handshake_attempts"]);
        Assert.True((bool)ob["random_trailers"]!);
        Assert.True((bool)ob["disable_cookies"]!);
        Assert.Null(ob["content_padding_addition"]);
        Assert.Equal(12, (int)ob["s4"]!);
        Assert.Equal("4", (string?)ob["h4"]);
        // Ядро принимает одно число, а не диапазон «25-35»: нижняя граница.
        Assert.Equal(25, (int)ob["peers"]![0]!["persistent_keepalive_interval"]!);
    }

    [Fact]
    public void Amnezia31Conf_OffSwitchesAndPaddingRange()
    {
        var ob = WgConf.Parse(Samples.Amnezia31Conf(trailers: "off", extra: "ContentPaddingAddition = 10-100")).ToOutbound();
        Assert.Null(ob["random_trailers"]);
        Assert.True((bool)ob["disable_cookies"]!);
        Assert.Equal("10-100", (string?)ob["content_padding_addition"]);
    }

    [Theory]
    [InlineData("HeaderProtectionKey = AAAA", "HeaderProtectionKey")]
    [InlineData("RekeyTimeout = 7-3", "RekeyTimeout")]
    [InlineData("KeepaliveTimeout = скоро", "KeepaliveTimeout")]
    [InlineData("RandomTrailers = иногда", "RandomTrailers")]
    public void Amnezia31Conf_BrokenValue_ExplainsWhat(string line, string word)
    {
        var name = line.Split(' ')[0];
        var text = System.Text.RegularExpressions.Regex.Replace(Samples.Amnezia31Conf(), $@"(?m)^(\s*){name} = .*$", "$1" + line);
        Assert.Contains(line, text);
        var e = Assert.Throws<KeyParseException>(() => WgConf.Parse(text));
        Assert.Contains(word, e.Message);
    }

    [Fact]
    public void HeaderProtectionKey_NeedsPaddingForItsNonce()
    {
        // С таким ключом ядро не поднимет туннель и не запустится весь VPN - не пускаем его дальше окна добавления.
        var e = Assert.Throws<KeyParseException>(() => WgConf.Parse(Samples.Amnezia31Conf().Replace("S3 = 12", "S3 = 8")));
        Assert.Contains("S3", e.Message);
        Assert.Contains("12", e.Message);
    }

    [Fact]
    public void UnknownLines_AreNamedNotSilentlyDropped()
    {
        var wg = WgConf.Parse(Samples.Amnezia31Conf(extra: "QuantumShield = 7\nTable = off\nPostUp = echo ok"));
        Assert.Equal(new[] { "QuantumShield" }, wg.Unknown);
        var r = KeyParser.Parse(Samples.Amnezia31Conf(extra: "QuantumShield = 7"), "мой");
        Assert.Empty(r.Errors);
        var note = Assert.Single(r.Warnings);
        Assert.Contains("QuantumShield", note);
        Assert.Empty(KeyParser.Parse(Samples.VampnConf()).Warnings);
        Assert.Empty(KeyParser.Parse(Samples.PlainWg).Warnings);
    }

    [Fact]
    public void Amnezia31Link_FromAmneziaVpn5()
    {
        var r = KeyParser.Parse(Samples.Amnezia31Link(), "moscaw");
        Assert.Empty(r.Errors);
        Assert.Empty(r.Warnings);
        var key = Assert.Single(r.Keys);
        Assert.Equal("moscaw", key.Name);
        var s = Assert.Single(key.Servers);
        Assert.Equal("Сервер 1", s.Label);
        Assert.Equal("AmneziaWG", s.Protocol);
        Assert.Equal("203.0.113.61", s.Host);
        Assert.Null(s.Dns);
        Assert.Equal(Samples.HeaderKey, (string?)s.Outbound["header_protection_key"]);
        Assert.True((bool)s.Outbound["random_trailers"]!);
        Assert.Equal("150-180", (string?)s.Outbound["reject_after_time"]);
        // MTU у AmneziaVPN лежит рядом с .conf, в поле mtu.
        Assert.Equal(1376, (int)s.Outbound["mtu"]!);
    }

    [Fact]
    public void Amnezia31Link_WithoutReadyConf_BuiltFromFields()
    {
        var key = AmneziaLink.Parse(Samples.Amnezia31Link(withConf: false));
        var ob = Assert.Single(key.Servers).Outbound;
        Assert.Equal(Samples.HeaderKey, (string?)ob["header_protection_key"]);
        Assert.Equal("100-120", (string?)ob["rekey_after_time"]);
        Assert.True((bool)ob["disable_cookies"]!);
        Assert.Equal(1376, (int)ob["mtu"]!);
        Assert.Equal(25, (int)ob["peers"]![0]!["persistent_keepalive_interval"]!);
        Assert.Equal(55424, (int)ob["peers"]![0]!["port"]!);
    }

    [Fact]
    public void VpnLink_ConfWithItsOwnMtu_KeepsIt()
    {
        var s = Assert.Single(AmneziaLink.Parse(Samples.Amnezia31Link(Samples.Amnezia31Conf(extra: "MTU = 1300"))).Servers);
        Assert.Equal(1300, (int)s.Outbound["mtu"]!);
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
