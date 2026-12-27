using System.Text.Json.Nodes;

namespace Vampn.Core.SingBox;

/// <summary>
/// Проверка «жив ли сервер ключа»: запрос через этот сервер к одному из адресов ниже, хватает ответа любого.
/// Адреса только числом и только https:
/// - ядро (endpoint awg) не умеет открывать адрес по имени, такая проверка проваливается мгновенно при живом туннеле;
/// - адрес http:// ядро само подменяет на свой адрес по умолчанию (а он - имя).
/// Адреса принадлежат разным компаниям в разных частях света: сервер ключа может стоять где угодно, и один недоступный
/// из его сети адрес не должен объявлять сервер мёртвым. Сертификаты этих узлов выписаны на сами IP-адреса.
/// </summary>
public static class HealthProbe
{
    public static readonly IReadOnlyList<string> Urls =
    [
        "https://1.1.1.1/",                    // Cloudflare
        "https://8.8.8.8/",                    // Google
        "https://9.9.9.9/",                    // Quad9
        "https://223.5.5.5/",                  // Alibaba (для серверов в Азии)
        "https://[2606:4700:4700::1111]/",     // Cloudflare, IPv6 (для ключей только с IPv6)
        "https://[2001:4860:4860::8888]/",     // Google, IPv6
    ];

    /// <summary>Срок одной проверки. Ядро читает его как 16-битное число: больше 32767 мс задавать нельзя.</summary>
    public const int TimeoutMs = 3000;

    /// <summary>Сначала спрашиваем адрес, ответивший в прошлый раз; остальные подключаются, если он молчит дольше этого.</summary>
    public const int StaggerMs = 800;

    /// <summary>Порядок адресов для сервера: ответивший в прошлый раз - первым.</summary>
    public static List<string> Order(string? lastGood)
    {
        var list = Urls.ToList();
        if (lastGood is not null && list.Remove(lastGood))
        {
            list.Insert(0, lastGood);
        }
        return list;
    }
}

/// <summary>Когда проверять сервер запросом, а когда хватает того, что через него и так идут данные.</summary>
public static class HealthPolicy
{
    /// <summary>Данные через сервер приходили не раньше этого срока - сервер жив, проверка не нужна (соединения опрашиваются раз в 2 с).</summary>
    public static readonly TimeSpan Fresh = TimeSpan.FromSeconds(5);

    /// <summary>Сколько помнится, что сервером пользовались или что в журнале ядра были признаки неполадок.</summary>
    public static readonly TimeSpan Recent = TimeSpan.FromSeconds(20);

    /// <summary>Проверка провалилась: следующая - через столько после неё (а не через обычный срок).</summary>
    public static readonly TimeSpan RetryEvery = TimeSpan.FromSeconds(2);

    /// <summary>Сервером пользуются, а данные через него не приходят.</summary>
    public static readonly TimeSpan BusyProbeEvery = TimeSpan.FromSeconds(6);

    /// <summary>Сервером никто не пользуется: проверяем редко, чтобы не тратить трафик впустую.</summary>
    public static readonly TimeSpan IdleProbeEvery = TimeSpan.FromSeconds(60);

    /// <summary>Ключ идёт «напрямую»: его серверы проверяются часто, чтобы вернуться в туннель как можно раньше.</summary>
    public static readonly TimeSpan DirectProbeEvery = TimeSpan.FromSeconds(5);

    /// <summary>
    /// Сколько кругов подряд не должен ответить ни один сервер ключа, чтобы пустить его «напрямую» (kill switch выключен).
    /// На запасной сервер служба уходит раньше, в первом же круге: свой промолчал дважды, а запасной ответил.
    /// </summary>
    public const int FailsToDirect = 2;

    /// <summary>
    /// Нужна ли проверка запросом сейчас.
    /// received - через сервер только что приходили данные; tried - им недавно пользовались (открывали соединения, отправляли)
    /// или были признаки неполадок; fails - сколько проверок подряд уже провалилось; sinceProbe - сколько прошло
    /// с конца прошлой проверки (null - не проверяли).
    /// </summary>
    public static bool ShouldProbe(bool received, bool tried, int fails, TimeSpan? sinceProbe)
    {
        if (received)
        {
            return false;
        }
        if (sinceProbe is not { } since)
        {
            return true;
        }
        if (fails > 0)
        {
            return since >= RetryEvery;
        }
        return since >= (tried ? BusyProbeEvery : IdleProbeEvery);
    }

