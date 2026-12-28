using System.Globalization;
using System.Text.RegularExpressions;
using Vampn.Core.Api;

namespace Vampn.App.ViewModels.Admin;

/// <summary>Подписи для админки - те же слова, что в мобильном приложении.</summary>
public static partial class AdminFormat
{
    private static readonly CultureInfo Ru = CultureInfo.GetCultureInfo("ru-RU");

    /// <summary>ISO-время сервера -> «19.12 07:56» по местному времени компьютера; год - если не текущий.</summary>
    public static string When(string? iso)
    {
        if (iso is not { Length: > 0 } || !DateTimeOffset.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var t))
        {
            return "";
        }
        var local = t.ToLocalTime();
        return local.Year == DateTimeOffset.Now.Year ? local.ToString("dd.MM HH:mm", Ru) : local.ToString("dd.MM.yyyy HH:mm", Ru);
    }

    public static string Day(string? iso) =>
        iso is { Length: > 0 } && DateTimeOffset.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var t)
            ? t.ToLocalTime().ToString("dd.MM.yyyy", Ru)
            : "";

    public static string Unix(long? ts) => ts is > 0 ? DateTimeOffset.FromUnixTimeSeconds(ts.Value).ToLocalTime().ToString("dd.MM HH:mm", Ru) : "";

    /// <summary>«3868s» от vampn -> «64 мин»; другое - как есть.</summary>
    public static string Ago(string text)
    {
        if (!text.EndsWith('s') || !int.TryParse(text[..^1], out var sec))
        {
            return text;
        }
        return sec < 90 ? $"{sec} с" : sec < 90 * 60 ? $"{(sec + 30) / 60} мин" : sec < 48 * 3600 ? $"{sec / 3600} ч {sec % 3600 / 60} мин" : $"{sec / 86400} дн";
    }

    public static string Role(string role) => role == "admin" ? "суперадмин" : "пользователь";

    public static string Subscription(SubscriptionInfo? s) => s?.State switch
    {
        null => "",
        "admin" => "суперадмин: подписка не нужна",
        "exempt" => "без подписки",
        "active" => "оплачено до " + Day(s.PaidUntil),
        "unpaid" => "не оплачен",
        "pending" => "ждёт оплаты",
        "suspended" => "ключ отключён до оплаты",
        _ => s.State,
    };

    public static string Revoked(string? reason) => reason switch
    {
        null or "" => "отозван",
        "replaced" => "заменён новым ключом",
        "deleted" => "удалён",
        "revoked_in_app" => "отозван суперадмином",
        "revoked_by_owner" => "отозван владельцем",
        "awaiting_payment" => "ждёт оплаты",
        "payment_rejected" => "оплата отклонена",
        "subscription_expired" => "подписка кончилась",
        _ => reason,
    };

    public static string Event(string e) => e switch
    {
        "created" => "добавлен",
        "email_changed" => "почта изменена",
        "revoked" => "отозван",
        "restored" => "восстановлен",
        "role_changed" => "роль изменена",
        "conflict" => "конфликт",
        "paid" => "оплачено",
        "exempt_changed" => "отметка «без подписки»",
        "replaced" => "заменён новым ключом",
        "subscription_changed" => "срок подписки",
        _ => e,
    };

    /// <summary>«31.01.2027» - дата окончания подписки (включительно); не дата или уже прошла - null.</summary>
    public static DateOnly? ParseDay(string? text, DateTime? now = null)
    {
        if (!DateOnly.TryParseExact((text ?? "").Trim(), ["d.M.yyyy", "dd.MM.yyyy"], System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.None, out var d))
        {
            return null;
        }
        return d < DateOnly.FromDateTime(now ?? DateTime.Now) ? null : d;
    }

    public static string Source(string? s) => s switch
    {
        "file" => "файл",
        "db" => "база",
        "app" => "приложение",
        "admin" => "админ",
        "vote" => "голосование",
        "system" => "система",
        null => "",
        _ => s,
    };

    public static string Order(string status) => status switch
    {
        "created" => "ждёт оплаты",
        "receipt_uploaded" => "чек загружен, ждёт проверки",
        "verified" => "оплачен",
        "rejected" => "не подтверждён или возвращён",
        "cancelled" => "заменён новым",
        _ => status,
    };

    public static string VoteStatus(string s) => s switch
    {
        "open" => "идёт",
        "alerted" => "тревога",
        "approved" => "одобрено",
        "rejected" => "отклонено",
        "expired" => "истекло",
        _ => s,
    };

    public static string VoteAction(string a) => a switch
    {
        "rotate" => "Сменить IP",
        "emergency" => "Аварийный сервер",
        "reboot" => "Перезагрузить сервер",
        _ => a,
    };

    public static string Job(string s) => s switch
    {
        "preparing" => "готовится",
        "queued" => "в очереди",
        "running" => "идёт",
        "done" => "готово",
        "failed" => "ошибка",
        "expired" => "просрочено",
        _ => s,
    };

    public static string Spawn(string s) => s switch
    {
        "queued" => "в очереди",
        "running" => "идёт",
        "done" => "готово",
        "failed" => "не вышло",
        "none" => "не запускалась",
        _ => s,
    };

    public static string Rub(int amount) => amount.ToString("N0", Ru) + " ₽";

    public static string Money(double? amount, string? currency) =>
        amount is null ? "" : amount.Value.ToString("N2", Ru) + " " + (currency is null or "RUB" or "rub" ? "₽" : currency);

    public static string Months(int m) => m % 10 == 1 && m % 100 != 11 ? $"{m} месяц"
        : m % 10 is >= 2 and <= 4 && (m % 100 < 10 || m % 100 >= 20) ? $"{m} месяца" : $"{m} месяцев";

    /// <summary>Имя ключа как на сервере: латиница, цифры, точка, дефис, подчёркивание, до 32 знаков, не с дефиса.</summary>
    public static bool ValidName(string name) => NameRe().IsMatch(name);

    public static bool ValidEmail(string email) => EmailRe().IsMatch(email);

    /// <summary>Подпись ячейки (vampn cellname): латиница, цифры, _ . -, до 32 знаков, не с дефиса.</summary>
    public static bool ValidCellName(string name) => CellNameRe().IsMatch(name);

    /// <summary>
    /// Имя для ещё одного ключа человека: как у первого ключа с номером без дефиса (admin -> admin2, admin3, ...),
    /// номер - первый свободный среди всех имён на сервере.
    /// </summary>
    public static string NextKeyName(IEnumerable<AdminUser> personKeys, IReadOnlySet<string> allNames)
    {
        var first = personKeys.OrderBy(k => k.Id).FirstOrDefault();
        var name = first?.Name ?? "key";
        var dot = name.IndexOf('.');
        if (dot > 0)
        {
            name = name[..dot];   // ahilespelid.1214 - история замены, база - ahilespelid
        }
        var stem = TailDigits().Replace(name, "");
        if (stem.Length == 0)
        {
            stem = name;
        }
        for (var n = 2; n < 1000; n++)
        {
            var candidate = stem + n;
            if (!allNames.Contains(candidate) && candidate.Length <= 32)
            {
                return candidate;
            }
        }
        return stem + DateTime.Now.ToString("HHmmss", CultureInfo.InvariantCulture);
    }

    [GeneratedRegex(@"^[A-Za-z0-9_.][A-Za-z0-9_.\-]{0,31}$")]
    private static partial Regex NameRe();

    [GeneratedRegex(@"^[^@\s]+@[^@\s]+\.[^@\s]+$")]
    private static partial Regex EmailRe();

    [GeneratedRegex(@"^[A-Za-z0-9_.][A-Za-z0-9_.\-]{0,31}$")]
    private static partial Regex CellNameRe();

    [GeneratedRegex(@"\d+$")]
    private static partial Regex TailDigits();
}
