using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Views;
using Vampn.Core.Api;

namespace Vampn.App.ViewModels.Admin;

/// <summary>Ключ (запись users) в списке людей.</summary>
public sealed partial class AdminUserRow : ObservableObject
{
    private readonly AdminUsersViewModel _owner;

    public AdminUserRow(AdminUsersViewModel owner, AdminUser u)
    {
        _owner = owner;
        User = u;
    }

    public AdminUser User { get; }

    public string Name => User.Name;

    public string Email => User.Email;

    public bool Active => User.Active;

    /// <summary>Удалён или заменён новым: только в истории, не возвращается и второй раз не удаляется.</summary>
    public bool Gone => !User.Active && User.RevokedReason is "deleted" or "replaced";

    public bool CanRestore => !User.Active && !Gone;

    public bool CanDelete => !Gone;

    public bool IsAdmin => User.IsAdmin;

    public string CellText => User.Cell is int n ? $"ячейка {n}" : "без ячейки";

    public string RoleText => AdminFormat.Role(User.Role);

    public string StateText => User.Active ? AdminFormat.Subscription(User.Subscription) : AdminFormat.Revoked(User.RevokedReason) + " " + AdminFormat.When(User.RevokedAt);

    public string Created => "с " + AdminFormat.Day(User.CreatedAt);

    public string Details => string.Join(" · ", new[] { StateText.Trim(), User.CreatedAt is { Length: > 0 } ? Created : "" }.Where(s => s.Length > 0));

    public bool Exempt => User.SubscriptionExempt;

    public string ToggleRoleText => User.IsAdmin ? "сделать пользователем" : "сделать суперадмином";

    public string ToggleExemptText => User.SubscriptionExempt ? "снять «без подписки»" : "без подписки";

    [RelayCommand]
    private Task Move() => _owner.MoveAsync(this);

    [RelayCommand]
    private Task ToggleRole() => _owner.ToggleRoleAsync(this);

    [RelayCommand]
    private Task ToggleExempt() => _owner.ToggleExemptAsync(this);

    [RelayCommand]
    private Task ChangeEmail() => _owner.ChangeEmailAsync(this);

    [RelayCommand]
    private Task History() => _owner.HistoryAsync(this);

    [RelayCommand]
    private Task Key() => _owner.KeyAsync(this);

    [RelayCommand]
    private Task Resend() => _owner.ResendAsync(this);

    [RelayCommand]
    private Task Reissue() => _owner.ReissueAsync(this);

    [RelayCommand]
    private Task Subscription() => _owner.SubscriptionAsync(this);

    [RelayCommand]
    private Task Revoke() => _owner.RevokeAsync(this);

    [RelayCommand]
    private Task Restore() => _owner.RestoreAsync(this);

    [RelayCommand]
    private Task Delete() => _owner.DeleteAsync(this);
}

/// <summary>Человек = почта; у него ключи: до трёх своих и сколько угодно выданных суперадмином.</summary>
public sealed partial class PersonRow : ObservableObject
{
    private readonly AdminUsersViewModel _owner;

    public PersonRow(AdminUsersViewModel owner, string email, List<AdminUserRow> keys)
    {
        _owner = owner;
        Email = email;
        Keys = new ObservableCollection<AdminUserRow>(keys);
        var active = keys.Count(k => k.Active);
        Info = $"ключей: {active}" + (keys.Count > active ? $" (и {keys.Count - active} в истории)" : "")
            + (active > 3 ? " · сверх трёх - выданы суперадмином" : "")
            + (keys.Any(k => k.Active && k.IsAdmin) ? " · суперадмин" : "");
    }

    public string Email { get; }

    public string Info { get; }

    public ObservableCollection<AdminUserRow> Keys { get; }

    [RelayCommand]
    private Task IssueKey() => _owner.IssueKeyAsync(this);
}

public sealed partial class AdminUsersViewModel : ObservableObject
{
    private readonly AdminViewModel _a;
    private List<AdminUser> _all = new();

    public AdminUsersViewModel(AdminViewModel a) => _a = a;

    public bool Loaded { get; private set; }

    public ObservableCollection<PersonRow> People { get; } = new();

