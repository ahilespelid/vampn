using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Vampn.Core.Keys;
using Vampn.Core.Platform;

namespace Vampn.Core.Api;

public sealed record SessionUser(
    [property: JsonPropertyName("email")] string Email,
    [property: JsonPropertyName("role")] string Role,
    [property: JsonPropertyName("accounts")] List<AccountInfo> Accounts,
    [property: JsonPropertyName("shared_key")] IncomingKey? SharedKey,
    [property: JsonPropertyName("lent")] List<string>? Lent,
    // принятые от других ключи - сколько угодно (старый сервер не присылает: тогда только SharedKey)
    [property: JsonPropertyName("shared_keys")] List<IncomingKey>? SharedKeys = null)
{
    public IReadOnlyList<IncomingKey> Received => SharedKeys ?? (SharedKey is { } k ? [k] : []);
}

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
    [property: JsonPropertyName("active")] bool Active,
    [property: JsonPropertyName("pinned")] bool? Pinned = null,
    [property: JsonPropertyName("label")] string? Label = null,
    [property: JsonPropertyName("via")] string? Via = null,
    [property: JsonPropertyName("place")] string? Place = null);

public sealed record LoginResult(
    [property: JsonPropertyName("token")] string Token,
    [property: JsonPropertyName("expires_at")] string? ExpiresAt,
    [property: JsonPropertyName("user")] SessionUser User);

/// <summary>Ключ в одной ячейке; name - подпись ячейки (vampn cellname), country - страна сервера (NL); у старого сервера их нет.</summary>
public sealed record KeyConf(
    [property: JsonPropertyName("cell")] int Cell,
    [property: JsonPropertyName("ip")] string? Ip,
    [property: JsonPropertyName("primary")] bool Primary,
    [property: JsonPropertyName("conf")] string Conf,
    [property: JsonPropertyName("name")] string? Name = null,
    [property: JsonPropertyName("country")] string? Country = null);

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
    [property: JsonPropertyName("share")] JsonObject? Share,
    // закреплён и своя подпись (старый сервер не присылает - null)
    [property: JsonPropertyName("pinned")] bool? Pinned = null,
    [property: JsonPropertyName("label")] string? Label = null,
    [property: JsonPropertyName("revoked_reason")] string? RevokedReason = null,
    // ключ своей ячейки человека (номер ячейки): в счёт трёх не идёт
    [property: JsonPropertyName("own_cell")] int? OwnCell = null,
    // где ключ: here - на этом компьютере, other - на другом устройстве, free - ещё нигде (старый сервер не присылает)
    [property: JsonPropertyName("place")] string? Place = null)
{
    /// <summary>Как называть ключ: своя подпись, иначе «ячейка-пользователь», иначе имя.</summary>
    public string Title => Label ?? Profile ?? Name;
}

/// <summary>Передача ключа QR-кодом или файлом: qr - код vampn://share/…, file - содержимое файла .vampn.</summary>
public sealed record ShareResult(
    [property: JsonPropertyName("id")] int Id,
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("via")] string Via,
    [property: JsonPropertyName("expires_at")] string? ExpiresAt,
    [property: JsonPropertyName("qr")] string? Qr,
    [property: JsonPropertyName("file")] JsonObject? File,
    [property: JsonPropertyName("filename")] string? Filename);

/// <summary>Стих заставки (null - выключен или пуст).</summary>
public sealed record Epigraph(
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("author")] string Author,
    [property: JsonPropertyName("lines")] List<string> Lines);

public sealed record EpigraphReply([property: JsonPropertyName("epigraph")] Epigraph? Epigraph);

