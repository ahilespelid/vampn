using System.Text.Json;
using System.Text.Json.Serialization;

namespace Vampn.Core.Api;

// Записи API суперадмина (/v1/admin/...). Поля в JSON - snake_case, как в мобильном приложении.

public sealed record AdminUser(
    int Id,
    string Name,
    string Email,
    string Role,
    bool Active,
    string? RevokedAt,
    string? RevokedReason,
    string? CreatedAt,
    bool SubscriptionExempt,
    string? PaidUntil,
    int? Cell,
    SubscriptionInfo? Subscription)
{
    public bool IsAdmin => Role == "admin";
}

public sealed record UserEvent(int Id, string? Name, string Event, string? OldValue, string? NewValue, string? Source, string? CreatedAt);

/// <summary>Ячейка - отдельный VPN-сервер. State - слово vampn: «активна», «создаётся», «сервер удалён»...</summary>
public sealed record AdminCell(int Cell, string Name, string? Ip, int Users, int Limit, string? Handshake, string State, bool Bots);

/// <summary>Человек и ячейка, в которой он живёт (vampn list на homeserv).</summary>
public sealed record CellUser(string Name, int Cell, string? Ip, string Email, string? Last);

/// <summary>Кабинет хостинга (Timeweb или OneDash); ключ API в ответах не возвращается никогда.</summary>
public sealed record HostingAccount(string Name, string? Provider, string Status, double? Balance, string? Currency, bool Default, string? Message);

public sealed record SpawnStatus(string State, string? Detail, List<string>? Log);

public sealed record EmergencyJob(string? Kind, string? State, string? Step, string? Message, long? Updated);

public sealed record EmergencyTest(long? Ts, bool Ok, string? Message);

public sealed record EmergencyStatus(
    bool Connected,
    string? Host,
    int? SshPort,
    string? Os,
    string? Firewall,
    long? Added,
    bool Active,
    bool? ScriptCurrent,
    EmergencyJob? Job,
    EmergencyTest? LastTest);

/// <summary>Ответ на действие: ok и текст вывода vampn (у разных действий - text, summary или to).</summary>
public sealed record CommandResult(bool Ok, string? Text, string? Summary, string? To, bool? Dry)
{
    public string Output => string.Join("\n", new[] { Summary, To is { Length: > 0 } ? "письмо ушло на " + To : null, Text }
        .Where(s => !string.IsNullOrWhiteSpace(s))).Trim();
}

public sealed record CreatedUser(int Id, string? Note, bool? Placed);

public sealed record Requisites(string? Kind, string? Bank, string? Holder, string? Card, string? Phone, string? Alipay);

public sealed record AdminOrder(
    int Id,
    string? Account,
    int Months,
    int Amount,
    string Status,
    Requisites? Requisites,
    bool Receipt,
    string? CreatedAt,
    string? ReceiptAt,
    string? PeriodFrom,
    string? PeriodUntil,
    string? CheckedAt,
    string? RejectReason,
    string? Email,
    string? CheckedBy,
    string? AccountState);

public sealed record PaymentMethod(
    int Id,
    string? Kind,
    string? Bank,
    string? HolderName,
    string? CardNumber,
    string? SbpPhone,
    string? AlipayAccount,
    bool Active,
    string? LastUsedAt);

public sealed record AdminVote(
    int Id,
    string Action,
    string? Title,
    int Cell,
    string Status,
    int Presses,
    int Voters,
    int Active,
    double Percent,
    double AlertPercent,
    int WindowMinutes,
    string? OpenedAt,
    string? LastPressAt,
    string? DecidedAt,
    string? DecisionNote,
    int? JobId);

public sealed record AdminJob(
    int Id,
    string Sub,
    string? Arg,
    int? Cell,
    string Status,
    int? ExitCode,
    string? Source,
    string? RequestedBy,
    int? VoteId,
    string? CreatedAt,
    string? StartedAt,
    string? FinishedAt,
    string? Output,
    string? Error);

/// <summary>Изменение человека: null - поле не трогать.</summary>
public sealed record UserPatch(string? Email = null, string? Role = null, bool? Active = null, bool? SubscriptionExempt = null);

/// <summary>Реквизиты для оплаты: kind - transfer (карта или СБП) или alipay.</summary>
public sealed record PaymentMethodInput(
    string? Kind = null,
    string? Bank = null,
    string? HolderName = null,
    string? CardNumber = null,
    string? SbpPhone = null,
    string? AlipayAccount = null,
    bool? Active = null);

