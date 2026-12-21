using System.Collections.ObjectModel;
using System.Net;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Views;
using Vampn.Core.Api;

namespace Vampn.App.ViewModels.Admin;

/// <summary>Ячейка (VPN-сервер) в списке с действиями над ней.</summary>
public sealed partial class CellRow : ObservableObject
{
    private readonly AdminCellsViewModel _owner;

    public CellRow(AdminCellsViewModel owner, AdminCell c)
    {
        _owner = owner;
        Cell = c;
    }

    public AdminCell Cell { get; }

    public string Title => $"Ячейка {Cell.Cell} · {Cell.Name}";

    public string Address => Cell.Ip ?? "без адреса";

    public string UsersText => $"людей {Cell.Users} из {Cell.Limit}";

    public string HandshakeText => Cell.Handshake is { Length: > 0 } h ? "рукопожатие " + AdminFormat.Ago(h) + " назад" : "рукопожатия нет";

    public string Details => UsersText + " · " + HandshakeText;

    public string State => Cell.State;

    public bool IsAlive => Cell.State == "активна";

    public bool Bots => Cell.Bots;

    public bool CanSwap => Cell.Cell >= 1;

    public bool CanResume => Cell.Cell >= 2;

    /// <summary>Переименовать и убрать насовсем можно любую ячейку, и первую тоже: она обычная.</summary>
    public bool CanRename => Cell.Cell >= 1;

    [RelayCommand] private Task Status() => _owner.StatusAsync(this);
    [RelayCommand] private Task Test() => _owner.TestAsync(this);
    [RelayCommand] private Task Rename() => _owner.RenameAsync(this);
    [RelayCommand] private Task Rotate() => _owner.RotateAsync(this);
    [RelayCommand] private Task Reboot() => _owner.RebootAsync(this, hard: false);
    [RelayCommand] private Task RebootHard() => _owner.RebootAsync(this, hard: true);
    [RelayCommand] private Task ResendAll() => _owner.CellResendAllAsync(this);
    [RelayCommand] private Task PushUsers() => _owner.SimpleAsync(this, "список людей на сервер", (n, ct) => _owner.Api.AdminCellPushUsersAsync(n, ct));
    [RelayCommand] private Task Mirror() => _owner.SimpleAsync(this, "зеркало", (n, ct) => _owner.Api.AdminCellMirrorAsync(n, ct));
    [RelayCommand] private Task Sync() => _owner.SimpleAsync(this, "синхронизация", (n, ct) => _owner.Api.AdminCellSyncAsync(n, ct));
    [RelayCommand] private Task MailKey() => _owner.SimpleAsync(this, "ключ почты", (n, ct) => _owner.Api.AdminCellMailKeyAsync(n, ct));
    [RelayCommand] private Task SetBots() => _owner.SetBotsAsync(this);
    [RelayCommand] private Task Rescue() => _owner.RescueAsync(this);
    [RelayCommand] private Task Swap() => _owner.SwapAsync(this);
    [RelayCommand] private Task SwapAbort() => _owner.SwapAbortAsync(this);
    [RelayCommand] private Task Resume() => _owner.SimpleAsync(this, "продолжить развёртывание", (n, ct) => _owner.Api.AdminCellResumeAsync(n, ct));
    [RelayCommand] private Task Delete() => _owner.DeleteAsync(this);
}

public sealed partial class AdminCellsViewModel : ObservableObject
{
    private readonly AdminViewModel _a;

    public AdminCellsViewModel(AdminViewModel a) => _a = a;

    public VampnApi Api => _a.Api;

    public bool Loaded { get; private set; }

    public ObservableCollection<CellRow> Cells { get; } = new();

    [ObservableProperty]
    private string _summary = "";

    [ObservableProperty]
    private string _spawnText = "";

    [ObservableProperty]
    private bool _loading;

