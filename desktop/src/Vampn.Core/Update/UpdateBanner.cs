using Vampn.Core.Ipc;

namespace Vampn.Core.Update;

/// <summary>
/// Полоса сверху окна: вышла новая версия - скачивается - ставится - «vampn обновлён». Обновление начинает человек кнопкой.
/// Action - надпись на кнопке; Closable - есть крестик «не сейчас»; Done - обновление уже встало, кнопка только убирает полосу.
/// </summary>
public sealed record UpdateBanner(string Title, string Text, string? Action = null, bool Closable = false, int? Progress = null, bool Done = false)
{
    private const int MaxNotes = 140;

    /// <summary>hidden - версия, которую человек отложил крестиком; seen - версия, про установку которой он уже прочитал.</summary>
    public static UpdateBanner? For(UpdateStatus? u, string? hidden, string? seen, long now)
    {
        if (u is null)
        {
            return null;
        }
        if (u.Latest is { Length: > 0 } v)
        {
            switch (u.State)
            {
                case "available" or "manual" when v != hidden:
                    return new UpdateBanner($"Вышла версия {v}", Short(u.Notes) ?? $"У вас {u.Current}", "Обновить", Closable: true);
                case "error" when v != hidden:
                    return new UpdateBanner($"Не получилось обновить до {v}", "Проверьте интернет и попробуйте ещё раз", "Повторить", Closable: true);
                case "downloading":
                    return new UpdateBanner($"Скачиваю версию {v}", $"{u.Progress ?? 0}%", Progress: u.Progress ?? 0);
                case "ready":
                    return new UpdateBanner($"Версия {v} скачана", $"Через {Math.Max(0, (u.InstallAt ?? now) - now)} с vampn закроется и сам откроется уже новым", "Сейчас");
                case "installing":
                    return new UpdateBanner($"Устанавливаю версию {v}", "vampn сейчас закроется и сам откроется уже новым");
            }
            return null;
        }
        return u.UpdatedFrom is { Length: > 0 } from && u.Current != seen
            ? new UpdateBanner($"vampn обновлён до версии {u.Current}", $"Была версия {from}", "Понятно", Done: true)
            : null;
    }

    private static string? Short(string? notes)
    {
        var text = string.Join(' ', (notes ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return text.Length == 0 ? null : text.Length <= MaxNotes ? text : text[..MaxNotes].TrimEnd() + "…";
    }
}
