using System.Text.Json.Nodes;
using Vampn.Core.Keys;
using Vampn.Core.Routing;
using Vampn.Core.SingBox;

namespace Vampn.Core.Tests;

public class ConfigBuilderTests
{
    private static VpnKey Account() => new()
    {
        Id = "acc:anna",
        Name = "vampn4-anna",
        Source = KeySource.Account,
        Servers =
        [
            WgConf.Parse(Samples.VampnConf("203.0.113.50", 40000, 5, false)).ToServer("ячейка 5", false),
            WgConf.Parse(Samples.VampnConf()).ToServer("ячейка 4 · основная", true),
        ],
    };

    private static VpnKey Vless() => new()
    {
        Id = "imp:fi",
        Name = "Финляндия",
        Source = KeySource.Imported,
        Servers = ProxyUri.Parse(Samples.VlessReality).Servers,
    };

    private static JsonArray Rules(BuildResult r) => r.Config["route"]!["rules"]!.AsArray();

    private static string? Outbound(BuildResult r, string field, string value) =>
        Rules(r).OfType<JsonObject>()
            .FirstOrDefault(x => x[field] is JsonArray a && a.Any(v => (string?)v == value)) is { } rule
            ? (string?)rule["outbound"] ?? "action:" + (string?)rule["action"]
            : null;

    [Fact]
    public void Defaults_EverythingThroughMainKey_PrimaryFirst()
    {
        var r = ConfigBuilder.Build([Account()], new RoutingProfile { MainKeyId = "acc:anna" }, new BuildOptions { Windows = true });
        Assert.Equal("k0", (string?)r.Config["route"]!["final"]);
        var g = Assert.Single(r.Groups);
        Assert.Equal(new[] { "k0-0", "k0-1" }, g.Members);
        Assert.Equal("ячейка 4 · основная", g.Labels[0]);
        Assert.False(g.DirectFallback);
        var endpoints = r.Config["endpoints"]!.AsArray();
        Assert.Equal("77.233.213.217", (string?)endpoints[0]!["peers"]![0]!["address"]);
        Assert.Equal("dns-k0", (string?)r.Config["dns"]!["final"]);
        Assert.Empty(r.Warnings);
    }

    /// <summary>На macOS имя «vampn» ядро не принимает («bad tun name») и VPN не запускается: имя utunN оно выбирает само.</summary>
    [Fact]
    public void TunName_OnlyOnWindows()
    {
        JsonNode Tun(bool windows) => ConfigBuilder.Build([Account()], new RoutingProfile { MainKeyId = "acc:anna" }, new BuildOptions { Windows = windows }).Config["inbounds"]![0]!;
        Assert.Equal("vampn", (string?)Tun(true)["interface_name"]);
        Assert.Null(Tun(false)["interface_name"]);
    }

    [Fact]
    public void Checkbox_Off_MeansDirect_On_MeansKey()
    {
        var profile = new RoutingProfile
        {
            MainKeyId = "acc:anna",
            OtherViaVpn = false,
            Rules =
            [
                new RouteRule { Kind = RuleKind.App, Value = @"C:\Program Files\Telegram\Telegram.exe" },
                new RouteRule { Kind = RuleKind.App, Value = @"C:\Games\game.exe", ViaVpn = false },
                new RouteRule { Kind = RuleKind.App, Value = "chrome.exe", KeyId = "imp:fi" },
            ],
        };
        var r = ConfigBuilder.Build([Account(), Vless()], profile, new BuildOptions { Windows = true });
        Assert.Equal("direct", (string?)r.Config["route"]!["final"]);
        Assert.Equal("k0", Outbound(r, "process_path_regex", @"(?i)^C:\\Program Files\\Telegram\\Telegram\.exe$"));
        Assert.Equal("direct", Outbound(r, "process_path_regex", @"(?i)^C:\\Games\\game\.exe$"));
        Assert.Equal("k1", Outbound(r, "process_path_regex", @"(?i)\\chrome\.exe$"));
        Assert.Equal("dns-direct", (string?)r.Config["dns"]!["final"]);
    }

