using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Avalonia.Threading;
using Vampn.App.Platform;
using Vampn.App.State;
using Vampn.App.Views;
using Vampn.Core.Routing;
using Vampn.Core.Ui;

namespace Vampn.App.Controller;

/// <summary>
/// Программа с той стороны экранов (desktop/ui/src/host.ts): экран просит «op», программа делает и отвечает.
/// VPN, вход и ключи остаются за AppController, поэтому прежнее окно (маршруты, другие ключи) работает с теми же данными.
/// Всё выполняется в потоке окна.
/// </summary>
public sealed class UiHost
{
    private const int MaxFile = 64 * 1024;
    private readonly AppController _c;
    private readonly UiStore _store = new();
    private readonly HttpClient _http = new() { Timeout = Timeout.InfiniteTimeSpan };   // сроки задаёт экран, обрывая запрос
    private readonly Dictionary<long, CancellationTokenSource> _requests = new();
    private readonly DispatcherTimer _refresh = new() { Interval = TimeSpan.FromMilliseconds(1500) };
    private string? _token;
    /// <summary>Ключ, который был основным в прежнем окне: с него и начинают новые экраны, пока человек не выбрал другой.</summary>
    private string? _startKey;

    public UiHost(AppController c)
    {
        _c = c;
        _token = c.State.SessionToken;
        _startKey = c.State.Routing.MainKeyId;
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("vampn-desktop/" + typeof(UiHost).Assembly.GetName().Version);
        _refresh.Tick += async (_, _) =>
        {
            if (_c.Busy)
            {
                return;   // ещё раз через полторы секунды
            }
            _refresh.Stop();
            await _c.RefreshAccountAsync(quiet: true);
        };
        c.PropertyChanged += (_, e) =>
        {
            // вошли, вышли или сервер отозвал вход не через этот экран: он начинает заново уже с новым входом
            if (e.PropertyName == nameof(AppController.LoggedIn) && _c.State.SessionToken != _token)
            {
                _token = _c.State.SessionToken;
                ForgetUser();
                Restart?.Invoke();
            }
        };
    }

    /// <summary>Экран нарисован.</summary>
    public event Action? Shown;

    /// <summary>Экран сломался (текст ошибки).</summary>
    public event Action<string>? Failed;

    /// <summary>Страницу нужно открыть заново: вход изменился в другом окне.</summary>
    public event Action? Restart;

    /// <summary>Ответ для страницы: JavaScript, который отдаёт результат ждущему.</summary>
    public async Task<string?> HandleAsync(string message)
    {
        if (UiBridge.Parse(message) is not { } m || m["id"] is not JsonValue idv || !idv.TryGetValue<long>(out var id))
        {
            return null;
        }
        try
        {
            var result = await RunAsync(m["op"]?.ToString() ?? "", m["data"] as JsonObject ?? new JsonObject(), id);
            return Reply(id, true, result);
        }
        catch (Exception e)
        {
            return Reply(id, false, e.Message);
        }
    }

    private static string Reply(long id, bool ok, JsonNode? value) => $"window.vampnHost.reply({id},{(ok ? "true" : "false")},{value?.ToJsonString() ?? "null"})";