    /// <summary>
    /// Строка журнала ядра говорит о неполадке со связью (не ответил DNS, соединение не открылось за срок): повод проверить
    /// серверы ключей сразу. Это только повод для проверки, приговор выносит сама проверка.
    /// </summary>
    public static bool IsTroubleLine(string? line)
    {
        if (string.IsNullOrEmpty(line))
        {
            return false;
        }
        if (line.Contains("dns: exchange failed", StringComparison.Ordinal))
        {
            return true;
        }
        return line.Contains("open connection to", StringComparison.Ordinal)
            && (line.Contains("timeout", StringComparison.OrdinalIgnoreCase)
                || line.Contains("timed out", StringComparison.OrdinalIgnoreCase)
                || line.Contains("deadline exceeded", StringComparison.OrdinalIgnoreCase));
    }
}

/// <summary>
/// Что видно по соединениям ядра (ответ его API /connections): через какой сервер недавно приходили данные
/// и каким сервером недавно пользовались. Соединение числится за каждым звеном своей цепочки (сервер и группа ключа).
/// </summary>
public sealed class TrafficWatch
{
    private Dictionary<string, (long Up, long Down)> _seen = new();
    private readonly Dictionary<string, DateTime> _received = new();
    private readonly Dictionary<string, DateTime> _tried = new();

    /// <summary>Новый снимок соединений. Счётчики у соединения растут с его открытия; сравниваем с прошлым снимком.</summary>
    public void Feed(JsonNode? connections, DateTime now)
    {
        var next = new Dictionary<string, (long Up, long Down)>();
        if (connections is JsonArray list)
        {
            foreach (var item in list)
            {
                if (item is not JsonObject c || c["id"]?.ToString() is not { Length: > 0 } id || c["chains"] is not JsonArray chains)
                {
                    continue;
                }
                var up = Number(c["upload"]);
                var down = Number(c["download"]);
                next[id] = (up, down);
                var known = _seen.TryGetValue(id, out var before);
                var gotData = known ? down > before.Down : down > 0;
                var used = !known || up > before.Up;
                if (!gotData && !used)
                {
                    continue;
                }
                foreach (var link in chains)
                {
                    if (link?.ToString() is not { Length: > 0 } tag)
                    {
                        continue;
                    }
                    if (gotData)
                    {
                        _received[tag] = now;
                    }
                    if (used)
                    {
                        _tried[tag] = now;
                    }
                }
            }
        }
        _seen = next;
    }

    /// <summary>Через сервер приходили данные не раньше, чем within назад.</summary>
    public bool Received(string tag, DateTime now, TimeSpan within) => _received.TryGetValue(tag, out var at) && now - at <= within;

    /// <summary>Сервером пользовались (открывали соединение или отправляли) не раньше, чем within назад.</summary>
    public bool Tried(string tag, DateTime now, TimeSpan within) => _tried.TryGetValue(tag, out var at) && now - at <= within;

    /// <summary>
    /// Сеть сменилась: отметки «через сервер шли данные» относятся к прежней сети. Счётчики соединений остаются,
    /// иначе соединения, пережившие смену сети, сошли бы за новые и вернули отметки.
    /// </summary>
    public void Forget()
    {
        _received.Clear();
        _tried.Clear();
    }

    /// <summary>Ядро перезапущено: прежние соединения и отметки больше ничего не значат.</summary>
    public void Reset()
    {
        _seen = new();
        Forget();
    }

    private static long Number(JsonNode? node)
    {
        if (node is JsonValue v)
        {
            if (v.TryGetValue<long>(out var l))
            {
                return l;
            }
            if (v.TryGetValue<double>(out var d))
            {
                return (long)d;
            }
        }
        return 0;
    }
}
