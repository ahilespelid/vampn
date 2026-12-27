using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Vampn.Core.Ipc;
using Vampn.Core.Keys;

namespace Vampn.Core.Ui;

/// <summary>
/// Перевод между программой и экранами мобильного приложения, которые она показывает (desktop/ui): состояние VPN, имена ключей,
/// память экранов при первом запуске. Без окна и службы, поэтому проверяется тестами.
/// </summary>
public static partial class UiBridge
{
    public const string AppKey = "@vampn/app";
    public const string IntroKey = "@vampn/intro";
    public const string CellsKey = "@vampn/key-cells";
    public const string TunnelKey = "@vampn/tunnel-key";

    private const string Prefix = "acc:";
    private const string SharePrefix = "acc:share-";

    /// <summary>
    /// Состояние VPN словами телефона (mobile/specs/NativeVampnTunnel.ts). handshake - время последнего ответа сервера: VPN включён,
    /// но сервер ключа не отвечает или трафик идёт мимо него - ноль, и экран честно говорит, что связи нет.
    /// </summary>
    public static JsonObject Tunnel(CoreStatus s, string? serviceError, string? mainKeyId, string name, long nowMs,
        IEnumerable<KeyServer>? servers = null)
    {
        var (state, error) = serviceError is { Length: > 0 } ? ("error", serviceError)
            : s.State switch
            {
                "running" => ("up", ""),
                "starting" => ("connecting", ""),
                "error" => ("error", s.Error is { Length: > 0 } e ? e : "VPN не включился"),
                _ => ("down", ""),
            };
        var group = s.Groups.FirstOrDefault(g => g.KeyId == mainKeyId) ?? s.Groups.FirstOrDefault();
        var answers = state == "up" && (group is null || (group.Alive == true && group.Current != "direct"));
        var live = state is "up" or "connecting";
        return new JsonObject
        {
            ["state"] = state,
            ["handshake"] = answers ? nowMs : 0,
            ["rx"] = live ? s.Down : 0,
            ["tx"] = live ? s.Up : 0,
            ["error"] = error,
            ["name"] = live ? name : "",
            // серверы меняет сама служба, экрану переподключать VPN не нужно; cell - через какой идёт работа сейчас
            ["auto"] = true,
            ["cell"] = (live && group is not null ? servers?.FirstOrDefault(x => x.Label == group.CurrentLabel)?.Cell : null) ?? 0,
        };
    }

    /// <summary>
    /// Квадратик обновления (mobile/src/UpdateSquare.tsx). step: offer - вышла новая версия, page - то же, но скачать её с сайта,
    /// load - качается (progress - проценты), install - ставится, fail - не получилось, нажатие пробует ещё раз, done - новая уже стоит.
    /// seen - версия, про установку которой человеку уже показали «Обновлено». Показывать нечего - null.
    /// </summary>
    public static JsonObject? UpdateOffer(UpdateStatus? u, string? seen = null)
    {
        if (u is { Latest: { Length: > 0 } latest })
        {
            var step = u.State switch
            {
                "available" => "offer",
                "manual" => "page",
                "downloading" => "load",
                "ready" or "installing" => "install",
                "error" => "fail",
                _ => null,
            };
            return step is null ? null : new JsonObject { ["step"] = step, ["version"] = latest, ["progress"] = step == "load" ? u.Progress ?? 0 : null };
        }
        return u is { UpdatedFrom.Length: > 0 } && u.Current != seen
            ? new JsonObject { ["step"] = "done", ["version"] = u.Current, ["progress"] = null }
            : null;
    }

