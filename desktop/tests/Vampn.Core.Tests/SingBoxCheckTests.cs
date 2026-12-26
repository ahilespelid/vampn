using System.Diagnostics;
using Vampn.Core.Keys;
using Vampn.Core.Routing;
using Vampn.Core.SingBox;

namespace Vampn.Core.Tests;

/// <summary>
/// Готовый конфиг проверяет само ядро: «amnezia-box check -c файл». Путь к ядру - переменная VAMPN_SINGBOX
/// (в сборке GitHub Actions она задана; без неё тест ничего не делает).
/// </summary>
public class SingBoxCheckTests
{
    private static string? Core => Environment.GetEnvironmentVariable("VAMPN_SINGBOX") is { Length: > 0 } p && File.Exists(p) ? p : null;

    [Fact]
    public void AllProtocolsAndRules_PassCoreCheck()
    {
        if (Core is null)
        {
            return;
        }
        var parsed = KeyParser.Parse(string.Join('\n', Samples.VlessReality, Samples.VlessWs, Samples.Vmess(), Samples.Trojan, Samples.SsSip002,
            Samples.Hy2, Samples.Tuic, Samples.AnyTls, Samples.Socks, Samples.WgUri, Samples.VpnLink(Samples.VampnConf()),
            Samples.Amnezia31Link(Samples.Amnezia31Conf(extra: "ContentPaddingAddition = 10-100"))));
        Assert.Empty(parsed.Errors);
        var keys = parsed.Keys.Select((k, i) => new VpnKey { Id = "imp:" + i, Name = k.Name, Source = KeySource.Imported, Servers = k.Servers }).ToList();
        keys.Insert(0, new VpnKey
        {
            Id = "acc:anna",
            Name = "vampn4-anna",
            Source = KeySource.Account,
            Servers =
            [
                WgConf.Parse(Samples.VampnConf()).ToServer("ячейка 4", true),
                WgConf.Parse(Samples.VampnConf("203.0.113.50", 40000, 5, false)).ToServer("ячейка 5", false),
            ],
        });
        var rules = new List<RouteRule>
        {
            new() { Kind = RuleKind.Site, Value = "ads.example.com", Block = true },
            new() { Kind = RuleKind.Address, Value = "203.0.113.0/24", Block = true },
            new() { Kind = RuleKind.App, Value = @"C:\bad\spy.exe", Block = true },
            new() { Kind = RuleKind.Site, Value = "gosuslugi.ru", ViaVpn = false },
            new() { Kind = RuleKind.Address, Value = "10.8.0.0/16", ViaVpn = false },
            new() { Kind = RuleKind.App, Value = @"C:\Games\game.exe", ViaVpn = false },
        };
        for (var i = 0; i < keys.Count; i++)
        {
            rules.Add(new RouteRule { Kind = RuleKind.Site, Value = $"site{i}.example", KeyId = keys[i].Id });
            rules.Add(new RouteRule { Kind = RuleKind.Address, Value = $"198.18.{i}.0/24", KeyId = keys[i].Id });
            rules.Add(new RouteRule { Kind = RuleKind.App, Value = $"app{i}.exe", KeyId = keys[i].Id });
        }
        foreach (var (killSwitch, otherViaVpn) in new[] { (true, true), (false, true), (true, false), (false, false) })
        {
            foreach (var windows in new[] { true, false })
            {
                var profile = new RoutingProfile { MainKeyId = "acc:anna", KillSwitch = killSwitch, OtherViaVpn = otherViaVpn, Rules = rules };
                var r = ConfigBuilder.Build(keys, profile, new BuildOptions { Windows = windows });
                Assert.Equal(keys.Count, r.Groups.Count);
                Check(r.Config.ToJsonString());
            }
        }
        Check(ConfigBuilder.Build([], new RoutingProfile { KillSwitch = true }).Config.ToJsonString());
    }

    private static void Check(string json)
    {
        var file = Path.Combine(Path.GetTempPath(), $"vampn-check-{Guid.NewGuid():N}.json");
        File.WriteAllText(file, json);
        try
        {
            var psi = new ProcessStartInfo(Core!, ["check", "-c", file])
            {
                RedirectStandardError = true,
                RedirectStandardOutput = true,
            };
            using var p = Process.Start(psi)!;
            var err = p.StandardError.ReadToEnd() + p.StandardOutput.ReadToEnd();
            p.WaitForExit(60000);
            Assert.True(p.ExitCode == 0, "ядро не приняло конфиг: " + err + "\n" + json);
        }
        finally
        {
            File.Delete(file);
        }
    }
}
