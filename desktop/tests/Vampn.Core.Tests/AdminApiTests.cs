using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Vampn.Core.Api;
using Xunit;

namespace Vampn.Core.Tests;

/// <summary>API суперадмина: пути, тела запросов (snake_case, без пустых полей) и разбор ответов как у сервера.</summary>
public class AdminApiTests
{
    private sealed class FakeHandler : HttpMessageHandler
    {
        public readonly List<(string Method, string Path, string? Body, string? Auth)> Requests = new();
        public readonly Dictionary<string, (HttpStatusCode Code, string Body, string Type)> Responses = new();

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var body = request.Content is null ? null : await request.Content.ReadAsStringAsync(ct);
            var path = request.RequestUri!.PathAndQuery;
            Requests.Add((request.Method.Method, path, body, request.Headers.Authorization?.ToString()));
            var (code, text, type) = Responses.TryGetValue(request.Method.Method + " " + path, out var r) ? r : (HttpStatusCode.NotFound, "{}", "application/json");
            return new HttpResponseMessage(code) { Content = new ByteArrayContent(Encoding.UTF8.GetBytes(text)) { Headers = { { "Content-Type", type } } } };
        }
    }

    private static (VampnApi Api, FakeHandler H) Make()
    {
        var h = new FakeHandler();
        return (new VampnApi("https://api.test", () => "tok", h), h);
    }

    private static void Reply(FakeHandler h, string key, string json, HttpStatusCode code = HttpStatusCode.OK, string type = "application/json") =>
        h.Responses[key] = (code, json, type);

    [Fact]
    public async Task UsersAreParsedFromSnakeCase()
    {
        var (api, h) = Make();
        Reply(h, "GET /v1/admin/users", """
            {"users":[{"id":22,"name":"ahilespelid","email":"a@yandex.ru","role":"admin","active":true,"revoked_at":null,"revoked_reason":null,
              "created_at":"2026-12-14T12:35:16+00:00","subscription_exempt":false,"paid_until":null,"reminded_at":null,"cell":4,
              "subscription":{"state":"admin","paid_until":null,"exempt":false}},
             {"id":2,"name":"ahilespelid.1214","email":"a@yandex.ru","role":"admin","active":false,"revoked_at":"2026-12-14T12:35:16+00:00",
              "revoked_reason":"replaced","created_at":null,"subscription_exempt":true,"paid_until":"2027-01-01T00:00:00+00:00","cell":null,"subscription":null}]}
            """);
        var users = await api.AdminUsersAsync();
        Assert.Equal(2, users.Count);
        Assert.True(users[0].IsAdmin);
        Assert.Equal(4, users[0].Cell);
        Assert.Equal("admin", users[0].Subscription!.State);
        Assert.False(users[1].Active);
        Assert.Equal("replaced", users[1].RevokedReason);
        Assert.True(users[1].SubscriptionExempt);
        Assert.Equal("2027-01-01T00:00:00+00:00", users[1].PaidUntil);
        Assert.Null(users[1].Cell);
        Assert.Equal("Bearer tok", h.Requests[0].Auth);
    }

    [Fact]
    public async Task CreateUserSendsCellOnlyWhenGiven()
    {
        var (api, h) = Make();
        Reply(h, "POST /v1/admin/users", """{"id":40,"note":"ключ ушёл","placed":true}""");
        var r = await api.AdminCreateUserAsync("admin4", "a@gmail.com", "user", 3);
        Assert.Equal(40, r.Id);
        Assert.True(r.Placed);
        var sent = JsonNode.Parse(h.Requests[0].Body!)!.AsObject();
        Assert.Equal("admin4", (string?)sent["name"]);
        Assert.Equal(3, (int?)sent["cell"]);
        await api.AdminCreateUserAsync("admin5", "a@gmail.com", "user", null);
        Assert.False(JsonNode.Parse(h.Requests[1].Body!)!.AsObject().ContainsKey("cell"));
    }

    [Fact]
    public async Task SubscriptionChangesSendOneFieldAndKeepNullForClear()
    {
        var (api, h) = Make();
        Reply(h, "PATCH /v1/admin/users/ivan", """{"ok":true,"notes":["подписка до 12.04.2027"],"subscription":{"state":"active","paid_until":"2027-04-12T10:00:00Z","exempt":false}}""");
        var r = await api.AdminSubscriptionAsync("ivan", new SubscriptionChange(ExtendMonths: 3));
        Assert.Equal("подписка до 12.04.2027", r.Output);
        Assert.Equal("active", r.Subscription!.State);
        await api.AdminSubscriptionAsync("ivan", new SubscriptionChange(Until: new DateOnly(2027, 1, 31)));
        await api.AdminSubscriptionAsync("ivan", new SubscriptionChange(Clear: true));
        await api.AdminSubscriptionAsync("ivan", new SubscriptionChange(Cancel: true));
        Assert.Equal("""{"extend_months":3}""", h.Requests[0].Body);
        Assert.Equal("""{"paid_until":"2027-01-31"}""", h.Requests[1].Body);
        Assert.Equal("""{"paid_until":null}""", h.Requests[2].Body);   // снять срок: null уходит как есть
        Assert.Equal("""{"cancel_subscription":true}""", h.Requests[3].Body);
        await Assert.ThrowsAsync<ArgumentException>(() => api.AdminSubscriptionAsync("ivan", new SubscriptionChange()));
    }

    [Fact]
    public async Task UserKeyResendReissue()
    {
        var (api, h) = Make();
        Reply(h, "GET /v1/admin/users/ivan/key", """{"name":"ivan","profile":"vampn2-ivan","link":"vpn://X","conf":"[Interface]","with_friend":"f@x.ru"}""");
        Reply(h, "POST /v1/admin/users/ivan/resend", """{"ok":true}""");
        Reply(h, "POST /v1/admin/users/ivan/reissue", """{"ok":true,"key_id":5,"notification_id":9}""");
        var k = await api.AdminUserKeyAsync("ivan");
        Assert.Equal(("vampn2-ivan", "vpn://X", "f@x.ru"), (k.Profile, k.Link, k.WithFriend));
        Assert.True((await api.AdminResendKeyAsync("ivan")).Ok);
        Assert.True((await api.AdminReissueKeyAsync("ivan")).Ok);
        Assert.Equal(["GET /v1/admin/users/ivan/key", "POST /v1/admin/users/ivan/resend", "POST /v1/admin/users/ivan/reissue"],
            h.Requests.Select(r => r.Method + " " + r.Path).ToArray());
    }

    [Fact]
    public async Task DeleteAnyKeyGoesWithConfirmAndShowsServerNotes()
    {
        var (api, h) = Make();
        Reply(h, "POST /v1/admin/users/ivan2/delete", """{"ok":true,"notes":["ключ удалён; место у человека освободилось","у f@x.ru ключ тоже перестал работать"]}""");
        Reply(h, "PATCH /v1/admin/users/ivan", """{"ok":true,"notes":["ключ отозван: перестал работать на серверах; вернуть можно"]}""");
        var r = await api.AdminDeleteUserAsync("ivan2");
        Assert.Equal("ключ удалён; место у человека освободилось; у f@x.ru ключ тоже перестал работать", r.Output);
        Assert.True((bool?)JsonNode.Parse(h.Requests[0].Body!)!["confirm"]);
        var p = await api.AdminPatchUserAsync("ivan", new UserPatch(Active: false));
        Assert.Contains("вернуть можно", p.Output);
        Assert.Equal("""{"active":false}""", h.Requests[1].Body);
    }

    [Fact]
    public async Task OwnerRevokesAndReturnsOwnKey()
    {
        var (api, h) = Make();
        Reply(h, "POST /v1/keys/anna2/revoke", """{"ok":true,"name":"anna2"}""");
        Reply(h, "POST /v1/keys/anna2/restore", """{"ok":true,"name":"anna2","note":"ключ придёт на почту"}""");
        Assert.Equal("anna2", (string?)(await api.RevokeKeyAsync("anna2"))["name"]);
        Assert.Equal("ключ придёт на почту", (string?)(await api.RestoreKeyAsync("anna2"))["note"]);
        Assert.Equal(["POST /v1/keys/anna2/revoke", "POST /v1/keys/anna2/restore"], h.Requests.Select(r => r.Method + " " + r.Path).ToArray());
    }

    [Fact]
    public async Task PatchSendsOnlyChangedFieldsInSnakeCase()
    {
        var (api, h) = Make();
        Reply(h, "PATCH /v1/admin/users/anna%20b", """{"ok":true}""");
        var r = await api.AdminPatchUserAsync("anna b", new UserPatch(SubscriptionExempt: true));
        Assert.True(r.Ok);
        var sent = JsonNode.Parse(h.Requests[0].Body!)!.AsObject();
        Assert.Single(sent);
        Assert.True((bool?)sent["subscription_exempt"]);
    }

    [Fact]
    public async Task CellsSpawnAndEmergencyAreParsed()
    {
        var (api, h) = Make();
        Reply(h, "GET /v1/admin/cells", """
            {"cells":[{"cell":4,"name":"vampn_4","ip":"77.233.213.217","users":21,"limit":1000,"handshake":"43s","state":"активна","bots":true},
            {"cell":1,"name":"vampn","ip":"72.56.124.28","users":0,"limit":1000,"handshake":null,"state":"сервер удалён","bots":false}]}
            """);
        Reply(h, "GET /v1/admin/spawn", """{"state":"failed","detail":"новый сервер не заработал","log":["07:07 подготовка","07:20 откат"]}""");
        Reply(h, "GET /v1/admin/emergency", """
            {"connected":true,"host":"77.233.213.217","ssh_port":22,"os":"Debian 13","firewall":"nftables","added":1797600000,
            "active":true,"script_current":true,"job":{"kind":"add","state":"done","step":null,"message":"готова","updated":1797600100},
            "last_test":{"ts":1797600200,"ok":false,"message":"туннель молчит"}}
            """);
        var cells = await api.AdminCellsAsync();
        Assert.Equal(2, cells.Count);
        Assert.True(cells[0].Bots);
        Assert.Equal(21, cells[0].Users);
        Assert.Null(cells[1].Handshake);
        var spawn = await api.AdminSpawnStatusAsync();
        Assert.Equal("failed", spawn.State);
        Assert.Equal(2, spawn.Log!.Count);
        var em = await api.AdminEmergencyAsync();
        Assert.True(em.Connected);
        Assert.Equal(22, em.SshPort);
        Assert.True(em.ScriptCurrent);
        Assert.Equal("done", em.Job!.State);
        Assert.False(em.LastTest!.Ok);
    }

    [Fact]
    public async Task ActionsHaveConfirmAndOptionalFields()
    {
        var (api, h) = Make();
        Reply(h, "POST /v1/admin/cells/move", """{"ok":true,"text":"перенесено 2"}""");
        Reply(h, "POST /v1/admin/cells/rescue", """{"ok":true,"dry":true,"text":"перенёс бы: anna"}""");
        Reply(h, "POST /v1/admin/cells/adopt", """{"ok":true,"text":"идёт в фоне"}""");
        var move = await api.AdminMoveUsersAsync(new[] { "anna", "boris" }, 5);
        Assert.Equal("перенесено 2", move.Output);
        var moved = JsonNode.Parse(h.Requests[0].Body!)!.AsObject();
        Assert.True((bool?)moved["confirm"]);
        Assert.Equal(2, moved["names"]!.AsArray().Count);
        var dry = await api.AdminRescueAsync(5, null, dry: true);
        Assert.True(dry.Dry);
        var rescue = JsonNode.Parse(h.Requests[1].Body!)!.AsObject();
        Assert.False(rescue.ContainsKey("hours"));
        Assert.False((bool?)rescue["confirm"]);
        await api.AdminAdoptAsync("48.103.130.64", rescue: false, hours: null);
        var adopt = JsonNode.Parse(h.Requests[2].Body!)!.AsObject();
        Assert.False((bool?)adopt["rescue"]);
        Assert.Equal("48.103.130.64", (string?)adopt["ip"]);
    }

    [Fact]
    public async Task CellRenameTestAndDelete()
    {
        var (api, h) = Make();
        Reply(h, "POST /v1/admin/cells/3/name", """{"ok":true,"text":"ячейка 3: имя vampn_3 -> ams-main","name":"ams-main"}""");
        Reply(h, "POST /v1/admin/cells/3/test", """
            {"cell":3,"name":"ams-main","ip":"203.0.113.9","ok":false,"ts":1765000000,
             "checks":[{"id":"address","label":"адрес","ok":true,"text":"сервер отвечает"},
                       {"id":"vpn","label":"VPN","ok":false,"text":"рукопожатия нет"},
                       {"id":"users","label":"люди","ok":null,"text":"ключей 3"}],
             "exit_ip":null,"handshake_s":null,"page_ms":412,"users":{"total":3,"online":1,"day":2}}
            """);
        Reply(h, "POST /v1/admin/cells/3/delete", """{"ok":true,"text":"ячейка 3 -> 2: основная ячейка у 1 (anna) теперь 2\nячейка 3 убрана из системы"}""");
        var r = await api.AdminCellRenameAsync(3, "ams-main");
        Assert.Contains("ams-main", r.Output);
        Assert.Equal("ams-main", (string?)JsonNode.Parse(h.Requests[0].Body!)!["name"]);
        var t = await api.AdminCellTestAsync(3);
        Assert.False(t.Ok);
        Assert.Equal(3, t.Checks.Count);
        Assert.Null(t.Checks[2].Ok);
        Assert.Equal(412, t.PageMs);
        Assert.Equal(1, t.Users!.Online);
        Assert.Equal("У ячейки беда\n\nадрес: ок - сервер отвечает\nVPN: НЕТ - рукопожатия нет\nлюди: ключей 3", t.Text());
        var d = await api.AdminCellDeleteAsync(3);
        Assert.Contains("убрана из системы", d.Output);
        Assert.True((bool?)JsonNode.Parse(h.Requests[2].Body!)!["confirm"]);
    }

    [Fact]
    public async Task ServerMessageBecomesError()
    {
        var (api, h) = Make();
        Reply(h, "GET /v1/admin/users", """{"error":"forbidden","message":"только для суперадмина"}""", HttpStatusCode.Forbidden);
        var e = await Assert.ThrowsAsync<ApiException>(() => api.AdminUsersAsync());
        Assert.Equal(403, e.Status);
        Assert.Equal("только для суперадмина", e.Message);
    }

    [Fact]
    public async Task OrdersAndReceipt()
    {
        var (api, h) = Make();
        Reply(h, "GET /v1/admin/orders?status=receipt_uploaded", """
            {"orders":[{"id":7,"account":"anna","months":3,"amount":600,"status":"receipt_uploaded",
            "requisites":{"kind":"transfer","bank":"Т-Банк","holder":"Иван И.","card":"2200 0000 0000 0000","phone":null,"alipay":null},"receipt":true,
            "created_at":"2026-12-18T10:00:00+00:00","receipt_at":"2026-12-18T10:05:00+00:00","period_from":null,"period_until":null,"checked_at":null,
            "reject_reason":null,"email":"anna@mail.ru","checked_by":null,"account_state":"pending"}]}
            """);
        Reply(h, "GET /v1/admin/orders/7/receipt", "PNGDATA", type: "image/png");
        var orders = await api.AdminOrdersAsync("receipt_uploaded");
        Assert.Single(orders);
        Assert.Equal("Т-Банк", orders[0].Requisites!.Bank);
        Assert.Equal("pending", orders[0].AccountState);
        var (data, type) = await api.AdminOrderReceiptAsync(7);
        Assert.Equal("image/png", type);
        Assert.Equal("PNGDATA", Encoding.UTF8.GetString(data));
    }

    [Fact]
    public async Task VotesAndJobs()
    {
        var (api, h) = Make();
        Reply(h, "GET /v1/admin/votes?status=live", """
            {"votes":[{"id":3,"action":"rotate","title":"Сменить IP","cell":4,"status":"alerted","presses":5,"voters":4,
            "active":10,"percent":40,"alert_percent":20,"window_minutes":60,"my_presses":0,"opened_at":null,"last_press_at":null,"alerted_at":null,
            "decided_at":null,"decision_note":null,"job_id":null}]}
            """);
        Reply(h, "GET /v1/admin/jobs?limit=60", """
            {"jobs":[{"id":91,"sub":"cellswap","arg":"1","cell":null,"status":"done","exit_code":0,"source":"admin",
            "requested_by":"a@yandex.ru","vote_id":null,"created_at":null,"started_at":null,"finished_at":null}]}
            """);
        Reply(h, "GET /v1/admin/jobs/91", """
            {"id":91,"sub":"cellswap","arg":"1","cell":null,"status":"done","exit_code":0,"source":"admin","requested_by":null,
            "vote_id":null,"created_at":null,"started_at":null,"finished_at":null,"output":"готово","error":""}
            """);
        var votes = await api.AdminVotesAsync();
        Assert.Equal(40, votes[0].Percent);
        Assert.Equal(20, votes[0].AlertPercent);
        var jobs = await api.AdminJobsAsync();
        Assert.Equal("cellswap", jobs[0].Sub);
        Assert.Null(jobs[0].Output);
        Assert.Equal("готово", (await api.AdminJobAsync(91)).Output);
    }
}
