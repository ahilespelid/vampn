using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Views;
using Vampn.Core.Api;

namespace Vampn.App.ViewModels.Admin;

/// <summary>Ячейка человека в админке: владелец, пул, связь, свои ключи; суперадмин выпускает в неё ключ и может убрать.</summary>
public sealed partial class OwnCellAdminRow(AdminCellsViewModel owner, OwnCell cell) : ObservableObject
{
    public OwnCell Cell { get; } = cell;

    public string Title => $"Ячейка {Cell.Cell} · {Cell.Ip} · {Cell.Owner}";

    public string Details
    {
        get
        {
            var parts = new List<string> { Cell.State ?? "?", $"своих ключей {Cell.Keys} из {Cell.KeysMax}" };
            parts.Add(Cell.Pool ? "в общем пуле" : Cell.NoPool is { Length: > 0 } why ? "вне пула: " + why
                : Cell.PoolAt is { } at ? "в пул - " + OwnCellRow.When(at) : "вне пула");
            if (Cell.FailsMin > 0)
            {
                parts.Add($"без связи {Cell.FailsMin} мин");
            }
            if (Cell.DisqualifyAt is { } dq)
            {
                parts.Add("дисквалификация " + OwnCellRow.When(dq));
            }
            if (Cell.Hoster is { Length: > 0 } h)
            {
                parts.Add(h);
            }
            return string.Join(" · ", parts);
        }
    }

    public bool Warning => Cell.FailsMin > 0 || Cell.DisqualifyAt is not null;

    [RelayCommand] private Task NewKey() => owner.OwnKeyAsync(this);

    [RelayCommand] private Task Remove() => owner.OwnRemoveAsync(this);
}

/// <summary>Ключ закреплён за ячейкой: идёт только через неё.</summary>
public sealed partial class PinRow(AdminCellsViewModel owner, KeyPin pin) : ObservableObject
{
    public KeyPin Pin { get; } = pin;

    public string Text => $"{Pin.Name} → ячейка {Pin.Pinned}" + (Pin.Current is { } c && c != Pin.Pinned ? $" (сейчас временно в {c}: ячейка {Pin.Pinned} не отвечает)" : "");

    [RelayCommand] private Task Unpin() => owner.UnpinAsync(this);
}

/// <summary>Ячейки людей и закрепление ключей за ячейками (суперадмин без ограничений: любые ключи, любые ячейки).</summary>
public sealed partial class AdminCellsViewModel
{
    public ObservableCollection<OwnCellAdminRow> OwnCells { get; } = new();

    public ObservableCollection<PinRow> Pins { get; } = new();

    [ObservableProperty]
    private bool _ownSupported;

    [ObservableProperty]
    private string _ownSummary = "";

    [RelayCommand]
    public async Task LoadOwnAsync()
    {
        try
        {
            var r = await Api.AdminOwnCellsAsync();
            OwnCells.Clear();
            foreach (var c in r.Cells.OrderBy(c => c.Cell))
            {
                OwnCells.Add(new OwnCellAdminRow(this, c));
            }
            Pins.Clear();
            foreach (var p in (r.Pins ?? []).OrderBy(p => p.Name))
            {
                Pins.Add(new PinRow(this, p));
            }
            OwnSummary = $"ячеек людей: {r.Cells.Count} · в пуле: {r.Cells.Count(c => c.Pool)} · закреплённых ключей: {Pins.Count}";
            OwnSupported = true;
        }
        catch (ApiException e) when (e.Status == 404)
        {
            OwnSupported = false;   // сервер vampn ещё без своих ячеек
        }
        catch (Exception e) when (e is ApiException or HttpRequestException or TaskCanceledException)
        {
            OwnSummary = "ячейки людей: " + e.Message;
        }
    }

    public async Task OwnKeyAsync(OwnCellAdminRow row)
    {
        var (ok, r) = await _a.RunAsync($"ключ в ячейку {row.Cell.Cell}", ct => Api.OwnCellKeyAsync(row.Cell.Cell, ct),
            j => $"ключ «{j["name"]?.GetValue<string>()}» владельца {row.Cell.Owner} в ячейке {row.Cell.Cell}: {j["note"]?.GetValue<string>()}");
        if (ok)
        {
            await LoadOwnAsync();
        }
    }

    public async Task OwnRemoveAsync(OwnCellAdminRow row)
    {
        if (!await Dialogs.ConfirmAsync($"Убрать ячейку {row.Cell.Cell}?",
                $"Ячейка {row.Cell.Ip} ({row.Cell.Owner}) уйдёт из системы, её свои ключи перестанут работать. Сервер человека не трогается."))
        {
            return;
        }
        var (ok, _) = await _a.RunAsync($"убрать ячейку {row.Cell.Cell}", ct => Api.OwnCellDeleteAsync(row.Cell.Cell, ct),
            j => j["text"]?.GetValue<string>());
        if (ok)
        {
            await LoadOwnAsync();
            await LoadAsync();
        }
    }

    /// <summary>Закрепить любой ключ (свой или любого человека) за ячейкой: идёт только через неё.</summary>
    [RelayCommand]
    private async Task PinKey()
    {
        await _a.EnsureCellsAsync();
        var v = await Form.AskAsync("Через какую ячейку идёт ключ",
            "Ключ будет ходить только через выбранную ячейку, в том числе ячейку человека или ячейку вне пула. Если она лежит - временно через живую ячейку пула, ожила - обратно.",
            [
                new TextField("name", "Имя ключа", Watermark: "anna2"),
                new ChoiceField("cell", "Ячейка", _a.CellChoices(withAuto: false)),
            ], "Закрепить", v => !AdminFormat.ValidName(v["name"].Trim()) ? "Плохое имя ключа." : v["cell"].Length == 0 ? "Нет ячеек." : null);
        if (v is null)
        {
            return;
        }
        var name = v["name"].Trim();
        var cell = int.Parse(v["cell"]);
        await _a.RunCommandAsync($"ключ {name} - через ячейку {cell}", ct => Api.AdminPinKeyAsync(name, cell, ct));
        await LoadOwnAsync();
    }

    public async Task UnpinAsync(PinRow row)
    {
        await _a.RunCommandAsync($"ключ {row.Pin.Name}: снять закрепление", ct => Api.AdminPinKeyAsync(row.Pin.Name, null, ct));
        await LoadOwnAsync();
    }
}