    [Fact]
    public void Order_BlocksSitesAddressesLanApps()
    {
        var profile = new RoutingProfile
        {
            MainKeyId = "acc:anna",
            Rules =
            [
                new RouteRule { Kind = RuleKind.App, Value = "/Applications/Telegram.app" },
                new RouteRule { Kind = RuleKind.Address, Value = "10.8.0.0/16", ViaVpn = false },
                new RouteRule { Kind = RuleKind.Site, Value = "https://www.YouTube.com/watch?v=1", KeyId = "imp:fi" },
                new RouteRule { Kind = RuleKind.Site, Value = "ads.example.com", Block = true },
                new RouteRule { Kind = RuleKind.Address, Value = "1.2.3.4" },
            ],
        };
        var r = ConfigBuilder.Build([Account(), Vless()], profile, new BuildOptions { Windows = false });
        var fields = Rules(r).OfType<JsonObject>().Select(x => x.Select(p => p.Key).FirstOrDefault(k => k is not ("outbound" or "action")) ?? "action").ToList();
        Assert.Equal(new[] { "type", "action", "protocol", "domain", "domain_suffix", "domain_suffix", "ip_cidr", "ip_cidr", "ip_is_private", "process_path_regex" }, fields);
        Assert.Equal("action:reject", Outbound(r, "domain_suffix", "ads.example.com"));
        Assert.Equal("k1", Outbound(r, "domain_suffix", "www.youtube.com"));
        Assert.Equal("direct", Outbound(r, "ip_cidr", "10.8.0.0/16"));
        Assert.Equal("k0", Outbound(r, "ip_cidr", "1.2.3.4/32"));
        Assert.Equal("k0", Outbound(r, "process_path_regex", @"^/Applications/Telegram\.app/"));
        var dnsRules = r.Config["dns"]!["rules"]!.AsArray().OfType<JsonObject>().ToList();
        Assert.Contains(dnsRules, x => (string?)x["action"] == "reject");
        Assert.Contains(dnsRules, x => (string?)x["server"] == "dns-k1" && x["domain_suffix"]!.AsArray().Any(v => (string?)v == "www.youtube.com"));
    }

    private static VpnKey AccountWithCells() => new()
    {
        Id = "acc:anna",
        Name = "vampn4-anna",
        Source = KeySource.Account,
        Servers =
        [
            new KeyServer { Label = "ячейка 4 · основная", Primary = true, Protocol = "AmneziaWG", Cell = 4,
                Outbound = WgConf.Parse(Samples.VampnConf()).ToServer("x", true).Outbound },
            new KeyServer { Label = "ячейка 5 · ams-main", Primary = false, Protocol = "AmneziaWG", Cell = 5, CellName = "ams-main",
                Outbound = WgConf.Parse(Samples.VampnConf("203.0.113.50", 40000, 5, false)).ToServer("y", false).Outbound },
        ],
    };

    [Fact]
    public void KeyCell_Chosen_IsFirst_Missing_AutoWithWarning()
    {
        var auto = ConfigBuilder.Build([AccountWithCells()], new RoutingProfile { MainKeyId = "acc:anna" });
        Assert.Equal(new[] { "k0-0", "k0-1" }, Assert.Single(auto.Groups).Members);

        var pinned = ConfigBuilder.Build([AccountWithCells()], new RoutingProfile { MainKeyId = "acc:anna", KeyCells = new() { ["acc:anna"] = 5 } });
        var g = Assert.Single(pinned.Groups);
        Assert.Equal(new[] { "ячейка 5 · ams-main", "ячейка 4 · основная" }, g.Labels);   // выбранная первой, замолчит - другая
        Assert.Equal("203.0.113.50", (string?)pinned.Config["endpoints"]!.AsArray()[0]!["peers"]![0]!["address"]);
        Assert.Empty(pinned.Warnings);

        var gone = ConfigBuilder.Build([AccountWithCells()], new RoutingProfile { MainKeyId = "acc:anna", KeyCells = new() { ["acc:anna"] = 9 } });
        Assert.Equal(2, Assert.Single(gone.Groups).Members.Count);
        Assert.Contains(gone.Warnings, w => w.Contains("выбрана ячейка 9"));

        var killOff = ConfigBuilder.Build([AccountWithCells()], new RoutingProfile { MainKeyId = "acc:anna", KillSwitch = false, KeyCells = new() { ["acc:anna"] = 5 } });
        Assert.Equal(new[] { "k0-0", "k0-1", "direct" }, Assert.Single(killOff.Groups).Members);   // «напрямую» - только после всех серверов
    }

