using Vampn.Core.Keys;
using System.Text.Json.Nodes;
using Vampn.Core.Ipc;
using Vampn.Core.Ui;
using Xunit;

namespace Vampn.Core.Tests;

/// <summary>Перевод между программой и экранами: состояние VPN, имена ключей, память экранов.</summary>
public class UiBridgeTests
{
    private static CoreStatus Status(string state, bool? alive = null, string current = "s1", string key = "acc:oleg") => new()
    {
        State = state, Up = 5, Down = 9, Groups = [new GroupStatus { KeyId = key, Alive = alive, Current = current }],
    };

    [Theory]
    [InlineData("running", true, "s1", "up", true)]
    [InlineData("running", false, "s1", "up", false)]
    [InlineData("running", null, "s1", "up", false)]
    [InlineData("running", true, "direct", "up", false)]   // трафик идёт мимо VPN: это не «защищено»
    [InlineData("starting", null, "s1", "connecting", false)]
    [InlineData("stopped", true, "s1", "down", false)]
    public void TunnelTellsTheTruth(string core, bool? alive, string current, string state, bool answers)
    {
        var t = UiBridge.Tunnel(Status(core, alive, current), null, "acc:oleg", "oleg", 1000);
        Assert.Equal(state, t["state"]!.ToString());
        Assert.Equal(answers ? 1000 : 0, t["handshake"]!.GetValue<long>());
        Assert.Equal(state == "down" ? "" : "oleg", t["name"]!.ToString());
    }

    [Fact]
    public void Status_SaysWhichCellWorks_AndThatServiceSwitchesItself()
    {
        KeyServer[] servers = [new() { Label = "a", Cell = 4, Protocol = "x", Outbound = new() }, new() { Label = "b", Cell = 5, Protocol = "x", Outbound = new() }];
        var s = Status("running", true);
        s.Groups[0].CurrentLabel = "b";
        var t = UiBridge.Tunnel(s, null, "acc:oleg", "oleg", 1, servers);
        Assert.Equal(5, (int)t["cell"]!);
        Assert.True((bool)t["auto"]!);
        s.Groups[0].CurrentLabel = "напрямую";
        Assert.Equal(0, (int)UiBridge.Tunnel(s, null, "acc:oleg", "oleg", 1, servers)["cell"]!);
    }

    [Fact]
    public void TunnelLooksAtTheMainKey()
    {
        var s = Status("running", true, key: "acc:other");
        s.Groups.Add(new GroupStatus { KeyId = "acc:oleg", Alive = false, Current = "s2" });
        Assert.Equal(0, UiBridge.Tunnel(s, null, "acc:oleg", "oleg", 1000)["handshake"]!.GetValue<long>());
    }

    [Fact]
    public void TunnelShowsErrors()
    {
        Assert.Equal("службы нет", UiBridge.Tunnel(Status("running", true), "службы нет", null, "", 1)["error"]!.ToString());
        var failed = Status("error");
        failed.Error = "занят порт";
        Assert.Equal("занят порт", UiBridge.Tunnel(failed, null, null, "", 1)["error"]!.ToString());
    }

    [Fact]
    public void KeysAreFoundByNameAndBack()
    {
        (int, string?)[] incoming = [(7, "mama"), (8, "gone")];
        string[] known = ["acc:oleg", "acc:share-7", "imp:1"];
        Assert.Equal("acc:oleg", UiBridge.KeyId("oleg", known, incoming));
        Assert.Equal("acc:share-7", UiBridge.KeyId("mama", known, incoming));
        Assert.Null(UiBridge.KeyId("gone", known, incoming));
        Assert.Equal("oleg", UiBridge.KeyName("acc:oleg", incoming));
        Assert.Equal("mama", UiBridge.KeyName("acc:share-7", incoming));
        Assert.Equal("", UiBridge.KeyName("acc:share-9", incoming));
        Assert.Equal("", UiBridge.KeyName("imp:1", incoming));
    }

    [Fact]
    public void LoginFromOldWindowIsKept()
    {
        var app = UiBridge.AppMemory(null, true, "https://a", "a@b.ru", "dark", ["oleg", "share-7"]);
        Assert.Equal("a@b.ru", app["user"]!["email"]!.ToString());
        Assert.Equal("oleg", Assert.Single(app["user"]!["accounts"]!.AsArray())!["name"]!.ToString());
        Assert.False(UiBridge.AppMemory(null, false, "https://a", null, "light", []).ContainsKey("user"));
    }

