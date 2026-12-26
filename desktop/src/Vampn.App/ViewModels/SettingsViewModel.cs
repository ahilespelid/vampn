using System.Text;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Controller;
using Vampn.App.Platform;
using Vampn.App.Service;
using Vampn.App.Views;
using Vampn.Core.Ipc;

namespace Vampn.App.ViewModels;

public sealed partial class SettingsViewModel : ObservableObject
{
    private readonly AppController _c;
    private readonly StringBuilder _log = new();
    private long _logSeq;
    private bool _loading;

    public SettingsViewModel(AppController c)
    {
        _c = c;
        _loading = true;
        ApiUrl = c.State.ApiUrl;
        DirectDns = c.State.DirectDns;
        ConnectOnStart = c.State.ConnectOnStart;
        Intro = c.State.Intro;
        ConnectAtBoot = c.State.ConnectAtBoot;
        RunAtLogin = Autostart.IsEnabled();
        // ночь (как сайт) или светлая; прежнее «как в системе» - тоже ночь
        ThemeIndex = c.State.Theme == "light" ? 1 : 0;
        _loading = false;
        c.StatusChanged += ShowUpdate;
        ShowUpdate();
    }

    public bool IsWindows => OperatingSystem.IsWindows();

    /// <summary>Работают новые экраны: оформление и заставка выбираются там.</summary>
    public bool HasShell => App.HasShell;

    [ObservableProperty]
    private string _apiUrl = "";

    [ObservableProperty]
    private string _directDns = "";

    [ObservableProperty]
    private bool _connectOnStart;

    [ObservableProperty]
    private bool _connectAtBoot;

    [ObservableProperty]
    private bool _runAtLogin;

    /// <summary>0 - как в системе, 1 - светлая, 2 - тёмная.</summary>
    [ObservableProperty]
    private int _themeIndex;

    [ObservableProperty]
    private string _serviceText = "";

    [ObservableProperty]
    private string _logText = "";

    [ObservableProperty]
    private string? _message;

    // ---------- обновления ----------

    private bool _updateLoading;

    [ObservableProperty]
    private bool _autoUpdate = true;

    [ObservableProperty]
    private string _updateText = "";

    [ObservableProperty]
    private string? _updateNotes;

    [ObservableProperty]
    private bool _canInstallUpdate;

    [ObservableProperty]
    private string _installUpdateText = "Обновить";

    [ObservableProperty]
    private bool _hasReleasePage;

    private void ShowUpdate()
    {
        var u = _c.Status.Update;
        _updateLoading = true;
        try
        {
            if (u is not null)
            {
                AutoUpdate = u.Auto;
            }
            UpdateText = UpdateFormat.Describe(u);
            UpdateNotes = u is { Latest: not null, Notes.Length: > 0 } && u.State is "available" or "manual" or "downloading" or "ready" ? u.Notes : null;
            CanInstallUpdate = u is { Latest: not null } && u.State is "available" or "ready" or "error";
            InstallUpdateText = u?.State == "ready" ? "Обновить сейчас" : $"Обновить до {u?.Latest}";
            HasReleasePage = u is { Url.Length: > 0, Latest: not null };
        }
        finally
        {
            _updateLoading = false;
        }
    }

    partial void OnAutoUpdateChanged(bool value)
    {
        if (!_updateLoading)
        {
            _ = UpdateCommandAsync(IpcOps.UpdateAuto, value);
        }
    }

    [RelayCommand]
    private Task CheckUpdates() => UpdateCommandAsync(IpcOps.UpdateCheck);

    [RelayCommand]
    private Task InstallUpdate() => UpdateCommandAsync(IpcOps.UpdateInstall);

    [RelayCommand]
    private void OpenReleasePage()
    {
        if (_c.Status.Update?.Url is { } url)
        {
            Relauncher.OpenUrl(url);
        }
    }

    private async Task UpdateCommandAsync(string op, bool? auto = null)
    {
        try
        {
            await _c.UpdateCommandAsync(op, auto);
        }
        catch (Exception e) when (e is IpcException or OperationCanceledException or IOException)
        {
            Message = e.Message;
        }
    }

    /// <summary>Заставка при запуске: крылан, стих, надпись vampn.</summary>
    [ObservableProperty]
    private bool _intro;

    partial void OnIntroChanged(bool value)
    {
        if (!_loading)
        {
            _c.State.Intro = value;
            _c.Save();
        }
    }

    [RelayCommand]
    private void ReplayIntro() => App.ReplayIntro();

    partial void OnConnectOnStartChanged(bool value)
    {
        if (!_loading)
        {
            _c.State.ConnectOnStart = value;
            _c.Save();
        }
    }

    partial void OnConnectAtBootChanged(bool value)
    {
        if (!_loading)
        {
            _c.State.ConnectAtBoot = value;
            _c.Save();
            _c.ScheduleApply();
        }
    }

    partial void OnRunAtLoginChanged(bool value)
    {
        if (_loading)
        {
            return;
        }
        try
        {
            Autostart.Set(value);
        }
        catch (Exception e)
        {
            Message = "Автозапуск не изменён: " + e.Message;
        }
    }

    partial void OnThemeIndexChanged(int value)
    {
        if (_loading)
        {
            return;
        }
        _c.State.Theme = value == 1 ? "light" : "dark";
        _c.Save();
        App.ApplyTheme(_c.State.Theme);
    }

    [RelayCommand]
    private void SaveServer()
    {
        _c.SetApiUrl(ApiUrl);
        ApiUrl = _c.State.ApiUrl;
        var dns = (DirectDns ?? "").Trim();
        if (dns.Length == 0 || System.Net.IPAddress.TryParse(dns, out _))
        {
            _c.State.DirectDns = dns;
            DirectDns = dns;
            _c.Save();
            _c.ScheduleApply();
            Message = "Сохранено.";
        }
        else
        {
            Message = "DNS для прямых соединений - это IP-адрес, например 9.9.9.9. Пустое поле - DNS той сети, в которой сейчас компьютер.";
        }
    }

    [RelayCommand]
    private void InstallService()
    {
        Message = ServiceInstaller.InstallElevated()
            ? "Служба vampn установлена и запущена."
            : "Служба не установлена: нужны права администратора.";
        _ = RefreshAsync();
    }

    [RelayCommand]
    private async Task CopyLog()
    {
        await Dialogs.CopyAsync(LogText);
        Message = "Журнал скопирован.";
    }

    [RelayCommand]
    public async Task RefreshAsync()
    {
        var (service, core) = await _c.VersionAsync();
        ServiceText = service is null
            ? _c.ServiceError ?? "Служба vampn не отвечает."
            : $"Служба {service}, ядро amnezia-box {core ?? "?"}. Приложение {Vampn.Core.Update.AppVersion.Display(typeof(App).Assembly.GetName().Version)}.";
        foreach (var line in await _c.LogsAsync(_logSeq))
        {
            _logSeq = line.Seq;
            _log.Append(DateTimeOffset.FromUnixTimeMilliseconds(line.Time).ToLocalTime().ToString("HH:mm:ss")).Append(' ').AppendLine(line.Text);
        }
        if (_log.Length > 200_000)
        {
            _log.Remove(0, _log.Length - 150_000);
        }
        LogText = _log.ToString();
    }
}