    private static VpnKey World() => new()
    {
        Id = "acc:anna",
        Name = "anna",
        Source = KeySource.Account,
        Servers = new[] { (4, "NL"), (5, "DE"), (6, "CN"), (7, "DE") }.Select(x => new KeyServer
        {
            Label = $"{x.Item2}{x.Item1}", Primary = x.Item1 == 4, Protocol = "AmneziaWG", Cell = x.Item1, Country = x.Item2,
            Outbound = WgConf.Parse(Samples.VampnConf($"203.0.113.{x.Item1}", 40000, x.Item1, false)).ToServer("x", false).Outbound,
        }).ToList(),
    };

    [Fact]
    public void CountryPerRule_OwnGroup_ServersAreShared()
    {
        var profile = new RoutingProfile
        {
            MainKeyId = "acc:anna",
            Rules =
            [
                new RouteRule { Kind = RuleKind.App, Value = "a.exe", Country = "CN" },
                new RouteRule { Kind = RuleKind.App, Value = "b.exe", Country = "DE" },
                new RouteRule { Kind = RuleKind.Site, Value = "youtube.com", Country = "DE" },
                new RouteRule { Kind = RuleKind.App, Value = "c.exe", Country = "JP" },
            ],
        };
        var r = ConfigBuilder.Build([World()], profile, new BuildOptions { Windows = true });
        Assert.Equal(new[] { "k0", "k0-CN", "k0-DE" }, r.Groups.Select(g => g.Tag));
        Assert.All(r.Groups, g => Assert.Equal("acc:anna", g.KeyId));
        Assert.Equal(new[] { "NL4", "DE5", "CN6", "DE7" }, r.Groups[0].Labels);
        Assert.Equal(new[] { "CN6", "NL4", "DE5", "DE7" }, r.Groups[1].Labels);   // замолчит вся страна - остальные, чтобы интернет не пропал
        Assert.Equal(new[] { "DE5", "DE7", "NL4", "CN6" }, r.Groups[2].Labels);
        Assert.Equal(new[] { "k0-2", "k0-0", "k0-1", "k0-3" }, r.Groups[1].Members);   // тот же сервер - то же подключение, второго нет
        Assert.Equal(4, r.Config["endpoints"]!.AsArray().Count);
        Assert.Equal("k0-CN", Rules(r).OfType<JsonObject>().First(x => x["process_path_regex"] is JsonArray v && v[0]!.ToString().Contains('a'))["outbound"]!.ToString());
        Assert.Equal("k0-DE", Outbound(r, "domain_suffix", "youtube.com"));
        Assert.Contains(DnsRules(r), x => (string?)x["server"] == "dns-k0-DE");
        Assert.Contains(r.Warnings, w => w.Contains("JP"));   // серверов там нет - вместе со всем VPN
        Assert.Equal("k0", (string?)r.Config["route"]!["final"]);
    }

    [Fact]
    public void CountryPerRule_EverythingElseDirect_NoExtraGroup()
    {
        var profile = new RoutingProfile { MainKeyId = "acc:anna", OtherViaVpn = false, Rules = [new RouteRule { Kind = RuleKind.App, Value = "a.exe", Country = "DE" }] };
        var g = Assert.Single(ConfigBuilder.Build([World()], profile, new BuildOptions { Windows = true }).Groups);
        Assert.Equal("k0-DE", g.Tag);
        Assert.Equal(new[] { "k0-0", "k0-1", "k0-2", "k0-3" }, g.Members);
    }