public sealed partial class VampnApi
{
    /// <summary>Ответы и тела запросов админа: snake_case, пустые поля не отправляются.</summary>
    internal static readonly JsonSerializerOptions AdminJson = new(JsonSerializerDefaults.Web)
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    /// <summary>Действия над ячейками: сервер ждёт их до 300 с.</summary>
    public static readonly TimeSpan CellTimeout = TimeSpan.FromSeconds(330);

    private sealed record UsersList(List<AdminUser> Users);
    private sealed record EventsList(List<UserEvent> Events);
    private sealed record CellsList(List<AdminCell> Cells);
    private sealed record CellUsersList(List<CellUser> Users, string? Text);
    private sealed record AccountsList(List<HostingAccount> Accounts);
    private sealed record OrdersList(List<AdminOrder> Orders);
    private sealed record MethodsList(List<PaymentMethod> Methods);
    private sealed record VotesList(List<AdminVote> Votes);
    private sealed record JobsList(List<AdminJob> Jobs);

    private Task<T> AdminAsync<T>(HttpMethod method, string path, object? body = null, TimeSpan? timeout = null, CancellationToken ct = default) =>
        SendAsync<T>(method, "/v1/admin" + path, body, auth: true, timeout, AdminJson, ct);

    private static string Seg(string s) => Uri.EscapeDataString(s);

    // ---------- люди ----------

    public async Task<List<AdminUser>> AdminUsersAsync(CancellationToken ct = default) =>
        (await AdminAsync<UsersList>(HttpMethod.Get, "/users", ct: ct)).Users;

    public async Task<List<UserEvent>> AdminEventsAsync(string? name = null, CancellationToken ct = default) =>
        (await AdminAsync<EventsList>(HttpMethod.Get, "/events" + (name is { Length: > 0 } ? "?name=" + Seg(name) : ""), ct: ct)).Events;

    /// <summary>
    /// Новый ключ человеку. cell: номер ячейки (ключ сразу заводится в ней и уходит на почту и в приложение), 0 - в самую свободную,
    /// null - только запись в базе (ячейку даст синхронизация). Так суперадмин выдаёт ключи сверх трёх положенных.
    /// </summary>
    public Task<CreatedUser> AdminCreateUserAsync(string name, string email, string role, int? cell, CancellationToken ct = default) =>
        AdminAsync<CreatedUser>(HttpMethod.Post, "/users", new { name, email, role, cell },
            cell is null ? null : TimeSpan.FromSeconds(200), ct);

    public Task<CommandResult> AdminPatchUserAsync(string name, UserPatch patch, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Patch, "/users/" + Seg(name), patch, ct: ct);

    // ---------- почта ----------

    public Task<CommandResult> AdminResendAllAsync(CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, "/keys/resendall", null, TimeSpan.FromSeconds(300), ct);

    public Task<CommandResult> AdminMailStatusAsync(CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Get, "/mail-status", null, TimeSpan.FromSeconds(30), ct);

    public Task<CommandResult> AdminMailTestAsync(CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, "/mail/test", null, TimeSpan.FromSeconds(100), ct);

    public Task<CommandResult> AdminMailAlertAsync(CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, "/mail/alert", null, TimeSpan.FromSeconds(100), ct);

    // ---------- ячейки ----------

    public async Task<List<AdminCell>> AdminCellsAsync(CancellationToken ct = default) =>
        (await AdminAsync<CellsList>(HttpMethod.Get, "/cells", null, TimeSpan.FromSeconds(30), ct)).Cells;

    public async Task<(List<CellUser> Users, string Text)> AdminCellUsersListAsync(CancellationToken ct = default)
    {
        var r = await AdminAsync<CellUsersList>(HttpMethod.Get, "/cells/users", null, CellTimeout, ct);
        return (r.Users, r.Text ?? "");
    }

    /// <summary>Перенести людей в ячейку: им уйдут новые ключи, старые перестанут работать.</summary>
    public Task<CommandResult> AdminMoveUsersAsync(IReadOnlyList<string> names, int cell, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, "/cells/move", new { names, cell, confirm = true }, CellTimeout, ct);

    /// <summary>Спасение отвалившихся: dry - только показать, кого перенесли бы.</summary>
    public Task<CommandResult> AdminRescueAsync(int cell, int? hours, bool dry, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, "/cells/rescue", new { cell, hours, dry, confirm = !dry }, CellTimeout, ct);

