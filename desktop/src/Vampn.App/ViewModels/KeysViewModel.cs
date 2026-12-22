using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Controller;
using Vampn.App.Views;
using Vampn.Core.Api;
using Vampn.Core.Keys;

namespace Vampn.App.ViewModels;

/// <summary>Ячейка в выборе у ключа: null - «авто» (основная первой, при сбое - запасные).</summary>
public sealed record CellOption(int? Cell, string Name)
{
    public override string ToString() => Name;
}

/// <summary>Ключ в списке: имя, протокол, серверы, галочка «использовать», ячейка.</summary>
public sealed partial class KeyRow : ObservableObject
{
    private readonly AppController _c;
    private bool _loading;

    public KeyRow(AppController c, VpnKey key, bool isMain, bool isSubscription)
    {
        _c = c;
        _loading = true;
        Id = key.Id;
        Name = key.Name;
        Protocol = key.Protocol;
        Enabled = key.Enabled;
        IsMain = isMain;
        IsImported = key.Source == KeySource.Imported;
        IsSubscription = isSubscription;
        Servers = key.Servers.Count == 1
            ? key.Servers[0].Label + (key.Servers[0].Host is { } h && !key.Servers[0].Label.Contains(h) ? $" ({h})" : "")
            : $"серверов: {key.Servers.Count} - " + string.Join(", ", key.Servers.Take(4).Select(s => s.Label + (s.Host is { } sh && !s.Label.Contains(sh) ? $" ({sh})" : ""))) + (key.Servers.Count > 4 ? ", …" : "");
        // ячейка у ключа vampn: «авто» или одна из его ячеек (выбранной сейчас нет в списке - она тоже видна, с пометкой)
        var cells = key.Servers.Where(s => s.Cell is > 0).Select(s => s).ToList();
        CellOptions.Add(new CellOption(null, "ячейка: авто"));
        foreach (var srv in cells)
        {
            CellOptions.Add(new CellOption(srv.Cell, AccountKeys.CellLabel(srv.Cell!.Value, srv.CellName) + (srv.Primary ? " · основная" : "")
                + (srv.Host is { Length: > 0 } ch ? $" · {ch}" : "")));
        }
        CanPickCell = key.Source == KeySource.Account && cells.Count > 1;
        var chosen = c.State.Routing.KeyCells is { } kc && kc.TryGetValue(key.Id, out var n) ? n : (int?)null;
        if (chosen is not null && CellOptions.All(o => o.Cell != chosen))
        {
            CellOptions.Add(new CellOption(chosen, $"ячейка {chosen} · сейчас нет (идёт авто)"));
        }
        _selectedCell = CellOptions.First(o => o.Cell == chosen);
        _loading = false;
    }

    public ObservableCollection<CellOption> CellOptions { get; } = new();

    /// <summary>У ключа vampn больше одной ячейки - можно выбрать одну.</summary>
    public bool CanPickCell { get; }

    [ObservableProperty]
    private CellOption _selectedCell;

    partial void OnSelectedCellChanged(CellOption value)
    {
        if (!_loading && value is not null)
        {
            _c.SetKeyCell(Id, value.Cell);
        }
    }

    public string Id { get; }

    public string Protocol { get; }

    public string Servers { get; }

    public bool IsMain { get; }

    public bool IsImported { get; }

    public bool IsSubscription { get; }

    [ObservableProperty]
    private string _name;

    [ObservableProperty]
    private bool _enabled;

    partial void OnEnabledChanged(bool value)
    {
        if (!_loading)
        {
            _c.SetKeyEnabled(Id, value);
        }
    }

    [RelayCommand]
    private void MakeMain()
    {
        _c.State.Routing.MainKeyId = Id;
        _c.RoutesChanged();
        _c.LoadKeys();
    }

    [RelayCommand]
    private async Task Rename()
    {
        var name = await Dialogs.AskTextAsync("Имя ключа", "Как называть этот ключ в приложении", Name, multiline: false);
        if (name is { Length: > 0 })
        {
            _c.RenameKey(Id, name);
        }
    }