    [Fact]
    public void KillSwitchOff_AddsDirectAsLastServer()
    {
        var r = ConfigBuilder.Build([Account()], new RoutingProfile { MainKeyId = "acc:anna", KillSwitch = false });
        var g = Assert.Single(r.Groups);
        Assert.Equal("direct", g.Members[^1]);
        Assert.True(g.DirectFallback);
    }

    private static List<JsonObject> DnsRules(BuildResult r) => r.Config["dns"]!["rules"]!.AsArray().OfType<JsonObject>().ToList();

    private static JsonObject DnsServer(BuildResult r, string tag) =>
        r.Config["dns"]!["servers"]!.AsArray().OfType<JsonObject>().Single(x => (string?)x["tag"] == tag);

    /// <summary>Все режимы, которые упоминает правило (простое или составное).</summary>
    private static List<string> Modes(JsonNode? rule)
    {
        var list = new List<string>();
        if (rule is JsonObject o)
        {
            if ((string?)o["clash_mode"] is { } mode)
            {
                list.Add(mode);
            }
            if (o["rules"] is JsonArray inner)
            {
                foreach (var x in inner)
                {
                    list.AddRange(Modes(x));
                }
            }
        }
        return list;
    }

    [Fact]
    public void DirectDns_IsTheNetworksOwn_UnlessAddressIsSet()
    {
        var auto = ConfigBuilder.Build([Account()], new RoutingProfile { MainKeyId = "acc:anna" });
        var local = DnsServer(auto, "dns-direct");
        Assert.Equal("local", (string?)local["type"]);
        Assert.Null(local["server"]);   // ни одного зашитого адреса: DNS берётся у сети, в которой сейчас компьютер
        Assert.Equal("dns-direct", (string?)auto.Config["route"]!["default_domain_resolver"]!["server"]);

        foreach (var empty in new[] { "", "  ", "не адрес" })
        {
            Assert.Equal("local", (string?)DnsServer(ConfigBuilder.Build([Account()], new RoutingProfile(), new BuildOptions { DirectDns = empty }), "dns-direct")["type"]);
        }

        var own = DnsServer(ConfigBuilder.Build([Account()], new RoutingProfile(), new BuildOptions { DirectDns = " 9.9.9.9 " }), "dns-direct");
        Assert.Equal("udp", (string?)own["type"]);
        Assert.Equal("9.9.9.9", (string?)own["server"]);
    }

    [Fact]
    public void KeyGoneDirect_ItsNamesGoToNetworkDns_ByMode()
    {
        // один ключ, kill switch выключен: режим d1 - ключ идёт напрямую, остальные имена разрешает DNS сети
        var one = ConfigBuilder.Build([Account()], new RoutingProfile { MainKeyId = "acc:anna", KillSwitch = false });
        Assert.Equal(1, Assert.Single(one.Groups).DnsMask);
        var last = DnsRules(one)[^1];
        Assert.Equal("d1", (string?)last["clash_mode"]);
        Assert.Equal("dns-direct", (string?)last["server"]);
        Assert.Equal("dns-k0", (string?)one.Config["dns"]!["final"]);

        // kill switch включён: «напрямую» не бывает - режимов нет
        var kill = ConfigBuilder.Build([Account()], new RoutingProfile { MainKeyId = "acc:anna", KillSwitch = true });
        Assert.Equal(0, Assert.Single(kill.Groups).DnsMask);
        Assert.DoesNotContain(DnsRules(kill), x => Modes(x).Count > 0);

        // два ключа: основной (бит 1) и ключ сайта (бит 2); у каждого - свои режимы
        var profile = new RoutingProfile
        {
            MainKeyId = "acc:anna",
            KillSwitch = false,
            Rules = [new RouteRule { Kind = RuleKind.Site, Value = "youtube.com", KeyId = "imp:fi" }],
        };
        var two = ConfigBuilder.Build([Account(), Vless()], profile);
        Assert.Equal(1, two.Groups.Single(g => g.Tag == "k0").DnsMask);
        Assert.Equal(2, two.Groups.Single(g => g.Tag == "k1").DnsMask);
        var rules = DnsRules(two);
        var siteDirect = rules.Single(x => (string?)x["server"] == "dns-direct" && (string?)x["mode"] == "and");
        Assert.Equal(new[] { "d2", "d3" }, Modes(siteDirect));
        Assert.Contains(siteDirect["rules"]!.AsArray().OfType<JsonObject>(), x => x["domain_suffix"] is JsonArray a && (string?)a[0] == "youtube.com");
        var siteIndex = rules.IndexOf(siteDirect);
        Assert.Equal("dns-k1", (string?)rules[siteIndex + 1]["server"]);   // сразу за ним - обычное правило сайта: через ключ
        Assert.Equal(new[] { "d1", "d3" }, Modes(rules[^1]));
        Assert.Equal("dns-direct", (string?)rules[^1]["server"]);

        // остальное идёт напрямую: у основного ключа нет своих имён - бит достаётся только ключу сайта
        profile.OtherViaVpn = false;
        var direct = ConfigBuilder.Build([Account(), Vless()], profile);
        Assert.Equal(1, direct.Groups.Single().DnsMask);
        Assert.Equal("dns-direct", (string?)direct.Config["dns"]!["final"]);
    }

