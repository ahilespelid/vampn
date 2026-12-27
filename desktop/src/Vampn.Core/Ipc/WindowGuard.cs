namespace Vampn.Core.Ipc;

/// <summary>
/// VPN работает, только пока запущена программа vampn (окно или значок в трее). Программа держит со службой открытое соединение:
/// вышла, упала или человек вышел из системы - система сама рвёт соединение, и служба выключает VPN.
/// Только что запущенная программа всегда начинает с выключенного VPN. Исключение - обновление: программу закрыло оно, а не человек.
/// </summary>
public sealed class WindowGuard
{
    private readonly object _gate = new();
    private int _windows;
    private bool _updating;

    /// <summary>Программа на связи. fresh - только что запущена. true - VPN надо выключить: он остался от прошлого запуска.</summary>
    public bool Enter(bool fresh)
    {
        lock (_gate)
        {
            var stale = fresh && _windows == 0 && !_updating;
            _windows++;
            if (fresh)
            {
                _updating = false;
            }
            return stale;
        }
    }

    /// <summary>Сейчас открыта хоть одна программа.</summary>
    public bool Open
    {
        get
        {
            lock (_gate)
            {
                return _windows > 0;
            }
        }
    }

    public void Leave()
    {
        lock (_gate)
        {
            _windows--;
        }
    }

    /// <summary>Программ не осталось, и закрыло их не обновление: VPN надо выключить.</summary>
    public bool Abandoned
    {
        get
        {
            lock (_gate)
            {
                return _windows == 0 && !_updating;
            }
        }
    }

    /// <summary>Идёт обновление: программа сейчас закроется и откроется сама, VPN её дождётся.</summary>
    public void UpdateStarted()
    {
        lock (_gate)
        {
            _updating = true;
        }
    }

    /// <summary>Программа после обновления так и не открылась - дальше обычные правила.</summary>
    public void UpdateWaitOver()
    {
        lock (_gate)
        {
            _updating = false;
        }
    }
}
