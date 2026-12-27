using Vampn.Core.Ipc;
using Xunit;

namespace Vampn.Core.Tests;

/// <summary>VPN работает, только пока запущена программа.</summary>
public class WindowGuardTests
{
    [Fact]
    public void ClosedProgram_TurnsVpnOff()
    {
        var g = new WindowGuard();
        g.Enter(fresh: true);
        Assert.False(g.Abandoned);
        g.Leave();
        Assert.True(g.Abandoned);
    }

    [Fact]
    public void FreshProgram_StartsWithVpnOff_ButReconnectKeepsIt()
    {
        var g = new WindowGuard();
        Assert.True(g.Enter(fresh: true));
        g.Leave();
        Assert.False(g.Enter(fresh: false)); // та же программа переподключилась к службе - VPN не трогаем
        g.Leave();
        Assert.True(g.Enter(fresh: true));
    }

    [Fact]
    public void AnotherUsersProgram_DoesNotDropVpn()
    {
        var g = new WindowGuard();
        g.Enter(fresh: true);
        Assert.False(g.Enter(fresh: true));
        g.Leave();
        Assert.False(g.Abandoned);
    }

    [Fact]
    public void Update_KeepsVpn_UntilProgramReopens()
    {
        var g = new WindowGuard();
        g.Enter(fresh: true);
        g.UpdateStarted();
        g.Leave();
        Assert.False(g.Abandoned);
        Assert.False(g.Enter(fresh: true));  // открылась сама после обновления
        g.Leave();
        Assert.True(g.Abandoned);            // а дальше всё как обычно
        Assert.True(g.Enter(fresh: true));
    }

    [Fact]
    public void Update_ProgramNeverReopened_TurnsVpnOff()
    {
        var g = new WindowGuard();
        g.UpdateStarted();
        Assert.False(g.Abandoned);
        g.UpdateWaitOver();
        Assert.True(g.Abandoned);
    }
}
