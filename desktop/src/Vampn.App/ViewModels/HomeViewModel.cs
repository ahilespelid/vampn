using System.Collections.ObjectModel;
using Avalonia.Media;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Controller;
using Vampn.Core.Ipc;

namespace Vampn.App.ViewModels;

/// <summary>Сервер ключа в работе: строка на главной.</summary>
public sealed class GroupRow
{
    public required string KeyName { get; init; }
    public required string Server { get; init; }
    public required string Health { get; init; }
    public required IBrush HealthBrush { get; init; }
}

public sealed partial class HomeViewModel : ObservableObject
{
    private static readonly IBrush Red = new SolidColorBrush(Color.Parse("#d71921"));
    private static readonly IBrush Green = new SolidColorBrush(Color.Parse("#1f9d57"));
    private static readonly IBrush Amber = new SolidColorBrush(Color.Parse("#c98a10"));
    private static readonly IBrush Grey = new SolidColorBrush(Color.Parse("#7a7b80"));

    private readonly AppController _c;
    private readonly MainWindowViewModel _main;

    public HomeViewModel(AppController c, MainWindowViewModel main)
    {
        _c = c;
        _main = main;
        c.StatusChanged += Refresh;
        c.KeysChanged += Refresh;
        c.PropertyChanged += (_, _) => Refresh();
        Refresh();
    }

    public ObservableCollection<GroupRow> Groups { get; } = new();

    [ObservableProperty]
    private string _powerText = "ВКЛ";

    [ObservableProperty]
    private IBrush _powerBrush = Red;

    [ObservableProperty]
    private string _stateText = "";

    [ObservableProperty]
    private string _detailText = "";

    [ObservableProperty]
    private string? _error;

    [ObservableProperty]
    private string? _warnings;

    [ObservableProperty]
    private bool _noKeys;

    [ObservableProperty]
    private bool _busy;

    [RelayCommand]
    private async Task Toggle()
    {
        if (_c.Busy)
        {
            return;
        }
        if (_c.Status.Running || _c.Status.State == "starting")
        {
            await _c.DisconnectAsync();
        }
        else
        {
            await _c.ConnectAsync();
        }
    }

    [RelayCommand]
    private void OpenKeys() => _main.GoCommand.Execute("keys");

    private void Refresh()
    {
        var s = _c.Status;
        Busy = _c.Busy;
        NoKeys = _c.Keys.Count == 0;
        var on = s.Running;
        PowerBrush = on ? Green : s.State == "starting" || _c.Busy ? Amber : Red;
        PowerText = _c.Busy ? "…" : on ? "ВЫКЛ" : "ВКЛ";
        StateText = _c.ServiceError is not null ? "Служба vampn не отвечает"
            : on ? "VPN включён"
            : s.State == "starting" ? "Подключаюсь…"
            : s.State == "error" ? "Ошибка ядра"
            : "VPN выключен";
        var main = _c.Keys.FirstOrDefault(k => k.Id == _c.State.Routing.MainKeyId && k.Enabled) ?? _c.Keys.FirstOrDefault(k => k.Enabled);
        DetailText = on
            ? $"↑ {Format.Bytes(s.Up)}   ↓ {Format.Bytes(s.Down)}   соединений: {s.Connections}" + (s.Since is { } since ? $"   с {DateTimeOffset.FromUnixTimeMilliseconds(since).ToLocalTime():HH:mm}" : "")
            : main is null ? "" : $"основной ключ: {main.Name} · записей в маршрутах: {_c.State.Routing.Rules.Count}";
        Error = _c.ServiceError ?? s.Error ?? _c.LastError;
        Warnings = _c.Warnings.Count > 0 ? string.Join("\n", _c.Warnings) : null;
        Groups.Clear();
        if (on)
        {
            foreach (var g in s.Groups)
            {
                Groups.Add(Row(g));
            }
        }
    }

    private static GroupRow Row(GroupStatus g)
    {
        var (health, brush) = g.Alive switch
        {
            true when g.Current == "direct" => ("напрямую: серверы ключа не отвечают", Amber),
            true => (g.DelayMs is { } d ? $"отвечает, {d} мс" : "отвечает", Green),
            false => ("не отвечает", Red),
            null => ("проверяю…", Grey),
        };
        return new GroupRow { KeyName = g.KeyName, Server = g.CurrentLabel, Health = health, HealthBrush = brush };
    }
}

internal static class Format
{
    public static string Bytes(long value)
    {
        if (value <= 0)
        {
            return "0 Б";
        }
        string[] units = ["Б", "КБ", "МБ", "ГБ", "ТБ"];
        double n = value;
        var i = 0;
        while (n >= 1024 && i < units.Length - 1)
        {
            n /= 1024;
            i++;
        }
        return (i == 0 || n >= 100 ? Math.Round(n).ToString("0") : n.ToString("0.0")) + " " + units[i];
    }
}
