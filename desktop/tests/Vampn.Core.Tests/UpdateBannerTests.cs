using Vampn.Core.Ipc;
using Vampn.Core.Update;

namespace Vampn.Core.Tests;

public class UpdateBannerTests
{
    private static UpdateStatus New(string state) => new() { State = state, Current = "0.2.4", Latest = "0.2.5" };

    private static UpdateBanner? Show(UpdateStatus? u, string? hidden = null, string? seen = null) => UpdateBanner.For(u, hidden, seen, 100);

    [Fact]
    public void NewVersionWaitsForTheButton()
    {
        var b = Show(New("available"))!;
        Assert.Equal("Вышла версия 0.2.5", b.Title);
        Assert.Equal("Обновить", b.Action);
        Assert.True(b.Closable);
        Assert.Null(Show(New("available"), hidden: "0.2.5"));
        Assert.NotNull(Show(New("available"), hidden: "0.2.4"));   // отложил прошлую - про новую говорим
    }

    [Fact]
    public void PressedButtonShowsEveryStepEvenIfPutOffBefore()
    {
        var u = New("downloading");
        u.Progress = 40;
        Assert.Equal(40, Show(u, hidden: "0.2.5")!.Progress);
        u = New("ready");
        u.InstallAt = 107;
        Assert.Contains("Через 7 с", Show(u, hidden: "0.2.5")!.Text);
        Assert.Null(Show(New("installing"))!.Action);
        Assert.Equal("Повторить", Show(New("error"))!.Action);
    }

    [Fact]
    public void AfterUpdateSaysSoOnce()
    {
        var u = new UpdateStatus { State = "uptodate", Current = "0.2.5", UpdatedFrom = "0.2.4" };
        var b = Show(u, seen: "0.2.4")!;
        Assert.Equal("vampn обновлён до версии 0.2.5", b.Title);
        Assert.True(b.Done);
        Assert.Null(Show(u, seen: "0.2.5"));
        u.UpdatedFrom = null;
        Assert.Null(Show(u));
    }

    [Fact]
    public void NothingNewNothingShown()
    {
        Assert.Null(Show(null));
        Assert.Null(Show(new UpdateStatus { State = "uptodate", Current = "0.2.5" }));
        Assert.Null(Show(new UpdateStatus { State = "error", Current = "0.2.5", Error = "нет сети" }));
    }
}
