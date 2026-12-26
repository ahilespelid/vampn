using System.Collections.ObjectModel;
using Avalonia.Media.Imaging;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Controller;
using Vampn.App.Platform;
using Vampn.App.Views;
using Vampn.Core.Routing;

namespace Vampn.App.ViewModels;

/// <summary>Куда идёт запись с галочкой «через VPN»: основной ключ, конкретный ключ или «заблокировать».</summary>
public sealed record TargetOption(string Kind, string? KeyId, string Name)
{
    public const string Main = "main";
    public const string Key = "key";
    public const string Block = "block";

    public override string ToString() => Name;
}

/// <summary>Ключ в выборе «основной ключ».</summary>
public sealed record KeyOption(string Id, string Name)
{
    public override string ToString() => Name;
}

/// <summary>Запись маршрута в списке: галочка «через VPN», имя, ключ (или блок), удалить.</summary>
public sealed partial class RuleRow : ObservableObject
{
    private readonly RoutesViewModel _owner;
    private bool _loading;

    public RuleRow(RoutesViewModel owner, RouteRule rule)
    {
        _owner = owner;
        Rule = rule;
        _loading = true;
        ViaVpn = rule.ViaVpn;
        SelectedTarget = owner.TargetFor(rule);
        _loading = false;
        Title = rule.Kind == RuleKind.App ? rule.Title ?? RuleValues.AppTitle(rule.Value) : rule.Value;
        Subtitle = rule.Kind == RuleKind.App ? rule.Value : null;
        Initial = Title.Length > 0 ? Title[..1].ToUpperInvariant() : "?";
        if (rule.Kind == RuleKind.App)
        {
            _ = LoadIconAsync();
        }
    }

    public RouteRule Rule { get; }

    public string Title { get; }

    public string? Subtitle { get; }

    public string Initial { get; }

    public ObservableCollection<TargetOption> Targets => _owner.Targets;

    [ObservableProperty]
    private Bitmap? _icon;

    [ObservableProperty]
    private bool _viaVpn;

    [ObservableProperty]
    private TargetOption? _selectedTarget;

    partial void OnViaVpnChanged(bool value)
    {
        if (_loading)
        {
            return;
        }
        Rule.ViaVpn = value;
        if (!value)
        {
            Rule.Block = false;
        }
        _owner.Changed();
    }

    partial void OnSelectedTargetChanged(TargetOption? value)
    {
        if (_loading || value is null)
        {
            return;
        }
        Rule.Block = value.Kind == TargetOption.Block;
        Rule.KeyId = value.Kind == TargetOption.Key ? value.KeyId : null;
        _owner.Changed();
    }

    /// <summary>После перестройки списка ключей выбор строки берётся заново из её записи.</summary>
    public void RefreshTarget()
    {
        _loading = true;
        SelectedTarget = _owner.TargetFor(Rule);
        _loading = false;
    }

    public void SetViaVpnSilently(bool value)
    {
        _loading = true;
        ViaVpn = value;
        _loading = false;
    }

    [RelayCommand]
    private void Remove() => _owner.Remove(this);

    private async Task LoadIconAsync()
    {
        var path = Rule.Value;
        Icon = await Task.Run(() => AppCatalog.Icon(path));
    }
}

public sealed partial class RoutesViewModel : ObservableObject
{
    private readonly AppController _c;
    private bool _loading;

    public RoutesViewModel(AppController c)
    {
        _c = c;
        c.KeysChanged += RebuildKeys;
        c.RoutesEdited += Reload;
        RebuildKeys();
        Reload();
    }

    public ObservableCollection<TargetOption> Targets { get; } = new();

    public ObservableCollection<KeyOption> MainKeys { get; } = new();

    public ObservableCollection<RuleRow> Apps { get; } = new();

    public ObservableCollection<RuleRow> Sites { get; } = new();

    public ObservableCollection<RuleRow> Addresses { get; } = new();

    [ObservableProperty]
    private KeyOption? _mainKey;

    /// <summary>Всё остальное: 0 - через VPN (основной ключ), 1 - напрямую.</summary>
    [ObservableProperty]
    private int _otherIndex;

    [ObservableProperty]
    private bool _killSwitch;

    [ObservableProperty]
    private bool _lanDirect;

    public bool OsIsMac => OperatingSystem.IsMacOS();

    partial void OnMainKeyChanged(KeyOption? value)
    {
        if (_loading || value is null)
        {
            return;
        }
        _c.State.Routing.MainKeyId = value.Id;
        _c.RoutesChanged();
        _c.LoadKeys();
    }

    partial void OnOtherIndexChanged(int value)
    {
        if (_loading)
        {
            return;
        }
        _c.State.Routing.OtherViaVpn = value == 0;
        _c.RoutesChanged();
    }

    partial void OnKillSwitchChanged(bool value)
    {
        if (_loading)
        {
            return;
        }
        _c.State.Routing.KillSwitch = value;
        _c.RoutesChanged();
    }

    partial void OnLanDirectChanged(bool value)
    {
        if (_loading)
        {
            return;
        }
        _c.State.Routing.LanDirect = value;
        _c.RoutesChanged();
    }