    [RelayCommand]
    private async Task Remove()
    {
        if (await Dialogs.ConfirmAsync("Удалить ключ?", $"Ключ «{Name}» будет удалён из приложения. Записи маршрутов с ним перейдут на основной ключ."))
        {
            _c.RemoveKey(Id);
        }
    }

    [RelayCommand]
    private async Task RefreshSubscription()
    {
        try
        {
            await _c.RefreshSubscriptionAsync(Id);
        }
        catch (Exception e)
        {
            _c.LastError = "Подписка не обновилась: " + e.Message;
        }
    }
}

public sealed partial class KeysViewModel : ObservableObject
{
    private readonly AppController _c;

    public KeysViewModel(AppController c)
    {
        _c = c;
        c.KeysChanged += Reload;
        c.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName is nameof(AppController.User) or nameof(AppController.LoggedIn) or nameof(AppController.LastError) or nameof(AppController.Busy))
            {
                RefreshAccount();
            }
            if (e.PropertyName is nameof(AppController.Mine) or nameof(AppController.LoggedIn))
            {
                ReloadServer();
            }
        };
        Reload();
        ReloadServer();
        InitOwnCells();
    }

    public ObservableCollection<KeyRow> AccountKeys { get; } = new();

    public ObservableCollection<KeyRow> ImportedKeys { get; } = new();

    /// <summary>Мои ключи на сервере vampn (выпустить до трёх, передать, забрать, удалить, подписать, закрепить).</summary>
    public ObservableCollection<ServerKeyRow> ServerKeys { get; } = new();

    /// <summary>Ключи, которые мне передали (их сколько угодно).</summary>
    public ObservableCollection<IncomingRow> Incoming { get; } = new();

    [ObservableProperty]
    private string _serverTitle = "";

    [ObservableProperty]
    private bool _hasServerKeys;

    [ObservableProperty]
    private bool _hasIncoming;

    [ObservableProperty]
    private bool _canIssue;

    [ObservableProperty]
    private bool _mustReplace;

    [ObservableProperty]
    private bool _loggedIn;

    [ObservableProperty]
    private string _accountText = "";

    [ObservableProperty]
    private string? _error;

    [ObservableProperty]
    private bool _busy;

    [ObservableProperty]
    private bool _hasAccountKeys;

    [ObservableProperty]
    private bool _hasImportedKeys;

    [RelayCommand]
    private async Task Login()
    {
        await Dialogs.LoginAsync(_c);
    }

    [RelayCommand]
    private async Task Logout()
    {
        if (await Dialogs.ConfirmAsync("Выйти из аккаунта?", "Ключи аккаунта vampn уйдут из приложения. Добавленные вручную останутся."))
        {
            await _c.LogoutAsync();
        }
    }

    [RelayCommand]
    private async Task Sync() => await _c.RefreshAccountAsync(quiet: false);

    [RelayCommand]
    private async Task AddKey() => await Dialogs.AddKeyAsync(_c);

    /// <summary>Выпустить ключ: пока своих меньше трёх (у суперадмина без ограничения).</summary>
    [RelayCommand]
    private async Task NewKey()
    {
        var r = await _c.ServerKeyActionAsync(api => api.NewKeyAsync());
        if (r is not null)
        {
            _c.LastError = $"Готов новый ключ «{r["name"]?.GetValue<string>()}»: он придёт и на почту.";
        }
    }

    /// <summary>Своих уже три: новый ключ встанет вместо выбранного (тот уйдёт в историю).</summary>
    [RelayCommand]
    private async Task ReplaceKey()
    {
        var pool = _c.Mine?.Keys.Where(k => k.InPool && k.OwnCell is null).ToList() ?? [];   // ключ своей ячейки заменяется в ячейке
        if (pool.Count == 0)
        {
            return;
        }
        var answer = await Form.AskAsync("Какой ключ заменить?", "Он перестанет работать и останется в истории, вместо него будет выпущен новый.",
            [new ChoiceField("name", "Ключ", pool.Select(k => new KeyValuePair<string, string>(k.Name, k.Title)).ToList(), pool[0].Name)]);
        if (answer?.GetValueOrDefault("name") is { Length: > 0 } name)
        {
            await _c.ServerKeyActionAsync(api => api.NewKeyAsync(name));
        }
    }

    /// <summary>Ключ друга: файл .vampn, ссылка или код (QR-код с картинки - через «Добавить ключ» ниже не нужен: код в файле).</summary>
    [RelayCommand]
    private async Task FriendKey()
    {
        var answer = await Form.AskAsync("Ключ друга", "Друг передал ключ файлом .vampn, ссылкой или кодом. Ключей от друзей можно держать сколько угодно.",
            [
                new ChoiceField("how", "Что есть", [new("file", "файл .vampn"), new("code", "ссылка или код")], "file"),
                new TextField("code", "Ссылка или код (для «ссылка или код»)", Watermark: "https://…/share/… или vampn://share/…"),
            ]);
        if (answer is null)
        {
            return;
        }
        string? text = answer.GetValueOrDefault("code", "");
        if (answer.GetValueOrDefault("how") == "file")
        {
            var path = await Dialogs.OpenFileAsync("Файл ключа vampn", ["*.vampn", "*.json", "*.txt"]);
            text = path is null ? null : new FileInfo(path).Length > 64 * 1024 ? "" : await File.ReadAllTextAsync(path);
        }
        if (text is null)
        {
            return;
        }
        if (ShareCode.From(text) is not { } code)
        {
            _c.LastError = "Это не код и не файл ключа vampn.";
            return;
        }
        var key = await _c.ServerKeyActionAsync(api => api.RedeemAsync(code));
        if (key is not null)
        {
            _c.LastError = $"Ключ «{key.Label ?? key.Profile ?? key.Name}» теперь у вас: он уже среди ключей в маршрутах.";
        }
    }

    private void ReloadServer()
    {
        var mine = _c.LoggedIn ? _c.Mine : null;
        ServerKeys.Clear();
        Incoming.Clear();
        if (mine is not null)
        {
            foreach (var k in mine.Keys.Where(k => k.InPool).OrderByDescending(k => k.Pinned == true))
            {
                ServerKeys.Add(new ServerKeyRow(_c, k));
            }
            foreach (var s in (mine.Incoming ?? []).OrderByDescending(s => s.Pinned == true))
            {
                Incoming.Add(new IncomingRow(_c, s));
            }
        }
        HasServerKeys = ServerKeys.Count > 0;
        HasIncoming = Incoming.Count > 0;
        var full = mine?.Limit is { } lim && mine.Count >= lim;
        CanIssue = mine is not null && !full;
        MustReplace = mine is not null && full;
        ServerTitle = mine is null ? "" : $"МОИ КЛЮЧИ · {mine.Count}" + (mine.Limit is { } l ? $" ИЗ {l}" : "");
    }

    private void Reload()
    {
        var main = _c.State.Routing.MainKeyId;
        AccountKeys.Clear();
        ImportedKeys.Clear();
        foreach (var k in _c.Keys)
        {
            var stored = _c.State.Keys.FirstOrDefault(s => s.Id == k.Id);
            var row = new KeyRow(_c, k, k.Id == main, stored?.SubscriptionUrl is not null);
            (k.Source == KeySource.Account ? AccountKeys : ImportedKeys).Add(row);
        }
        HasAccountKeys = AccountKeys.Count > 0;
        HasImportedKeys = ImportedKeys.Count > 0;
        RefreshAccount();
    }

    private void RefreshAccount()
    {
        LoggedIn = _c.LoggedIn;
        Busy = _c.Busy;
        Error = _c.LastError;
        AccountText = LoggedIn
            ? $"Почта: {_c.User?.Email ?? _c.State.Email}. У ключа vampn основная и запасные ячейки: если основная не отвечает, служба сама переходит на запасную."
            : "Войдите по почте, на которую приходят ключи vampn: ключи аккаунта появятся здесь сами, у каждого - основная и запасные ячейки.";
    }
}