    [ObservableProperty]
    private string _search = "";

    [ObservableProperty]
    private bool _showHistory;

    [ObservableProperty]
    private string _summary = "";

    [ObservableProperty]
    private bool _loading;

    partial void OnSearchChanged(string value) => Rebuild();

    partial void OnShowHistoryChanged(bool value) => Rebuild();

    [RelayCommand]
    public async Task LoadAsync()
    {
        Loading = true;
        var (ok, users) = await _a.RunAsync("список людей", ct => _a.Api.AdminUsersAsync(ct));
        Loading = false;
        if (!ok || users is null)
        {
            return;
        }
        Loaded = true;
        _all = users;
        Rebuild();
        _ = _a.EnsureCellsAsync();
    }

    private void Rebuild()
    {
        var q = Search.Trim();
        var rows = _all
            .Where(u => ShowHistory || u.Active)
            .Where(u => q.Length == 0 || u.Name.Contains(q, StringComparison.OrdinalIgnoreCase) || u.Email.Contains(q, StringComparison.OrdinalIgnoreCase))
            .GroupBy(u => u.Email, StringComparer.OrdinalIgnoreCase)
            .Select(g => new PersonRow(this, g.Key, g.OrderByDescending(u => u.Active).ThenBy(u => u.Id).Select(u => new AdminUserRow(this, u)).ToList()))
            .OrderByDescending(p => p.Keys.Any(k => k.IsAdmin && k.Active))
            .ThenBy(p => p.Email, StringComparer.OrdinalIgnoreCase)
            .ToList();
        People.Clear();
        foreach (var p in rows)
        {
            People.Add(p);
        }
        var active = _all.Where(u => u.Active).ToList();
        Summary = $"людей: {active.Select(u => u.Email.ToLowerInvariant()).Distinct().Count()} · ключей: {active.Count}"
            + $" · суперадминов: {active.Where(u => u.IsAdmin).Select(u => u.Email.ToLowerInvariant()).Distinct().Count()}"
            + (q.Length > 0 ? $" · найдено: {rows.Count}" : "");
    }

    private HashSet<string> AllNames() => new(_all.Select(u => u.Name), StringComparer.OrdinalIgnoreCase);

    private static string? CheckNameEmail(Dictionary<string, string> v) =>
        !AdminFormat.ValidName(v["name"].Trim()) ? "Имя ключа: латиница, цифры, точка, дефис, подчёркивание, до 32 знаков."
        : v.TryGetValue("email", out var e) && !AdminFormat.ValidEmail(e.Trim()) ? "Введите почту целиком."
        : null;

    [RelayCommand]
    private async Task AddPerson()
    {
        await _a.EnsureCellsAsync();
        var v = await Form.AskAsync("Новый человек", "Ключ «сервер-имя» придёт на почту и появится в приложении, как только человек войдёт по этой почте.",
            [
                new TextField("name", "Имя ключа", Watermark: "anna"),
                new TextField("email", "Почта", Watermark: "anna@mail.ru"),
                new ChoiceField("role", "Роль", [new("user", "пользователь"), new("admin", "суперадмин")]),
                new ChoiceField("cell", "Ячейка", _a.CellChoices(withAuto: true, withNone: true), "0"),
            ], "Добавить", CheckNameEmail);
        if (v is null)
        {
            return;
        }
        if (AllNames().Contains(v["name"].Trim()))
        {
            _a.Write("новый человек", $"Имя «{v["name"].Trim()}» уже занято.", error: true);
            return;
        }
        int? cell = v["cell"].Length > 0 ? int.Parse(v["cell"]) : null;
        var (ok, _) = await _a.RunAsync($"добавить {v["name"].Trim()}", ct => _a.Api.AdminCreateUserAsync(v["name"].Trim(), v["email"].Trim(), v["role"], cell, ct),
            r => r.Note ?? "добавлен");
        if (ok)
        {
            await LoadAsync();
        }
    }