    [Fact]
    public void AppThroughKey_NameHiddenByNetwork_IsAskedThroughKey()
    {
        var profile = new RoutingProfile
        {
            MainKeyId = "acc:anna",
            OtherViaVpn = false,
            KillSwitch = false,
            Rules =
            [
                new RouteRule { Kind = RuleKind.App, Value = "chrome.exe" },
                new RouteRule { Kind = RuleKind.Site, Value = "gosuslugi.ru", ViaVpn = false },
            ],
        };
        var r = ConfigBuilder.Build([Account()], profile, new BuildOptions { Windows = true });
        var rules = DnsRules(r);
        // сначала DNS сети; нет адреса - через ключ, и только IPv4: в туннеле ключа IPv6 нет
        Assert.True((bool)rules[^2]["ip_accept_any"]!);
        Assert.Equal("dns-direct", (string?)rules[^2]["server"]);
        Assert.Equal("dns-k0", (string?)rules[^1]["server"]);
        Assert.Equal("ipv4_only", (string?)rules[^1]["strategy"]);
        Assert.Equal(new[] { "A", "AAAA" }, rules[^1]["query_type"]!.AsArray().Select(v => (string?)v));
        // ключ сам ушёл напрямую - спрашиваем только DNS сети
        Assert.Equal(new[] { "d1" }, Modes(rules[^3]));
        Assert.Equal("dns-direct", (string?)rules[^3]["server"]);
        Assert.Equal(1, Assert.Single(r.Groups).DnsMask);
        // сайт «напрямую» через ключ не спрашивается: его правило раньше
        Assert.True(rules.FindIndex(x => x["domain_suffix"] is JsonArray a && (string?)a[0] == "gosuslugi.ru") < rules.Count - 3);
        Assert.Equal("dns-direct", (string?)r.Config["dns"]!["final"]);

        // программ через ключ нет - имена за границу не уходят
        profile.Rules.RemoveAt(0);
        Assert.DoesNotContain(DnsRules(ConfigBuilder.Build([Account()], profile)), x => x["ip_accept_any"] is not null);
        // всё идёт через ключ - его DNS и так основной
        var all = new RoutingProfile { MainKeyId = "acc:anna", Rules = [new RouteRule { Kind = RuleKind.App, Value = "chrome.exe" }] };
        Assert.DoesNotContain(DnsRules(ConfigBuilder.Build([Account()], all, new BuildOptions { Windows = true })), x => x["ip_accept_any"] is not null);
    }

    [Fact]
    public void ModeNames() =>
        Assert.Equal(new[] { "vpn", "d1", "d5" }, new[] { ConfigBuilder.ModeName(0), ConfigBuilder.ModeName(1), ConfigBuilder.ModeName(5) });

