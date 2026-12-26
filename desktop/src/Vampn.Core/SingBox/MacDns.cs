using System.Net;
using System.Net.Sockets;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Vampn.Core.SingBox;

/// <summary>
/// DNS на Mac, пока включён VPN. macOS спрашивает адреса сайтов у роутера, а роутер в локальной сети: запрос уходит мимо туннеля,
/// и провайдер отвечает по-своему (скрытый сайт не открывается, хотя VPN включён). Поэтому на время VPN системе ставится DNS
/// с адресом снаружи: запросы идут в туннель, и отвечает на них ядро. Прежние настройки лежат в файле, пока их не вернули:
/// если службу прервали, она вернёт их при следующем запуске.
/// </summary>
/// <remarks>Адрес настоящий, а не внутренний адрес туннеля: если вернуть настройки не вышло, интернет без VPN всё равно работает.</remarks>
public sealed class MacDns(string stateFile, Func<string, string[], Task<(int Code, string Output)>> run, Action<string> log)
{
    public const string Address = "1.1.1.1";

    private const string NetworkSetup = "/usr/sbin/networksetup";

    /// <summary>Поставить свой DNS всем включённым сетевым службам. Повторный вызов добавляет только новые (подключили другой адаптер).</summary>
    public async Task ApplyAsync()
    {
        var saved = Load();
        var changed = false;
        var ready = false;
        foreach (var service in Services(await AskAsync(NetworkSetup, "-listallnetworkservices")))
        {
            var (code, text) = await run(NetworkSetup, ["-getdnsservers", service]);
            if (code != 0)
            {
                continue;
            }
            var now = Servers(text);
            if (!saved.ContainsKey(service))
            {
                // сначала запись в файл, потом смена: прервут посередине - будет что вернуть
                saved[service] = now;
                Save(saved);
            }
            if (now is [Address])
            {
                ready = true;
                continue;
            }
            var (set, answer) = await run(NetworkSetup, ["-setdnsservers", service, Address]);
            if (set == 0)
            {
                changed = true;
            }
            else
            {
                log($"DNS для «{service}» не поставлен: {answer.Trim()}");
            }
        }
        if (changed)
        {
            await FlushAsync();
            log("адреса сайтов теперь спрашиваются через VPN");
        }
        else if (!ready)
        {
            log("не удалось направить адреса сайтов через VPN");
        }
    }

    /// <summary>Вернуть настройки, какими они были. Не вышло у какой-то службы - она остаётся в файле до следующего раза.</summary>
    public async Task RestoreAsync()
    {
        var saved = Load();
        if (saved.Count == 0)
        {
            return;
        }
        var known = Services(await AskAsync(NetworkSetup, "-listallnetworkservices"), withDisabled: true);
        foreach (var (service, servers) in saved.ToList())
        {
            // службу удалили из системы - возвращать нечего
            if (known.Count > 0 && !known.Contains(service))
            {
                saved.Remove(service);
                continue;
            }
            var (code, answer) = await run(NetworkSetup, ["-setdnsservers", service, .. servers.Count > 0 ? servers : ["Empty"]]);
            if (code == 0)
            {
                saved.Remove(service);
            }
            else
            {
                log($"DNS для «{service}» не вернулся: {answer.Trim()}");
            }
        }
        Save(saved);
        await FlushAsync();
    }

    /// <summary>DNS самой сети: его ядро спрашивает о том, что идёт напрямую. Системный тут не годится: на время VPN он наш. null - узнать не вышло.</summary>
    public async Task<string?> NetworkServerAsync()
    {
        var route = await AskAsync("/sbin/route", "-n", "get", "default");
        var device = Field(route, "interface");
        if (device is null || device.StartsWith("utun", StringComparison.Ordinal))
        {
            return null;
        }
        // человек вписал свой DNS - он главнее того, что раздал роутер
        if (ServiceOf(await AskAsync(NetworkSetup, "-listnetworkserviceorder"), device) is { } service)
        {
            var own = Load().TryGetValue(service, out var before) ? before : Servers(await AskAsync(NetworkSetup, "-getdnsservers", service));
            if (own.FirstOrDefault(IsIpv4) is { } manual)
            {
                return manual;
            }
        }
        var dhcp = Servers(await AskAsync("/usr/sbin/ipconfig", "getoption", device, "domain_name_server")).FirstOrDefault(IsIpv4);
        return dhcp ?? (Field(route, "gateway") is { } gateway && IsIpv4(gateway) ? gateway : null);
    }

    /// <summary>Имена сетевых служб: первая строка - пояснение, звёздочка впереди - служба выключена.</summary>
    public static List<string> Services(string text, bool withDisabled = false) =>
        Lines(text).Skip(1).Where(l => withDisabled || l[0] != '*').Select(l => l.TrimStart('*')).ToList();

    /// <summary>Адреса из ответа; фраза «There aren't any DNS Servers set» адресов не содержит.</summary>
    public static List<string> Servers(string text) => Lines(text).Where(l => IPAddress.TryParse(l, out _)).ToList();

    /// <summary>Служба, которой принадлежит адаптер: «(1) Wi-Fi», следующая строка «(Hardware Port: Wi-Fi, Device: en0)».</summary>
    public static string? ServiceOf(string text, string device)
    {
        string? name = null;
        foreach (var line in Lines(text))
        {
            if (line.StartsWith("(Hardware Port:", StringComparison.Ordinal))
            {
                if (line.EndsWith($"Device: {device})", StringComparison.Ordinal))
                {
                    return name;
                }
            }
            else if (Regex.Match(line, @"^\((\d+|\*)\)\s+(.+)$") is { Success: true } m)
            {
                name = m.Groups[2].Value;
            }
        }
        return null;
    }

    private static string? Field(string text, string name) =>
        Lines(text).Select(l => l.Split(':', 2)).FirstOrDefault(p => p.Length == 2 && p[0].Trim() == name)?[1].Trim();

    private static bool IsIpv4(string text) => IPAddress.TryParse(text, out var ip) && ip.AddressFamily == AddressFamily.InterNetwork;

    private static IEnumerable<string> Lines(string text) => text.Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0);

    private async Task<string> AskAsync(string file, params string[] args) => await run(file, args) is (0, var text) ? text : "";

    private async Task FlushAsync()
    {
        await run("/usr/bin/dscacheutil", ["-flushcache"]);
        await run("/usr/bin/killall", ["-HUP", "mDNSResponder"]);
    }

    private Dictionary<string, List<string>> Load()
    {
        try
        {
            return File.Exists(stateFile) ? JsonSerializer.Deserialize<Dictionary<string, List<string>>>(File.ReadAllText(stateFile)) ?? new() : new();
        }
        catch (JsonException)
        {
            return new();
        }
    }

    private void Save(Dictionary<string, List<string>> saved)
    {
        if (saved.Count == 0)
        {
            File.Delete(stateFile);
            return;
        }
        File.WriteAllText(stateFile + ".tmp", JsonSerializer.Serialize(saved));
        File.Move(stateFile + ".tmp", stateFile, overwrite: true);
    }
}
