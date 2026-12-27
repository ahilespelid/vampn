using System.Text.Json.Nodes;
using Vampn.Core.Keys;
using Vampn.Core.Routing;

namespace Vampn.Core.SingBox;

/// <summary>Настройки сборки конфига ядра.</summary>
public sealed record BuildOptions
{
    /// <summary>Адрес API vampn: он всегда идёт напрямую, чтобы управление работало, даже когда VPN не пропускает трафик.</summary>
    public string ApiHost { get; init; } = "vamp.new.litewms.ru";

    /// <summary>
    /// Свой DNS (IP-адрес) для того, что идёт напрямую, и для адресов самих VPN-серверов. Пусто - DNS той сети, в которой
    /// сейчас компьютер (как без VPN): он есть в любой стране и сети и меняется сам при переезде в другую сеть.
    /// </summary>
    public string? DirectDns { get; init; }

    /// <summary>Под какую систему правила программ: пути Windows (без учёта регистра) или .app macOS.</summary>
    public bool Windows { get; init; } = OperatingSystem.IsWindows();

    public string LogLevel { get; init; } = "info";
}

/// <summary>
/// Группа ключа в ядре: selector с серверами ключа по порядку (основной первым). Служба держит первый живой и,
/// если он перестал отвечать, переключает на следующий (при выключенном kill switch последним идёт «напрямую»).
/// </summary>
/// <remarks>
/// DnsMask - бит ключа в режиме DNS ядра (0 - ключ в режимах не участвует). Когда ключ уходит «напрямую», служба включает
/// режим с этим битом, и имена ключа начинает разрешать DNS сети, а не DNS за туннелем.
/// </remarks>
public sealed record CoreGroup(string Tag, string KeyId, string KeyName, List<string> Members, List<string> Labels, bool DirectFallback, int DnsMask = 0);

public sealed record BuildResult(JsonObject Config, List<CoreGroup> Groups, List<string> Warnings);

/// <summary>
/// Конфиг ядра sing-box (amnezia-box) из ключей и маршрутов.
/// Порядок правил: блокировки → сайты → адреса → локальная сеть → программы → всё остальное.
/// Сайт или адрес важнее программы: «youtube.com через ключ Б» сработает и в браузере, который сам идёт напрямую.
/// </summary>
public static class ConfigBuilder
{
    /// <summary>Имя сетевого адаптера в Windows. macOS своих имён не разрешает (только utunN): там его выбирает ядро.</summary>
    public const string TunName = "vampn";
    public const string DirectTag = "direct";
    public const string DnsDirectTag = "dns-direct";

    /// <summary>
    /// Поколение конфига. Растёт, когда меняется то, как он собирается: окно по нему видит, что включённый VPN работает
    /// на конфиге прежней сборки (например, после обновления), и собирает его заново.
    /// </summary>
    public const int Revision = 8;

    /// <summary>Сколько ключей могут участвовать в режимах DNS (режимов - два в этой степени). Остальным DNS не переключается.</summary>
    public const int MaxDnsBits = 6;

    /// <summary>
    /// Режим DNS ядра (clash_mode): «vpn» - все ключи идут через свои серверы; «dN» - ключи с битами числа N сейчас идут
    /// «напрямую», и их имена разрешает DNS сети.
    /// </summary>
    public static string ModeName(int mask) => mask == 0 ? "vpn" : "d" + mask;

    /// <summary>Имена локальной сети: их знает только DNS самой сети (роутер, принтер, корпоративные адреса).</summary>
    private static readonly string[] LanNames =
    [
        "lan", "home", "internal", "intranet", "corp", "private", "localdomain", "local", "home.arpa",
        "10.in-addr.arpa", "168.192.in-addr.arpa", "254.169.in-addr.arpa",
        "16.172.in-addr.arpa", "17.172.in-addr.arpa", "18.172.in-addr.arpa", "19.172.in-addr.arpa", "20.172.in-addr.arpa",
        "21.172.in-addr.arpa", "22.172.in-addr.arpa", "23.172.in-addr.arpa", "24.172.in-addr.arpa", "25.172.in-addr.arpa",
        "26.172.in-addr.arpa", "27.172.in-addr.arpa", "28.172.in-addr.arpa", "29.172.in-addr.arpa", "30.172.in-addr.arpa",
        "31.172.in-addr.arpa",
    ];

