using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Vampn.Core.Keys;

namespace Vampn.Core.Api;

public sealed record SessionUser(
    [property: JsonPropertyName("email")] string Email,
    [property: JsonPropertyName("role")] string Role,
    [property: JsonPropertyName("accounts")] List<AccountInfo> Accounts,
    [property: JsonPropertyName("shared_key")] IncomingKey? SharedKey,
    [property: JsonPropertyName("lent")] List<string>? Lent);

public sealed record AccountInfo(
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("profile")] string? Profile,
    [property: JsonPropertyName("role")] string? Role,
    [property: JsonPropertyName("subscription")] SubscriptionInfo? Subscription);

public sealed record SubscriptionInfo(
    [property: JsonPropertyName("state")] string State,
    [property: JsonPropertyName("paid_until")] string? PaidUntil);

public sealed record IncomingKey(
    [property: JsonPropertyName("id")] int Id,
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("name")] string? Name,
    [property: JsonPropertyName("profile")] string? Profile,
    [property: JsonPropertyName("owner_email")] string? OwnerEmail,
    [property: JsonPropertyName("active")] bool Active);

public sealed record LoginResult(
    [property: JsonPropertyName("token")] string Token,
    [property: JsonPropertyName("expires_at")] string? ExpiresAt,
    [property: JsonPropertyName("user")] SessionUser User);

public sealed record KeyConf(
    [property: JsonPropertyName("cell")] int Cell,
    [property: JsonPropertyName("ip")] string? Ip,
    [property: JsonPropertyName("primary")] bool Primary,
    [property: JsonPropertyName("conf")] string Conf);

/// <summary>Ключ из API: link - vpn://, confs - тот же ключ во всех живых ячейках (основная первой).</summary>
public sealed record KeyToken(
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("link")] string? Link,
    [property: JsonPropertyName("conf")] string? Conf,
    [property: JsonPropertyName("confs")] List<KeyConf>? Confs);

public sealed record MyKey(
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("profile")] string? Profile,
    [property: JsonPropertyName("active")] bool Active,
    [property: JsonPropertyName("in_pool")] bool InPool,
    [property: JsonPropertyName("state")] string? State,
    [property: JsonPropertyName("share")] JsonObject? Share);

public sealed record MyKeys(
    [property: JsonPropertyName("limit")] int? Limit,
    [property: JsonPropertyName("count")] int Count,
    [property: JsonPropertyName("keys")] List<MyKey> Keys,
    [property: JsonPropertyName("incoming")] List<IncomingKey>? Incoming);

/// <summary>Ошибка API с текстом для человека (сервер присылает message).</summary>
public sealed class ApiException(int status, string code, string message) : Exception(message)
{
    public int Status { get; } = status;
    public string Code { get; } = code;
    public bool Unauthorized => Status == 401;
}

/// <summary>
/// API vampn (тот же, что у мобильного приложения): вход по коду на почту, мои ключи, настройки ключа во всех ячейках.
/// </summary>
public sealed partial class VampnApi
{
    public const string DefaultUrl = "https://vamp.new.litewms.ru";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly TimeSpan DefaultTimeout = TimeSpan.FromSeconds(60);
    private readonly HttpClient _http;
    private readonly Func<string?> _token;

    public VampnApi(string baseUrl, Func<string?> token, HttpMessageHandler? handler = null)
    {
        BaseUrl = baseUrl.TrimEnd('/');
        _token = token;
        _http = handler is null ? new HttpClient() : new HttpClient(handler);
        _http.Timeout = Timeout.InfiniteTimeSpan;   // срок у каждого запроса свой: команды админа на сервере идут до 10 минут
        _http.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("vampn-desktop/" + typeof(VampnApi).Assembly.GetName().Version);
    }

    public string BaseUrl { get; }

    /// <summary>Хост API (для правила «напрямую» в ядре).</summary>
    public string Host => Uri.TryCreate(BaseUrl, UriKind.Absolute, out var u) ? u.Host : "vamp.new.litewms.ru";

    public Task RequestCodeAsync(string email, CancellationToken ct = default) =>
        SendAsync<JsonObject>(HttpMethod.Post, "/v1/auth/request", new { email }, auth: false, ct);

    /// <summary>Вход по коду. Устройство не передаём: сервер пока знает только android и ios.</summary>
    public Task<LoginResult> VerifyAsync(string email, string code, CancellationToken ct = default) =>
        SendAsync<LoginResult>(HttpMethod.Post, "/v1/auth/verify", new { email, code }, auth: false, ct);

    public Task<SessionUser> MeAsync(CancellationToken ct = default) =>
        SendAsync<SessionUser>(HttpMethod.Get, "/v1/me", null, auth: true, ct);

    public Task<MyKeys> MyKeysAsync(CancellationToken ct = default) =>
        SendAsync<MyKeys>(HttpMethod.Get, "/v1/keys/mine", null, auth: true, ct);

    public Task<KeyToken> KeyLinkAsync(string name, CancellationToken ct = default) =>
        SendAsync<KeyToken>(HttpMethod.Post, $"/v1/keys/{Uri.EscapeDataString(name)}/link", null, auth: true, ct);

    /// <summary>Настройки ключа друга, который у меня сейчас (только для подключения, без ссылки и QR).</summary>
    public Task<KeyToken> ShareConfAsync(int id, CancellationToken ct = default) =>
        SendAsync<KeyToken>(HttpMethod.Post, $"/v1/shares/{id}/conf", null, auth: true, ct);

    public async Task LogoutAsync(CancellationToken ct = default)
    {
        try
        {
            await SendAsync<JsonObject>(HttpMethod.Post, "/v1/auth/logout", null, auth: true, ct);
        }
        catch (Exception e) when (e is ApiException or HttpRequestException or TaskCanceledException)
        {
            // выход на этом устройстве всё равно произойдёт
        }
    }