    /// <summary>Ещё один ключ человеку из выбранной ячейки: сверх трёх положенных, ключ уйдёт на почту и в приложение.</summary>
    public async Task IssueKeyAsync(PersonRow person)
    {
        await _a.EnsureCellsAsync();
        var keys = _all.Where(u => string.Equals(u.Email, person.Email, StringComparison.OrdinalIgnoreCase)).ToList();
        var active = keys.Count(k => k.Active);
        var v = await Form.AskAsync("Выдать ключ", $"Новый ключ для {person.Email}: из выбранной ячейки, сразу на почту и в приложение.",
            [
                new TextField("name", "Имя ключа", AdminFormat.NextKeyName(keys, AllNames())),
                new ChoiceField("cell", "Из какой ячейки", _a.CellChoices(withAuto: true), keys.FirstOrDefault(k => k.Active)?.Cell?.ToString() ?? "0"),
                new NoteField(active >= 3
                    ? $"У человека уже {active} ключа: этот будет сверх трёх положенных, их могут выдавать только суперадмины."
                    : $"Сейчас у человека ключей: {active}."),
            ], "Выдать", v => !AdminFormat.ValidName(v["name"].Trim()) ? "Имя ключа: латиница, цифры, точка, дефис, подчёркивание, до 32 знаков."
                : AllNames().Contains(v["name"].Trim()) ? "Это имя уже занято." : null);
        if (v is null)
        {
            return;
        }
        var cell = int.Parse(v["cell"]);
        var name = v["name"].Trim();
        var (ok, _) = await _a.RunAsync($"ключ {name} для {person.Email}" + (cell > 0 ? $" из ячейки {cell}" : ""),
            ct => _a.Api.AdminCreateUserAsync(name, person.Email, "user", cell, ct), r => r.Note ?? "ключ выдан");
        if (ok)
        {
            await LoadAsync();
        }
    }

    public async Task MoveAsync(AdminUserRow row)
    {
        await _a.EnsureCellsAsync();
        var choices = _a.CellChoices(withAuto: false).Where(c => c.Key != row.User.Cell?.ToString()).ToList();
        if (choices.Count == 0)
        {
            _a.Write("перенос " + row.Name, "Других ячеек нет.", error: true);
            return;
        }
        var v = await Form.AskAsync("Перенести в другую ячейку", $"Ключу «{row.Name}» уйдёт новый ключ из выбранной ячейки, старый перестанет работать.",
            [new ChoiceField("cell", "Ячейка", choices)], "Перенести");
        if (v is null)
        {
            return;
        }
        var cell = int.Parse(v["cell"]);
        var (ok, _) = await _a.RunCommandAsync($"перенос {row.Name} в ячейку {cell}", ct => _a.Api.AdminMoveUsersAsync([row.Name], cell, ct));
        if (ok)
        {
            await LoadAsync();
        }
    }

    public async Task ToggleRoleAsync(AdminUserRow row)
    {
        var role = row.IsAdmin ? "user" : "admin";
        var text = role == "admin"
            ? $"{row.Email} получит все права суперадмина: люди, ячейки, серверы, кабинеты хостинга, оплаты."
            : $"У {row.Email} пропадут права суперадмина (если у этой почты нет других ключей-суперадминов).";
        if (!await Dialogs.ConfirmAsync(row.IsAdmin ? "Снять роль суперадмина?" : "Сделать суперадмином?", text))
        {
            return;
        }
        await Patch(row, $"роль {row.Name}: {AdminFormat.Role(role)}", new UserPatch(Role: role));
    }

    public async Task ToggleExemptAsync(AdminUserRow row) =>
        await Patch(row, row.Exempt ? $"{row.Email}: отметка «без подписки» снята" : $"{row.Email}: без подписки", new UserPatch(SubscriptionExempt: !row.Exempt));

    public async Task ChangeEmailAsync(AdminUserRow row)
    {
        var email = await Dialogs.AskTextAsync("Почта ключа", $"Новая почта для ключа «{row.Name}»: ключ уйдёт на неё.", row.Email, multiline: false);
        if (email is null || email.Trim() == row.Email)
        {
            return;
        }
        if (!AdminFormat.ValidEmail(email.Trim()))
        {
            _a.Write("почта " + row.Name, "Введите почту целиком.", error: true);
            return;
        }
        await Patch(row, $"почта {row.Name}: {email.Trim()}", new UserPatch(Email: email.Trim()));
    }