    private enum TargetKind
    {
        Direct,
        Block,
        Key,
    }

    private readonly record struct Target(TargetKind Kind, string? KeyId, string? Country = null);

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
            var id = r.KeyId is { } k && byId.ContainsKey(k) ? k : main;
            if (r.KeyId is not null && id != r.KeyId)
            {
                warnings.Add($"Ключ записи «{r.Title ?? r.Value}» недоступен - она идёт основным ключом.");
            }
            if (id is null)
            {
                return NoKey();
            }
            if (r.Country is { Length: > 0 } country)
            {
                if (byId[id].Servers.Any(x => x.Country == country))
                {
                    return new Target(TargetKind.Key, id, country);
                }
                warnings.Add($"Для записи «{r.Title ?? r.Value}» выбрана страна {country}, но серверов в ней сейчас нет - она идёт вместе со всем VPN.");
            }
            return new Target(TargetKind.Key, id);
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
        // У ключа своя группа на каждую выбранную страну; первой - группа без страны, она и есть «весь VPN» этого ключа.
        var used = rules.Select(x => x.Target).Append(other).Where(x => x.Kind == TargetKind.Key).Distinct().ToList();
        var tagOf = new Dictionary<Target, string>();
        var endpoints = new JsonArray();
        var outbounds = new JsonArray { new JsonObject { ["type"] = "direct", ["tag"] = DirectTag } };
        var groups = new List<CoreGroup>();
        var serversOf = new Dictionary<Target, List<KeyServer>>();
        var n = 0;
        foreach (var key in usable.Where(k => used.Any(t => t.KeyId == k.Id)))
        {
            var keyTag = "k" + n++;
            // Сервер ключа в конфиге один, сколько бы стран ни выбрали: два подключения одним ключом к одному серверу мешали бы друг другу.
            var serverTags = new Dictionary<KeyServer, string>(ReferenceEqualityComparer.Instance);
            foreach (var target in used.Where(t => t.KeyId == key.Id).OrderBy(t => t.Country is null ? 0 : 1))
            {
                var tag = target.Country is null ? keyTag : $"{keyTag}-{target.Country}";
                tagOf[target] = tag;
                var members = new List<string>();
                var labels = new List<string>();
                var ordered = ServerOrder(key, target.Country);
                serversOf[target] = ordered;
                foreach (var server in ordered)
                {
                    if (!serverTags.TryGetValue(server, out var stag))
                    {
                        stag = $"{keyTag}-{serverTags.Count}";
                        serverTags[server] = stag;
                        var ob = (JsonObject)server.Outbound.DeepClone();
                        ob["tag"] = stag;
                        (server.IsEndpoint ? endpoints : outbounds).Add(ob);
                    }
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
                groups.Add(new CoreGroup(tag, key.Id, target.Country is null ? key.Name : $"{key.Name} · {target.Country}", members, labels, !profile.KillSwitch));
            }
        }

        // Порядок серверов: что выбрал человек, потом та же страна, потом остальные. Выбранная страна замолчала целиком (блокировка,
        // авария) - интернет не должен пропасть: работа идёт через другую, а служба возвращает на выбранный сервер, как только он ожил.
        List<KeyServer> ServerOrder(VpnKey key, string? country)
        {
            var ordered = key.Servers.OrderBy(x => x.Primary ? 0 : 1).ToList();
            if (country is null && profile.KeyCells is { } keyCells && keyCells.TryGetValue(key.Id, out var pinnedCell))
            {
                if (ordered.FirstOrDefault(x => x.Cell == pinnedCell) is not { } pinned)
                {
                    warnings.Add($"У ключа «{key.Name}» выбрана ячейка {pinnedCell}, но её сейчас нет (сервер не отвечает или её убрали) - ключ идёт автоматически.");
                    return ordered;
                }
                return [.. ordered.OrderBy(x => ReferenceEquals(x, pinned) ? 0 : pinned.Country is not null && x.Country == pinned.Country ? 1 : 2)];
            }
            return country is null ? ordered : [.. ordered.OrderBy(x => x.Country == country ? 0 : 1)];
        }

        string TagFor(Target t) => t.Kind switch
        {
            TargetKind.Key => tagOf[t],
            _ => DirectTag,
        };

        // ---------- DNS ----------
        // Напрямую - DNS той сети, в которой сейчас компьютер (type local), как без VPN: он есть в любой стране и сети,
        // знает имена этой сети и страницу входа в гостевой Wi-Fi и сам меняется при переезде. Задан свой адрес - запросы идут на него.
        var dnsServers = new JsonArray
        {
            System.Net.IPAddress.TryParse(options.DirectDns?.Trim(), out var ownDns)
                ? new JsonObject { ["type"] = "udp", ["tag"] = DnsDirectTag, ["server"] = ownDns.ToString() }
                : new JsonObject { ["type"] = "local", ["tag"] = DnsDirectTag },
        };

        // Имена для прямых соединений: и IPv4, и IPv6 - что умеет сеть. Имена для ключа, в туннеле которого IPv6 нет, - только IPv4:
        // иначе программы получают IPv6-адрес, идут на него через ключ и упираются в стену.
        const string bothFamilies = "prefer_ipv4";
        string StrategyOf(Target t)
        {
            var servers = serversOf[t];
            if (!servers.All(HasIpv6))
            {
                return "ipv4_only";
            }
            return servers.All(HasIpv4) ? bothFamilies : "ipv6_only";
        }

        var dnsTagOf = new Dictionary<string, string>();
        string DnsFor(Target t)
        {
            if (t.Kind != TargetKind.Key)
            {
                return DnsDirectTag;
            }
            var tag = tagOf[t];
            if (!dnsTagOf.TryGetValue(tag, out var dtag))
            {
                dtag = "dns-" + tag;
                dnsTagOf[tag] = dtag;
                var server = serversOf[t].FirstOrDefault(s => s.Primary)?.Dns ?? serversOf[t][0].Dns ?? "1.1.1.1";
                dnsServers.Add(new JsonObject { ["type"] = "tcp", ["tag"] = dtag, ["server"] = server, ["detour"] = tag });
            }
            return dtag;
        }

        var siteRules = rules.Where(x => x.Rule.Kind == RuleKind.Site).ToList();
        var siteTargets = GroupByTarget(siteRules.Where(x => x.Target.Kind != TargetKind.Block)).ToList();

        // Имена программам отдаёт общий DNS, и какая программа спросила, ядро не знает. Поэтому, когда всё остальное идёт напрямую,
        // а какая-то программа через ключ, имя, которого DNS сети не отдал (провайдер скрывает сайт), переспрашивается через ключ:
        // иначе сайт не откроется и в этой программе.
        var askKey = other.Kind == TargetKind.Key
            ? (Target?)null
            : rules.Where(x => x.Rule.Kind == RuleKind.App && x.Target.Kind == TargetKind.Key).Select(x => (Target?)x.Target).FirstOrDefault();

        // Ключ ушёл «напрямую» (kill switch выключен, серверы не отвечают) - его имена должен разрешать DNS сети, а не DNS
        // за туннелем: запрос к нему пошёл бы мимо туннеля на чужой адрес, а там, где такие запросы режут, имена перестали бы
        // определяться совсем. Какие ключи сейчас идут напрямую, служба сообщает ядру режимом (см. ModeName).
        var maskOf = new Dictionary<string, int>();
        if (!profile.KillSwitch)
        {
            var dnsKeys = new List<string>();
            if (other.Kind == TargetKind.Key)
            {
                dnsKeys.Add(tagOf[other]);
            }
            dnsKeys.AddRange(siteTargets.Where(x => x.Target.Kind == TargetKind.Key).Select(x => tagOf[x.Target]));
            if (askKey is not null)
            {
                dnsKeys.Add(tagOf[askKey.Value]);
            }
            foreach (var tag in dnsKeys.Distinct().Take(MaxDnsBits))
            {
                maskOf[tag] = 1 << maskOf.Count;
            }
        }

        // Условие «ключ с этим битом сейчас идёт напрямую»: любой режим, в числе которого есть бит.
        JsonObject WhenDirect(int bit)
        {
            var names = Enumerable.Range(1, (1 << maskOf.Count) - 1).Where(m => (m & bit) != 0).Select(ModeName).ToList();
            if (names.Count == 1)
            {
                return new JsonObject { ["clash_mode"] = names[0] };
            }
            var any = new JsonArray();
            foreach (var name in names)
            {
                any.Add(new JsonObject { ["clash_mode"] = name });
            }
            return new JsonObject { ["type"] = "logical", ["mode"] = "or", ["rules"] = any };
        }

        var dnsRules = new JsonArray
        {
            new JsonObject { ["domain"] = new JsonArray(options.ApiHost), ["server"] = DnsDirectTag, ["strategy"] = bothFamilies },
        };
        if (!options.Windows)
        {
            // macOS ищет у DNS его зашифрованный вариант и ушла бы к нему мимо ядра (см. MacDns)
            dnsRules.Add(new JsonObject { ["domain_suffix"] = new JsonArray("resolver.arpa"), ["action"] = "reject" });
        }
        var blockedSites = Distinct(siteRules.Where(x => x.Target.Kind == TargetKind.Block).Select(x => x.Value));
        if (blockedSites.Count > 0)
        {
            dnsRules.Add(new JsonObject { ["domain_suffix"] = Arr(blockedSites), ["action"] = "reject" });
        }
        foreach (var (target, values) in siteTargets)
        {
            if (target.Kind != TargetKind.Key)
            {
                dnsRules.Add(new JsonObject { ["domain_suffix"] = Arr(values), ["server"] = DnsDirectTag, ["strategy"] = bothFamilies });
                continue;
            }
            if (maskOf.TryGetValue(tagOf[target], out var bit))
            {
                dnsRules.Add(new JsonObject
                {
                    ["type"] = "logical",
                    ["mode"] = "and",
                    ["rules"] = new JsonArray(WhenDirect(bit), new JsonObject { ["domain_suffix"] = Arr(values) }),
                    ["server"] = DnsDirectTag,
                    ["strategy"] = bothFamilies,
                });
            }
            dnsRules.Add(new JsonObject { ["domain_suffix"] = Arr(values), ["server"] = DnsFor(target), ["strategy"] = StrategyOf(target) });
        }
        // Имена локальной сети (роутер, принтер, адреса без точки) знает только DNS самой сети.
        if (profile.LanDirect)
        {
            dnsRules.Add(new JsonObject
            {
                ["domain_suffix"] = Arr(LanNames),
                ["domain_regex"] = new JsonArray(@"^[^.]+$"),
                ["server"] = DnsDirectTag,
                ["strategy"] = bothFamilies,
            });
        }
        var dnsFinal = DnsFor(other);
        var dnsStrategy = other.Kind == TargetKind.Key ? StrategyOf(other) : bothFamilies;
        if (other.Kind == TargetKind.Key && maskOf.TryGetValue(tagOf[other], out var otherBit))
        {
            var whenDirect = WhenDirect(otherBit);
            whenDirect["server"] = DnsDirectTag;
            whenDirect["strategy"] = bothFamilies;
            dnsRules.Add(whenDirect);
        }
        if (askKey is not null)
        {
            if (maskOf.TryGetValue(tagOf[askKey.Value], out var askBit))
            {
                var whenDirect = WhenDirect(askBit);
                whenDirect["server"] = DnsDirectTag;
                whenDirect["strategy"] = bothFamilies;
                dnsRules.Add(whenDirect);
            }
            // правило с ip_accept_any подходит, только если в ответе есть адрес; иначе ядро идёт к следующему
            dnsRules.Add(new JsonObject
            {
                ["query_type"] = new JsonArray("A", "AAAA"),
                ["ip_accept_any"] = true,
                ["server"] = DnsDirectTag,
                ["strategy"] = bothFamilies,
            });
            dnsRules.Add(new JsonObject
            {
                ["query_type"] = new JsonArray("A", "AAAA"),
                ["server"] = DnsFor(askKey.Value),
                ["strategy"] = StrategyOf(askKey.Value),
            });
        }
        groups = groups.Select(g => g with { DnsMask = maskOf.GetValueOrDefault(g.Tag) }).ToList();

        // ---------- маршруты ----------
        var routeRules = new JsonArray
        {
            new JsonObject { ["action"] = "sniff" },
            new JsonObject { ["protocol"] = "dns", ["action"] = "hijack-dns" },
            new JsonObject { ["domain"] = new JsonArray(options.ApiHost), ["outbound"] = DirectTag },
        };
        // Программа через ключ без IPv6: её IPv6-соединения отклоняются сразу, до разбора, и она переходит на IPv4.
        // Имена программам отдаёт общий DNS, по программе их не разделить, поэтому IPv6-адреса они получают и так.
        var noIpv6Apps = rules.Where(x => x.Rule.Kind == RuleKind.App && x.Target.Kind == TargetKind.Key && !serversOf[x.Target].All(HasIpv6))
            .Select(x => x.Value).Distinct().ToList();
        if (other.Kind == TargetKind.Key && !serversOf[other].All(HasIpv6))
        {
            // Всё остальное идёт через ключ без IPv6. Имена программа может узнать и мимо нашего DNS (macOS спрашивает роутер сама,
            // браузер - свой DNS) и получить IPv6-адрес. Без отказа ядро такое соединение принимает, программа считает его удавшимся,
            // на IPv4 не переходит, и сайты не открываются. DNS-запросы не трогаем: на них отвечает само ядро.
            bool KeepsIpv6(Target t) => t.Kind == TargetKind.Direct || (t.Kind == TargetKind.Key && serversOf[t].All(HasIpv6));
            var also = new List<JsonObject> { new() { ["port"] = 53, ["invert"] = true } };
            var apps = Distinct(rules.Where(x => x.Rule.Kind == RuleKind.App && KeepsIpv6(x.Target)).Select(x => x.Value));
            if (apps.Count > 0)
            {
                also.Add(new JsonObject { ["process_path_regex"] = Arr(apps), ["invert"] = true });
            }
            var addresses = Distinct(rules.Where(x => x.Rule.Kind == RuleKind.Address && x.Value.Contains(':') && KeepsIpv6(x.Target)).Select(x => x.Value));
            if (addresses.Count > 0)
            {
                also.Add(new JsonObject { ["ip_cidr"] = Arr(addresses), ["invert"] = true });
            }
            routeRules.Insert(0, RejectIpv6([.. also]));
        }
        else if (noIpv6Apps.Count > 0)
        {
            routeRules.Insert(0, RejectIpv6(new JsonObject { ["process_path_regex"] = Arr(noIpv6Apps) }));
        }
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
                ["strategy"] = dnsStrategy,
            },
            ["inbounds"] = new JsonArray(new JsonObject
            {
                ["type"] = "tun",
                ["tag"] = "tun-in",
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
                ["default_domain_resolver"] = new JsonObject { ["server"] = DnsDirectTag, ["strategy"] = bothFamilies },
            },
        };
        if (options.Windows)
        {
            config["inbounds"]![0]!["interface_name"] = TunName;
        }
        if (endpoints.Count > 0)
        {
            config["endpoints"] = endpoints;
        }
        return new BuildResult(config, groups, warnings.Distinct().ToList());
    }

    /// <summary>
    /// Конфиг под сеть, в которой сейчас компьютер. Адаптер vampn забирает и IPv6, поэтому без IPv6 в самой сети программы видят его
    /// «рабочим», идут на IPv6-адреса напрямую и получают обрыв вместо сайта. Такие соединения отклоняются сразу - программа берёт IPv4.
    /// Не трогаются локальные адреса и программы, которые идут через ключ с IPv6. Если всё остальное идёт через ключ, менять нечего.
    /// </summary>
    public static void ForNetwork(JsonObject config, bool networkHasIpv6)
    {
        if (networkHasIpv6 || config["route"] is not JsonObject route || (string?)route["final"] != DirectTag || route["rules"] is not JsonArray rules)
        {
            return;
        }
        var viaKey = rules.OfType<JsonObject>()
            .Where(r => r["process_path_regex"] is JsonArray && (string?)r["outbound"] is { } tag && tag != DirectTag)
            .SelectMany(r => r["process_path_regex"]!.AsArray().Select(v => (string)v!)).Distinct().ToList();
        rules.Insert(0, viaKey.Count > 0
            ? RejectIpv6(new JsonObject { ["process_path_regex"] = Arr(viaKey), ["invert"] = true })
            : RejectIpv6());
    }

    /// <summary>
    /// На Mac системный DNS на время VPN наш (см. MacDns), поэтому «DNS этой сети» ядру называется адресом. Свой адрес из настроек не трогается.
    /// </summary>
    public static void UseNetworkDns(JsonObject config, string? server)
    {
        if (server is not null && config["dns"]?["servers"] is JsonArray servers
            && servers.OfType<JsonObject>().FirstOrDefault(s => (string?)s["tag"] == DnsDirectTag && (string?)s["type"] == "local") is { } direct)
        {
            direct["type"] = "udp";
            direct["server"] = server;
        }
    }

    /// <summary>Отклонить IPv6 наружу. Правило стоит до sniff: только так отказ приходит до установки соединения и программа пробует IPv4.</summary>
    private static JsonObject RejectIpv6(params JsonObject[] also)
    {
        var all = new JsonArray(new JsonObject { ["ip_version"] = 6 }, new JsonObject { ["ip_is_private"] = true, ["invert"] = true });
        foreach (var rule in also)
        {
            all.Add(rule);
        }
        return new JsonObject { ["type"] = "logical", ["mode"] = "and", ["rules"] = all, ["action"] = "reject", ["no_drop"] = true };
    }

    /// <summary>
    /// В туннеле сервера есть IPv6: у WireGuard и AmneziaWG - если ключу выдан IPv6-адрес. У остальных протоколов это зависит
    /// от сервера и заранее неизвестно, поэтому считаем, что нет: IPv4 работает через любой сервер.
    /// </summary>
    private static bool HasIpv6(KeyServer server) =>
        server.IsEndpoint && server.Outbound["address"] is JsonArray addresses && addresses.Any(a => a?.ToString().Contains(':') == true);

    /// <summary>В туннеле сервера есть IPv4: у WireGuard и AmneziaWG - если ключу выдан IPv4-адрес; у остальных протоколов - да.</summary>
    private static bool HasIpv4(KeyServer server) =>
        !server.IsEndpoint || server.Outbound["address"] is not JsonArray addresses || addresses.Any(a => a?.ToString().Contains(':') == false);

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