    /// <summary>Содержимое подписки (текст списка серверов).</summary>
    public async Task<string> DownloadTextAsync(string url, CancellationToken ct = default)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(DefaultTimeout);
        using var response = await _http.GetAsync(url, limit.Token);
        if (!response.IsSuccessStatusCode)
        {
            throw new ApiException((int)response.StatusCode, "http", $"Подписка не скачалась: ответ {(int)response.StatusCode}.");
        }
        return await response.Content.ReadAsStringAsync(ct);
    }

    private Task<T> SendAsync<T>(HttpMethod method, string path, object? body, bool auth, CancellationToken ct) =>
        SendAsync<T>(method, path, body, auth, null, Json, ct);

    private async Task<T> SendAsync<T>(HttpMethod method, string path, object? body, bool auth, TimeSpan? timeout,
        JsonSerializerOptions options, CancellationToken ct)
    {
        var (text, status) = await SendRawAsync(method, path, body, auth, timeout, options, ct, asText: true);
        try
        {
            return JsonSerializer.Deserialize<T>(text.Length == 0 ? "{}" : text, options)
                ?? throw new ApiException(status, "bad_response", "Сервер вернул пустой ответ.");
        }
        catch (JsonException)
        {
            throw new ApiException(status, "bad_response", "Сервер вернул непонятный ответ.");
        }
    }

    /// <summary>Запрос с ответом-текстом (asText) или без разбора; ошибки сервера - ApiException с его сообщением.</summary>
    private async Task<(string Text, int Status)> SendRawAsync(HttpMethod method, string path, object? body, bool auth, TimeSpan? timeout,
        JsonSerializerOptions options, CancellationToken ct, bool asText)
    {
        var (bytes, _, status) = await SendBytesAsync(method, path, body, auth, timeout, options, ct);
        return (asText ? Encoding.UTF8.GetString(bytes) : "", status);
    }

    private async Task<(byte[] Data, string? ContentType, int Status)> SendBytesAsync(HttpMethod method, string path, object? body, bool auth,
        TimeSpan? timeout, JsonSerializerOptions options, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(method, BaseUrl + path);
        if (body is not null)
        {
            request.Content = new StringContent(JsonSerializer.Serialize(body, options), Encoding.UTF8, "application/json");
        }
        if (auth && _token() is { Length: > 0 } token)
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        }
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(timeout ?? DefaultTimeout);
        HttpResponseMessage response;
        byte[] data;
        try
        {
            response = await _http.SendAsync(request, limit.Token);
            data = await response.Content.ReadAsByteArrayAsync(limit.Token);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw new ApiException(0, "timeout", "Сервер vampn не ответил вовремя.");
        }
        catch (HttpRequestException)
        {
            throw new ApiException(0, "network", "Нет связи с сервером vampn.");
        }
        using (response)
        {
            if (!response.IsSuccessStatusCode)
            {
                string code = $"http_{(int)response.StatusCode}";
                string message = response.StatusCode switch
                {
                    HttpStatusCode.Unauthorized => "Вход устарел: войдите заново.",
                    HttpStatusCode.Forbidden => "Нет прав: это только для суперадмина.",
                    >= HttpStatusCode.BadGateway and <= HttpStatusCode.GatewayTimeout => "Сервер vampn сейчас не отвечает.",
                    _ => $"Ошибка {(int)response.StatusCode}.",
                };
                try
                {
                    if (JsonNode.Parse(Encoding.UTF8.GetString(data)) is JsonObject o)
                    {
                        code = o["error"]?.ToString() ?? code;
                        message = o["message"]?.ToString() ?? message;
                    }
                }
                catch (JsonException)
                {
                }
                throw new ApiException((int)response.StatusCode, code, message);
            }
            return (data, response.Content.Headers.ContentType?.MediaType, (int)response.StatusCode);
        }
    }
}

/// <summary>Ключ аккаунта vampn -> ключ приложения: каждая живая ячейка - сервер, основная первой.</summary>
public static class AccountKeys
{
    public static VpnKey FromToken(KeyToken token, string? profile, string? idName = null)
    {
        var servers = new List<KeyServer>();
        var errors = new List<string>();
        foreach (var c in token.Confs ?? new List<KeyConf>())
        {
            try
            {
                var wg = WgConf.Parse(c.Conf);
                var label = c.Cell > 0 ? $"ячейка {c.Cell}" : (c.Ip ?? wg.Host);
                if (c.Primary)
                {
                    label += " · основная";
                }
                var s = wg.ToServer(label, c.Primary);
                servers.Add(new KeyServer { Label = s.Label, Host = c.Ip ?? s.Host, Primary = c.Primary, Protocol = s.Protocol, Outbound = s.Outbound, Dns = s.Dns });
            }
            catch (KeyParseException e)
            {
                errors.Add(e.Message);
            }
        }
        if (servers.Count == 0 && token.Conf is { Length: > 0 } single)
        {
            var wg = WgConf.Parse(single);
            servers.Add(wg.ToServer(wg.Host + " · основная", true));
        }
        if (servers.Count == 0 && token.Link is { Length: > 0 } link)
        {
            servers.AddRange(AmneziaLink.Parse(link).Servers);
        }
        if (servers.Count == 0)
        {
            throw new KeyParseException(errors.FirstOrDefault() ?? $"У ключа «{token.Name}» нет настроек подключения.");
        }
        return new VpnKey
        {
            Id = VpnKey.AccountId(idName ?? token.Name),
            Name = profile is { Length: > 0 } ? profile : token.Name,
            Source = KeySource.Account,
            Servers = servers,
        };
    }
}