/// <summary>Последний выпуск приложения на сервере vampn (сервер берёт его с GitHub и проверяет SHA-256).</summary>
public sealed record AppRelease(
    [property: JsonPropertyName("platform")] string Platform,
    [property: JsonPropertyName("version")] string? Version,
    [property: JsonPropertyName("tag")] string? Tag,
    [property: JsonPropertyName("file")] string? File,
    [property: JsonPropertyName("size")] long? Size,
    [property: JsonPropertyName("sha256")] string? Sha256,
    [property: JsonPropertyName("url")] string? Url,
    [property: JsonPropertyName("notes")] string? Notes);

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
        if (DeviceId.Value is { } device)
        {
            _http.DefaultRequestHeaders.Add(DeviceId.Header, device);
            _http.DefaultRequestHeaders.Add(DeviceId.NameHeader, DeviceId.Name);
        }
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

    /// <summary>Настройки принятого ключа: для подключения (conf, confs) и для AmneziaVPN (link).</summary>
    public Task<KeyToken> ShareConfAsync(int id, CancellationToken ct = default) =>
        SendAsync<KeyToken>(HttpMethod.Post, $"/v1/shares/{id}/conf", null, auth: true, ct);

    private static string K(string name) => Uri.EscapeDataString(name);

    /// <summary>Выпустить ключ (пока своих меньше трёх) или заменить ключ replace новым.</summary>
    public Task<JsonObject> NewKeyAsync(string? replace = null, CancellationToken ct = default) =>
        SendAsync<JsonObject>(HttpMethod.Post, "/v1/keys/new", replace is null ? new { } : new { replace }, auth: true, TimeSpan.FromMinutes(4), Json, ct);

    /// <summary>Удалить свой ключ насовсем (место освобождается); последний свой ключ сервер не удалит.</summary>
    public Task<JsonObject> DeleteKeyAsync(string name, CancellationToken ct = default) =>
        SendAsync<JsonObject>(HttpMethod.Post, $"/v1/keys/{K(name)}/delete", null, auth: true, TimeSpan.FromMinutes(2), Json, ct);

    /// <summary>Отозвать свой ключ: сразу перестаёт работать везде, остаётся моим (место занято), вернуть можно самому.</summary>
    public Task<JsonObject> RevokeKeyAsync(string name, CancellationToken ct = default) =>
        SendAsync<JsonObject>(HttpMethod.Post, $"/v1/keys/{K(name)}/revoke", null, auth: true, TimeSpan.FromMinutes(2), Json, ct);

    /// <summary>Вернуть свой отозванный ключ: снова работает с новыми ключами шифрования (кончилась подписка - 402).</summary>
    public Task<JsonObject> RestoreKeyAsync(string name, CancellationToken ct = default) =>
        SendAsync<JsonObject>(HttpMethod.Post, $"/v1/keys/{K(name)}/restore", null, auth: true, TimeSpan.FromMinutes(4), Json, ct);

    /// <summary>Закрепить и/или подписать ключ (свой или принятый); null - не менять.</summary>
    public Task<JsonObject> KeyPrefsAsync(string name, bool? pinned, string? label, CancellationToken ct = default)
    {
        var body = new JsonObject { ["name"] = name };
        if (pinned is { } p)
        {
            body["pinned"] = p;
        }
        if (label is not null)
        {
            body["label"] = label;
        }
        return SendAsync<JsonObject>(HttpMethod.Post, "/v1/keys/prefs", body, auth: true, ct);
    }

    /// <summary>Передать ключ: по почте, QR-кодом (10 минут) или файлом .vampn (7 дней).</summary>
    public Task<ShareResult> ShareAsync(string name, string? email, bool file, CancellationToken ct = default) =>
        SendAsync<ShareResult>(HttpMethod.Post, $"/v1/keys/{K(name)}/share",
            email is not null ? new { email } : file ? new { file = true } : (object)new { qr = true }, auth: true, ct);

    /// <summary>Забрать ключ у друга (перевыпуск) или отменить передачу.</summary>
    public Task<JsonObject> RecallAsync(string name, CancellationToken ct = default) =>
        SendAsync<JsonObject>(HttpMethod.Post, $"/v1/keys/{K(name)}/recall", null, auth: true, TimeSpan.FromMinutes(2), Json, ct);

    /// <summary>Принять ключ друга по коду, ссылке или тексту файла .vampn.</summary>
    public Task<IncomingKey> RedeemAsync(string code, CancellationToken ct = default) =>
        SendAsync<IncomingKey>(HttpMethod.Post, "/v1/shares/redeem", new { code }, auth: true, TimeSpan.FromMinutes(2), Json, ct);

    public Task<IncomingKey> AcceptShareAsync(int id, CancellationToken ct = default) =>
        SendAsync<IncomingKey>(HttpMethod.Post, $"/v1/shares/{id}/accept", null, auth: true, TimeSpan.FromMinutes(2), Json, ct);

    public Task<JsonObject> DeclineShareAsync(int id, CancellationToken ct = default) =>
        SendAsync<JsonObject>(HttpMethod.Post, $"/v1/shares/{id}/decline", null, auth: true, ct);

    /// <summary>Вернуть принятый ключ владельцу.</summary>
    public Task<JsonObject> ReturnShareAsync(int id, CancellationToken ct = default) =>
        SendAsync<JsonObject>(HttpMethod.Post, $"/v1/shares/{id}/return", null, auth: true, TimeSpan.FromMinutes(2), Json, ct);

    /// <summary>Стих для заставки (без входа).</summary>
    public async Task<Epigraph?> EpigraphAsync(CancellationToken ct = default) =>
        (await SendAsync<EpigraphReply>(HttpMethod.Get, "/v1/epigraph", null, auth: false, ct)).Epigraph;

    /// <summary>Последний выпуск приложения для платформы (windows, macos-arm64, macos-x64, android), без входа.</summary>
    public Task<AppRelease> AppLatestAsync(string platform, CancellationToken ct = default) =>
        SendAsync<AppRelease>(HttpMethod.Get, $"/v1/app/latest?platform={Uri.EscapeDataString(platform)}", null, auth: false, ct);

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
    /// <summary>
    /// Брать ли настройки ключа на этот компьютер: взять - значит занять его. Берём свой (here) и тот, которым здесь уже
    /// пользовались (main, стоял до правила «один ключ - одно устройство»); свободный займёт кнопка VPN.
    /// </summary>
    public static bool Wanted(string? place, bool main) => place is null or "here" || (place == "free" && main);

    /// <summary>Подпись ячейки для человека: «ячейка 3 · vampn_3»; без имени (старый сервер) - «ячейка 3».</summary>
    public static string CellLabel(int cell, string? name) => name is { Length: > 0 } ? $"ячейка {cell} · {name}" : $"ячейка {cell}";

    public static VpnKey FromToken(KeyToken token, string? profile, string? idName = null)
    {
        var servers = new List<KeyServer>();
        var errors = new List<string>();
        foreach (var c in token.Confs ?? new List<KeyConf>())
        {
            try
            {
                var wg = WgConf.Parse(c.Conf);
                var label = c.Cell > 0 ? CellLabel(c.Cell, c.Name) : (c.Ip ?? wg.Host);
                if (c.Primary)
                {
                    label += " · основная";
                }
                var s = wg.ToServer(label, c.Primary);
                servers.Add(new KeyServer
                {
                    Label = s.Label, Host = c.Ip ?? s.Host, Primary = c.Primary, Protocol = s.Protocol, Outbound = s.Outbound, Dns = s.Dns,
                    Cell = c.Cell > 0 ? c.Cell : null, CellName = c.Name is { Length: > 0 } nm ? nm : null, Country = c.Country is { Length: 2 } cc ? cc : null,
                });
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
