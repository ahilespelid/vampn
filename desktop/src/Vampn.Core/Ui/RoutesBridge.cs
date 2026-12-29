using System.Globalization;
using System.Text.Json.Nodes;
using Vampn.Core.Routing;

namespace Vampn.Core.Ui;

/// <summary>Ключ для выбора на экране: account - имя ключа vampn (экран покажет имя, данное человеком), у чужих VPN пусто.</summary>
/// <remarks>Countries - страны, в которых у ключа есть серверы (NL, DE).</remarks>
public sealed record RouteKey(string Id, string Name, string Account, IReadOnlyCollection<string>? Countries = null);

/// <summary>
/// Экран «Программы и сайты» (mobile/src/screens/RoutesScreen.tsx): один список вместо трёх разделов. Дорога записи - vpn, direct
/// или block. Без окна и службы, поэтому проверяется тестами.
/// </summary>
public static class RoutesBridge
{
    public static JsonObject View(RoutingProfile p, IReadOnlyCollection<RouteKey> keys) => new()
    {
        ["other"] = p.OtherViaVpn,
        ["kill"] = p.KillSwitch,
        ["lan"] = p.LanDirect,
        ["main"] = p.MainKeyId,
        ["keys"] = new JsonArray(keys.Select(k => (JsonNode)new JsonObject { ["id"] = k.Id, ["name"] = k.Name, ["account"] = k.Account, ["countries"] = new JsonArray((k.Countries ?? []).Select(c => (JsonNode)c).ToArray()) }).ToArray()),
        ["rules"] = new JsonArray(p.Rules.Select(r => (JsonNode)new JsonObject
        {
            ["id"] = r.Id,
            ["app"] = r.Kind == RuleKind.App ? r.Value : null,
            ["title"] = Title(r),
            ["way"] = r.Block ? "block" : r.ViaVpn ? "vpn" : "direct",
            ["key"] = keys.Any(k => k.Id == r.KeyId) ? r.KeyId : null,
            ["country"] = r.Country,
        }).ToArray()),
    };

    /// <summary>Черновик для экрана: копия списка и переключателей. До «Сохранить» настройки VPN не меняются.</summary>
    public static RoutingProfile Draft(RoutingProfile p) => new()
    {
        MainKeyId = p.MainKeyId,
        OtherViaVpn = p.OtherViaVpn,
        KillSwitch = p.KillSwitch,
        LanDirect = p.LanDirect,
        Rules = p.Rules.Select(Copy).ToList(),
    };

    /// <summary>Черновик отличается от того, что сохранено.</summary>
    public static bool Changed(RoutingProfile draft, RoutingProfile p) =>
        draft.OtherViaVpn != p.OtherViaVpn || draft.KillSwitch != p.KillSwitch || draft.LanDirect != p.LanDirect
        || !draft.Rules.Select(Mark).SequenceEqual(p.Rules.Select(Mark));

    /// <summary>Сохранить черновик. Основной ключ и ячейки меняют другие экраны, их черновик не трогает.</summary>
    public static void Commit(RoutingProfile draft, RoutingProfile p)
    {
        p.OtherViaVpn = draft.OtherViaVpn;
        p.KillSwitch = draft.KillSwitch;
        p.LanDirect = draft.LanDirect;
        p.Rules = draft.Rules.Select(Copy).ToList();
    }

    private static RouteRule Copy(RouteRule r) =>
        new() { Id = r.Id, Kind = r.Kind, Value = r.Value, Title = r.Title, ViaVpn = r.ViaVpn, KeyId = r.KeyId, Country = r.Country, Block = r.Block };

    private static (RuleKind, string, bool, string?, string?, bool) Mark(RouteRule r) => (r.Kind, r.Value, r.ViaVpn, r.KeyId, r.Country, r.Block);

    public static void Set(RoutingProfile p, JsonObject d)
    {
        p.OtherViaVpn = Flag(d, "other") ?? p.OtherViaVpn;
        // «Только через VPN» и «домашняя сеть напрямую» включены всегда (AppState.Migrate), экран их больше не меняет
    }