    [Fact]
    public void ManyKeysWithSites_ModesAreCapped()
    {
        var keys = Enumerable.Range(0, 9).Select(i => new VpnKey
        {
            Id = "imp:" + i,
            Name = "k" + i,
            Source = KeySource.Imported,
            Servers = [WgConf.Parse(Samples.VampnConf()).ToServer("сервер", true)],
        }).ToList();
        var profile = new RoutingProfile
        {
            MainKeyId = "imp:0",
            KillSwitch = false,
            Rules = keys.Skip(1).Select((k, i) => new RouteRule { Kind = RuleKind.Site, Value = $"site{i}.example", KeyId = k.Id }).ToList(),
        };
        var r = ConfigBuilder.Build(keys, profile);
        Assert.Equal(new[] { 1, 2, 4, 8, 16, 32, 0, 0, 0 }, r.Groups.Select(g => g.DnsMask));
        var used = DnsRules(r).SelectMany(Modes).Distinct().ToList();
        Assert.Equal(63, used.Count);   // d1..d63, без «vpn»
        Assert.DoesNotContain("vpn", used);
    }

    [Fact]
    public void NoIpv6InTunnel_NoIpv6Addresses_ForThatKey()
    {
        // ключ vampn: в туннеле только IPv4 - имена через него разрешаются только в IPv4
        var v4 = ConfigBuilder.Build([Account()], new RoutingProfile { MainKeyId = "acc:anna" });
        Assert.Equal("ipv4_only", (string?)v4.Config["dns"]!["strategy"]);
        // прямые соединения (адрес vampn, локальные имена) - как умеет сеть
        Assert.All(DnsRules(v4).Where(x => (string?)x["server"] == "dns-direct"), x => Assert.Equal("prefer_ipv4", (string?)x["strategy"]));
        Assert.Equal("prefer_ipv4", (string?)v4.Config["route"]!["default_domain_resolver"]!["strategy"]);

        // WireGuard с IPv6-адресом в туннеле - оба семейства
        var dual = new VpnKey { Id = "imp:wg", Name = "wg", Source = KeySource.Imported, Servers = [WgConf.Parse(Samples.PlainWg).ToServer("wg", true)] };
        var v6 = ConfigBuilder.Build([dual], new RoutingProfile { MainKeyId = "imp:wg" });
        Assert.Equal("prefer_ipv4", (string?)v6.Config["dns"]!["strategy"]);

        // ключ, которому выдан только IPv6-адрес, - наоборот, только IPv6
        var onlyV6 = WgConf.Parse(Samples.PlainWg.Replace("Address = 10.0.0.2/32, fd00::2/128", "Address = fd00::2/128")).ToServer("wg6", true);
        var six = ConfigBuilder.Build([new VpnKey { Id = "imp:wg6", Name = "wg6", Source = KeySource.Imported, Servers = [onlyV6] }], new RoutingProfile { MainKeyId = "imp:wg6" });
        Assert.Equal("ipv6_only", (string?)six.Config["dns"]!["strategy"]);

        // сайт через ключ без IPv6 при остальном напрямую: только у правила этого сайта
        var profile = new RoutingProfile
        {
            MainKeyId = "acc:anna",
            OtherViaVpn = false,
            Rules = [new RouteRule { Kind = RuleKind.Site, Value = "example.org" }],
        };
        var site = ConfigBuilder.Build([Account()], profile);
        Assert.Equal("prefer_ipv4", (string?)site.Config["dns"]!["strategy"]);
        Assert.Equal("ipv4_only", (string?)DnsRules(site).Single(x => (string?)x["server"] == "dns-k0")["strategy"]);

        // после ухода ключа «напрямую» его имена снова разрешаются в оба семейства
        profile.KillSwitch = false;
        var fallback = DnsRules(ConfigBuilder.Build([Account()], profile)).Single(x => Modes(x).Count > 0);
        Assert.Equal("prefer_ipv4", (string?)fallback["strategy"]);
    }

    private static bool IsIpv6Reject(JsonNode? rule) =>
        (string?)rule?["action"] == "reject" && rule["rules"] is JsonArray all && all.Any(x => x!["ip_version"] is { } v && (int)v == 6);

