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
        Assert.Equal(new[] { "action", "protocol", "domain", "domain_suffix", "domain_suffix", "ip_cidr", "ip_cidr", "ip_is_private", "process_path_regex" }, fields);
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
    public void KeyCell_Chosen_OnlyThatCell_Missing_AutoWithWarning()
    {
        var auto = ConfigBuilder.Build([AccountWithCells()], new RoutingProfile { MainKeyId = "acc:anna" });
        Assert.Equal(new[] { "k0-0", "k0-1" }, Assert.Single(auto.Groups).Members);

        var pinned = ConfigBuilder.Build([AccountWithCells()], new RoutingProfile { MainKeyId = "acc:anna", KeyCells = new() { ["acc:anna"] = 5 } });
        var g = Assert.Single(pinned.Groups);
        Assert.Equal(new[] { "k0-0" }, g.Members);   // только выбранная ячейка, без запасных
        Assert.Equal("ячейка 5 · ams-main", g.Labels[0]);
        Assert.Equal("203.0.113.50", (string?)pinned.Config["endpoints"]!.AsArray().Single()!["peers"]![0]!["address"]);
        Assert.Empty(pinned.Warnings);

        var gone = ConfigBuilder.Build([AccountWithCells()], new RoutingProfile { MainKeyId = "acc:anna", KeyCells = new() { ["acc:anna"] = 9 } });
        Assert.Equal(2, Assert.Single(gone.Groups).Members.Count);
        Assert.Contains(gone.Warnings, w => w.Contains("выбрана ячейка 9"));

        var killOff = ConfigBuilder.Build([AccountWithCells()], new RoutingProfile { MainKeyId = "acc:anna", KillSwitch = false, KeyCells = new() { ["acc:anna"] = 5 } });
        Assert.Equal(new[] { "k0-0", "direct" }, Assert.Single(killOff.Groups).Members);   // «напрямую» - по выключенному kill switch, не другая ячейка
    }

    [Fact]
    public void KillSwitchOff_AddsDirectAsLastServer()
    {
        var r = ConfigBuilder.Build([Account()], new RoutingProfile { MainKeyId = "acc:anna", KillSwitch = false });
        var g = Assert.Single(r.Groups);
        Assert.Equal("direct", g.Members[^1]);
        Assert.True(g.DirectFallback);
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