    /// <summary>Сервер, поднятый командой vampn init, становится ячейкой (rescue - перенести в неё отвалившихся). Идёт в фоне.</summary>
    public Task<CommandResult> AdminAdoptAsync(string ip, bool rescue, int? hours, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, "/cells/adopt", new { ip, rescue, hours, confirm = true }, TimeSpan.FromSeconds(150), ct);

    public Task<CommandResult> AdminCellStatusAsync(int n, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Get, $"/cells/{n}/status", null, CellTimeout, ct);

    public Task<CommandResult> AdminCellRotateAsync(int n, bool force, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, $"/cells/{n}/rotate", new { force }, CellTimeout, ct);

    public Task<CommandResult> AdminCellRebootAsync(int n, bool hard, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, $"/cells/{n}/reboot", new { hard }, CellTimeout, ct);

    /// <summary>Отправить список людей на сервер ячейки n (0 - на все).</summary>
    public Task<CommandResult> AdminCellPushUsersAsync(int n, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, $"/cells/{n}/users", null, CellTimeout, ct);

    public Task<CommandResult> AdminCellMirrorAsync(int n, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, $"/cells/{n}/mirror", null, CellTimeout, ct);

    public Task<CommandResult> AdminCellSyncAsync(int n, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, $"/cells/{n}/sync", null, CellTimeout, ct);

    public Task<CommandResult> AdminCellResendAllAsync(int n, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, $"/cells/{n}/resendall", null, TimeSpan.FromSeconds(630), ct);

    public Task<CommandResult> AdminCellMailKeyAsync(int n, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, $"/cells/{n}/mailkey", null, TimeSpan.FromSeconds(150), ct);

    /// <summary>Заменить сервер ячейки на новый (платно; людям уйдут новые ключи; старый удаляется после успеха). Идёт в фоне.</summary>
    public Task<CommandResult> AdminCellSwapAsync(int n, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, $"/cells/{n}/swap", new { confirm = true }, TimeSpan.FromSeconds(90), ct);

    public Task<CommandResult> AdminCellSwapAbortAsync(int n, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, $"/cells/{n}/swap/abort", null, TimeSpan.FromSeconds(150), ct);

    /// <summary>Продолжить развёртывание ячейки (от 2), если аренда упала, а сервер остался.</summary>
    public Task<CommandResult> AdminCellResumeAsync(int n, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, $"/cells/{n}/resume", null, TimeSpan.FromSeconds(90), ct);

    /// <summary>Удалить ячейку и её сервер у хостинга.</summary>
    public Task<CommandResult> AdminCellDeleteAsync(int n, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, $"/cells/{n}/delete", new { confirm = true }, TimeSpan.FromSeconds(90), ct);

    /// <summary>Арендовать новый сервер (платно) и развернуть на нём ячейку. Идёт в фоне, ход - AdminSpawnStatusAsync.</summary>
    public Task<CommandResult> AdminSpawnAsync(string? account, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, "/spawn", new { account }, TimeSpan.FromSeconds(60), ct);

    public Task<SpawnStatus> AdminSpawnStatusAsync(CancellationToken ct = default) =>
        AdminAsync<SpawnStatus>(HttpMethod.Get, "/spawn", null, TimeSpan.FromSeconds(30), ct);

    public Task<CommandResult> AdminBotsAsync(CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Get, "/bots", null, TimeSpan.FromSeconds(60), ct);

    /// <summary>Боты (Telegram) homeserv начинают ходить через ячейку n.</summary>
    public Task<CommandResult> AdminSetBotsAsync(int n, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, "/bots", new { cell = n }, TimeSpan.FromSeconds(120), ct);

    /// <summary>Свежий скрипт vampn уходит на серверы.</summary>
    public Task<CommandResult> AdminDeployAsync(CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, "/deploy", null, CellTimeout, ct);

    public Task<CommandResult> AdminSnapshotAsync(CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Get, "/snapshot", null, TimeSpan.FromSeconds(90), ct);

    // ---------- аварийный сервер ----------

    public Task<EmergencyStatus> AdminEmergencyAsync(CancellationToken ct = default) =>
        AdminAsync<EmergencyStatus>(HttpMethod.Get, "/emergency", null, TimeSpan.FromSeconds(60), ct);

    /// <summary>Подключить любой сервер резервной ячейкой: пароль root или приватный ключ ssh вводит сам суперадмин, нигде не хранится.</summary>
    public Task<CommandResult> AdminEmergencyAddAsync(string host, int port, string secret, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, "/emergency", new { host, port, secret }, TimeSpan.FromSeconds(90), ct);