    /// <summary>Сменить дорогу записи. Ключ и страна меняются, только если названы: null - как у всего VPN.</summary>
    public static void SetRule(RoutingProfile p, JsonObject d)
    {
        if (p.Rules.FirstOrDefault(r => r.Id == d["id"]?.ToString()) is not { } rule)
        {
            return;
        }
        SetWay(rule, d["way"]?.ToString());
        if (d.ContainsKey("key"))
        {
            rule.KeyId = d["key"]?.ToString();
        }
        if (d.ContainsKey("country"))
        {
            rule.Country = CountryOf(d["country"]?.ToString());
        }
    }

    public static void Remove(RoutingProfile p, string id) => p.Rules.RemoveAll(r => r.Id == id);

    /// <summary>Весь список через VPN или напрямую. Закрытое остаётся закрытым.</summary>
    public static void SetAll(RoutingProfile p, bool viaVpn)
    {
        foreach (var r in p.Rules.Where(r => !r.Block))
        {
            r.ViaVpn = viaVpn;
        }
    }

    /// <summary>Сайты и адреса из одного поля. Возвращает то, что не разобралось.</summary>
    public static List<string> AddText(RoutingProfile p, string text, string? way, string? country = null)
    {
        var bad = new List<string>();
        foreach (var raw in text.Split(['\n', ',', ';', ' ', '\t'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            if (RuleValues.NormalizeCidr(raw) is { } address)
            {
                Add(p, new RouteRule { Kind = RuleKind.Address, Value = address }, way, country);
            }
            else if (RuleValues.NormalizeDomain(raw) is { } site)
            {
                // адрес копируют из браузера с www, а имеют в виду весь сайт
                var whole = site.StartsWith("www.", StringComparison.Ordinal) && site.IndexOf('.', 4) > 0 ? site[4..] : site;
                Add(p, new RouteRule { Kind = RuleKind.Site, Value = whole }, way, country);
            }
            else
            {
                bad.Add(raw);
            }
        }
        return bad;
    }

    public static void AddApp(RoutingProfile p, string path, string? name, string? way, string? country = null) =>
        Add(p, new RouteRule { Kind = RuleKind.App, Value = path, Title = name is { Length: > 0 } ? name : RuleValues.AppTitle(path) }, way, country);

    /// <summary>Уже есть в списке - меняются только дорога и страна: второй такой записи не бывает.</summary>
    private static void Add(RoutingProfile p, RouteRule rule, string? way, string? country)
    {
        var known = p.Rules.FirstOrDefault(r => r.Kind == rule.Kind && string.Equals(r.Value, rule.Value, StringComparison.OrdinalIgnoreCase));
        if (known is null)
        {
            p.Rules.Add(rule);
        }
        SetWay(known ?? rule, way);
        (known ?? rule).Country = CountryOf(country);
    }

    private static string? CountryOf(string? text) =>
        text is { Length: 2 } code && code.All(char.IsAsciiLetterUpper) ? code : null;

    private static void SetWay(RouteRule rule, string? way)
    {
        if (way is not ("vpn" or "direct" or "block"))
        {
            return;
        }
        rule.Block = way == "block";
        rule.ViaVpn = way != "direct";
    }

    private static string Title(RouteRule r)
    {
        switch (r.Kind)
        {
            case RuleKind.App:
                return r.Title is { Length: > 0 } title ? title : RuleValues.AppTitle(r.Value);
            case RuleKind.Site:
                try
                {
                    return new IdnMapping().GetUnicode(r.Value);
                }
                catch (ArgumentException)
                {
                    return r.Value;
                }
            default:
                // один адрес - без «/32»: человек его так и вводил
                return r.Value.EndsWith("/32", StringComparison.Ordinal) && !r.Value.Contains(':') ? r.Value[..^3] : r.Value;
        }
    }

    private static bool? Flag(JsonObject d, string name) => d[name] is JsonValue v && v.TryGetValue<bool>(out var on) ? on : null;
}