    [Fact]
    public void AppThroughKeyWithoutIpv6_GetsIpv6RefusedBeforeSniff()
    {
        var profile = new RoutingProfile { MainKeyId = "acc:anna", OtherViaVpn = false, Rules = [new RouteRule { Kind = RuleKind.App, Value = "claude.exe" }] };
        var r = ConfigBuilder.Build([Account()], profile, new BuildOptions { Windows = true });
        Assert.True(IsIpv6Reject(Rules(r)[0]));
        var apps = Rules(r)[0]!["rules"]!.AsArray().Single(x => x!["process_path_regex"] is not null)!["process_path_regex"]!.AsArray();
        Assert.Equal(@"(?i)\\claude\.exe$", (string?)Assert.Single(apps));
        Assert.Equal("sniff", (string?)Rules(r)[1]!["action"]);
        Assert.Equal("k0", Outbound(r, "process_path_regex", @"(?i)\\claude\.exe$"));

        // у ключа есть IPv6 - ничего не отклоняем
        var dual = new VpnKey { Id = "imp:wg", Name = "wg", Source = KeySource.Imported, Servers = [WgConf.Parse(Samples.PlainWg).ToServer("wg", true)] };
        profile.MainKeyId = "imp:wg";
        Assert.DoesNotContain(Rules(ConfigBuilder.Build([dual], profile, new BuildOptions { Windows = true })), IsIpv6Reject);
    }

    [Fact]
    public void NetworkWithoutIpv6_DirectIpv6IsRefused()
    {
        var profile = new RoutingProfile { MainKeyId = "acc:anna", OtherViaVpn = false, Rules = [new RouteRule { Kind = RuleKind.App, Value = "claude.exe" }] };
        BuildResult Build() => ConfigBuilder.Build([Account()], profile, new BuildOptions { Windows = true });

        var without = Build();
        var before = Rules(without).Count;
        ConfigBuilder.ForNetwork(without.Config, networkHasIpv6: false);
        Assert.Equal(before + 1, Rules(without).Count);
        Assert.True(IsIpv6Reject(Rules(without)[0]));

        var with = Build();
        ConfigBuilder.ForNetwork(with.Config, networkHasIpv6: true);
        Assert.Equal(before, Rules(with).Count);

        // остальное идёт через ключ: сеть ни при чём
        profile.OtherViaVpn = true;
        var viaKey = Build();
        ConfigBuilder.ForNetwork(viaKey.Config, networkHasIpv6: false);
        Assert.Equal(before, Rules(viaKey).Count);
    }

    /// <summary>macOS узнаёт имена у роутера, мимо ядра, и идёт на IPv6-адреса: ключ без IPv6 должен отказать сразу, а не принять и оборвать.</summary>
    [Fact]
    public void EverythingViaKeyWithoutIpv6_RejectsIpv6First()
    {
        var profile = new RoutingProfile
        {
            MainKeyId = "acc:anna",
            Rules =
            [
                new RouteRule { Kind = RuleKind.App, Value = @"C:\Games\game.exe", ViaVpn = false },
                new RouteRule { Kind = RuleKind.Address, Value = "2001:db8::/32", ViaVpn = false },
            ],
        };
        foreach (var windows in new[] { true, false })
        {
            var rules = Rules(ConfigBuilder.Build([Account()], profile, new BuildOptions { Windows = windows }));
            Assert.True(IsIpv6Reject(rules[0]));
            var parts = rules[0]!["rules"]!.AsArray();
            Assert.Contains(parts, p => (int?)p!["port"] == 53 && (bool?)p["invert"] == true);
            Assert.Contains(parts, p => p!["process_path_regex"] is not null && (bool?)p["invert"] == true);
            Assert.Contains(parts, p => (string?)p!["ip_cidr"]?[0] == "2001:db8::/32" && (bool?)p["invert"] == true);
        }
    }

