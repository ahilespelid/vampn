using System.Text.Json.Nodes;
using Vampn.Core.Keys;
using Vampn.Core.Routing;

namespace Vampn.Core.SingBox;

/// <summary>Настройки сборки конфига ядра.</summary>
public sealed record BuildOptions
{
    /// <summary>Адрес API vampn: он всегда идёт напрямую, чтобы управление работало, даже когда VPN не пропускает трафик.</summary>
    public string ApiHost { get; init; } = "vamp.new.litewms.ru";

    /// <summary>DNS для того, что идёт напрямую (и для адресов самих VPN-серверов).</summary>
    public string DirectDns { get; init; } = "77.88.8.8";

    /// <summary>Под какую систему правила программ: пути Windows (без учёта регистра) или .app macOS.</summary>
    public bool Windows { get; init; } = OperatingSystem.IsWindows();

    public string LogLevel { get; init; } = "info";
}

/// <summary>
/// Группа ключа в ядре: selector с серверами ключа по порядку (основной первым). Служба держит первый живой и,
/// если он перестал отвечать, переключает на следующий (при выключенном kill switch последним идёт «напрямую»).
/// </summary>
public sealed record CoreGroup(string Tag, string KeyId, string KeyName, List<string> Members, List<string> Labels, bool DirectFallback);

public sealed record BuildResult(JsonObject Config, List<CoreGroup> Groups, List<string> Warnings);

/// <summary>
/// Конфиг ядра sing-box (amnezia-box) из ключей и маршрутов.
/// Порядок правил: блокировки → сайты → адреса → локальная сеть → программы → всё остальное.
/// Сайт или адрес важнее программы: «youtube.com через ключ Б» сработает и в браузере, который сам идёт напрямую.
/// </summary>
public static class ConfigBuilder
{
    public const string TunName = "vampn";
    public const string DirectTag = "direct";
    public const string DnsDirectTag = "dns-direct";

    private enum TargetKind
    {
        Direct,
        Block,
        Key,
    }

    private readonly record struct Target(TargetKind Kind, string? KeyId);

