using System.Text.Json.Nodes;
using Vampn.Core.SingBox;

namespace Vampn.Core.Tests;

/// <summary>DNS на Mac на время VPN: ставится всем службам, возвращается каким был, в том числе после прерванной службы.</summary>
public sealed class MacDnsTests : IDisposable
{
    private readonly string _file = Path.Combine(Path.GetTempPath(), $"vampn-dns-{Guid.NewGuid():N}.json");
    private readonly FakeMac _mac = new();
    private readonly List<string> _log = [];

    private MacDns Dns() => new(_file, _mac.RunAsync, _log.Add);

    public void Dispose() => File.Delete(_file);

    [Fact]
    public async Task Apply_ThenRestore_ReturnsEverythingAsItWas()
    {
        await Dns().ApplyAsync();
        Assert.Equal("1.1.1.1", _mac.Dns["Wi-Fi"]);
        Assert.Equal("1.1.1.1", _mac.Dns["USB 10/100/1000 LAN"]);
        Assert.Equal("", _mac.Dns["Thunderbolt Bridge"]);
        await Dns().RestoreAsync();
        Assert.Equal("", _mac.Dns["Wi-Fi"]);
        Assert.Equal("9.9.9.9 2620:fe::fe", _mac.Dns["USB 10/100/1000 LAN"]);
        Assert.False(File.Exists(_file));
    }

    [Fact]
    public async Task Apply_Twice_DoesNotForgetTheOriginal_AndAddsNewAdapter()
    {
        await Dns().ApplyAsync();
        _mac.Dns["iPhone USB"] = "";
        var before = _mac.Sets;
        await Dns().ApplyAsync();
        Assert.Equal(before + 1, _mac.Sets);
        Assert.Equal("1.1.1.1", _mac.Dns["iPhone USB"]);
        await Dns().RestoreAsync();
        Assert.Equal("9.9.9.9 2620:fe::fe", _mac.Dns["USB 10/100/1000 LAN"]);
        Assert.Equal("", _mac.Dns["iPhone USB"]);
    }

    [Fact]
    public async Task OwnOneOneOneOne_StaysAfterRestore()
    {
        _mac.Dns["Wi-Fi"] = "1.1.1.1";
        await Dns().ApplyAsync();
        await Dns().RestoreAsync();
        Assert.Equal("1.1.1.1", _mac.Dns["Wi-Fi"]);
    }

    [Fact]
    public async Task Restore_Failed_IsRepeatedNextTime()
    {
        await Dns().ApplyAsync();
        _mac.Broken = true;
        await Dns().RestoreAsync();
        Assert.True(File.Exists(_file));
        _mac.Broken = false;
        await Dns().RestoreAsync();
        Assert.Equal("", _mac.Dns["Wi-Fi"]);
        Assert.False(File.Exists(_file));
    }

    [Fact]
    public async Task Restore_RemovedAdapter_IsForgotten()
    {
        await Dns().ApplyAsync();
        _mac.Dns.Remove("USB 10/100/1000 LAN");
        await Dns().RestoreAsync();
        Assert.False(File.Exists(_file));
    }

    [Fact]
    public async Task Restore_WithoutApply_TouchesNothing()
    {
        await Dns().RestoreAsync();
        Assert.Equal(0, _mac.Calls);
    }

    [Fact]
    public async Task NetworkServer_IsRouterDns_AlsoWhileOursIsSet()
    {
        Assert.Equal("192.168.1.1", await Dns().NetworkServerAsync());
        await Dns().ApplyAsync();
        Assert.Equal("192.168.1.1", await Dns().NetworkServerAsync());
    }

    [Fact]
    public async Task NetworkServer_OwnDnsFirst_GatewayLast()
    {
        _mac.Device = "en7";
        await Dns().ApplyAsync();
        Assert.Equal("9.9.9.9", await Dns().NetworkServerAsync());
        _mac.Device = "en0";
        _mac.Dhcp = "";
        Assert.Equal("192.168.1.254", await Dns().NetworkServerAsync());
        _mac.Device = "utun9";
        Assert.Null(await Dns().NetworkServerAsync());
    }

    [Fact]
    public void UseNetworkDns_ReplacesOnlySystemDns()
    {
        JsonObject Config(string type) => new() { ["dns"] = new JsonObject { ["servers"] = new JsonArray(new JsonObject { ["type"] = type, ["tag"] = "dns-direct", ["server"] = "8.8.4.4" }) } };
        string? Server(JsonObject c) => (string?)c["dns"]!["servers"]![0]!["server"];
        var system = Config("local");
        ConfigBuilder.UseNetworkDns(system, "192.168.1.1");
        Assert.Equal("192.168.1.1", Server(system));
        Assert.Equal("udp", (string?)system["dns"]!["servers"]![0]!["type"]);
        var own = Config("udp");
        ConfigBuilder.UseNetworkDns(own, "192.168.1.1");
        Assert.Equal("8.8.4.4", Server(own));
    }

    /// <summary>Ответы команд macOS в том виде, в каком их печатает система.</summary>
    private sealed class FakeMac
    {
        public readonly Dictionary<string, string> Dns = new() { ["USB 10/100/1000 LAN"] = "9.9.9.9 2620:fe::fe", ["Wi-Fi"] = "", ["Thunderbolt Bridge"] = "" };
        public string Device = "en0";
        public string Dhcp = "192.168.1.1\n";
        public bool Broken;
        public int Sets;
        public int Calls;

        public Task<(int, string)> RunAsync(string file, string[] a)
        {
            Calls++;
            return Task.FromResult(Answer(Path.GetFileName(file), a));
        }

        private (int, string) Answer(string tool, string[] a)
        {
            switch (tool, a[0])
            {
                case ("networksetup", "-listallnetworkservices"):
                    return (0, "An asterisk (*) denotes that a network service is disabled.\n" + string.Concat(Dns.Keys.Select(k => (k == "Thunderbolt Bridge" ? "*" : "") + k + "\n")));
                case ("networksetup", "-listnetworkserviceorder"):
                    return (0, "An asterisk (*) denotes that a network service is disabled.\n(1) USB 10/100/1000 LAN\n(Hardware Port: USB 10/100/1000 LAN, Device: en7)\n\n(2) Wi-Fi\n(Hardware Port: Wi-Fi, Device: en0)\n\n(*) Thunderbolt Bridge\n(Hardware Port: Thunderbolt Bridge, Device: bridge0)\n\n");
                case ("networksetup", "-getdnsservers"):
                    return (0, Dns[a[1]] is { Length: > 0 } s ? s.Replace(' ', '\n') + "\n" : $"There aren't any DNS Servers set on {a[1]}.\n");
                case ("networksetup", "-setdnsservers"):
                    if (Broken)
                    {
                        return (14, "** Error: The parameters were not valid.\n");
                    }
                    Sets++;
                    Dns[a[1]] = a[2] == "Empty" ? "" : string.Join(' ', a[2..]);
                    return (0, "");
                case ("route", _):
                    return (0, $"   route to: default\ndestination: default\n       mask: default\n    gateway: 192.168.1.254\n  interface: {Device}\n      flags: <UP,GATEWAY,DONE,STATIC,PRCLONING,GLOBAL>\n");
                case ("ipconfig", _):
                    return Dhcp.Length > 0 ? (0, Dhcp) : (1, "");
                default:
                    return (0, "");
            }
        }
    }
}
