using Vampn.Core.Api;
using Vampn.Core.Routing;
using Vampn.Core.SingBox;

namespace Vampn.Core.Tests;

public class CountryTests
{
    private static KeyConf At(int cell, string? country, bool primary = false) =>
        new(cell, $"203.0.113.{cell}", primary, Samples.VampnConf($"203.0.113.{cell}", 40000, cell, false), null, country);

    private static IReadOnlyList<string?> Hosts(params KeyConf[] confs)
    {
        var key = AccountKeys.FromToken(new KeyToken("anna", null, null, [.. confs]), null);
        var built = ConfigBuilder.Build([key], new RoutingProfile { MainKeyId = key.Id, KeyCells = new() { [key.Id] = 4 } });
        return built.Config["endpoints"]!.AsArray().Select(e => (string?)e!["peers"]![0]!["address"]).ToList();
    }

    [Fact]
    public void ChosenCountry_ChosenServerFirst_ThenSameCountry_ThenOthers() =>
        Assert.Equal(["203.0.113.4", "203.0.113.2", "203.0.113.1", "203.0.113.3"], Hosts(At(1, "NL", true), At(2, "DE"), At(3, "NL"), At(4, "DE")));

    [Fact]
    public void OldServerWithoutCountries_ChosenServerFirst() =>
        Assert.Equal(["203.0.113.4", "203.0.113.1", "203.0.113.2"], Hosts(At(1, null, true), At(2, null), At(4, null)));
}