    private async Task<JsonNode?> RunAsync(string op, JsonObject d, long id)
    {
        string Text(string name) => d[name]?.ToString() ?? "";
        switch (op)
        {
            case "shown":
                Shown?.Invoke();
                return null;
            case "failed":
                Failed?.Invoke(Text("text"));
                return null;
            case "store.get":
                return Load(Text("key"));
            case "store.set":
                Save(Text("key"), d["value"]?.ToString());
                return null;
            case "session.get":
                return _token = _c.State.SessionToken;
            case "session.set":
                _startKey = null;
                _token = d["token"]?.ToString() is { Length: > 0 } t ? t : null;
                _c.AdoptSession(_token);
                return true;
            case "fetch":
                return await FetchAsync(d, id);
            case "fetch.cancel":
                if (d["id"] is JsonValue v && v.TryGetValue<long>(out var other) && _requests.TryGetValue(other, out var cts))
                {
                    cts.Cancel();
                }
                return null;
            case "tunnel.status":
                return UiBridge.Tunnel(_c.Status, _c.ServiceError, _c.State.Routing.MainKeyId, UiBridge.KeyName(_c.State.Routing.MainKeyId, Incoming()),
                    DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), _c.Keys.FirstOrDefault(k => k.Id == _c.State.Routing.MainKeyId)?.Servers);
            case "tunnel.connect":
                await ConnectAsync(Text("name"));
                return null;
            case "tunnel.disconnect":
                await _c.DisconnectAsync();
                return null;
            case "tunnel.log":
                return string.Join("\n", (await _c.LogsAsync(0)).TakeLast(400)
                    .Select(l => DateTimeOffset.FromUnixTimeMilliseconds(l.Time).ToLocalTime().ToString("HH:mm:ss ") + l.Text));
            case "copy":
                await Dialogs.CopyAsync(Text("text"));
                return true;
            case "paste":
                return await Dialogs.PasteAsync() ?? "";
            case "url.open":
                return Relauncher.OpenLink(Text("url"));
            case "file.save":
                var name = Path.GetFileName(Text("name"));
                // картинка приходит в base64, остальное - текстом
                return Text("mime").StartsWith("image/", StringComparison.Ordinal)
                    ? await Dialogs.SaveFileAsync(Text("title"), name, Path.GetExtension(name).TrimStart('.'), Convert.FromBase64String(Text("content")))
                    : await Dialogs.SaveTextFileAsync("Сохранить ключ", name, Path.GetExtension(name).TrimStart('.'), Text("content"));
            case "file.pick":
                return await PickAsync() is { } file ? new FileInfo(file).Length > MaxFile ? throw new InvalidDataException("Это не файл ключа") : await File.ReadAllTextAsync(file) : null;
            case "qr.pick":
                return await Dialogs.OpenFileAsync("Картинка с QR-кодом", ["*.png", "*.jpg", "*.jpeg", "*.webp", "*.bmp"]) is { } picture
                    ? QrImage.Decode(picture) ?? throw new InvalidDataException("На картинке нет QR-кода")
                    : null;
            case "update.offer":
                return UiBridge.UpdateOffer(_c.Status.Update, _c.State.SeenVersion);
            case "update.seen":
                _c.UpdateSeen();
                return null;
            case "update.check":
                return await _c.CheckUpdateAsync();
            case "update.now":
                await _c.UpdateNowAsync();
                return null;
            case "version":
                return Vampn.Core.Update.AppVersion.Display(typeof(App).Assembly.GetName().Version);
            case "routes.get":
                return Routes();
            case "routes.save":
                if (_draft is { } ready)
                {
                    _draft = null;
                    var vpn = await _c.SaveRoutesAsync(p => RoutesBridge.Commit(ready, p));
                    var saved = Routes();
                    saved["vpn"] = vpn;
                    saved["problem"] = vpn == "failed" ? _c.LastError : null;
                    return saved;
                }
                return Routes();
            case "routes.reset":
                _draft = null;
                return Routes();
            case "routes.set":
                return Routes(p => RoutesBridge.Set(p, d));
            case "routes.rule":
                return Routes(p => RoutesBridge.SetRule(p, d));
            case "routes.remove":
                return Routes(p => RoutesBridge.Remove(p, Text("id")));
            case "routes.all":
                return Routes(p => RoutesBridge.SetAll(p, d["via"] is JsonValue via && via.TryGetValue<bool>(out var on) && on));
            case "routes.add":
                List<string> bad = [];
                var added = Routes(p => bad = RoutesBridge.AddText(p, Text("text"), Text("way"), Text("country")));
                added["bad"] = new JsonArray(bad.Select(b => (JsonNode)b).ToArray());
                return added;
            case "routes.addApps":
                return Routes(p =>
                {
                    foreach (var a in (d["apps"] as JsonArray ?? []).OfType<JsonObject>().Where(a => a["path"]?.ToString() is { Length: > 0 }))
                    {
                        RoutesBridge.AddApp(p, a["path"]!.ToString(), a["name"]?.ToString(), Text("way"), Text("country"));
                    }
                });
            case "routes.browse":
                return await BrowseAppAsync() is { } program ? Routes(p => RoutesBridge.AddApp(p, program, null, Text("way"), Text("country"))) : null;
            case "routes.apps":
                // сначала то, что есть в меню «Пуск» (открытое - выше), фоновые службы - в конце
                return new JsonArray((await AppCatalog.ListAsync()).OrderByDescending(a => a.Installed).Select(a => (JsonNode)new JsonObject { ["name"] = a.Name, ["path"] = a.Path }).ToArray());
            case "routes.icon":
                return await Task.Run(() => IconPng(Text("path")));
            case "page.open":
                App.OpenPage(Text("page"));
                return null;
            default:
                throw new InvalidOperationException("Неизвестная просьба: " + op);
        }
    }

    private static Task<string?> PickAsync() => Dialogs.OpenFileAsync("Файл ключа", ["*.vampn", "*.json", "*.txt", "*.conf", "*.pem", "*.key", "*"]);

    // ---------- программы и сайты ----------

    /// <summary>Несохранённые правки экрана; null - правок нет.</summary>
    private RoutingProfile? _draft;

    private JsonObject Routes(Action<RoutingProfile>? change = null)
    {
        if (change is not null)
        {
            _draft ??= RoutesBridge.Draft(_c.State.Routing);
            change(_draft);
        }
        if (_draft is not null && !RoutesBridge.Changed(_draft, _c.State.Routing))
        {
            _draft = null;
        }
        var view = RoutesBridge.View(_draft ?? _c.State.Routing, _c.Keys.Where(k => k.Enabled).Select(k => new RouteKey(k.Id, k.Name, UiBridge.KeyName(k.Id, Incoming()), k.Servers.Where(s => s.Country is not null).Select(s => s.Country!).Distinct().ToList())).ToList());
        view["dirty"] = _draft is not null;
        return view;
    }

    private static async Task<string?> BrowseAppAsync()
    {
        var path = await Dialogs.OpenFileAsync("Программа", OperatingSystem.IsWindows() ? ["*.exe"] : ["*.app", "*"]);
        return OperatingSystem.IsMacOS() && path?.IndexOf(".app/", StringComparison.Ordinal) is > 0 and var cut ? path[..(cut + 4)] : path;
    }

    private static string? IconPng(string path)
    {
        if (AppCatalog.Icon(path) is not { } icon)
        {
            return null;
        }
        using var ms = new MemoryStream();
        icon.Save(ms);
        return Convert.ToBase64String(ms.ToArray());
    }

    private IEnumerable<(int Id, string? Name)> Incoming() =>
        (_c.Mine?.Incoming ?? _c.User?.Received ?? []).Select(k => (k.Id, k.Name));

    // ---------- память экранов ----------

    private string? Load(string key)
    {
        var saved = _store[key];
        switch (key)
        {
            case UiBridge.AppKey:
                return UiBridge.AppMemory(saved, _c.LoggedIn, _c.State.ApiUrl, _c.State.Email, _c.State.Theme,
                    _c.Keys.Where(k => k.Source == Core.Keys.KeySource.Account).Select(k => UiBridge.KeyName(k.Id, Incoming())).Where(n => n.Length > 0)).ToJsonString();
            case UiBridge.IntroKey when saved is null && !_c.State.Intro:
                return """{"enabled":false}""";
            case UiBridge.TunnelKey when saved is null:
                return UiBridge.KeyName(_startKey, Incoming()) is { Length: > 0 } main ? main : null;
            case UiBridge.CellsKey:
                // выбор ячейки один на программу: в прежнем окне его тоже можно сменить
                var cells = new JsonObject();
                foreach (var (id, cell) in _c.State.Routing.KeyCells ?? new())
                {
                    if (UiBridge.KeyName(id, Incoming()) is { Length: > 0 } name)
                    {
                        cells[name] = cell;
                    }
                }
                return cells.ToJsonString();
            default:
                return saved;
        }
    }

    private void Save(string key, string? value)
    {
        if (key == UiBridge.CellsKey)
        {
            SaveCells(UiBridge.Cells(value));
            return;
        }
        _store[key] = value;
        if (key == UiBridge.AppKey && UiBridge.Parse(value) is { } app)
        {
            var theme = app["themeMode"]?.ToString() == "light" ? "light" : "dark";
            if (theme != _c.State.Theme)
            {
                _c.State.Theme = theme;
                _c.Save();
                App.ApplyTheme(theme);
            }
            if (app["apiUrl"]?.ToString() is { Length: > 0 } url && url != _c.State.ApiUrl)
            {
                _c.SetApiUrl(url);
            }
        }
    }

    private void SaveCells(Dictionary<string, int> cells)
    {
        foreach (var key in _c.Keys.Where(k => k.Source == Core.Keys.KeySource.Account).ToList())
        {
            var name = UiBridge.KeyName(key.Id, Incoming());
            var want = cells.TryGetValue(name, out var cell) ? cell : (int?)null;
            var now = _c.State.Routing.KeyCells is { } kc && kc.TryGetValue(key.Id, out var n) ? n : (int?)null;
            if (name.Length > 0 && want != now)
            {
                _c.SetKeyCell(key.Id, want);
            }
        }
    }

    private void ForgetUser()
    {
        if (UiBridge.Parse(_store[UiBridge.AppKey]) is { } app)
        {
            app["user"] = null;
            app["expiresAt"] = null;
            app["lastEmail"] = _c.State.Email;
            _store[UiBridge.AppKey] = app.ToJsonString();
        }
    }

    // ---------- VPN ----------

    private string? Find(string name) => UiBridge.KeyId(name, _c.Keys.Select(k => k.Id), Incoming());

    private async Task ConnectAsync(string name)
    {
        for (var i = 0; i < 240 && _c.Busy && Find(name) is null; i++)
        {
            await Task.Delay(250);   // программа ещё читает ключи с сервера
        }
        if (Find(name) is null)
        {
            await _c.RefreshAccountAsync(quiet: false);   // ключ только что выпустили
        }
        if (Find(name) is not { } id)
        {
            throw new InvalidOperationException(_c.LastError ?? "Ключ не нашёлся. Проверьте интернет и попробуйте ещё раз.");
        }
        if (!await _c.ConnectWithAsync(id))
        {
            throw new InvalidOperationException(_c.ServiceError ?? _c.LastError ?? "VPN не включился. Попробуйте ещё раз.");
        }
    }

    // ---------- сеть ----------

    private async Task<JsonNode> FetchAsync(JsonObject d, long id)
    {
        if (!Uri.TryCreate(d["url"]?.ToString(), UriKind.Absolute, out var url) || url.Scheme is not ("http" or "https"))
        {
            throw new InvalidOperationException("Неверный адрес");
        }
        var method = d["method"]?.ToString().ToUpperInvariant() ?? "GET";
        using var request = new HttpRequestMessage(new HttpMethod(method), url);
        if (d["body"]?.ToString() is { } body)
        {
            request.Content = new StringContent(body, Encoding.UTF8);
            request.Content.Headers.ContentType = null;
        }
        foreach (var (name, value) in d["headers"] as JsonObject ?? new JsonObject())
        {
            if (!request.Headers.TryAddWithoutValidation(name, value?.ToString()))
            {
                request.Content?.Headers.TryAddWithoutValidation(name, value?.ToString());
            }
        }
        using var cts = _requests[id] = new CancellationTokenSource();
        try
        {
            using var response = await _http.SendAsync(request, cts.Token);
            var data = await response.Content.ReadAsByteArrayAsync(cts.Token);
            if (response.IsSuccessStatusCode && url.Host == _c.Api.Host && UiBridge.ChangesKeys(method, url.AbsolutePath))
            {
                _refresh.Stop();
                _refresh.Start();
            }
            var headers = new JsonObject();
            foreach (var (name, values) in response.Headers.Concat(response.Content.Headers))
            {
                if (name is "Retry-After" or "Content-Type")
                {
                    headers[name] = string.Join(", ", values);
                }
            }
            var text = IsText(response.Content.Headers.ContentType);
            return new JsonObject
            {
                ["status"] = (int)response.StatusCode,
                ["headers"] = headers,
                ["text"] = text ? Encoding.UTF8.GetString(data) : "",
                ["b64"] = text ? null : Convert.ToBase64String(data),
            };
        }
        finally
        {
            _requests.Remove(id);
        }
    }

    private static bool IsText(MediaTypeHeaderValue? type) =>
        type?.MediaType is not { } m || m.StartsWith("text/", StringComparison.Ordinal) || m.EndsWith("json", StringComparison.Ordinal);
}
