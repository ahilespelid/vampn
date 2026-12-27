namespace Vampn.Core.Routing;

/// <summary>Раздел маршрутов: программы, сайты (домены) или адреса (IP и подсети).</summary>
public enum RuleKind
{
    App,
    Site,
    Address,
}

/// <summary>
/// Запись маршрута. Галочка «через VPN» (ViaVpn) по умолчанию включена: трафик идёт через ключ записи
/// (или основной ключ, если свой не выбран). Галочка снята - напрямую, без VPN. Block - запись заблокирована совсем.
/// </summary>
public sealed class RouteRule
{
    public string Id { get; init; } = Guid.NewGuid().ToString("N");

    public RuleKind Kind { get; init; }

    /// <summary>Программа: путь к .exe (Windows), к .app или файлу (macOS) или только имя файла; сайт: домен; адрес: IP или подсеть.</summary>
    public string Value { get; set; } = "";

    /// <summary>Как показывать запись: имя программы; для сайтов и адресов пусто (показывается Value).</summary>
    public string? Title { get; set; }

    public bool ViaVpn { get; set; } = true;

    /// <summary>Ключ записи; null - основной ключ.</summary>
    public string? KeyId { get; set; }

    /// <summary>Страна записи двумя буквами (DE); null - там же, где весь VPN. Молчат все серверы страны - запись идёт через другую.</summary>
    public string? Country { get; set; }

    public bool Block { get; set; }
}

/// <summary>Все маршруты и что делать с остальным трафиком.</summary>
public sealed class RoutingProfile
{
    public List<RouteRule> Rules { get; set; } = new();

    /// <summary>Основной ключ: им идут записи без своего ключа и (если OtherViaVpn) весь остальной трафик.</summary>
    public string? MainKeyId { get; set; }

    /// <summary>Трафик, не попавший ни в одну запись: true - через основной ключ, false - напрямую.</summary>
    public bool OtherViaVpn { get; set; } = true;

    /// <summary>
    /// Kill switch: если у ключа не отвечает ни один сервер, трафик через него блокируется, а не уходит напрямую.
    /// Выключен - после всех серверов ключа служба пробует «напрямую».
    /// </summary>
    public bool KillSwitch { get; set; } = true;

    /// <summary>Локальная сеть (роутер, принтер, 192.168.x.x и т. п.) всегда напрямую.</summary>
    public bool LanDirect { get; set; } = true;

    /// <summary>
    /// Ячейка у ключа vampn на этом компьютере: id ключа -> номер ячейки. Нет записи - «авто» (основная первой, при сбое -
    /// запасные). Выбранная ячейка - первая, за ней серверы той же страны, потом остальные; сервер и другие устройства не меняются.
    /// </summary>
    public Dictionary<string, int> KeyCells { get; set; } = new();

    public IEnumerable<RouteRule> Of(RuleKind kind) => Rules.Where(r => r.Kind == kind);

    /// <summary>Одним нажатием: всем записям раздела поставить или снять галочку «через VPN».</summary>
    public void SetAllViaVpn(RuleKind kind, bool viaVpn)
    {
        foreach (var r in Of(kind))
        {
            r.ViaVpn = viaVpn;
        }
    }
}
