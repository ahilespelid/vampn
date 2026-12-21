using System.Net;
using System.Text.Json.Nodes;
using Vampn.Core.SingBox;

namespace Vampn.Core.Tests;

public class HealthTests
{
    [Fact]
    public void ProbeUrls_AreHttpsToIpAddresses_NeverNames()
    {
        // Ядро не открывает через AmneziaWG адрес по имени, а http:// само подменяет на адрес-имя:
        // проверка по имени проваливается при живом туннеле, и служба уводит ключ «напрямую».
        Assert.NotEmpty(HealthProbe.Urls);
        Assert.All(HealthProbe.Urls, url =>
        {
            var u = new Uri(url);
            Assert.Equal("https", u.Scheme);
            Assert.True(u.HostNameType is UriHostNameType.IPv4 or UriHostNameType.IPv6, url);
            Assert.True(IPAddress.TryParse(u.Host.Trim('[', ']'), out _), url);
        });
        Assert.Contains(HealthProbe.Urls, u => new Uri(u).HostNameType == UriHostNameType.IPv4);
        Assert.Contains(HealthProbe.Urls, u => new Uri(u).HostNameType == UriHostNameType.IPv6);
        Assert.Equal(HealthProbe.Urls.Count, HealthProbe.Urls.Distinct().Count());
        Assert.InRange(HealthProbe.TimeoutMs, 1000, short.MaxValue);   // ядро читает срок как int16
        Assert.InRange(HealthProbe.StaggerMs, 100, HealthProbe.TimeoutMs - 1000);
    }

    [Fact]
    public void Order_LastGoodFirst()
    {
        Assert.Equal(HealthProbe.Urls, HealthProbe.Order(null));
        Assert.Equal(HealthProbe.Urls, HealthProbe.Order("https://unknown.example/"));
        var good = HealthProbe.Urls[2];
        var order = HealthProbe.Order(good);
        Assert.Equal(good, order[0]);
        Assert.Equal(HealthProbe.Urls.Count, order.Count);
        Assert.Equal(HealthProbe.Urls.OrderBy(x => x), order.OrderBy(x => x));
    }

    [Fact]
    public void ShouldProbe_OnlyWhenTrafficDoesNotAlreadyProveTheServer()
    {
        var second = TimeSpan.FromSeconds(1);
        // данные идут - сервер жив, проверка не нужна, даже если прошлая провалилась
        Assert.False(HealthPolicy.ShouldProbe(received: true, tried: true, fails: 1, sinceProbe: TimeSpan.FromHours(1)));
        Assert.False(HealthPolicy.ShouldProbe(true, false, 0, null));
        // ни разу не проверяли
        Assert.True(HealthPolicy.ShouldProbe(false, false, 0, null));
        // сервером пользуются, а ответов нет
        Assert.False(HealthPolicy.ShouldProbe(false, true, 0, HealthPolicy.BusyProbeEvery - second));
        Assert.True(HealthPolicy.ShouldProbe(false, true, 0, HealthPolicy.BusyProbeEvery));
        // прошлая проверка провалилась - повтор скоро, но не мгновенно
        Assert.False(HealthPolicy.ShouldProbe(false, false, 1, HealthPolicy.RetryEvery - second));
        Assert.True(HealthPolicy.ShouldProbe(false, false, 1, HealthPolicy.RetryEvery));
        // сервером никто не пользуется - редко
        Assert.False(HealthPolicy.ShouldProbe(false, false, 0, HealthPolicy.IdleProbeEvery - second));
        Assert.True(HealthPolicy.ShouldProbe(false, false, 0, HealthPolicy.IdleProbeEvery));
        Assert.True(HealthPolicy.RetryEvery < HealthPolicy.BusyProbeEvery && HealthPolicy.BusyProbeEvery < HealthPolicy.IdleProbeEvery);
    }