    [Fact]
    public void LanNames_GoToNetworkDns_WhenLanIsDirect()
    {
        var on = DnsRules(ConfigBuilder.Build([Account()], new RoutingProfile { MainKeyId = "acc:anna", LanDirect = true }));
        var lan = on.Single(x => x["domain_regex"] is not null);
        Assert.Equal("dns-direct", (string?)lan["server"]);
        Assert.Contains(lan["domain_suffix"]!.AsArray(), v => (string?)v == "lan");
        Assert.Contains(lan["domain_suffix"]!.AsArray(), v => (string?)v == "168.192.in-addr.arpa");
        Assert.Matches((string)lan["domain_regex"]![0]!, "printer");
        Assert.DoesNotMatch((string)lan["domain_regex"]![0]!, "example.com");

        var off = DnsRules(ConfigBuilder.Build([Account()], new RoutingProfile { MainKeyId = "acc:anna", LanDirect = false }));
        Assert.DoesNotContain(off, x => x["domain_regex"] is not null);
    }

    [Fact]
    public void NoKeys_KillSwitchBlocks_OtherwiseDirect()
    {
        var on = ConfigBuilder.Build([], new RoutingProfile { KillSwitch = true });
        Assert.Contains(Rules(on).OfType<JsonObject>(), x => (string?)x["action"] == "reject" && x["network"] is not null);
        Assert.NotEmpty(on.Warnings);
        var off = ConfigBuilder.Build([], new RoutingProfile { KillSwitch = false });
        Assert.DoesNotContain(Rules(off).OfType<JsonObject>(), x => x["network"] is not null);
        Assert.Equal("direct", (string?)off.Config["route"]!["final"]);
    }

    [Fact]
    public void UnusedAndDisabledKeys_StayOut()
    {
        var vless = Vless();
        vless.Enabled = false;
        var profile = new RoutingProfile
        {
            MainKeyId = "acc:anna",
            Rules = [new RouteRule { Kind = RuleKind.Site, Value = "example.org", KeyId = "imp:fi" }],
        };
        var r = ConfigBuilder.Build([Account(), vless], profile);
        Assert.Single(r.Groups);
        Assert.Equal("k0", Outbound(r, "domain_suffix", "example.org"));
        Assert.Contains(r.Warnings, w => w.Contains("example.org"));
    }

    [Fact]
    public void BadValues_AreSkippedWithWarning()
    {
        var profile = new RoutingProfile
        {
            Rules =
            [
                new RouteRule { Kind = RuleKind.Address, Value = "999.1.1.1" },
                new RouteRule { Kind = RuleKind.Site, Value = "не домен" },
            ],
        };
        var r = ConfigBuilder.Build([Account()], profile);
        Assert.Equal(2, r.Warnings.Count(w => w.Contains("пропущена")));
    }

    [Fact]
    public void SetAllViaVpn_TogglesOnlyThatSection()
    {
        var profile = new RoutingProfile
        {
            Rules =
            [
                new RouteRule { Kind = RuleKind.App, Value = "a.exe" },
                new RouteRule { Kind = RuleKind.App, Value = "b.exe" },
                new RouteRule { Kind = RuleKind.Site, Value = "x.com" },
            ],
        };
        profile.SetAllViaVpn(RuleKind.App, false);
        Assert.All(profile.Of(RuleKind.App), r => Assert.False(r.ViaVpn));
        Assert.True(profile.Of(RuleKind.Site).Single().ViaVpn);
    }

    [Theory]
    [InlineData("*.Example.COM", "example.com")]
    [InlineData("https://user@m.example.com:8443/path", "m.example.com")]
    [InlineData("пример.рф", "xn--e1afmkfd.xn--p1ai")]
    [InlineData("1.2.3.4", null)]
    [InlineData("localhost", null)]
    public void Domains(string input, string? expected) => Assert.Equal(expected, RuleValues.NormalizeDomain(input));

    [Theory]
    [InlineData("1.2.3.4", "1.2.3.4/32")]
    [InlineData("10.0.0.0/8", "10.0.0.0/8")]
    [InlineData("2001:db8::1", "2001:db8::1/128")]
    [InlineData("10.0.0.0/33", null)]
    [InlineData("abc", null)]
    public void Cidrs(string input, string? expected) => Assert.Equal(expected, RuleValues.NormalizeCidr(input));
}
