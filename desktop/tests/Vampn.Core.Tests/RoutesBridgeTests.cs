using System.Text.Json.Nodes;
using Vampn.Core.Routing;
using Vampn.Core.Ui;
using Xunit;

namespace Vampn.Core.Tests;

public class RoutesBridgeTests
{
    private static readonly RouteKey[] Keys = [new("acc:a", "a", "a"), new("x1", "Чужой", "")];

    private static JsonObject Rule(RoutingProfile p, int i) => (JsonObject)RoutesBridge.View(p, Keys)["rules"]![i]!;

    [Fact]
    public void OneFieldTakesSitesAndAddresses()
    {
        var p = new RoutingProfile();
        var bad = RoutesBridge.AddText(p, "https://www.YouTube.com/watch?v=1, 1.2.3.4\n10.0.0.0/8 ерунда пример.рф 2001:db8::1", "direct");
        Assert.Equal(["ерунда"], bad);
        Assert.Equal([RuleKind.Site, RuleKind.Address, RuleKind.Address, RuleKind.Site, RuleKind.Address], p.Rules.Select(r => r.Kind));
        Assert.All(p.Rules, r => Assert.False(r.ViaVpn));
        Assert.Equal("youtube.com", Rule(p, 0)["title"]!.ToString());
        Assert.Equal("1.2.3.4", Rule(p, 1)["title"]!.ToString());
        Assert.Equal("10.0.0.0/8", Rule(p, 2)["title"]!.ToString());
        Assert.Equal("пример.рф", Rule(p, 3)["title"]!.ToString());
    }

    [Fact]
    public void SameEntryIsNotAddedTwice()
    {
        var p = new RoutingProfile();
        RoutesBridge.AddApp(p, @"C:\A\App.exe", null, "vpn");
        RoutesBridge.AddApp(p, @"c:\a\app.exe", "Другое имя", "direct");
        Assert.Single(p.Rules);
        Assert.Equal("direct", Rule(p, 0)["way"]!.ToString());
        Assert.Equal("App", Rule(p, 0)["title"]!.ToString());
    }

    [Fact]
    public void WayAndKeyOfEntry()
    {
        var p = new RoutingProfile();
        RoutesBridge.AddText(p, "a.ru", "vpn");
        var id = p.Rules[0].Id;
        RoutesBridge.SetRule(p, new JsonObject { ["id"] = id, ["way"] = "vpn", ["key"] = "x1" });
        Assert.Equal("x1", Rule(p, 0)["key"]!.ToString());
        RoutesBridge.SetRule(p, new JsonObject { ["id"] = id, ["way"] = "block" });
        Assert.True(p.Rules[0].Block);
        Assert.True(p.Rules[0].ViaVpn);
        Assert.Equal("x1", p.Rules[0].KeyId);
        RoutesBridge.SetRule(p, new JsonObject { ["id"] = id, ["way"] = "direct" });
        Assert.False(p.Rules[0].Block);
        RoutesBridge.SetRule(p, new JsonObject { ["id"] = id, ["way"] = "vpn", ["key"] = null });
        Assert.Null(p.Rules[0].KeyId);
        RoutesBridge.SetRule(p, new JsonObject { ["id"] = id, ["way"] = "ерунда" });
        Assert.True(p.Rules[0].ViaVpn);
    }

    [Fact]
    public void CountryOfEntry()
    {
        var p = new RoutingProfile();
        RoutesBridge.AddApp(p, @"C:\A\App.exe", null, "vpn");
        var id = p.Rules[0].Id;
        var draft = RoutesBridge.Draft(p);
        RoutesBridge.SetRule(draft, new JsonObject { ["id"] = id, ["way"] = "vpn", ["country"] = "DE" });
        Assert.True(RoutesBridge.Changed(draft, p));
        RoutesBridge.Commit(draft, p);
        Assert.Equal("DE", Rule(p, 0)["country"]!.ToString());
        RoutesBridge.SetRule(p, new JsonObject { ["id"] = id, ["way"] = "direct" });   // страну не назвали - она помнится
        Assert.Equal("DE", p.Rules[0].Country);
        RoutesBridge.SetRule(p, new JsonObject { ["id"] = id, ["way"] = "vpn", ["country"] = "Германия" });
        Assert.Null(p.Rules[0].Country);
        RoutesBridge.AddApp(p, @"C:\A\App.exe", null, "vpn", "CN");
        RoutesBridge.AddText(p, "a.ru", "vpn", "DE");
        RoutesBridge.AddText(p, "b.ru", "vpn", "");
        Assert.Equal(["CN", "DE", null], p.Rules.Select(r => r.Country));
        var keys = RoutesBridge.View(p, [new RouteKey("acc:a", "a", "a", ["NL", "DE"])])["keys"]![0]!["countries"]!.AsArray();
        Assert.Equal(["NL", "DE"], keys.Select(x => x!.ToString()));
    }

    [Fact]
    public void AllAtOnceKeepsBlocked()
    {
        var p = new RoutingProfile();
        RoutesBridge.AddText(p, "a.ru", "vpn");
        RoutesBridge.AddText(p, "b.ru", "block");
        RoutesBridge.SetAll(p, false);
        Assert.Equal("direct", Rule(p, 0)["way"]!.ToString());
        Assert.Equal("block", Rule(p, 1)["way"]!.ToString());
        RoutesBridge.Remove(p, p.Rules[1].Id);
        Assert.Single(p.Rules);
    }

    [Fact]
    public void SettingsChangeOnlyWhatIsNamed()
    {
        var p = new RoutingProfile();
        RoutesBridge.Set(p, new JsonObject { ["other"] = false });
        Assert.False(p.OtherViaVpn);
        Assert.True(p.KillSwitch);   // у самого правила прежнее значение; у человека его выключает AppState
        Assert.True(p.LanDirect);
        RoutesBridge.Set(p, new JsonObject { ["kill"] = true, ["lan"] = false });   // переключателей больше нет: экран их не меняет
        Assert.True(p.KillSwitch);
        Assert.True(p.LanDirect);
    }

    [Fact]
    public void GoneKeyIsShownAsMain()
    {
        var p = new RoutingProfile();
        p.Rules.Add(new RouteRule { Kind = RuleKind.Site, Value = "a.ru", KeyId = "нет такого" });
        Assert.Null(Rule(p, 0)["key"]);
    }

    [Fact]
    public void Draft_ChangesNothing_UntilCommit()
    {
        var p = new RoutingProfile { MainKeyId = "acc:a", KeyCells = { ["acc:a"] = 4 }, Rules = [new RouteRule { Kind = RuleKind.App, Value = "claude.exe" }] };
        var draft = RoutesBridge.Draft(p);
        Assert.False(RoutesBridge.Changed(draft, p));
        draft.OtherViaVpn = false;
        RoutesBridge.SetAll(draft, false);
        Assert.True(RoutesBridge.Changed(draft, p));
        Assert.True(p.OtherViaVpn);
        Assert.True(p.Rules[0].ViaVpn);

        // пока правили, на другом экране сменили основной ключ: сохранение его не откатывает
        p.MainKeyId = "acc:b";
        RoutesBridge.Commit(draft, p);
        Assert.False(RoutesBridge.Changed(draft, p));
        Assert.False(p.OtherViaVpn);
        Assert.False(p.Rules[0].ViaVpn);
        Assert.Equal("acc:b", p.MainKeyId);
        Assert.Equal(4, p.KeyCells["acc:a"]);
    }
}