    [Theory]
    [InlineData("+0800 2026-12-21 14:59:00 ERROR [2968451118 1m34s] dns: exchange failed for www.google.com. IN AAAA: read tcp 10.195.53.178:52099->1.1.1.1:53: wsarecv: An existing connection was forcibly closed by the remote host.", true)]
    [InlineData("+0000 2026-12-21 07:54:24 ERROR [271333893 10.0s] dns: exchange failed for example.com. IN A: context deadline exceeded", true)]
    [InlineData("+0800 2026-12-21 14:59:05 ERROR [2199229462 5.0s] connection: open connection to [2607:f8b0:4007:80c::200e]:443 using outbound/direct[direct]: dial tcp [2607:f8b0:4007:80c::200e]:443: i/o timeout", true)]
    [InlineData("+0800 2026-12-21 14:57:24 ERROR [1162355485 4ms] connection: open connection to [2a00:1450:4025:401::bc]:5228 using outbound/awg[k1-0]: connect tcp [2a00:1450:4025:401::bc]:5228: no route to host", false)]
    [InlineData("+0800 2026-12-21 14:57:23 INFO [1730226726 621ms] dns: exchanged A a39.d.akamai.net. 8 IN A 2.18.27.140", false)]
    [InlineData("+0800 2026-12-21 14:59:08 INFO [2793751873 1ms] outbound/direct[direct]: outbound connection to 1.1.1.1:53", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void TroubleLines(string? line, bool expected) => Assert.Equal(expected, HealthPolicy.IsTroubleLine(line));

    private static JsonArray Connections(params (string Id, string[] Chains, long Up, long Down)[] items)
    {
        var list = new JsonArray();
        foreach (var (id, chains, up, down) in items)
        {
            var c = new JsonArray();
            foreach (var x in chains)
            {
                c.Add(x);
            }
            list.Add(new JsonObject { ["id"] = id, ["chains"] = c, ["upload"] = up, ["download"] = down });
        }
        return list;
    }

    [Fact]
    public void TrafficWatch_SeesDataComingBack_PerServerAndGroup()
    {
        var w = new TrafficWatch();
        var t = new DateTime(2026, 12, 21, 7, 0, 0, DateTimeKind.Utc);
        var fresh = HealthPolicy.Fresh;

        // новое соединение через k0-0: отправили, ответа ещё нет
        w.Feed(Connections(("a", ["k0-0", "k0"], 500, 0)), t);
        Assert.True(w.Tried("k0-0", t, HealthPolicy.Recent));
        Assert.True(w.Tried("k0", t, HealthPolicy.Recent));
        Assert.False(w.Tried("k0-0", t + HealthPolicy.Recent + TimeSpan.FromSeconds(1), HealthPolicy.Recent));
        Assert.False(w.Received("k0-0", t, fresh));

        // ответ пришёл
        w.Feed(Connections(("a", ["k0-0", "k0"], 500, 1200)), t.AddSeconds(3));
        Assert.True(w.Received("k0-0", t.AddSeconds(3), fresh));
        Assert.True(w.Received("k0", t.AddSeconds(3), fresh));
        Assert.False(w.Received("k0-1", t.AddSeconds(3), fresh));

        // счётчики стоят: отметка стареет
        w.Feed(Connections(("a", ["k0-0", "k0"], 500, 1200)), t.AddSeconds(6));
        Assert.True(w.Received("k0-0", t.AddSeconds(3) + fresh, fresh));
        Assert.False(w.Received("k0-0", t.AddSeconds(4) + fresh, fresh));

        // новое соединение, которое уже успело получить данные, тоже считается
        w.Feed(Connections(("a", ["k0-0", "k0"], 500, 1200), ("b", ["k1-0", "k1"], 90, 4000)), t.AddSeconds(60));
        Assert.True(w.Received("k1-0", t.AddSeconds(60), fresh));
        Assert.False(w.Received("k0-0", t.AddSeconds(60), fresh));

        // соединение напрямую сервер ключа живым не делает
        w.Feed(Connections(("c", ["direct", "k0"], 10, 10)), t.AddSeconds(90));
        Assert.False(w.Received("k0-0", t.AddSeconds(90), fresh));
        Assert.True(w.Received("direct", t.AddSeconds(90), fresh));

        w.Reset();
        Assert.False(w.Received("direct", t.AddSeconds(90), fresh));
        Assert.False(w.Tried("k0-0", t.AddSeconds(90), TimeSpan.FromDays(1)));
    }

    [Fact]
    public void TrafficWatch_NetworkChanged_OldConnectionsDoNotCountAsFresh()
    {
        var w = new TrafficWatch();
        var t = new DateTime(2026, 12, 21, 7, 0, 0, DateTimeKind.Utc);
        w.Feed(Connections(("a", ["k0-0", "k0"], 500, 9000)), t);
        Assert.True(w.Received("k0-0", t, HealthPolicy.Fresh));

        // сеть сменилась: отметки забыты; то же соединение с теми же счётчиками (оно могло и умереть) их не возвращает
        w.Forget();
        Assert.False(w.Received("k0-0", t, HealthPolicy.Fresh));
        w.Feed(Connections(("a", ["k0-0", "k0"], 500, 9000)), t.AddSeconds(3));
        Assert.False(w.Received("k0-0", t.AddSeconds(3), HealthPolicy.Fresh));
        Assert.False(w.Tried("k0-0", t.AddSeconds(3), HealthPolicy.Recent));

        // а новые данные по нему - возвращают
        w.Feed(Connections(("a", ["k0-0", "k0"], 500, 9100)), t.AddSeconds(6));
        Assert.True(w.Received("k0-0", t.AddSeconds(6), HealthPolicy.Fresh));
    }

    [Fact]
    public void TrafficWatch_ToleratesBrokenAnswers()
    {
        var w = new TrafficWatch();
        var t = DateTime.UtcNow;
        w.Feed(null, t);
        w.Feed(new JsonObject(), t);
        w.Feed(new JsonArray(JsonValue.Create("x"), new JsonObject { ["id"] = "a" }, new JsonObject { ["id"] = "b", ["chains"] = new JsonArray("k0-0"), ["download"] = 12.0 }), t);
        Assert.True(w.Received("k0-0", t, HealthPolicy.Fresh));
    }
}