    public TargetOption TargetFor(RouteRule r) =>
        r.Block ? Targets.First(t => t.Kind == TargetOption.Block)
        : r.KeyId is { } id && Targets.FirstOrDefault(t => t.KeyId == id) is { } t2 ? t2
        : Targets.First(t => t.Kind == TargetOption.Main);

    public void Changed() => _c.RoutesChanged();

    public void Remove(RuleRow row)
    {
        _c.State.Routing.Rules.Remove(row.Rule);
        CollectionFor(row.Rule.Kind).Remove(row);
        _c.RoutesChanged();
    }

    // ---------- добавление ----------

    [RelayCommand]
    private async Task AddApps()
    {
        var picked = await Dialogs.PickAppsAsync();
        foreach (var app in picked)
        {
            if (_c.State.Routing.Rules.Any(r => r.Kind == RuleKind.App && string.Equals(r.Value, app.Path, StringComparison.OrdinalIgnoreCase)))
            {
                continue;
            }
            Add(new RouteRule { Kind = RuleKind.App, Value = app.Path, Title = app.Name });
        }
    }

    [RelayCommand]
    private async Task AddSites()
    {
        var text = await Dialogs.AskTextAsync("Сайты", "Домены по одному в строке или через запятую: youtube.com, instagram.com. Поддомены входят сами.", "", multiline: true);
        AddValues(text, RuleKind.Site, RuleValues.NormalizeDomain, "это не домен");
    }

    [RelayCommand]
    private async Task AddAddresses()
    {
        var text = await Dialogs.AskTextAsync("Адреса", "IP или подсети по одному в строке: 1.2.3.4, 10.0.0.0/8, 2001:db8::/32.", "", multiline: true);
        AddValues(text, RuleKind.Address, RuleValues.NormalizeCidr, "это не IP и не подсеть");
    }

    private void AddValues(string? text, RuleKind kind, Func<string, string?> normalize, string problem)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return;
        }
        var bad = new List<string>();
        foreach (var raw in text.Split(['\n', ',', ';', ' ', '\t'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var value = normalize(raw);
            if (value is null)
            {
                bad.Add(raw);
                continue;
            }
            if (_c.State.Routing.Rules.Any(r => r.Kind == kind && string.Equals(r.Value, value, StringComparison.OrdinalIgnoreCase)))
            {
                continue;
            }
            Add(new RouteRule { Kind = kind, Value = value });
        }
        if (bad.Count > 0)
        {
            _c.LastError = $"Не добавлено ({problem}): {string.Join(", ", bad)}";
        }
    }

    private void Add(RouteRule rule)
    {
        _c.State.Routing.Rules.Add(rule);
        CollectionFor(rule.Kind).Add(new RuleRow(this, rule));
        _c.RoutesChanged();
    }

    // ---------- все одним нажатием ----------

    [RelayCommand]
    private void AllOn(string kind) => SetAll(kind, true);

    [RelayCommand]
    private void AllOff(string kind) => SetAll(kind, false);

    private void SetAll(string kind, bool via)
    {
        var k = Enum.Parse<RuleKind>(kind, ignoreCase: true);
        _c.State.Routing.SetAllViaVpn(k, via);
        if (!via)
        {
            foreach (var r in _c.State.Routing.Of(k))
            {
                r.Block = false;
            }
        }
        foreach (var row in CollectionFor(k))
        {
            row.SetViaVpnSilently(via);
            row.RefreshTarget();
        }
        _c.RoutesChanged();
    }

    // ---------- загрузка ----------

    private ObservableCollection<RuleRow> CollectionFor(RuleKind kind) => kind switch
    {
        RuleKind.App => Apps,
        RuleKind.Site => Sites,
        _ => Addresses,
    };

    private void RebuildKeys()
    {
        _loading = true;
        var main = _c.Keys.FirstOrDefault(k => k.Id == _c.State.Routing.MainKeyId) ?? _c.Keys.FirstOrDefault(k => k.Enabled);
        Targets.Clear();
        Targets.Add(new TargetOption(TargetOption.Main, null, main is null ? "основной ключ" : $"основной ключ ({main.Name})"));
        foreach (var k in _c.Keys.Where(k => k.Enabled))
        {
            Targets.Add(new TargetOption(TargetOption.Key, k.Id, k.Name));
        }
        Targets.Add(new TargetOption(TargetOption.Block, null, "заблокировать"));
        MainKeys.Clear();
        foreach (var k in _c.Keys.Where(k => k.Enabled))
        {
            MainKeys.Add(new KeyOption(k.Id, k.Name));
        }
        MainKey = main is null ? null : MainKeys.FirstOrDefault(o => o.Id == main.Id);
        foreach (var row in Apps.Concat(Sites).Concat(Addresses))
        {
            row.RefreshTarget();
        }
        _loading = false;
    }

    private void Reload()
    {
        _loading = true;
        var p = _c.State.Routing;
        OtherIndex = p.OtherViaVpn ? 0 : 1;
        KillSwitch = p.KillSwitch;
        LanDirect = p.LanDirect;
        Apps.Clear();
        Sites.Clear();
        Addresses.Clear();
        foreach (var r in p.Rules)
        {
            CollectionFor(r.Kind).Add(new RuleRow(this, r));
        }
        _loading = false;
    }
}
