using System.Net;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Views;
using Vampn.Core.Api;

namespace Vampn.App.ViewModels.Admin;

/// <summary>
/// Аварийный сервер = резервная ячейка на любом сервере (vampn emergency). Пароль root или ключ ssh вводит сам суперадмин:
/// приложение отправляет его на свой сервер vampn один раз и нигде не хранит.
/// </summary>
public sealed partial class AdminEmergencyViewModel : ObservableObject
{
    private readonly AdminViewModel _a;

    public AdminEmergencyViewModel(AdminViewModel a) => _a = a;

    public bool Loaded { get; private set; }

    [ObservableProperty]
    private string _statusText = "";

    [ObservableProperty]
    private bool _connected;

    [ObservableProperty]
    private string _host = "";

    [ObservableProperty]
    private string _port = "22";

    [ObservableProperty]
    private string _password = "";

    /// <summary>Приватный ключ ssh из файла (в окне не показывается).</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasKey))]
    private string? _keyText;

    [ObservableProperty]
    private string _keyName = "";

    public bool HasKey => KeyText is { Length: > 0 };

    [RelayCommand]
    public async Task LoadAsync()
    {
        var (ok, s) = await _a.RunAsync("аварийный сервер", ct => _a.Api.AdminEmergencyAsync(ct));
        if (!ok || s is null)
        {
            return;
        }
        Loaded = true;
        Connected = s.Connected;
        var lines = new List<string>
        {
            s.Connected ? $"Подключён: {s.Host}" + (s.SshPort is int p && p != 22 ? $", ssh {p}" : "") : "Не подключён.",
        };
        if (s.Connected)
        {
            lines.Add(s.Active ? "Режим: ВКЛЮЧЁН - в резервной ячейке живут люди упавших ячеек." : "Режим: ждёт - включится, если какая-то ячейка упадёт.");
            if (s.Os is { Length: > 0 })
            {
                lines.Add("Система: " + s.Os + (s.Firewall is { Length: > 0 } fw ? " · файрвол: " + fw : ""));
            }
            if (s.ScriptCurrent is bool cur)
            {
                lines.Add("Скрипт vampn: " + (cur ? "актуальный" : "устарел (кнопка «Обновить скрипт на серверах» во вкладке «Ячейки»)"));
            }
            if (s.Added is > 0)
            {
                lines.Add("Добавлен: " + AdminFormat.Unix(s.Added));
            }
        }
        if (s.Job is { } job && job.State is { Length: > 0 } st && st != "idle")
        {
            lines.Add($"Подключение: {AdminFormat.Job(st)}" + (job.Step is { Length: > 0 } step ? " · шаг: " + step : "") + (job.Message is { Length: > 0 } m ? " · " + m : "")
                + (job.Updated is > 0 ? " · " + AdminFormat.Unix(job.Updated) : ""));
        }
        if (s.LastTest is { } t)
        {
            lines.Add("Последняя проверка: " + (t.Ok ? "ok" : "НЕ ПРОШЛА") + (t.Ts is > 0 ? " · " + AdminFormat.Unix(t.Ts) : "") + (t.Message is { Length: > 0 } tm ? " · " + tm : ""));
        }
        StatusText = string.Join("\n", lines);
    }

    [RelayCommand]
    private async Task LoadKey()
    {
        var path = await Dialogs.OpenFileAsync("Приватный ключ ssh", ["*"]);
        if (path is null)
        {
            return;
        }
        try
        {
            var text = await File.ReadAllTextAsync(path);
            if (!text.Contains("PRIVATE KEY-----"))
            {
                _a.Write("ключ ssh", "Это не похоже на приватный ключ ssh: нужен весь файл от строки BEGIN до END.", error: true);
                return;
            }
            KeyText = text;
            KeyName = Path.GetFileName(path);
            Password = "";
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            _a.Write("ключ ssh", e.Message, error: true);
        }
    }

    [RelayCommand]
    private void ForgetKey()
    {
        KeyText = null;
        KeyName = "";
    }

    [RelayCommand]
    private async Task Add()
    {
        var host = Host.Trim();
        if (!IPAddress.TryParse(host, out var ip) || ip.AddressFamily != System.Net.Sockets.AddressFamily.InterNetwork)
        {
            _a.Write("аварийный сервер", "Нужен IPv4-адрес сервера.", error: true);
            return;
        }
        if (!int.TryParse(Port.Trim(), out var port) || port is < 1 or > 65535)
        {
            _a.Write("аварийный сервер", "Порт ssh: от 1 до 65535.", error: true);
            return;
        }
        var secret = HasKey ? KeyText! : Password;
        if (secret.Trim().Length == 0)
        {
            _a.Write("аварийный сервер", "Нужен пароль root или файл приватного ключа ssh.", error: true);
            return;
        }
        if (!await Dialogs.ConfirmAsync("Подключить аварийный сервер?",
                $"{host} станет резервной ячейкой: на него поставятся AmneziaWG и vampn. Если какая-то ячейка сейчас лежит, её люди переедут туда сразу и получат новые ключи. "
                + "Прежний аварийный сервер, если был, заменится."))
        {
            return;
        }
        var (ok, _) = await _a.RunCommandAsync($"аварийный сервер {host}", ct => _a.Api.AdminEmergencyAddAsync(host, port, secret, ct));
        Password = "";
        ForgetKey();
        if (ok)
        {
            await LoadAsync();
        }
    }

    [RelayCommand]
    private async Task Test()
    {
        await _a.RunCommandAsync("проверка аварийного сервера", ct => _a.Api.AdminEmergencyTestAsync(ct));
        await LoadAsync();
    }

    [RelayCommand]
    private async Task Delete()
    {
        if (await Dialogs.ConfirmAsync("Отключить аварийный сервер?", "Резервная ячейка уйдёт из системы (только пустая). На самом сервере ничего не удаляется."))
        {
            await _a.RunCommandAsync("отключить аварийный сервер", ct => _a.Api.AdminEmergencyDeleteAsync(ct));
            await LoadAsync();
        }
    }
}