    public static BuildResult Build(IReadOnlyList<VpnKey> keys, RoutingProfile profile, BuildOptions? options = null)
    {
        options ??= new BuildOptions();
        var warnings = new List<string>();
        var usable = keys.Where(k => k.Enabled && k.Servers.Count > 0).ToList();
        var byId = usable.ToDictionary(k => k.Id);
        var main = profile.MainKeyId is { } m && byId.ContainsKey(m) ? m : usable.FirstOrDefault()?.Id;
        if (profile.MainKeyId is { } wanted && !byId.ContainsKey(wanted) && main is not null)
        {
            warnings.Add($"Основной ключ недоступен - вместо него «{byId[main].Name}».");
        }

        Target NoKey()
        {
            return profile.KillSwitch ? new Target(TargetKind.Block, null) : new Target(TargetKind.Direct, null);
        }

        Target ForRule(RouteRule r)
        {
            if (r.Block)
            {
                return new Target(TargetKind.Block, null);
            }
            if (!r.ViaVpn)
            {
                return new Target(TargetKind.Direct, null);
            }
            if (r.KeyId is { } k && byId.ContainsKey(k))
            {
                return new Target(TargetKind.Key, k);
            }
            if (r.KeyId is not null)
            {
                warnings.Add($"Ключ записи «{r.Title ?? r.Value}» недоступен - она идёт основным ключом.");
            }
            return main is not null ? new Target(TargetKind.Key, main) : NoKey();
        }

        var other = profile.OtherViaVpn
            ? (main is not null ? new Target(TargetKind.Key, main) : NoKey())
            : new Target(TargetKind.Direct, null);
        if (main is null && (profile.OtherViaVpn || profile.Rules.Any(r => r.ViaVpn && !r.Block)))
        {
            warnings.Add(profile.KillSwitch
                ? "Нет ни одного ключа: то, что должно идти через VPN, заблокировано (kill switch)."
                : "Нет ни одного ключа: то, что должно идти через VPN, идёт напрямую.");
        }

        // Записи с проверенными значениями и их целями.
        var rules = new List<(RouteRule Rule, string Value, Target Target)>();
        foreach (var r in profile.Rules)
        {
            var value = r.Kind switch
            {
                RuleKind.Site => RuleValues.NormalizeDomain(r.Value),
                RuleKind.Address => RuleValues.NormalizeCidr(r.Value),
                _ => r.Value.Trim().Length > 0 ? RuleValues.AppRegex(r.Value, options.Windows) : null,
            };
            if (value is null)
            {
                warnings.Add($"Запись «{r.Value}» пропущена: это не {(r.Kind == RuleKind.Site ? "домен" : r.Kind == RuleKind.Address ? "IP или подсеть" : "программа")}.");
                continue;
            }
            rules.Add((r, value, ForRule(r)));
        }

        // Ключи, которые реально нужны, по порядку списка ключей: k0, k1, ...
        var used = new HashSet<string>(rules.Where(x => x.Target.Kind == TargetKind.Key).Select(x => x.Target.KeyId!));
        if (other.Kind == TargetKind.Key)
        {
            used.Add(other.KeyId!);
        }
        var tagOf = new Dictionary<string, string>();
        var endpoints = new JsonArray();
        var outbounds = new JsonArray { new JsonObject { ["type"] = "direct", ["tag"] = DirectTag } };
        var groups = new List<CoreGroup>();
        var n = 0;
        foreach (var key in usable.Where(k => used.Contains(k.Id)))
        {
            var tag = "k" + n++;
            tagOf[key.Id] = tag;
            var members = new List<string>();
            var labels = new List<string>();
            var ordered = key.Servers.Select((s, i) => (s, i)).OrderBy(x => x.s.Primary ? 0 : 1).ThenBy(x => x.i).Select(x => x.s).ToList();
            // выбрана ячейка у ключа: только она, без перехода на запасные; её сейчас нет - все ячейки, как «авто»
            if (profile.KeyCells is { } keyCells && keyCells.TryGetValue(key.Id, out var pinnedCell))
            {
                var pinned = ordered.Where(x => x.Cell == pinnedCell).ToList();
                if (pinned.Count > 0)
                {
                    ordered = pinned;
                }
                else
                {
                    warnings.Add($"У ключа «{key.Name}» выбрана ячейка {pinnedCell}, но её сейчас нет (сервер не отвечает или её убрали) - ключ идёт автоматически.");
                }
            }
            for (var i = 0; i < ordered.Count; i++)
            {
                var server = ordered[i];
                var stag = $"{tag}-{i}";
                var ob = (JsonObject)server.Outbound.DeepClone();
                ob["tag"] = stag;
                (server.IsEndpoint ? endpoints : outbounds).Add(ob);
                members.Add(stag);
                labels.Add(server.Label);
            }
            if (!profile.KillSwitch)
            {
                members.Add(DirectTag);
                labels.Add("напрямую");
            }
            var selectorMembers = new JsonArray();
            foreach (var mtag in members)
            {
                selectorMembers.Add(mtag);
            }
            outbounds.Add(new JsonObject
            {
                ["type"] = "selector",
                ["tag"] = tag,
                ["outbounds"] = selectorMembers,
                ["default"] = members[0],
                ["interrupt_exist_connections"] = true,
            });
            groups.Add(new CoreGroup(tag, key.Id, key.Name, members, labels, !profile.KillSwitch));
        }

        string TagFor(Target t) => t.Kind switch
        {
            TargetKind.Key => tagOf[t.KeyId!],
            _ => DirectTag,
        };

        // ---------- DNS ----------
        var dnsServers = new JsonArray { new JsonObject { ["type"] = "udp", ["tag"] = DnsDirectTag, ["server"] = options.DirectDns } };
        var dnsTagOf = new Dictionary<string, string>();
        string DnsFor(Target t)
        {
            if (t.Kind != TargetKind.Key)
            {
                return DnsDirectTag;
            }
            var key = byId[t.KeyId!];
            var tag = tagOf[key.Id];
            if (!dnsTagOf.TryGetValue(tag, out var dtag))
            {
                dtag = "dns-" + tag;
                dnsTagOf[tag] = dtag;
                var server = key.Servers.FirstOrDefault(s => s.Primary)?.Dns ?? key.Servers[0].Dns ?? "1.1.1.1";
                dnsServers.Add(new JsonObject { ["type"] = "tcp", ["tag"] = dtag, ["server"] = server, ["detour"] = tag });
            }
            return dtag;
        }

        var dnsRules = new JsonArray
        {
            new JsonObject { ["domain"] = new JsonArray(options.ApiHost), ["server"] = DnsDirectTag },
        };
        var siteRules = rules.Where(x => x.Rule.Kind == RuleKind.Site).ToList();
        var blockedSites = Distinct(siteRules.Where(x => x.Target.Kind == TargetKind.Block).Select(x => x.Value));
        if (blockedSites.Count > 0)
        {
            dnsRules.Add(new JsonObject { ["domain_suffix"] = Arr(blockedSites), ["action"] = "reject" });
        }
        foreach (var (target, values) in GroupByTarget(siteRules.Where(x => x.Target.Kind != TargetKind.Block)))
        {
            dnsRules.Add(new JsonObject { ["domain_suffix"] = Arr(values), ["server"] = DnsFor(target) });
        }
        var dnsFinal = DnsFor(other);

        // ---------- маршруты ----------
        var routeRules = new JsonArray
        {
            new JsonObject { ["action"] = "sniff" },
            new JsonObject { ["protocol"] = "dns", ["action"] = "hijack-dns" },
            new JsonObject { ["domain"] = new JsonArray(options.ApiHost), ["outbound"] = DirectTag },
        };
        var seen = new HashSet<string>();

        // 1. блокировки любого раздела
        var blocked = rules.Where(x => x.Target.Kind == TargetKind.Block).ToList();
        AddMatch(routeRules, "domain_suffix", Fresh(blocked.Where(x => x.Rule.Kind == RuleKind.Site), seen), action: "reject");
        AddMatch(routeRules, "ip_cidr", Fresh(blocked.Where(x => x.Rule.Kind == RuleKind.Address), seen), action: "reject");
        AddMatch(routeRules, "process_path_regex", Fresh(blocked.Where(x => x.Rule.Kind == RuleKind.App), seen), action: "reject");

        // 2. сайты, 3. адреса
        foreach (var kind in new[] { RuleKind.Site, RuleKind.Address })
        {
            var field = kind == RuleKind.Site ? "domain_suffix" : "ip_cidr";
            foreach (var (target, values) in GroupByTarget(rules.Where(x => x.Rule.Kind == kind && x.Target.Kind != TargetKind.Block)))
            {
                AddMatch(routeRules, field, Fresh(values, seen), outbound: TagFor(target));
            }
        }

        // 4. локальная сеть напрямую
        if (profile.LanDirect)
        {
            routeRules.Add(new JsonObject { ["ip_is_private"] = true, ["outbound"] = DirectTag });
        }

        // 5. программы
        foreach (var (target, values) in GroupByTarget(rules.Where(x => x.Rule.Kind == RuleKind.App && x.Target.Kind != TargetKind.Block)))
        {
            AddMatch(routeRules, "process_path_regex", Fresh(values, seen), outbound: TagFor(target));
        }

        // 6. всё остальное
        if (other.Kind == TargetKind.Block)
        {
            routeRules.Add(new JsonObject { ["network"] = new JsonArray("tcp", "udp"), ["action"] = "reject" });
        }

        var config = new JsonObject
        {
            ["log"] = new JsonObject { ["level"] = options.LogLevel, ["timestamp"] = true },
            ["dns"] = new JsonObject
            {
                ["servers"] = dnsServers,
                ["rules"] = dnsRules,
                ["final"] = dnsFinal,
                ["strategy"] = "prefer_ipv4",
            },
            ["inbounds"] = new JsonArray(new JsonObject
            {
                ["type"] = "tun",
                ["tag"] = "tun-in",
                ["interface_name"] = TunName,
                ["address"] = new JsonArray("172.19.0.1/30", "fdfe:dcba:9876::1/126"),
                ["mtu"] = 1500,
                ["auto_route"] = true,
                ["strict_route"] = true,
                ["stack"] = "mixed",
            }),
            ["outbounds"] = outbounds,
            ["route"] = new JsonObject
            {
                ["rules"] = routeRules,
                ["final"] = other.Kind == TargetKind.Key ? TagFor(other) : DirectTag,
                ["auto_detect_interface"] = true,
                ["default_domain_resolver"] = DnsDirectTag,
            },
        };
        if (endpoints.Count > 0)
        {
            config["endpoints"] = endpoints;
        }
        return new BuildResult(config, groups, warnings.Distinct().ToList());
    }

