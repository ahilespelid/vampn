using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;

namespace Vampn.App.Service;

/// <summary>
/// Управление работающим ядром через его Clash API (только 127.0.0.1, с секретом): какой сервер выбран в группе ключа,
/// проверка сервера запросом через него, переключение сервера, счётчики трафика.
/// </summary>
internal sealed class ClashApi : IDisposable
{
    /// <summary>Проверочный адрес: отвечает 204 без тела.</summary>
    public const string ProbeUrl = "https://www.gstatic.com/generate_204";

    private readonly HttpClient _http;

    public ClashApi(int port, string secret)
    {
        _http = new HttpClient(new SocketsHttpHandler { UseProxy = false })
        {
            BaseAddress = new Uri($"http://127.0.0.1:{port}"),
            Timeout = TimeSpan.FromSeconds(15),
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

    /// <summary>Задержка запроса через сервер (мс) или null, если сервер не ответил.</summary>
    public async Task<int?> DelayAsync(string member, int timeoutMs, CancellationToken ct)
    {
        try
        {
            var url = $"/proxies/{Uri.EscapeDataString(member)}/delay?timeout={timeoutMs}&url={Uri.EscapeDataString(ProbeUrl)}";
            using var r = await _http.GetAsync(url, ct);
            if (!r.IsSuccessStatusCode)
            {
                return null;
            }
            var j = JsonNode.Parse(await r.Content.ReadAsStringAsync(ct));
            return j?["delay"] is JsonValue v && v.TryGetValue<int>(out var d) && d > 0 ? d : null;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or System.Text.Json.JsonException)
        {
            return null;
        }
    }

    /// <summary>Всего принято и отправлено байт и сколько открыто соединений.</summary>
    public async Task<(long Up, long Down, int Connections)?> TrafficAsync(CancellationToken ct)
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
            var count = (j["connections"] as JsonArray)?.Count ?? 0;
            return (up, down, count);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or System.Text.Json.JsonException or InvalidOperationException or FormatException)
        {
            return null;
        }
    }

    public void Dispose() => _http.Dispose();
}