    [Fact]
    public void SavedMemoryWinsButServerIsShared()
    {
        var app = UiBridge.AppMemory("""{"user":{"email":"x@y"},"themeMode":"light","apiUrl":"https://old"}""", true, "https://new", "a@b.ru", "dark", []);
        Assert.Equal("x@y", app["user"]!["email"]!.ToString());
        Assert.Equal("light", app["themeMode"]!.ToString());
        Assert.Equal("https://new", app["apiUrl"]!.ToString());
        Assert.Equal("https://a", UiBridge.AppMemory("мусор", false, "https://a", null, "dark", [])["apiUrl"]!.ToString());
    }

    [Theory]
    [InlineData("available", "0.2.3", true)]
    [InlineData("ready", "0.2.3", true)]
    [InlineData("manual", "0.2.3", true)]
    [InlineData("error", "0.2.3", true)]
    [InlineData("error", null, false)]
    [InlineData("uptodate", null, false)]
    [InlineData("installing", "0.2.3", true)]
    [InlineData("checking", "0.2.3", false)]
    public void UpdateIsOfferedOnlyWhenThereIsOne(string state, string? latest, bool offered) =>
        Assert.Equal(offered, UiBridge.UpdateOffer(new UpdateStatus { State = state, Latest = latest }) is not null);

    [Fact]
    public void UpdateShowsProgressWhileDownloading()
    {
        Assert.Equal(40, UiBridge.UpdateOffer(new UpdateStatus { State = "downloading", Latest = "0.2.3", Progress = 40 })!["progress"]!.GetValue<int>());
        Assert.Null(UiBridge.UpdateOffer(new UpdateStatus { State = "ready", Latest = "0.2.3" })!["progress"]);
        Assert.Null(UiBridge.UpdateOffer(null));
    }

    [Theory]
    [InlineData("uptodate", 99, false, false, null)]   // ответ прошлой проверки, эта ещё не началась
    [InlineData("checking", 99, true, true, null)]
    [InlineData("uptodate", 100, false, false, "latest")]
    [InlineData("uptodate", 99, true, false, "latest")]
    [InlineData("uptodate", 99, false, true, "latest")] // проверяли только что
    [InlineData("available", 99, false, false, "offer")]
    [InlineData("error", 99, false, false, null)]
    [InlineData("error", 99, true, false, "fail")]
    [InlineData("idle", null, false, true, "fail")]
    [InlineData("off", null, false, false, "off")]
    public void CheckAnswersOnlyWithFreshResult(string state, int? at, bool started, bool waited, string? answer) =>
        Assert.Equal(answer, UiBridge.CheckAnswer(new UpdateStatus { State = state, CheckedAt = at }, 100, started, waited));

    [Fact]
    public void UpdateGoesStepByStepAndSaysDoneOnce()
    {
        static string? Step(UpdateStatus u, string? seen = null) => UiBridge.UpdateOffer(u, seen)?["step"]?.ToString();
        Assert.Equal(["offer", "page", "load", "install", "install", "fail"],
            new[] { "available", "manual", "downloading", "ready", "installing", "error" }.Select(s => Step(new UpdateStatus { State = s, Latest = "0.2.6" })));
        var after = new UpdateStatus { State = "uptodate", Current = "0.2.6", UpdatedFrom = "0.2.5" };
        Assert.Equal("done", Step(after, "0.2.5"));
        Assert.Null(Step(after, "0.2.6"));
        after.UpdatedFrom = null;
        Assert.Null(Step(after));
    }

    [Fact]
    public void CellsSkipGarbage()
    {
        var cells = UiBridge.Cells("""{"oleg":2,"x":"3","y":0,"z":null}""");
        Assert.Equal(2, Assert.Single(cells).Value);
        Assert.Empty(UiBridge.Cells(null));
    }

    [Theory]
    [InlineData("POST", "/v1/keys", true)]
    [InlineData("DELETE", "/v1/keys/oleg", true)]
    [InlineData("POST", "/v1/shares/accept", true)]
    [InlineData("GET", "/v1/keys", false)]
    [InlineData("POST", "/v1/keys/oleg/link", false)]
    [InlineData("POST", "/v1/keys/oleg/conf", false)]
    [InlineData("POST", "/v1/auth/verify", false)]
    public void OnlyKeyChangesRefreshKeys(string method, string path, bool changes) => Assert.Equal(changes, UiBridge.ChangesKeys(method, path));
}