    /// <summary>Ключ человека: QR для AmneziaVPN на экране, vpn:// - в буфер обмена, .conf - файлом по желанию.</summary>
    public async Task KeyAsync(AdminUserRow row)
    {
        var (ok, key) = await _a.RunAsync("ключ " + row.Name, ct => _a.Api.AdminUserKeyAsync(row.Name, ct),
            k => (k.WithFriend is { Length: > 0 } f ? $"ключ сейчас передан: {f}. " : "") + "ключ (токен) vpn:// скопирован в буфер обмена");
        if (!ok || key is null)
        {
            return;
        }
        await Dialogs.CopyAsync(key.Link);
        await Dialogs.ShowImageAsync($"{key.Profile ?? key.Name}: AmneziaVPN → «+» → «Сканировать QR»", Vampn.App.Platform.QrImage.Encode(key.Link));
        if (key.Conf is { Length: > 0 } conf
            && await Dialogs.ConfirmAsync("Сохранить .conf?", $"Файл ключа «{key.Profile ?? key.Name}» для AmneziaVPN или WireGuard. Это сам ключ - не отдавайте его чужим."))
        {
            var safe = string.Concat((key.Profile ?? key.Name).Select(ch => char.IsLetterOrDigit(ch) || ch is '.' or '_' or '-' ? ch : '-'));
            await Dialogs.SaveTextFileAsync("Ключ для AmneziaVPN", safe + ".conf", "conf", conf.EndsWith('\n') ? conf : conf + "\n");
        }
    }

    public async Task ResendAsync(AdminUserRow row)
    {
        if (await Dialogs.ConfirmAsync("Отправить ключ на почту?", $"Тот же ключ «{row.Name}» уйдёт письмом на {row.Email}. Ключ не меняется."))
        {
            await _a.RunCommandAsync($"ключ {row.Name} на {row.Email}", ct => _a.Api.AdminResendKeyAsync(row.Name, ct));
        }
    }

    public async Task ReissueAsync(AdminUserRow row)
    {
        if (await Dialogs.ConfirmAsync("Перевыпустить ключ?",
                $"Новый ключ «{row.Name}» уйдёт на почту и в приложение, старый сразу перестанет работать. Если ключ сейчас передан - он вернётся владельцу."))
        {
            await _a.RunCommandAsync("перевыпуск " + row.Name, ct => _a.Api.AdminReissueKeyAsync(row.Name, ct));
        }
    }

    /// <summary>Срок подписки человека: продлить, до даты, снять срок, снять подписку. «Без подписки» - отдельным пунктом.</summary>
    public async Task SubscriptionAsync(AdminUserRow row)
    {
        var v = await Form.AskAsync("Подписка " + row.Email, $"Сейчас: {AdminFormat.Subscription(row.User.Subscription)}. Срок - про человека: на все его ключи.",
            [
                new ChoiceField("what", "Что сделать",
                [
                    new("1", "продлить на 1 месяц"), new("3", "продлить на 3 месяца"), new("6", "продлить на 6 месяцев"), new("12", "продлить на 12 месяцев"),
                    new("until", "оплачено до даты"), new("clear", "снять срок: ключи работают, срок не считается"),
                    new("cancel", "снять подписку: ключи отключатся, человеку уйдёт письмо"),
                ], "1"),
                new TextField("until", "Дата (для «оплачено до даты»)", Watermark: "31.01.2027"),
                new NoteField("Продление считается от конца оплаченного срока, а если он кончился - от сегодня; отключённые за неоплату ключи включатся."),
            ], "Сохранить", v => v["what"] == "until" && AdminFormat.ParseDay(v["until"]) is null ? "Дата в будущем, как 31.01.2027." : null);
        if (v is null)
        {
            return;
        }
        var what = v["what"];
        if (what == "cancel" && !await Dialogs.ConfirmAsync("Снять подписку?",
                $"У {row.Email} снимутся срок и «без подписки», ключи отключатся, уйдёт письмо. Оплатить снова он сможет в приложении."))
        {
            return;
        }
        var change = what switch
        {
            "until" => new SubscriptionChange(Until: AdminFormat.ParseDay(v["until"])),
            "clear" => new SubscriptionChange(Clear: true),
            "cancel" => new SubscriptionChange(Cancel: true),
            _ => new SubscriptionChange(ExtendMonths: int.Parse(what)),
        };
        var (ok, _) = await _a.RunAsync("подписка " + row.Email, ct => _a.Api.AdminSubscriptionAsync(row.Name, change, ct), r => r.Output);
        if (ok)
        {
            await LoadAsync();
        }
    }