    [RelayCommand]
    public async Task LoadAsync()
    {
        Loading = true;
        var (ok, cells) = await _a.RunAsync("список ячеек", ct => Api.AdminCellsAsync(ct));
        Loading = false;
        if (!ok || cells is null)
        {
            return;
        }
        Loaded = true;
        _a.KnownCells = cells;
        Cells.Clear();
        foreach (var c in cells.OrderBy(c => c.Cell))
        {
            Cells.Add(new CellRow(this, c));
        }
        var alive = cells.Count(c => c.State == "активна");
        Summary = $"ячеек: {cells.Count} · живых: {alive} · людей: {cells.Sum(c => c.Users)}"
            + (alive == 0 ? " · VPN сейчас не работает ни у кого" : alive == 1 ? " · живая одна: запасной нет" : "");
        await SpawnStatusAsync();
        await LoadOwnAsync();
    }

    [RelayCommand]
    private async Task SpawnStatusAsync()
    {
        var (ok, s) = await _a.RunAsync("ход аренды", ct => Api.AdminSpawnStatusAsync(ct));
        if (ok && s is not null)
        {
            SpawnText = $"Аренда и замена серверов: {AdminFormat.Spawn(s.State)}" + (s.Detail is { Length: > 0 } d ? " - " + d : "")
                + (s.Log is { Count: > 0 } log ? "\n" + string.Join("\n", log.TakeLast(6)) : "");
        }
    }

    [RelayCommand]
    private async Task SpawnLog()
    {
        var (ok, s) = await _a.RunAsync("ход аренды", ct => Api.AdminSpawnStatusAsync(ct));
        if (ok && s is not null)
        {
            await Dialogs.ShowTextAsync("Ход аренды и замены серверов",
                $"{AdminFormat.Spawn(s.State)}{(s.Detail is { Length: > 0 } d ? " - " + d : "")}\n\n" + string.Join("\n", s.Log ?? new List<string>()));
        }
    }

    public async Task StatusAsync(CellRow row)
    {
        var (ok, r) = await _a.RunCommandAsync($"ячейка {row.Cell.Cell}: состояние", ct => Api.AdminCellStatusAsync(row.Cell.Cell, ct));
        if (ok && r is not null && r.Output.Length > 0)
        {
            await Dialogs.ShowTextAsync($"Ячейка {row.Cell.Cell}: состояние", r.Output);
        }
    }

    public async Task TestAsync(CellRow row)
    {
        var (ok, t) = await _a.RunAsync($"ячейка {row.Cell.Cell}: проверка", ct => Api.AdminCellTestAsync(row.Cell.Cell, ct),
            t => t.Ok ? "работает" : "беда: " + string.Join("; ", t.Checks.Where(c => c.Ok == false).Select(c => $"{c.Label}: {c.Text}")));
        if (ok && t is not null)
        {
            await Dialogs.ShowTextAsync($"Проверка · ячейка {row.Cell.Cell} ({row.Cell.Name})", t.Text());
        }
    }

    public async Task RenameAsync(CellRow row)
    {
        var name = await Dialogs.AskTextAsync($"Переименовать ячейку {row.Cell.Cell}",
            "Подпись ячейки в списках, админках и в выборе ячейки у ключа. Латиница, цифры, _ . -, до 32 знаков. Сервер у хостинга не переименовывается.",
            row.Cell.Name, multiline: false);
        name = name?.Trim();
        if (name is not { Length: > 0 } || name == row.Cell.Name)
        {
            return;
        }
        if (!AdminFormat.ValidCellName(name))
        {
            await Dialogs.ShowTextAsync("Имя не подходит", $"«{name}»: латиница, цифры, _ . -, до 32 знаков, не с дефиса.");
            return;
        }
        await _a.RunCommandAsync($"ячейка {row.Cell.Cell}: имя {name}", ct => Api.AdminCellRenameAsync(row.Cell.Cell, name, ct));
        await LoadAsync();
    }