    /// <summary>
    /// Ответ на «проверить обновление» в настройках (mobile/src/VersionLine.tsx): offer - есть новая версия, latest - стоит последняя,
    /// fail - не получилось, off - обновлять нечем, null - служба ещё смотрит. asked - когда спросили (unix, секунды), started - видели,
    /// что служба проверяет, waited - ждали достаточно: служба проверяла только что и второй раз не пошла.
    /// </summary>
    public static string? CheckAnswer(UpdateStatus? u, long asked, bool started, bool waited) => u?.State switch
    {
        "available" or "manual" or "downloading" or "ready" or "installing" => "offer",
        "off" => "off",
        "uptodate" when started || waited || u.CheckedAt >= asked => "latest",
        "error" when started || waited => "fail",
        null or "idle" when waited => "fail",
        _ => null,
    };

    /// <summary>Ключ программы по имени ключа на экране: свой - по имени, переданный мне - по номеру передачи.</summary>
    public static string? KeyId(string name, IEnumerable<string> known, IEnumerable<(int Id, string? Name)> incoming)
    {
        var ids = known.ToHashSet();
        if (ids.Contains(Prefix + name))
        {
            return Prefix + name;
        }
        return incoming.Where(i => i.Name == name).Select(i => SharePrefix + i.Id).FirstOrDefault(ids.Contains);
    }

    /// <summary>Имя ключа для экрана; ключ добавлен вручную или передача неизвестна - пусто.</summary>
    public static string KeyName(string? id, IEnumerable<(int Id, string? Name)> incoming)
    {
        if (id is null || !id.StartsWith(Prefix, StringComparison.Ordinal))
        {
            return "";
        }
        return id.StartsWith(SharePrefix, StringComparison.Ordinal)
            ? incoming.FirstOrDefault(i => SharePrefix + i.Id == id).Name ?? ""
            : id[Prefix.Length..];
    }

    /// <summary>
    /// Память экранов перед показом: вход, оформление и адрес сервера общие с программой. Вошли ещё в прежнем окне - экран сразу
    /// знает человека и его ключи (остальное дочитает с сервера), второй раз входить не нужно.
    /// </summary>
    public static JsonObject AppMemory(string? saved, bool loggedIn, string apiUrl, string? email, string theme, IEnumerable<string> keyNames)
    {
        var app = Parse(saved) ?? new JsonObject { ["themeMode"] = theme == "light" ? "light" : "dark" };
        app["apiUrl"] = apiUrl;
        if (email is { Length: > 0 } && app["lastEmail"]?.ToString() is not { Length: > 0 })
        {
            app["lastEmail"] = email;
        }
        if (loggedIn && app["user"] is not JsonObject)
        {
            app["user"] = new JsonObject
            {
                ["email"] = email ?? "",
                ["role"] = "user",
                ["accounts"] = new JsonArray(keyNames.Where(n => !n.StartsWith("share-", StringComparison.Ordinal))
                    .Select(n => (JsonNode)new JsonObject { ["name"] = n, ["role"] = "user" }).ToArray()),
            };
        }
        return app;
    }

    /// <summary>Номера выбранных ячеек по именам ключей из памяти экранов; мусор пропускается.</summary>
    public static Dictionary<string, int> Cells(string? saved)
    {
        var cells = new Dictionary<string, int>();
        foreach (var (name, value) in Parse(saved) ?? new JsonObject())
        {
            if (value is JsonValue v && v.TryGetValue<int>(out var cell) && cell is >= 1 and <= 999)
            {
                cells[name] = cell;
            }
        }
        return cells;
    }

    public static JsonObject? Parse(string? json)
    {
        try
        {
            return json is { Length: > 0 } ? JsonNode.Parse(json) as JsonObject : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>После такого запроса ключи программы устарели: их выпустили, назвали, передали, отключили.</summary>
    public static bool ChangesKeys(string method, string path) =>
        method != "GET" && KeyPath().IsMatch(path) && !path.EndsWith("/link", StringComparison.Ordinal) && !path.EndsWith("/conf", StringComparison.Ordinal);

    [GeneratedRegex(@"^/v1/(keys|shares|own-cells|orders|admin)(/|$)")]
    private static partial Regex KeyPath();
}
