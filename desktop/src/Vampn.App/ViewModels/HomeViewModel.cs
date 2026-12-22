using System.Collections.ObjectModel;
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
    public bool Ok { get; init; }
    public bool Bad { get; init; }

    /// <summary>Что идёт этим ключом: «всё остальное» у основного, программы, сайты и адреса из маршрутов.</summary>
    public string Uses { get; init; } = "";

    public bool HasUses => Uses.Length > 0;
}

/// <summary>Цифра в нижней строке главной карточки: подпись капсом и значение.</summary>
public sealed class HeroStat
{
    public required string Label { get; init; }
    public required string Value { get; init; }
    /// <summary>Первая колонка - без черты слева.</summary>
    public bool First { get; init; }
}

public sealed partial class HomeViewModel : ObservableObject
{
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

    public ObservableCollection<HeroStat> Stats { get; } = new();

    /// <summary>Туннель работает: кнопка зелёная.</summary>
    [ObservableProperty]
    private bool _isOn;

    /// <summary>Туннель поднимается или закрывается: на кнопке вращение.</summary>
    [ObservableProperty]
    private bool _spinning;

    [ObservableProperty]
    private string _powerTip = "";

    [ObservableProperty]
    private string _powerLabel = "";

    [ObservableProperty]
    private bool _powerOk;

    [ObservableProperty]
    private bool _powerAlert;

    [ObservableProperty]
    private string _serviceLabel = "";

    [ObservableProperty]
    private bool _serviceOk;

    [ObservableProperty]
    private bool _serviceDown;

    [ObservableProperty]
    private string _heroCaption = "";

    [ObservableProperty]
    private string _heroValue = "";

    [ObservableProperty]
    private string _heroDetail = "";

    [ObservableProperty]
    private string? _error;

    [ObservableProperty]
    private string? _warnings;

    [ObservableProperty]
    private bool _noKeys;

    [ObservableProperty]
    private bool _hasGroups;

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
        var service = _c.ServiceError is null;
        Busy = _c.Busy;
        NoKeys = _c.Keys.Count == 0;
        IsOn = s.Running && !_c.Busy;
        Spinning = _c.Busy || s.State == "starting";
        PowerTip = IsOn || s.State == "starting" ? "Выключить VPN" : "Включить VPN";
        PowerLabel = !service ? "VPN недоступен"
            : _c.Busy ? "Минутку…"
            : s.Running ? "VPN включён"
            : s.State == "starting" ? "Подключаюсь…"
            : s.State == "error" ? "Ошибка ядра"
            : "VPN выключен";
        PowerOk = service && s.Running && !_c.Busy;
        PowerAlert = service && (s.State is "starting" or "error" || _c.Busy);
        ServiceLabel = service ? "Служба работает" : "Служба не отвечает";
        ServiceOk = service;
        ServiceDown = !service;

        var main = _c.Keys.FirstOrDefault(k => k.Id == _c.State.Routing.MainKeyId && k.Enabled) ?? _c.Keys.FirstOrDefault(k => k.Enabled);
        var mainGroup = s.Running ? s.Groups.FirstOrDefault(g => g.KeyId == main?.Id) ?? s.Groups.FirstOrDefault() : null;
        HeroCaption = s.Running ? "Подключено ключом" : "Основной ключ";
        HeroValue = mainGroup?.KeyName is { Length: > 0 } running ? running : main?.Name ?? "—";
        HeroDetail = mainGroup is not null ? $"{WithHost(mainGroup)} · {Row(mainGroup).Health}"
            : main is null ? "ключей нет: добавьте ключ или войдите в аккаунт"
            : $"{main.Protocol} · серверов: {main.Servers.Count}";

        Stats.Clear();
        if (s.Running)
        {
            Stats.Add(new HeroStat { Label = "ПЕРЕДАНО", Value = Format.Bytes(s.Up), First = true });
            Stats.Add(new HeroStat { Label = "ПРИНЯТО", Value = Format.Bytes(s.Down) });
            Stats.Add(new HeroStat { Label = "СОЕДИНЕНИЙ", Value = s.Connections.ToString() });
            Stats.Add(new HeroStat
            {
                Label = "ВКЛЮЧЁН С",
                Value = s.Since is { } since ? DateTimeOffset.FromUnixTimeMilliseconds(since).ToLocalTime().ToString("HH:mm") : "—",
            });
        }
        else
        {
            Stats.Add(new HeroStat { Label = "КЛЮЧЕЙ", Value = _c.Keys.Count(k => k.Enabled).ToString(), First = true });
            Stats.Add(new HeroStat { Label = "ЗАПИСЕЙ В МАРШРУТАХ", Value = _c.State.Routing.Rules.Count.ToString() });
            Stats.Add(new HeroStat { Label = "KILL SWITCH", Value = _c.State.Routing.KillSwitch ? "включён" : "выключен" });
        }

        Error = _c.ServiceError ?? s.Error ?? _c.LastError;
        Warnings = _c.Warnings.Count > 0 ? string.Join("\n", _c.Warnings) : null;
        Groups.Clear();
        if (s.Running)
        {
            foreach (var g in s.Groups)
            {
                Groups.Add(Row(g, WithHost(g), Uses(g.KeyId, main?.Id)));
            }
        }
        HasGroups = Groups.Count > 0;
    }

    /// <summary>Подпись сервера и его адрес (IP или домен), если подпись его ещё не называет: видно, куда на самом деле идёт ключ.</summary>
    private string WithHost(GroupStatus g)
    {
        if (g.Current == "direct")
        {
            return g.CurrentLabel;
        }
        var host = _c.Keys.FirstOrDefault(k => k.Id == g.KeyId)?.Servers.FirstOrDefault(x => x.Label == g.CurrentLabel)?.Host;
        return host is { Length: > 0 } && !g.CurrentLabel.Contains(host, StringComparison.OrdinalIgnoreCase) ? $"{g.CurrentLabel} · {host}" : g.CurrentLabel;
    }

    /// <summary>Что идёт ключом: у основного - всё без своей записи, у остальных - их записи маршрутов (программы, сайты, адреса).</summary>
    private string Uses(string keyId, string? mainId)
    {
        var r = _c.State.Routing;
        var names = r.Rules
            .Where(x => x.ViaVpn && !x.Block && (x.KeyId ?? mainId) == keyId)
            .Select(x => x.Title is { Length: > 0 } t ? t : x.Value)
            .Distinct()
            .ToList();
        var parts = new List<string>();
        if (keyId == mainId && r.OtherViaVpn)
        {
            parts.Add("всё без своей записи в маршрутах");
        }
        if (names.Count > 0)
        {
            parts.Add(string.Join(", ", names.Take(5)) + (names.Count > 5 ? $" и ещё {names.Count - 5}" : ""));
        }
        return parts.Count > 0 ? "идёт этим ключом: " + string.Join("; ", parts) : "";
    }

    private static GroupRow Row(GroupStatus g, string? server = null, string uses = "")
    {
        var (health, ok, bad) = g.Alive switch
        {
            true when g.Current == "direct" => ("напрямую: серверы ключа не отвечают", false, true),
            true => (g.DelayMs is { } d ? $"отвечает, {d} мс" : "отвечает", true, false),
            false => ("не отвечает", false, true),
            null => ("проверяю…", false, false),
        };
        return new GroupRow { KeyName = g.KeyName, Server = server ?? g.CurrentLabel, Health = health, Ok = ok, Bad = bad, Uses = uses };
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
