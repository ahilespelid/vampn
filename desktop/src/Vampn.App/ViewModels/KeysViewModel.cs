using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Controller;
using Vampn.App.Views;
using Vampn.Core.Keys;

namespace Vampn.App.ViewModels;

/// <summary>Ключ в списке: имя, протокол, серверы, галочка «использовать».</summary>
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
            : $"серверов: {key.Servers.Count} - " + string.Join(", ", key.Servers.Take(4).Select(s => s.Label)) + (key.Servers.Count > 4 ? ", …" : "");
        _loading = false;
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
        };
        Reload();
    }

    public ObservableCollection<KeyRow> AccountKeys { get; } = new();

    public ObservableCollection<KeyRow> ImportedKeys { get; } = new();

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