    public async Task RevokeAsync(AdminUserRow row)
    {
        if (await Dialogs.ConfirmAsync("Отозвать ключ?",
                $"Ключ «{row.Name}» сразу перестанет работать (и у того, кому передан), входы с ним закроются. Запись и история останутся, вернуть можно."))
        {
            await Patch(row, "отозван " + row.Name, new UserPatch(Active: false));
        }
    }

    public async Task RestoreAsync(AdminUserRow row) => await Patch(row, "возвращён " + row.Name, new UserPatch(Active: true));

    /// <summary>Удалить насовсем: ключ уходит из ключей человека (место освобождается), запись и история остаются.</summary>
    public async Task DeleteAsync(AdminUserRow row)
    {
        if (!await Dialogs.ConfirmAsync($"Удалить ключ «{row.Name}» насовсем?",
                "Ключ перестанет работать везде, в том числе у того, кому передан, и уйдёт из ключей человека: место освободится. Запись и история останутся, но вернуть ключ нельзя."))
        {
            return;
        }
        var (ok, _) = await _a.RunAsync("удалён " + row.Name, ct => _a.Api.AdminDeleteUserAsync(row.Name, ct), r => r.Output);
        if (ok)
        {
            await LoadAsync();
        }
    }

    private async Task Patch(AdminUserRow row, string title, UserPatch patch)
    {
        var (ok, _) = await _a.RunAsync(title, ct => _a.Api.AdminPatchUserAsync(row.Name, patch, ct), r => r.Output);
        if (ok)
        {
            await LoadAsync();
        }
    }

    public async Task HistoryAsync(AdminUserRow row)
    {
        var (ok, events) = await _a.RunAsync("история " + row.Name, ct => _a.Api.AdminEventsAsync(row.Name, ct));
        if (!ok || events is null)
        {
            return;
        }
        var text = events.Count == 0 ? "Событий нет."
            : string.Join("\n", events.Select(e => $"{AdminFormat.When(e.CreatedAt),-12} {AdminFormat.Event(e.Event)}"
                + (e.OldValue is { Length: > 0 } || e.NewValue is { Length: > 0 } ? $": {e.OldValue ?? "-"} -> {e.NewValue ?? "-"}" : "")
                + (e.Source is { Length: > 0 } ? $" ({AdminFormat.Source(e.Source)})" : "")));
        await Dialogs.ShowTextAsync("История «" + row.Name + "»", text);
    }

    // ---------- почта ----------

    [RelayCommand]
    private async Task ResendAll()
    {
        if (await Dialogs.ConfirmAsync("Отправить ключ всем?", "Каждому человеку уйдёт письмо с его текущим ключом. Неушедшие письма сервер повторит сам, это до нескольких минут."))
        {
            await _a.RunCommandAsync("ключ всем заново", ct => _a.Api.AdminResendAllAsync(ct));
        }
    }

    [RelayCommand]
    private async Task MailStatus()
    {
        var (ok, r) = await _a.RunCommandAsync("кому ушёл ключ", ct => _a.Api.AdminMailStatusAsync(ct));
        if (ok && r is not null && r.Output.Length > 0)
        {
            await Dialogs.ShowTextAsync("Кому ушёл ключ", r.Output);
        }
    }

    [RelayCommand]
    private Task MailTest() => _a.RunCommandAsync("проверка почты", ct => _a.Api.AdminMailTestAsync(ct));

    [RelayCommand]
    private Task MailAlert() => _a.RunCommandAsync("проверка тревоги", ct => _a.Api.AdminMailAlertAsync(ct));
}