    public async Task RotateAsync(CellRow row)
    {
        var v = await Form.AskAsync($"Сменить IP ячейки {row.Cell.Cell}?",
            "Сервер получит новый адрес, людям ячейки уйдут ключи с ним. У хостинга есть дневной лимит новых адресов.",
            [new CheckField("force", "сменить, даже если связь с сервером есть")], "Сменить IP");
        if (v is not null)
        {
            await _a.RunCommandAsync($"ячейка {row.Cell.Cell}: смена IP", ct => Api.AdminCellRotateAsync(row.Cell.Cell, v["force"] == "1", ct));
            await LoadAsync();
        }
    }

    public async Task RebootAsync(CellRow row, bool hard)
    {
        var text = hard ? "Жёсткая перезагрузка через хостинг: как выдернуть питание." : "Сервер перезагрузится, VPN у людей ячейки пропадёт на пару минут.";
        if (await Dialogs.ConfirmAsync($"Перезагрузить ячейку {row.Cell.Cell}?", text))
        {
            await _a.RunCommandAsync($"ячейка {row.Cell.Cell}: перезагрузка" + (hard ? " жёсткая" : ""), ct => Api.AdminCellRebootAsync(row.Cell.Cell, hard, ct));
        }
    }

    public async Task CellResendAllAsync(CellRow row)
    {
        if (await Dialogs.ConfirmAsync($"Разослать ключи ячейки {row.Cell.Cell}?", "Каждому человеку этой ячейки уйдёт письмо с его ключом. Это до 10 минут."))
        {
            await _a.RunCommandAsync($"ячейка {row.Cell.Cell}: ключи всем", ct => Api.AdminCellResendAllAsync(row.Cell.Cell, ct));
        }
    }

    public Task SimpleAsync(CellRow row, string what, Func<int, CancellationToken, Task<CommandResult>> action) =>
        _a.RunCommandAsync($"ячейка {row.Cell.Cell}: {what}", ct => action(row.Cell.Cell, ct));

    public async Task SetBotsAsync(CellRow row)
    {
        if (await Dialogs.ConfirmAsync("Пустить ботов через эту ячейку?",
                $"Боты Telegram на homeserv начнут ходить в Telegram через ячейку {row.Cell.Cell}. Если связи не будет, vampn вернёт прежний выход."))
        {
            await _a.RunCommandAsync($"боты через ячейку {row.Cell.Cell}", ct => Api.AdminSetBotsAsync(row.Cell.Cell, ct));
            await LoadAsync();
        }
    }

    public async Task RescueAsync(CellRow row)
    {
        var v = await Form.AskAsync($"Спасти отвалившихся в ячейку {row.Cell.Cell}",
            "Сначала покажу, кого перенесли бы (ничего не меняется). Отвалившийся - нет рукопожатия дольше заданного, ни разу не подключался или его ячейка лежит.",
            [new TextField("hours", "Без связи дольше, часов (пусто - по умолчанию)", Watermark: "1")], "Показать",
            v => v["hours"].Trim() is { Length: > 0 } h && (!int.TryParse(h, out var n) || n < 1 || n > 720) ? "Часы: от 1 до 720." : null);
        if (v is null)
        {
            return;
        }
        int? hours = int.TryParse(v["hours"].Trim(), out var hh) ? hh : null;
        var (ok, dry) = await _a.RunCommandAsync($"спасение в ячейку {row.Cell.Cell}: проверка", ct => Api.AdminRescueAsync(row.Cell.Cell, hours, dry: true, ct));
        if (!ok || dry is null)
        {
            return;
        }
        if (await Dialogs.ConfirmAsync("Перенести по-настоящему?", (dry.Output.Length > 0 ? dry.Output + "\n\n" : "")
                + "Этим людям уйдут новые ключи из ячейки " + row.Cell.Cell + ", старые перестанут работать."))
        {
            await _a.RunCommandAsync($"спасение в ячейку {row.Cell.Cell}", ct => Api.AdminRescueAsync(row.Cell.Cell, hours, dry: false, ct));
            await LoadAsync();
        }
    }

