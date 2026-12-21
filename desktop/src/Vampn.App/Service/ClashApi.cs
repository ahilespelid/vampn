using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using Vampn.Core.SingBox;

namespace Vampn.App.Service;

/// <summary>
/// Управление работающим ядром через его Clash API (только 127.0.0.1, с секретом): какой сервер выбран в группе ключа,
/// проверка сервера запросом через него, переключение сервера, режим DNS, счётчики трафика.
/// </summary>
internal sealed class ClashApi : IDisposable
{
    private readonly HttpClient _http;

    /// <summary>Какой адрес проверки ответил через сервер в прошлый раз: с него начинаем следующую проверку.</summary>
    private readonly Dictionary<string, string> _goodUrl = new();

    public ClashApi(int port, string secret)
    {
        _http = new HttpClient(new SocketsHttpHandler { UseProxy = false })
        {
            BaseAddress = new Uri($"http://127.0.0.1:{port}"),
            Timeout = TimeSpan.FromMilliseconds(HealthProbe.TimeoutMs + 7000),
        };
        _http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", secret);
    }

    public async Task<string?> VersionAsync(CancellationToken ct)
    {
        try
        {
            var j = JsonNode.Parse(await _http.GetStringAsync("/version", ct));
            return j?["version"]?.ToString();
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or System.Text.Json.JsonException)
        {
            return null;
        }
    }

    /// <summary>Какой сервер сейчас выбран в группе (selector).</summary>
    public async Task<string?> CurrentAsync(string group, CancellationToken ct)
    {
        try
        {
            var j = JsonNode.Parse(await _http.GetStringAsync($"/proxies/{Uri.EscapeDataString(group)}", ct));
            return j?["now"]?.ToString();
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or System.Text.Json.JsonException)
        {
            return null;
        }
    }

    public async Task<bool> SelectAsync(string group, string member, CancellationToken ct)
    {
        var body = new StringContent(new JsonObject { ["name"] = member }.ToJsonString(), Encoding.UTF8, "application/json");
        try
        {
            using var r = await _http.PutAsync($"/proxies/{Uri.EscapeDataString(group)}", body, ct);
            return r.IsSuccessStatusCode;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            return false;
        }
    }

    /// <summary>
    /// Жив ли сервер: запрос через него к адресам проверки (см. HealthProbe). Сначала к тому, что ответил в прошлый раз;
    /// молчит - подключаются остальные, хватает ответа любого. Задержка ответа (мс) или null, если не ответил ни один.
    /// </summary>
    public async Task<int?> DelayAsync(string member, CancellationToken ct)
    {
        string? lastGood;
        lock (_goodUrl)
        {
            _goodUrl.TryGetValue(member, out lastGood);
        }
        var urls = HealthProbe.Order(lastGood);
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        try
        {
            var pending = new List<Task<(string Url, int? Delay)>> { ProbeAsync(member, urls[0], cts.Token) };
            var stagger = Task.Delay(HealthProbe.StaggerMs, cts.Token);
            if (await Task.WhenAny(pending[0], stagger) != pending[0] || (await pending[0]).Delay is null)
            {
                pending.AddRange(urls.Skip(1).Select(u => ProbeAsync(member, u, cts.Token)));
            }
            while (pending.Count > 0)
            {
                var done = await Task.WhenAny(pending);
                pending.Remove(done);
                var (url, delay) = await done;
                if (delay is { } ms)
                {
                    lock (_goodUrl)
                    {
                        _goodUrl[member] = url;
                    }
                    return ms;
                }
            }
            ct.ThrowIfCancellationRequested();   // службу останавливают: это не «сервер не ответил»
            return null;
        }
        finally
        {
            await cts.CancelAsync();
        }
    }

    private async Task<(string Url, int? Delay)> ProbeAsync(string member, string url, CancellationToken ct)
    {
        try
        {
            var path = $"/proxies/{Uri.EscapeDataString(member)}/delay?timeout={HealthProbe.TimeoutMs}&url={Uri.EscapeDataString(url)}";
            using var r = await _http.GetAsync(path, ct);
            if (!r.IsSuccessStatusCode)
            {
                return (url, null);
            }
            var j = JsonNode.Parse(await r.Content.ReadAsStringAsync(ct));
            return (url, j?["delay"] is JsonValue v && v.TryGetValue<int>(out var d) && d > 0 ? d : null);
        }
        catch (Exception e) when (e is HttpRequestException or OperationCanceledException or System.Text.Json.JsonException)
        {
            return (url, null);
        }
    }

    /// <summary>Режим DNS ядра (см. ConfigBuilder.ModeName): какие ключи сейчас идут напрямую.</summary>
    public async Task<bool> SetModeAsync(string mode, CancellationToken ct)
    {
        var body = new StringContent(new JsonObject { ["mode"] = mode }.ToJsonString(), Encoding.UTF8, "application/json");
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Patch, "/configs") { Content = body };
            using var r = await _http.SendAsync(request, ct);
            return r.IsSuccessStatusCode;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            return false;
        }
    }

    /// <summary>Всего принято и отправлено байт, сколько открыто соединений и сами соединения (для отметок «через сервер идут данные»).</summary>
    public async Task<(long Up, long Down, int Count, JsonArray? Connections)?> TrafficAsync(CancellationToken ct)
    {
        try
        {
            var j = JsonNode.Parse(await _http.GetStringAsync("/connections", ct));
            if (j is null)
            {
                return null;
            }
            var up = j["uploadTotal"]?.GetValue<long>() ?? 0;
            var down = j["downloadTotal"]?.GetValue<long>() ?? 0;
            var list = j["connections"] as JsonArray;
            return (up, down, list?.Count ?? 0, list);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or System.Text.Json.JsonException or InvalidOperationException or FormatException)
        {
            return null;
        }
    }

    public void Dispose() => _http.Dispose();
}
