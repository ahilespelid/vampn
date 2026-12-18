using System.Text;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Controller;
using Vampn.App.Platform;
using Vampn.App.Service;
using Vampn.App.Views;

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
        ConnectAtBoot = c.State.ConnectAtBoot;
        RunAtLogin = Autostart.IsEnabled();
        ThemeIndex = c.State.Theme switch
        {
            "light" => 1,
            "dark" => 2,
            _ => 0,
        };
        _loading = false;
    }

    public bool IsWindows => OperatingSystem.IsWindows();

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
        _c.State.Theme = value switch
        {
            1 => "light",
            2 => "dark",
            _ => "auto",
        };
        _c.Save();
        App.ApplyTheme(_c.State.Theme);
    }

    [RelayCommand]
    private void SaveServer()
    {
        _c.SetApiUrl(ApiUrl);
        ApiUrl = _c.State.ApiUrl;
        var dns = DirectDns.Trim();
        if (System.Net.IPAddress.TryParse(dns, out _))
        {
            _c.State.DirectDns = dns;
            _c.Save();
            _c.ScheduleApply();
            Message = "Сохранено.";
        }
        else
        {
            Message = "DNS для прямых соединений - это IP-адрес, например 77.88.8.8.";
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
            : $"Служба {service}, ядро amnezia-box {core ?? "?"}. Приложение {typeof(App).Assembly.GetName().Version?.ToString(3)}.";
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