    public Task<CommandResult> AdminEmergencyTestAsync(CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, "/emergency/test", null, TimeSpan.FromSeconds(90), ct);

    public Task<CommandResult> AdminEmergencyDeleteAsync(CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Delete, "/emergency", null, TimeSpan.FromSeconds(90), ct);

    // ---------- кабинеты хостинга ----------

    public async Task<List<HostingAccount>> AdminAccountsAsync(CancellationToken ct = default) =>
        (await AdminAsync<AccountsList>(HttpMethod.Get, "/hosting/accounts", null, TimeSpan.FromSeconds(100), ct)).Accounts;

    public Task<CommandResult> AdminAccountAddAsync(string name, string token, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, "/hosting/accounts", new { name, token }, TimeSpan.FromSeconds(60), ct);

    public Task<CommandResult> AdminAccountDefaultAsync(string name, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, "/hosting/accounts/" + Seg(name) + "/default", null, TimeSpan.FromSeconds(60), ct);

    public Task<CommandResult> AdminAccountDeleteAsync(string name, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Delete, "/hosting/accounts/" + Seg(name), null, TimeSpan.FromSeconds(60), ct);

    // ---------- оплаты ----------

    /// <summary>status: created, receipt_uploaded, verified, rejected, cancelled; null - все.</summary>
    public async Task<List<AdminOrder>> AdminOrdersAsync(string? status, CancellationToken ct = default) =>
        (await AdminAsync<OrdersList>(HttpMethod.Get, "/orders" + (status is { Length: > 0 } ? "?status=" + Seg(status) : ""), ct: ct)).Orders;

    public async Task<(byte[] Data, string? ContentType)> AdminOrderReceiptAsync(int id, CancellationToken ct = default)
    {
        var (data, type, _) = await SendBytesAsync(HttpMethod.Get, $"/v1/admin/orders/{id}/receipt", null, true, TimeSpan.FromSeconds(60), AdminJson, ct);
        return (data, type);
    }

    public Task<AdminOrder> AdminVerifyOrderAsync(int id, CancellationToken ct = default) =>
        AdminAsync<AdminOrder>(HttpMethod.Post, $"/orders/{id}/verify", null, TimeSpan.FromSeconds(240), ct);

    public Task<AdminOrder> AdminRejectOrderAsync(int id, string reason, CancellationToken ct = default) =>
        AdminAsync<AdminOrder>(HttpMethod.Post, $"/orders/{id}/reject", new { reason }, TimeSpan.FromSeconds(240), ct);

    public async Task<List<PaymentMethod>> AdminPaymentMethodsAsync(CancellationToken ct = default) =>
        (await AdminAsync<MethodsList>(HttpMethod.Get, "/payment-methods", ct: ct)).Methods;

    public Task<PaymentMethod> AdminPaymentMethodCreateAsync(PaymentMethodInput input, CancellationToken ct = default) =>
        AdminAsync<PaymentMethod>(HttpMethod.Post, "/payment-methods", input, ct: ct);

    public Task<PaymentMethod> AdminPaymentMethodPatchAsync(int id, PaymentMethodInput patch, CancellationToken ct = default) =>
        AdminAsync<PaymentMethod>(HttpMethod.Patch, $"/payment-methods/{id}", patch, ct: ct);

    // ---------- голоса и журнал заданий ----------

    /// <summary>status: live (открытые и с тревогой), open, alerted, approved, rejected, expired; пусто - все.</summary>
    public async Task<List<AdminVote>> AdminVotesAsync(string status = "live", CancellationToken ct = default) =>
        (await AdminAsync<VotesList>(HttpMethod.Get, "/votes" + (status.Length > 0 ? "?status=" + Seg(status) : ""), ct: ct)).Votes;

    public Task<AdminVote> AdminDecideVoteAsync(int id, bool approve, string? note, CancellationToken ct = default) =>
        AdminAsync<AdminVote>(HttpMethod.Post, $"/votes/{id}/" + (approve ? "approve" : "reject"), new { note }, CellTimeout, ct);

    public async Task<List<AdminJob>> AdminJobsAsync(int limit = 60, CancellationToken ct = default) =>
        (await AdminAsync<JobsList>(HttpMethod.Get, $"/jobs?limit={limit}", ct: ct)).Jobs;

    public Task<AdminJob> AdminJobAsync(int id, CancellationToken ct = default) =>
        AdminAsync<AdminJob>(HttpMethod.Get, $"/jobs/{id}", ct: ct);
}
