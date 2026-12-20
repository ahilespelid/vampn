using System.Text.Json;
using Vampn.Core.Api;
using Xunit;

namespace Vampn.Core.Tests;

/// <summary>Код передачи ключа из QR, ссылки, файла .vampn; ответы API ключей v2.</summary>
public class ShareCodeTests
{
    private const string Code = "AbC_def-1234567890xyz";

    [Theory]
    [InlineData("vampn://share/" + Code)]
    [InlineData("  " + Code + "  ")]
    [InlineData("https://vamp.new.litewms.ru/share/" + Code)]
    [InlineData("https://vamp.new.litewms.ru/#share/" + Code)]
    [InlineData("{\"format\":\"vampn-key\",\"version\":1,\"name\":\"anna\",\"code\":\"vampn://share/" + Code + "\"}")]
    public void CodeFromAnything(string text) => Assert.Equal(Code, ShareCode.From(text));

    [Theory]
    [InlineData("")]
    [InlineData("https://evil.example/other/" + Code)]
    [InlineData("{\"format\":\"other\",\"code\":\"vampn://share/" + Code + "\"}")]
    [InlineData("{не json")]
    [InlineData("vpn://AAAA")]
    public void NotACode(string text) => Assert.Null(ShareCode.From(text));

    [Fact]
    public void WebLinkForFriend()
    {
        Assert.Equal("https://vamp.new.litewms.ru/share/" + Code, ShareCode.WebLink("https://vamp.new.litewms.ru/", "vampn://share/" + Code));
    }

    [Fact]
    public void ReceivedKeysAnyNumberAndOldServer()
    {
        var o = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var fresh = JsonSerializer.Deserialize<SessionUser>(
            """{"email":"a@b.c","role":"user","accounts":[],"shared_key":{"id":1,"status":"accepted","name":"x","active":true},"shared_keys":[{"id":1,"status":"accepted","name":"x","active":true},{"id":2,"status":"accepted","name":"y","active":true,"pinned":true,"label":"Мама"}]}""", o)!;
        Assert.Equal(2, fresh.Received.Count);
        Assert.Equal("Мама", fresh.Received[1].Label);
        var old = JsonSerializer.Deserialize<SessionUser>("""{"email":"a@b.c","role":"user","accounts":[],"shared_key":{"id":1,"status":"accepted","name":"x","active":true}}""", o)!;
        Assert.Single(old.Received);
        var none = JsonSerializer.Deserialize<SessionUser>("""{"email":"a@b.c","role":"user","accounts":[]}""", o)!;
        Assert.Empty(none.Received);
        var key = JsonSerializer.Deserialize<MyKey>("""{"name":"anna2","profile":"vampn2-anna2","active":true,"in_pool":true,"state":"exempt","share":null,"pinned":true,"label":"Ноутбук"}""", o)!;
        Assert.Equal("Ноутбук", key.Title);
        Assert.True(key.Pinned);
    }
}
