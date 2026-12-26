using System.Text.Json.Nodes;

namespace Vampn.Core.Keys;

/// <summary>Откуда ключ: из аккаунта vampn (по почте) или добавлен вручную (vpn://, .conf, ссылка, подписка).</summary>
public enum KeySource
{
    Account,
    Imported,
}

/// <summary>
/// Один сервер ключа. У ключа vampn это ячейка (основная первой, затем запасные), у чужого ключа - один сервер,
/// у подписки - все её серверы по порядку. Служба держит основной, а если он перестал отвечать - переходит на следующий.
/// </summary>
public sealed class KeyServer
{
    /// <summary>Подпись для человека: «ячейка 4 · основная», «77.233.213.217», имя сервера из подписки.</summary>
    public required string Label { get; init; }

    /// <summary>Адрес сервера (IP или домен), если известен.</summary>
    public string? Host { get; init; }

    /// <summary>Основной сервер ключа (для ключа vampn - основная ячейка человека).</summary>
    public bool Primary { get; init; }

    /// <summary>Протокол для человека: AmneziaWG, WireGuard, VLESS, VMess, Trojan, Shadowsocks, Hysteria2, TUIC, AnyTLS, SOCKS.</summary>
    public required string Protocol { get; init; }

    /// <summary>Описание для ядра sing-box без поля tag: endpoint (awg) или outbound (остальные протоколы).</summary>
    public required JsonObject Outbound { get; init; }

    /// <summary>DNS-сервер из .conf (DNS = ...): через этот ключ имена разрешаются им.</summary>
    public string? Dns { get; init; }

    /// <summary>Номер ячейки vampn (у ключа аккаунта); у чужих ключей и подписок - нет.</summary>
    public int? Cell { get; init; }

    /// <summary>Подпись ячейки (vampn cellname), если сервер её прислал.</summary>
    public string? CellName { get; init; }

    /// <summary>Страна сервера двумя буквами (NL), если сервер vampn её прислал.</summary>
    public string? Country { get; init; }

    /// <summary>В sing-box AmneziaWG и WireGuard - это endpoints, остальные протоколы - outbounds.</summary>
    public bool IsEndpoint => (string?)Outbound["type"] is "awg" or "wireguard";

    public KeyServer Clone() => new()
    {
        Label = Label,
        Host = Host,
        Primary = Primary,
        Protocol = Protocol,
        Outbound = (JsonObject)Outbound.DeepClone(),
        Dns = Dns,
        Cell = Cell,
        CellName = CellName,
        Country = Country,
    };
}

/// <summary>Ключ в приложении: имя и его серверы.</summary>
public sealed class VpnKey
{
    /// <summary>Постоянный идентификатор: «acc:ИМЯ» для ключей аккаунта, «imp:GUID» для добавленных вручную.</summary>
    public required string Id { get; init; }

    public required string Name { get; set; }

    public KeySource Source { get; init; }

    public List<KeyServer> Servers { get; init; } = new();

    /// <summary>Ключ можно выбирать в маршрутах. Выключенный ключ в конфиг ядра не попадает.</summary>
    public bool Enabled { get; set; } = true;

    /// <summary>Протокол ключа для человека; у подписки с разными протоколами - «разные».</summary>
    public string Protocol
    {
        get
        {
            var all = Servers.Select(s => s.Protocol).Distinct().ToList();
            return all.Count switch
            {
                0 => "—",
                1 => all[0],
                _ => "разные",
            };
        }
    }

    public static string AccountId(string name) => "acc:" + name;

    public static string NewImportedId() => "imp:" + Guid.NewGuid().ToString("N");
}

/// <summary>Результат разбора текста: ключи и понятные ошибки по тем строкам, что не разобрались.</summary>
public sealed record ParseResult(List<ParsedKey> Keys, List<string> Errors)
{
    /// <summary>Замечания по разобранным ключам (каждое один раз): ключ добавлен, но человеку стоит это знать.</summary>
    public List<string> Warnings => Keys.SelectMany(k => k.Warnings).Distinct().ToList();
}

/// <summary>Разобранный ключ до сохранения: имя и серверы.</summary>
public sealed record ParsedKey(string Name, List<KeyServer> Servers)
{
    /// <summary>Замечания для человека: например, в ключе есть параметры, которых приложение не знает.</summary>
    public List<string> Warnings { get; init; } = new();
}

/// <summary>Ошибка разбора ключа с текстом для человека.</summary>
public sealed class KeyParseException(string message) : Exception(message);