    public async Task SwapAsync(CellRow row)
    {
        if (await Dialogs.ConfirmAsync($"Заменить сервер ячейки {row.Cell.Cell}?",
                "Будет арендован новый сервер (платно), людям ячейки уйдут новые ключи, старый сервер удалят после успеха. Идёт в фоне, ход - «Ход аренды»."))
        {
            await _a.RunCommandAsync($"ячейка {row.Cell.Cell}: замена сервера", ct => Api.AdminCellSwapAsync(row.Cell.Cell, ct));
            await SpawnStatusAsync();
        }
    }

    public async Task SwapAbortAsync(CellRow row)
    {
        if (await Dialogs.ConfirmAsync($"Прервать замену ячейки {row.Cell.Cell}?", "Новый сервер удалится, ячейка вернётся к прежнему."))
        {
            await _a.RunCommandAsync($"ячейка {row.Cell.Cell}: прервать замену", ct => Api.AdminCellSwapAbortAsync(row.Cell.Cell, ct));
            await LoadAsync();
        }
    }

    public async Task DeleteAsync(CellRow row)
    {
        var v = await Form.AskAsync($"Убрать ячейку {row.Cell.Cell} насовсем?",
            "Её люди сами переедут в самую свободную живую ячейку: ключ этой ячейки у них уже есть, он станет основным и уйдёт на почту, "
            + "приложение получит новый список само. Боты Telegram, если ходят через неё, - туда же. Архив данных останется на homeserv, "
            + "сервер у хостинга (если он ещё есть) удалится. Если переехать некуда, ячейка не уберётся.",
            [
                new NoteField(row.Cell.Users > 0 ? $"В ячейке сейчас людей: {row.Cell.Users} - они переедут." : "Ячейка пустая.", Warning: row.Cell.Users > 0),
                new TextField("confirm", $"Для подтверждения введите номер ячейки ({row.Cell.Cell})"),
            ], "Убрать", v => v["confirm"].Trim() == row.Cell.Cell.ToString() ? null : "Номер не совпадает.");
        if (v is not null)
        {
            await _a.RunCommandAsync($"ячейка {row.Cell.Cell}: убрать насовсем", ct => Api.AdminCellDeleteAsync(row.Cell.Cell, ct));
            await LoadAsync();
        }
    }

    // ---------- общие действия ----------

    [RelayCommand]
    private async Task CellUsers()
    {
        var (ok, r) = await _a.RunAsync("люди по ячейкам", ct => Api.AdminCellUsersListAsync(ct));
        if (ok && r.Users is not null)
        {
            var text = r.Users.Count == 0 ? r.Text
                : string.Join("\n", r.Users.OrderBy(u => u.Cell).ThenBy(u => u.Name)
                    .Select(u => $"{u.Cell,3}  {u.Name,-22} {u.Email,-30} {u.Last ?? ""}"));
            await Dialogs.ShowTextAsync("Люди по ячейкам", "ЯЧ  ИМЯ                    ПОЧТА                          ПОСЛЕДНЕЕ ПОДКЛЮЧЕНИЕ\n" + text);
        }
    }

    [RelayCommand]
    private async Task MoveUsers()
    {
        await _a.EnsureCellsAsync();
        var v = await Form.AskAsync("Перенести людей", "Им уйдут новые ключи из выбранной ячейки, старые перестанут работать.",
            [
                new TextField("names", "Имена ключей через пробел или запятую", Watermark: "anna boris"),
                new ChoiceField("cell", "В ячейку", _a.CellChoices(withAuto: false)),
            ], "Перенести", v => Names(v["names"]).Count == 0 ? "Нужно хотя бы одно имя."
                : Names(v["names"]).FirstOrDefault(n => !AdminFormat.ValidName(n)) is { } bad ? $"Плохое имя: {bad}"
                : v["cell"].Length == 0 ? "Нет ячеек." : null);
        if (v is null)
        {
            return;
        }
        var names = Names(v["names"]);
        var cell = int.Parse(v["cell"]);
        await _a.RunCommandAsync($"перенос {string.Join(", ", names)} в ячейку {cell}", ct => Api.AdminMoveUsersAsync(names, cell, ct));
        await LoadAsync();
    }

