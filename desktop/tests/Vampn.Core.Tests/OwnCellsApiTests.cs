using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Vampn.Core.Api;
using Xunit;

namespace Vampn.Core.Tests;

/// <summary>Свои ячейки: пути, тело заявки (пароль или ключ, принятое условие), разбор ответов как у сервера.</summary>
public class OwnCellsApiTests
{
    private sealed class FakeHandler : HttpMessageHandler
    {
        public readonly List<(string Method, string Path, string? Body)> Requests = new();
        public readonly Dictionary<string, (HttpStatusCode Code, string Body)> Responses = new();

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var body = request.Content is null ? null : await request.Content.ReadAsStringAsync(ct);
            var path = request.RequestUri!.PathAndQuery;
            Requests.Add((request.Method.Method, path, body));
            var (code, text) = Responses.TryGetValue(request.Method.Method + " " + path, out var r) ? r : (HttpStatusCode.NotFound, """{"error":"not_found","message":"нет"}""");
            return new HttpResponseMessage(code) { Content = new ByteArrayContent(Encoding.UTF8.GetBytes(text)) { Headers = { { "Content-Type", "application/json" } } } };
        }
    }

    private static (VampnApi Api, FakeHandler H) Make()
    {
        var h = new FakeHandler();
        return (new VampnApi("https://api.test", () => "tok", h), h);
    }

    [Fact]
    public async Task OwnCellsParsedLikeServer()
    {
        var (api, h) = Make();
        h.Responses["GET /v1/owncells"] = (HttpStatusCode.OK, """
            {"cells":[{"cell":7,"name":"vampn_7","ip":"93.184.216.7","owner":"ivan@example.com","pool":false,"nopool":"","state":"активна",
              "fails_min":40,"pool_at":1765086400,"disqualify_at":1765259200,"keys":2,"keys_max":30,"key_names":["ivan4","ivan5"],
              "check":"ok","hoster":"Hetzner, DE","ip_change":"нет API"}],
             "requests":[{"ip":"93.184.216.5","created_at":"2026-12-22T10:00:00+00:00","state":"refused","text":"на сервере сайт","at":"2026-12-22T10:01:00+00:00"}],
             "keys_max":30,"terms":{"version":"1","text":"условие"}}
            """);
        var own = await api.OwnCellsAsync();
        var c = Assert.Single(own.Cells);
        Assert.Equal(7, c.Cell);
        Assert.False(c.Pool);
        Assert.Equal(40, c.FailsMin);
        Assert.Equal(1765259200, c.DisqualifyAt);
        Assert.Equal(["ivan4", "ivan5"], c.KeyNames!);
        Assert.Equal("Hetzner, DE", c.Hoster);
        Assert.Equal("refused", own.Requests![0].State);
        Assert.Equal("1", own.Terms!.Version);
    }

    [Fact]
    public async Task RequestSendsPasswordOrKeyAndTerms()
    {
        var (api, h) = Make();
        h.Responses["POST /v1/owncells"] = (HttpStatusCode.OK, """{"ok":true,"ip":"93.184.216.5","job":5,"text":"ушёл на разбор"}""");
        await api.OwnCellRequestAsync("93.184.216.5", 2222, "debian", "pw", null, "1");
        var a = JsonNode.Parse(h.Requests[0].Body!)!.AsObject();
        Assert.Equal("pw", (string?)a["password"]);
        Assert.False(a.ContainsKey("key"));
        Assert.True((bool?)a["terms"]);
        Assert.Equal("1", (string?)a["terms_version"]);
        Assert.Equal(2222, (int?)a["port"]);
        await api.OwnCellRequestAsync("93.184.216.5", 22, "root", "pw", "-----BEGIN OPENSSH PRIVATE KEY-----\nx\n", "1");
        var b = JsonNode.Parse(h.Requests[1].Body!)!.AsObject();
        Assert.False(b.ContainsKey("password"));
        Assert.StartsWith("-----BEGIN", (string?)b["key"]);
    }

    [Fact]
    public async Task KeyDeleteAndAdminPaths()
    {
        var (api, h) = Make();
        h.Responses["POST /v1/owncells/7/keys"] = (HttpStatusCode.OK, """{"ok":true,"name":"ivan4","cell":7,"note":"придёт"}""");
        h.Responses["POST /v1/owncells/7/delete"] = (HttpStatusCode.OK, """{"ok":true,"text":"убрана"}""");
        h.Responses["GET /v1/admin/owncells"] = (HttpStatusCode.OK, """{"cells":[],"pins":[{"name":"boss","pinned":4,"current":2}],"keys_max":30}""");
        h.Responses["POST /v1/admin/keys/boss/pin"] = (HttpStatusCode.OK, """{"ok":true,"text":"закреплён"}""");
        Assert.Equal("ivan4", (string?)(await api.OwnCellKeyAsync(7))["name"]);
        await api.OwnCellDeleteAsync(7);
        Assert.True((bool?)JsonNode.Parse(h.Requests[1].Body!)!["confirm"]);
        var adm = await api.AdminOwnCellsAsync();
        Assert.Equal(2, adm.Pins![0].Current);
        await api.AdminPinKeyAsync("boss", 7);
        Assert.Equal(7, (int?)JsonNode.Parse(h.Requests[3].Body!)!["cell"]);
        await api.AdminPinKeyAsync("boss", null);
        Assert.False(JsonNode.Parse(h.Requests[4].Body!)!.AsObject().ContainsKey("cell"));
    }

    [Fact]
    public async Task OldServerWithoutOwnCellsIs404()
    {
        var (api, _) = Make();
        var e = await Assert.ThrowsAsync<ApiException>(() => api.OwnCellsAsync());
        Assert.Equal(404, e.Status);
    }
}
