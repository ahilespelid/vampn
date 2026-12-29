using Vampn.Core.Api;
using Vampn.Core.Platform;

namespace Vampn.Core.Tests;

public class DeviceTests
{
    [Fact]
    public void Only_a_hash_leaves_the_computer()
    {
        Assert.Null(DeviceId.Hash("  "));
        var id = DeviceId.Hash("4C4C4544-0051");
        Assert.Matches("^[0-9a-f]{64}$", id);
        Assert.Equal(id, DeviceId.Hash(" 4C4C4544-0051\n"));
        Assert.NotEqual(id, DeviceId.Hash("4C4C4544-0052"));
        Assert.Equal("ABC-1", DeviceId.FromIoreg("  \"IOPlatformUUID\" = \"ABC-1\"\n  \"model\" = <\"Mac14,2\">"));
        Assert.Null(DeviceId.FromIoreg("нет"));
    }

    [Theory]
    [InlineData(null, false, true)]     // прежний сервер мест не знает
    [InlineData("here", false, true)]
    [InlineData("free", true, true)]
    [InlineData("free", false, false)]
    [InlineData("other", true, false)]
    public void Only_keys_of_this_computer_are_taken(string? place, bool main, bool wanted) => Assert.Equal(wanted, AccountKeys.Wanted(place, main));
}