    private static IEnumerable<(Target Target, List<string> Values)> GroupByTarget(IEnumerable<(RouteRule Rule, string Value, Target Target)> items)
    {
        var order = new List<Target>();
        var map = new Dictionary<Target, List<string>>();
        foreach (var (_, value, target) in items)
        {
            if (!map.TryGetValue(target, out var list))
            {
                list = new List<string>();
                map[target] = list;
                order.Add(target);
            }
            list.Add(value);
        }
        return order.Select(t => (t, map[t]));
    }

    /// <summary>Значения, которых ещё не было выше: при повторе запись выше главнее.</summary>
    private static List<string> Fresh(IEnumerable<(RouteRule Rule, string Value, Target Target)> items, HashSet<string> seen) =>
        Fresh(items.Select(x => x.Value), seen);

    private static List<string> Fresh(IEnumerable<string> values, HashSet<string> seen)
    {
        var list = new List<string>();
        foreach (var v in values)
        {
            if (seen.Add(v.ToLowerInvariant()))
            {
                list.Add(v);
            }
        }
        return list;
    }

    private static void AddMatch(JsonArray rules, string field, List<string> values, string? outbound = null, string? action = null)
    {
        if (values.Count == 0)
        {
            return;
        }
        var rule = new JsonObject { [field] = Arr(values) };
        if (action is not null)
        {
            rule["action"] = action;
        }
        else
        {
            rule["outbound"] = outbound;
        }
        rules.Add(rule);
    }

    private static List<string> Distinct(IEnumerable<string> values) => values.Distinct(StringComparer.OrdinalIgnoreCase).ToList();

    private static JsonArray Arr(IEnumerable<string> values)
    {
        var arr = new JsonArray();
        foreach (var v in values)
        {
            arr.Add(v);
        }
        return arr;
    }
}
