using System.Collections.ObjectModel;
using Avalonia.Media.Imaging;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Controller;
using Vampn.App.Platform;
using Vampn.App.Views;
using Vampn.Core.Api;
using Vampn.Core.Keys;

namespace Vampn.App.ViewModels;

/// <summary>Вход в аккаунт vampn: почта -> код из письма (4 цифры).</summary>
public sealed partial class LoginViewModel(AppController c) : ObservableObject
{
    [ObservableProperty]
    private string _email = c.State.Email ?? "";

    [ObservableProperty]
    private string _code = "";

    [ObservableProperty]
    private bool _codeSent;

    [ObservableProperty]
    private bool _busy;

    [ObservableProperty]
    private string? _error;

    public event Action? Done;

    [RelayCommand]
    private async Task RequestCode()
    {
        if (!Email.Contains('@'))
        {
            Error = "Введите почту, на которую приходят ключи vampn.";
            return;
        }
        await Run(async () =>
        {
            await c.RequestCodeAsync(Email);
            CodeSent = true;
        });
    }

    [RelayCommand]
    private async Task Verify()
    {
        if (Code.Trim().Length == 0)
        {
            Error = "Введите код из письма.";
            return;
        }
        await Run(async () =>
        {
            await c.VerifyAsync(Email, Code);
            Done?.Invoke();
        });
    }

    private async Task Run(Func<Task> action)
    {
        Busy = true;
        Error = null;
        try
        {
            await action();
        }
        catch (ApiException e)
        {
            Error = e.Message;
        }
        finally
        {
            Busy = false;
        }
    }
}

/// <summary>Добавить ключ: вставить текст, открыть файл (.conf, .json, .txt), QR с картинки или ссылку подписки.</summary>
public sealed partial class AddKeyViewModel(AppController c) : ObservableObject
{
    [ObservableProperty]
    private string _text = "";

    [ObservableProperty]
    private string _name = "";

    [ObservableProperty]
    private bool _busy;

    [ObservableProperty]
    private string? _error;

    public event Action? Done;

    [RelayCommand]
    private async Task Paste()
    {
        Text = await Dialogs.PasteAsync() ?? Text;
    }

    [RelayCommand]
    private async Task FromFile()
    {
        var path = await Dialogs.OpenFileAsync("Файл ключа", ["*.conf", "*.json", "*.txt", "*.vpn", "*"]);
        if (path is null)
        {
            return;
        }
        try
        {
            Text = await File.ReadAllTextAsync(path);
            if (Name.Length == 0)
            {
                Name = Path.GetFileNameWithoutExtension(path);
            }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            Error = "Файл не прочитался: " + e.Message;
        }
    }

    [RelayCommand]
    private async Task FromQr()
    {
        var path = await Dialogs.OpenFileAsync("Картинка с QR-кодом ключа", ["*.png", "*.jpg", "*.jpeg", "*.webp", "*.bmp"]);
        if (path is null)
        {
            return;
        }
        Busy = true;
        try
        {
            var text = await Task.Run(() => QrImage.Decode(path));
            if (text is null)
            {
                Error = "На картинке не нашёлся QR-код.";
            }
            else
            {
                Text = text;
                Error = null;
            }
        }
        catch (Exception e)
        {
            Error = "Картинка не открылась: " + e.Message;
        }
        finally
        {
            Busy = false;
        }
    }

    [RelayCommand]
    private async Task Add()
    {
        Error = null;
        var name = Name.Trim().Length > 0 ? Name.Trim() : null;
        Busy = true;
        try
        {
            if (KeyParser.IsSubscriptionUrl(Text))
            {
                var url = Text.Trim();
                var content = await c.Api.DownloadTextAsync(url);
                var sub = KeyParser.ParseSubscription(content, name ?? new Uri(url).Host);
                if (sub.Keys.Count == 0)
                {
                    Error = sub.Errors.FirstOrDefault() ?? "В подписке нет серверов.";
                    return;
                }
                c.AddImported(sub.Keys[0], url);
                if (sub.Errors.Count > 0)
                {
                    c.LastError = $"Часть серверов подписки не подошла ({sub.Errors.Count}): {sub.Errors[0]}";
                }
                else if (sub.Warnings.Count > 0)
                {
                    c.LastError = sub.Warnings[0];
                }
                Done?.Invoke();
                return;
            }
            var r = KeyParser.Parse(Text, name);
            if (r.Keys.Count == 0)
            {
                Error = string.Join("\n", r.Errors.Take(3));
                return;
            }
            foreach (var key in r.Keys)
            {
                c.AddImported(key);
            }
            if (r.Errors.Count > 0)
            {
                c.LastError = $"Добавлено ключей: {r.Keys.Count}. Не разобралось: {string.Join("; ", r.Errors.Take(3))}";
            }
            else if (r.Warnings.Count > 0)
            {
                c.LastError = r.Warnings[0];
            }
            Done?.Invoke();
        }
        catch (Exception e) when (e is ApiException or KeyParseException or UriFormatException)
        {
            Error = e.Message;
        }
        finally
        {
            Busy = false;
        }
    }
}

/// <summary>Программа в окне выбора.</summary>
public sealed partial class AppRow(AppEntry entry) : ObservableObject
{
    public AppEntry Entry { get; } = entry;

    public string Name => Entry.Name;

    public string Path => Entry.Path;

    public string Initial => Entry.Name.Length > 0 ? Entry.Name[..1].ToUpperInvariant() : "?";

    public bool Running => Entry.Running;

    [ObservableProperty]
    private bool _selected;

    [ObservableProperty]
    private Bitmap? _icon;

    public async Task LoadIconAsync() => Icon = await Task.Run(() => AppCatalog.Icon(Entry.Path));
}

/// <summary>Выбор программ: установленные и запущенные (с поиском) или любой файл через «Обзор».</summary>
public sealed partial class AppPickerViewModel : ObservableObject
{
    private List<AppRow> _all = new();

    public ObservableCollection<AppRow> Items { get; } = new();

    [ObservableProperty]
    private string _search = "";

    [ObservableProperty]
    private bool _loading = true;

    public event Action<List<AppEntry>>? Done;

    public async Task LoadAsync()
    {
        var apps = await AppCatalog.ListAsync();
        _all = apps.Select(a => new AppRow(a)).ToList();
        Loading = false;
        Filter();
        foreach (var row in _all.Take(400))
        {
            _ = row.LoadIconAsync();
        }
    }

    partial void OnSearchChanged(string value) => Filter();

    private void Filter()
    {
        Items.Clear();
        var q = Search.Trim();
        foreach (var row in _all.Where(r => q.Length == 0 || r.Name.Contains(q, StringComparison.CurrentCultureIgnoreCase)
                                             || r.Path.Contains(q, StringComparison.OrdinalIgnoreCase)))
        {
            Items.Add(row);
        }
    }

    [RelayCommand]
    private async Task Browse()
    {
        var patterns = OperatingSystem.IsWindows() ? new[] { "*.exe" } : new[] { "*.app", "*" };
        var path = await Dialogs.OpenFileAsync("Программа", patterns);
        if (path is null)
        {
            return;
        }
        if (OperatingSystem.IsMacOS() && path.Contains(".app/"))
        {
            path = path[..(path.IndexOf(".app/", StringComparison.Ordinal) + 4)];
        }
        Done?.Invoke([new AppEntry(Vampn.Core.Routing.RuleValues.AppTitle(path), path, false)]);
    }

    [RelayCommand]
    private void Add() => Done?.Invoke(_all.Where(r => r.Selected).Select(r => r.Entry).ToList());
}
