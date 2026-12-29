using System.Text.Json;
using System.Text.Json.Nodes;
using Avalonia.Threading;
using CommunityToolkit.Mvvm.ComponentModel;
using Vampn.App.Platform;
using Vampn.App.State;
using Vampn.Core.Api;
using Vampn.Core.Ipc;
using Vampn.Core.Keys;
using Vampn.Core.Routing;
using Vampn.Core.SingBox;
using Vampn.Core.Ui;
using Vampn.Core.Update;

namespace Vampn.App.Controller;

/// <summary>
/// Сердце окна: настройки, ключи (аккаунта vampn и добавленные вручную), маршруты, связь со службой.
/// Любое изменение ключей или маршрутов при включённом VPN через секунду применяется - ядро перезапускается с новым конфигом.
/// </summary>
public sealed partial class AppController : ObservableObject
{
    private static AppController? _instance;
    private readonly IpcClient _ipc = new();
    private readonly DispatcherTimer _poll;
    private readonly DispatcherTimer _apply;
    private bool _applying;
    /// <summary>Программа закрывается: связь со службой рвётся сразу, и служба выключает VPN, даже если процесс ещё не закончился.</summary>
    private readonly CancellationTokenSource _leaving = new();
    /// <summary>С чем сейчас работает ядро; null - неизвестно (VPN включила не эта программа или он выключен).</summary>
    private string? _applied;

