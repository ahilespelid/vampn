using Vampn.Core.Ipc;

namespace Vampn.App.ViewModels;

/// <summary>Состояние обновления словами: строка в «Настройках» и полоса сверху окна перед установкой.</summary>
internal static class UpdateFormat
{
    public static string Describe(UpdateStatus? u)
    {
        if (u is null)
        {
            return "Служба vampn не отвечает - обновления проверит она, когда заработает.";
        }
        var text = u.State switch
        {
            "off" => "Для этой системы выпусков vampn нет.",
            "idle" => $"Версия {u.Current}. Служба проверит обновления через пару минут после запуска.",
            "checking" => "Проверяю обновления…",
            "uptodate" when u.UpdatedFrom is { Length: > 0 } from => $"vampn обновлён: {from} → {u.Current}.",
            "uptodate" => $"У вас последняя версия {u.Current}.",
            "available" => $"Доступна версия {u.Latest} (у вас {u.Current})." + (u.Auto ? "" : " Автообновление выключено - нажмите «Обновить»."),
            "manual" => $"Доступна версия {u.Latest}. Эта копия vampn распакована из архива, а не поставлена установщиком, поэтому сама не обновляется: скачайте установщик со страницы выпуска.",
            "downloading" => $"Скачиваю версию {u.Latest}: {u.Progress ?? 0}%.",
            "ready" => $"Версия {u.Latest} скачана и проверена, установка через {SecondsLeft(u)} с. VPN выключится примерно на минуту и включится сам, окно откроется снова.",
            "installing" => $"Устанавливаю версию {u.Latest}…",
            "error" => $"Обновление: {u.Error?.TrimEnd('.', ' ')}.",
            _ => $"Версия {u.Current}.",
        };
        if (u.CheckedAt is { } at && u.State is "uptodate" or "available" or "error")
        {
            text += $" Проверено {DateTimeOffset.FromUnixTimeSeconds(at).ToLocalTime():dd.MM HH:mm}.";
        }
        return text;
    }

    /// <summary>Полоса сверху окна: только когда установка вот-вот начнётся или идёт.</summary>
    public static string? Notice(UpdateStatus? u) => u?.State switch
    {
        "ready" when u.InstallAt is not null => $"через {SecondsLeft(u)} с · VPN выключится примерно на минуту и включится сам, окно откроется снова",
        "installing" => "устанавливается · VPN и окно вернутся сами",
        _ => null,
    };

    public static string? NoticeTitle(UpdateStatus? u) => u?.State switch
    {
        "ready" => $"vampn обновится до версии {u.Latest}",
        "installing" => $"vampn обновляется до версии {u.Latest}",
        _ => null,
    };

    private static long SecondsLeft(UpdateStatus u) => Math.Max(0, (u.InstallAt ?? 0) - DateTimeOffset.UtcNow.ToUnixTimeSeconds());
}