    private static List<string> Names(string text) =>
        text.Split([' ', ',', ';', '\n', '\r', '\t'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Distinct().ToList();

    [RelayCommand]
    private async Task Adopt()
    {
        var v = await Form.AskAsync("Подключить сервер ячейкой",
            "Сервер, на котором уже сделан «bash vampn init», станет ячейкой системы (vampn adopt). Идёт в фоне, ход - «Ход аренды».",
            [
                new TextField("ip", "Адрес сервера", Watermark: "203.0.113.10"),
                new CheckField("rescue", "сразу перенести в неё отвалившихся (им уйдут новые ключи)", false),
                new NoteField("Сервер с выходом в России к общей системе не подключайте: сторож перенесёт туда людей, а людям в России такой выход не нужен.", Warning: true),
            ], "Подключить", v => IPAddress.TryParse(v["ip"].Trim(), out var ip) && ip.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork
                ? null : "Нужен IPv4-адрес.");
        if (v is null)
        {
            return;
        }
        var ip = v["ip"].Trim();
        await _a.RunCommandAsync($"подключить сервер {ip}", ct => Api.AdminAdoptAsync(ip, v["rescue"] == "1", null, ct));
        await SpawnStatusAsync();
    }

    [RelayCommand]
    private async Task Spawn()
    {
        var (ok, accounts) = await _a.RunAsync("кабинеты хостинга", ct => Api.AdminAccountsAsync(ct));
        var choices = new List<KeyValuePair<string, string>> { new("", "кабинет по умолчанию") };
        if (ok && accounts is not null)
        {
            choices.AddRange(accounts.Select(a => new KeyValuePair<string, string>(a.Name,
                $"{a.Name} · {a.Provider ?? "Timeweb"} · {AdminFormat.Money(a.Balance, a.Currency)}{(a.Default ? " · по умолчанию" : "")}")));
        }
        var v = await Form.AskAsync("Арендовать сервер",
            "vampn арендует новый сервер (платно, самый дешёвый тариф, Debian) и развернёт на нём ячейку. Идёт в фоне, ход - «Ход аренды».",
            [new ChoiceField("account", "Кабинет", choices)], "Арендовать");
        if (v is null)
        {
            return;
        }
        var account = v["account"].Length > 0 ? v["account"] : null;
        await _a.RunCommandAsync("аренда сервера" + (account is null ? "" : " в кабинете " + account), ct => Api.AdminSpawnAsync(account, ct));
        await SpawnStatusAsync();
    }

    [RelayCommand]
    private Task Bots() => _a.RunCommandAsync("боты: через какую ячейку", ct => Api.AdminBotsAsync(ct));

    [RelayCommand]
    private async Task Deploy()
    {
        if (await Dialogs.ConfirmAsync("Обновить скрипт на серверах?", "Свежий скрипт vampn с homeserv уйдёт на серверы всех ячеек."))
        {
            await _a.RunCommandAsync("обновить скрипт vampn на серверах", ct => Api.AdminDeployAsync(ct));
        }
    }

    [RelayCommand]
    private async Task Snapshot()
    {
        var (ok, r) = await _a.RunCommandAsync("снимок настроек", ct => Api.AdminSnapshotAsync(ct));
        if (ok && r is not null && r.Output.Length > 0)
        {
            await Dialogs.ShowTextAsync("Снимок настроек VPN-сервера (без ключей)", r.Output);
        }
    }

    [RelayCommand]
    private Task PushUsersAll() => _a.RunCommandAsync("список людей на все серверы", ct => Api.AdminCellPushUsersAsync(0, ct));
}