    private AppController()
    {
        State = StateStore.Load();
        Api = NewApi();
        LoadKeys();
        _poll = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        _poll.Tick += async (_, _) => await PollAsync();
        _apply = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(1200) };
        _apply.Tick += async (_, _) =>
        {
            _apply.Stop();
            // ключи перечитали, а в настройках ядра ничего не изменилось - соединение не рвём
            if ((Status.Running || Status.State == "starting") && Applied(BuildConfig()) != _applied)
            {
                await ConnectAsync();
            }
        };
    }

    public static AppController Instance => _instance ??= new AppController();

    public AppState State { get; }

    public VampnApi Api { get; private set; }

    /// <summary>Все ключи: сначала аккаунта vampn, потом добавленные вручную.</summary>
    public List<VpnKey> Keys { get; private set; } = new();

    public event Action? KeysChanged;

    public event Action? StatusChanged;

    [ObservableProperty]
    private CoreStatus _status = new();

    /// <summary>Служба не отвечает (не установлена или остановлена) - текст для человека.</summary>
    [ObservableProperty]
    private string? _serviceError;

    [ObservableProperty]
    private string? _lastError;

    [ObservableProperty]
    private List<string> _warnings = new();

    [ObservableProperty]
    private bool _busy;

    [ObservableProperty]
    private SessionUser? _user;

    /// <summary>Мои ключи на сервере vampn (свои с историей и принятые): для действий в «Ключах».</summary>
    [ObservableProperty]
    private MyKeys? _mine;

    public bool LoggedIn => State.SessionToken is { Length: > 0 };

    /// <summary>Вошёл суперадмин: в меню появляется «Админ».</summary>
    public bool IsAdmin => LoggedIn && User?.Role == "admin";

    partial void OnUserChanged(SessionUser? value) => OnPropertyChanged(nameof(IsAdmin));

    /// <summary>
    /// VPN после запуска выключен, пока человек не включит его сам: сначала служба узнаёт о запуске и выключает то, что осталось
    /// от прошлого раза, и только потом читаются состояние и ключи. Включённым VPN встречает лишь после обновления.
    /// </summary>
    public async void Start()
    {
        var ready = new TaskCompletionSource();
        _ = Task.Run(() => AttendAsync(ready));
        await Task.WhenAny(ready.Task, Task.Delay(TimeSpan.FromSeconds(15)));
        _poll.Start();
        await PollAsync();
        if (LoggedIn)
        {
            _ = RefreshAccountAsync(quiet: true);
        }
        if (Status.Running && Status.ConfigRev != ConfigBuilder.Revision
            && Status.ServiceVersion == typeof(AppController).Assembly.GetName().Version?.ToString(3))
        {
            // служба подняла VPN после обновления на конфиге прежней сборки: собираем заново, чтобы исправления в правилах дошли
            // без «выключить и включить». Служба другой версии поколений может не знать - её не трогаем.
            await ConnectAsync();
        }
    }

    /// <summary>Пока программа запущена, у службы открыто её соединение (см. WindowGuard). Служба перезапустилась - подключаемся снова.</summary>
    private async Task AttendAsync(TaskCompletionSource ready)
    {
        var fresh = true;
        while (!_leaving.IsCancellationRequested)
        {
            try
            {
                await _ipc.AttendAsync(fresh, () =>
                {
                    fresh = false;
                    ready.TrySetResult();
                }, _leaving.Token);
            }
            catch (Exception e) when (e is IpcException or IOException or JsonException or OperationCanceledException)
            {
                ready.TrySetResult(); // службы пока нет: окно об этом скажет
            }
            await Task.Delay(1000);
        }
    }

    /// <summary>Человек вышел из программы (или из системы).</summary>
    public void Leave() => _leaving.Cancel();

    public void Save() => StateStore.Save(State);

    // ---------- аккаунт ----------

    public async Task RequestCodeAsync(string email) => await Api.RequestCodeAsync(email.Trim());

    public async Task VerifyAsync(string email, string code)
    {
        var result = await Api.VerifyAsync(email.Trim(), code.Trim());
        State.Email = result.User.Email;
        State.SessionToken = result.Token;
        Save();
        User = result.User;
        OnPropertyChanged(nameof(LoggedIn));
        await RefreshAccountAsync(quiet: false);
    }

    /// <summary>Действие с ключом на сервере vampn (выпустить, удалить, закрепить, передать, принять...) и перечитать ключи.</summary>
    public async Task<T?> ServerKeyActionAsync<T>(Func<VampnApi, Task<T>> action, bool refresh = true)
    {
        try
        {
            Busy = true;
            LastError = null;
            var result = await action(Api);
            if (refresh)
            {
                await RefreshAccountAsync(quiet: false);
            }
            return result;
        }
        catch (Exception e) when (e is ApiException or HttpRequestException or TaskCanceledException)
        {
            LastError = e is ApiException ? e.Message : "Нет связи с сервером vampn: " + e.Message;
            return default;
        }
        finally
        {
            Busy = false;
        }
    }

    /// <summary>
    /// Вход или выход, который уже сделал экран: новый вход запоминается и ключи читаются с сервера, выход убирает ключи аккаунта.
    /// </summary>
    public void AdoptSession(string? token)
    {
        if (token == State.SessionToken)
        {
            return;
        }
        if (token is null)
        {
            DropSession();
            return;
        }
        State.SessionToken = token;
        Save();
        OnPropertyChanged(nameof(LoggedIn));
        _ = RefreshAccountAsync(quiet: false);
    }

    public async Task LogoutAsync()
    {
        await Api.LogoutAsync();
        DropSession();
    }

    private void DropSession()
    {
        State.SessionToken = null;
        State.Keys.RemoveAll(k => k.Source == KeySource.Account);
        Save();
        User = null;
        Mine = null;
        LoadKeys();
        OnPropertyChanged(nameof(LoggedIn));
        ScheduleApply();
    }

    /// <summary>
    /// Ключи аккаунта с сервера vampn: свои рабочие (кроме отданных друзьям) и все принятые от других (их сколько угодно).
    /// Называются своей подписью (если есть), закреплённые - первыми.
    /// </summary>
    public async Task RefreshAccountAsync(bool quiet)
    {
        if (!LoggedIn)
        {
            return;
        }
        try
        {
            Busy = true;
            User = await Api.MeAsync();
            State.Email = User.Email;
            var mine = await Api.MyKeysAsync();
            Mine = mine;
            var lent = new HashSet<string>(User.Lent ?? new List<string>());
            bool Here(string? place, string id) => AccountKeys.Wanted(place, UiBridge.Prefix + id == State.Routing.MainKeyId && State.Keys.Any(k => k.Id == State.Routing.MainKeyId));
            var fresh = new List<VpnKey>();
            var problems = new List<string>();
            foreach (var k in mine.Keys.Where(k => k.InPool && k.Active && !lent.Contains(k.Name) && Here(k.Place, k.Name)).OrderByDescending(k => k.Pinned == true))
            {
                try
                {
                    var key = AccountKeys.FromToken(await Api.KeyLinkAsync(k.Name), k.Profile, k.Name);
                    if (k.Label is { Length: > 0 } label)
                    {
                        key.Name = label;
                    }
                    fresh.Add(key);
                }
                catch (Exception e) when (e is ApiException or KeyParseException)
                {
                    problems.Add($"{k.Title}: {e.Message}");
                }
            }
            var received = (mine.Incoming ?? User.Received.ToList()).Where(s => s.Status == "accepted" && s.Active && Here(s.Place, "share-" + s.Id)).OrderByDescending(s => s.Pinned == true);
            foreach (var shared in received)
            {
                try
                {
                    var key = AccountKeys.FromToken(await Api.ShareConfAsync(shared.Id), shared.Profile ?? shared.Name, "share-" + shared.Id);
                    key.Name = (shared.Label is { Length: > 0 } label ? label : key.Name) + " (передан вам)";
                    fresh.Add(key);
                }
                catch (Exception e) when (e is ApiException or KeyParseException)
                {
                    problems.Add($"переданный ключ {shared.Label ?? shared.Profile ?? shared.Name}: {e.Message}");
                }
            }
            var old = State.Keys.Where(k => k.Source == KeySource.Account).ToDictionary(k => k.Id);
            State.Keys.RemoveAll(k => k.Source == KeySource.Account);
            var stored = fresh.Select(k =>
            {
                if (old.TryGetValue(k.Id, out var prev))
                {
                    k.Enabled = prev.Enabled;
                }
                return AppState.Store(k);
            }).ToList();
            State.Keys.InsertRange(0, stored);
            if (fresh.Count > 0 && State.Keys.All(k => k.Id != State.Routing.MainKeyId))
            {
                State.Routing.MainKeyId = fresh[0].Id;
            }
            Save();
            LoadKeys();
            LastError = problems.Count > 0 ? string.Join("\n", problems) : null;
            ScheduleApply();
        }
        catch (ApiException e) when (e.Unauthorized)
        {
            State.SessionToken = null;
            Save();
            OnPropertyChanged(nameof(LoggedIn));
            LastError = "Вход в аккаунт vampn устарел - войдите заново. Сохранённые ключи продолжают работать.";
        }
        catch (ApiException e)
        {
            // Сервер vampn недоступен - работаем с сохранёнными ключами.
            if (!quiet)
            {
                LastError = e.Message;
            }
        }
        finally
        {
            Busy = false;
        }
    }

    // ---------- ключи ----------

    public void LoadKeys()
    {
        var keys = new List<VpnKey>();
        var broken = 0;
        foreach (var k in State.Keys)
        {
            if (AppState.Load(k) is { } key)
            {
                keys.Add(key);
            }
            else
            {
                broken++;
            }
        }
        Keys = keys;
        if (broken > 0)
        {
            LastError = $"Не удалось прочитать ключей: {broken} (настройки перенесены с другой учётной записи?). Добавьте их заново.";
        }
        KeysChanged?.Invoke();
    }

    public VpnKey AddImported(ParsedKey parsed, string? subscriptionUrl = null)
    {
        var key = new VpnKey { Id = VpnKey.NewImportedId(), Name = parsed.Name, Source = KeySource.Imported, Servers = parsed.Servers };
        State.Keys.Add(AppState.Store(key, subscriptionUrl));
        State.Routing.MainKeyId ??= key.Id;
        Save();
        LoadKeys();
        ScheduleApply();
        return key;
    }

    public void RemoveKey(string id)
    {
        State.Keys.RemoveAll(k => k.Id == id);
        foreach (var r in State.Routing.Rules.Where(r => r.KeyId == id))
        {
            r.KeyId = null;
        }
        if (State.Routing.MainKeyId == id)
        {
            State.Routing.MainKeyId = State.Keys.FirstOrDefault()?.Id;
        }
        Save();
        LoadKeys();
        ScheduleApply();
    }

    public void RenameKey(string id, string name)
    {
        if (State.Keys.FirstOrDefault(k => k.Id == id) is { } k && name.Trim().Length > 0)
        {
            k.Name = name.Trim();
            Save();
            LoadKeys();
        }
    }

    public void SetKeyEnabled(string id, bool enabled)
    {
        if (State.Keys.FirstOrDefault(k => k.Id == id) is { } k && k.Enabled != enabled)
        {
            k.Enabled = enabled;
            Save();
            LoadKeys();
            ScheduleApply();
        }
    }

    /// <summary>Обновить серверы подписки.</summary>
    public async Task RefreshSubscriptionAsync(string id)
    {
        if (State.Keys.FirstOrDefault(k => k.Id == id) is not { SubscriptionUrl: { } url } stored)
        {
            return;
        }
        var content = await Api.DownloadTextAsync(url);
        var parsed = KeyParser.ParseSubscription(content, stored.Name);
        if (parsed.Keys.Count == 0)
        {
            throw new KeyParseException(parsed.Errors.FirstOrDefault() ?? "В подписке нет серверов.");
        }
        var key = new VpnKey { Id = id, Name = stored.Name, Source = KeySource.Imported, Enabled = stored.Enabled, Servers = parsed.Keys[0].Servers };
        var index = State.Keys.IndexOf(stored);
        State.Keys[index] = AppState.Store(key, url);
        Save();
        LoadKeys();
        ScheduleApply();
    }

    // ---------- маршруты ----------

    /// <summary>Ячейка у ключа на этом компьютере: номер или null - «авто». Включённый VPN применяет выбор сам.</summary>
    public void SetKeyCell(string keyId, int? cell)
    {
        State.Routing.KeyCells ??= new();
        if (cell is null)
        {
            State.Routing.KeyCells.Remove(keyId);
        }
        else
        {
            State.Routing.KeyCells[keyId] = cell.Value;
        }
        RoutesChanged();
    }

    /// <summary>Маршруты изменил новый экран: прежнее окно перечитывает свой список.</summary>
    public event Action? RoutesEdited;

    /// <summary>
    /// Сохранить маршруты и сразу переподключить включённый VPN, чтобы они начали действовать. Ответ: applied - VPN работает уже
    /// по-новому, off - VPN выключен, failed - сохранено, но VPN не переподключился (причина в LastError).
    /// </summary>
    public async Task<string> SaveRoutesAsync(Action<Vampn.Core.Routing.RoutingProfile> change)
    {
        change(State.Routing);
        Save();
        RoutesEdited?.Invoke();
        _apply.Stop();
        if (!Status.Running && !_applying)
        {
            return "off";
        }
        for (var i = 0; _applying && i < 300; i++)
        {
            await Task.Delay(100);
        }
        return await ConnectAsync() ? "applied" : "failed";
    }

    /// <summary>Маршруты изменились: сохранить и, если VPN включён, применить.</summary>
    public void RoutesChanged()
    {
        Save();
        ScheduleApply();
    }

    public void ScheduleApply()
    {
        _apply.Stop();
        _apply.Start();
    }

    // ---------- служба ----------

    public BuildResult BuildConfig() => ConfigBuilder.Build(Keys, State.Routing, new BuildOptions
    {
        ApiHost = Api.Host,
        DirectDns = State.DirectDns,
        Windows = OperatingSystem.IsWindows(),
    });

    private static string Applied(BuildResult build) => build.Config.ToJsonString();

    /// <summary>Включить VPN этим ключом: он становится основным. Уже включён им же и ничего не изменилось - не переподключаем.</summary>
    public async Task<bool> ConnectWithAsync(string id)
    {
        if (State.Keys.FirstOrDefault(k => k.Id == id) is not { } key)
        {
            return false;
        }
        if (!key.Enabled || State.Routing.MainKeyId != id)
        {
            key.Enabled = true;
            State.Routing.MainKeyId = id;
            Save();
            LoadKeys();
        }
        _apply.Stop();
        return (Status.Running && Applied(BuildConfig()) == _applied) || await ConnectAsync();
    }

    public async Task<bool> ConnectAsync()
    {
        if (_applying)
        {
            ScheduleApply();
            return false;
        }
        _applying = true;
        Busy = true;
        try
        {
            var build = BuildConfig();
            Warnings = build.Warnings;
            var request = new JsonObject
            {
                ["op"] = IpcOps.Start,
                ["config"] = build.Config,
                ["groups"] = JsonSerializer.SerializeToNode(build.Groups, IpcJson.Options),
                ["rev"] = ConfigBuilder.Revision,
            };
            await _ipc.SendAsync(request, TimeSpan.FromSeconds(60));
            _applied = Applied(build);
            LastError = null;
            ServiceError = null;
            await PollAsync();
            return true;
        }
        catch (IpcException e)
        {
            LastError = e.Message;
            await PollAsync();
            return false;
        }
        catch (Exception e) when (e is OperationCanceledException or IOException)
        {
            LastError = "Служба vampn не ответила: " + e.Message;
            return false;
        }
        finally
        {
            Busy = false;
            _applying = false;
        }
    }

    /// <summary>Поставить новую версию. Копию из архива служба не обновляет - открывается страница выпуска.</summary>
    public Task UpdateNowAsync()
    {
        if (Status.Update is { State: "manual", Url: { Length: > 0 } url })
        {
            Relauncher.OpenUrl(url);
            return Task.CompletedTask;
        }
        return UpdateCommandAsync(IpcOps.UpdateInstall);
    }

    /// <summary>«Проверить обновление» в настройках: спрашивает службу и ждёт её ответа (UiBridge.CheckAnswer).</summary>
    public async Task<string> CheckUpdateAsync()
    {
        var asked = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var clock = System.Diagnostics.Stopwatch.StartNew();
        try
        {
            await UpdateCommandAsync(IpcOps.UpdateCheck);
        }
        catch (Exception e) when (e is IpcException or OperationCanceledException or IOException)
        {
            return "fail";
        }
        var started = false;
        while (clock.Elapsed < TimeSpan.FromSeconds(30))
        {
            started |= Status.Update?.State == "checking";
            if (UiBridge.CheckAnswer(Status.Update, asked, started, clock.Elapsed > TimeSpan.FromSeconds(2)) is { } answer)
            {
                return answer;
            }
            await Task.Delay(250);
            await PollAsync();
        }
        return "fail";
    }

    public async Task DisconnectAsync()
    {
        Busy = true;
        try
        {
            await _ipc.SendAsync(new JsonObject { ["op"] = IpcOps.Stop });
            _applied = null;
            LastError = null;
        }
        catch (Exception e) when (e is IpcException or OperationCanceledException or IOException)
        {
            LastError = e.Message;
        }
        finally
        {
            Busy = false;
            await PollAsync();
        }
    }

    public async Task SelectServerAsync(string group, string member)
    {
        try
        {
            await _ipc.SendAsync(new JsonObject { ["op"] = IpcOps.Select, ["group"] = group, ["member"] = member });
            await PollAsync();
        }
        catch (IpcException e)
        {
            LastError = e.Message;
        }
    }

    public async Task<List<LogLine>> LogsAsync(long after)
    {
        try
        {
            var r = await _ipc.SendAsync(new JsonObject { ["op"] = IpcOps.Logs, ["after"] = after }, TimeSpan.FromSeconds(5));
            return r["lines"].Deserialize<List<LogLine>>(IpcJson.Options) ?? new List<LogLine>();
        }
        catch (Exception e) when (e is IpcException or OperationCanceledException or IOException)
        {
            return new List<LogLine>();
        }
    }

    public async Task<(string? Service, string? Core)> VersionAsync()
    {
        try
        {
            var r = await _ipc.SendAsync(new JsonObject { ["op"] = IpcOps.Version }, TimeSpan.FromSeconds(10));
            return (r["build"]?.ToString() ?? r["service"]?.ToString(), r["core"]?.ToString());
        }
        catch (Exception e) when (e is IpcException or OperationCanceledException or IOException)
        {
            return (null, null);
        }
    }

    private async Task PollAsync()
    {
        try
        {
            Status = await _ipc.StatusAsync();
            ServiceError = null;
        }
        catch (Exception e) when (e is IpcException or OperationCanceledException or IOException or JsonException)
        {
            Status = new CoreStatus { State = "stopped" };
            ServiceError = IpcClient.ServiceMissingMessage;
        }
        StatusChanged?.Invoke();
        CheckUpdateExit();
    }

    // ---------- обновление приложения (ставит служба, окно показывает и командует) ----------

    /// <summary>Служба вот-вот начнёт ставить обновление: окно закрывается, помощник откроет его после установки.</summary>
    public event Action? UpdateExitRequested;

    private string? _exitFor;
    /// <summary>Обновление начал человек: после установки открываем окно, а не прячемся в трей.</summary>
    private bool _askedUpdate;

    /// <summary>«Обновлено» показали: про эту версию больше не говорим.</summary>
    public void UpdateSeen()
    {
        State.SeenVersion = Status.Update?.Current;
        Save();
    }

    private void CheckUpdateExit()
    {
        var u = Status.Update;
        if (u?.Latest is not { } latest || _exitFor == latest || !AppVersion.TryParse(latest, out var want))
        {
            return;
        }
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        if (u.State == "installing" || (u.State == "ready" && u.InstallAt is { } at && at - now <= 4))
        {
            _exitFor = latest;
            Relauncher.Spawn(want, _askedUpdate);
            UpdateExitRequested?.Invoke();
        }
    }

    /// <summary>update_check, update_install или update_auto (с auto).</summary>
    public async Task UpdateCommandAsync(string op, bool? auto = null)
    {
        if (op == IpcOps.UpdateInstall)
        {
            _askedUpdate = true;
        }
        var request = new JsonObject { ["op"] = op };
        if (auto is { } a)
        {
            request["auto"] = a;
        }
        await _ipc.SendAsync(request, TimeSpan.FromSeconds(10));
        await PollAsync();
    }

    // ---------- настройки ----------

    public void SetApiUrl(string url)
    {
        var u = url.Trim().TrimEnd('/');
        if (u.Length == 0)
        {
            u = VampnApi.DefaultUrl;
        }
        if (!u.StartsWith("http://", StringComparison.OrdinalIgnoreCase) && !u.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            u = "https://" + u;
        }
        if (u == State.ApiUrl)
        {
            return;
        }
        State.ApiUrl = u;
        Save();
        Api = NewApi();
        ScheduleApply();
    }

    private VampnApi NewApi() => new(State.ApiUrl, () => State.SessionToken);
}
