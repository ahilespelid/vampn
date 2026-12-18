namespace Vampn.App.Platform;

/// <summary>Одно окно vampn на пользователя: повторный запуск показывает уже открытое (Windows).</summary>
internal static class SingleInstance
{
    private const string MutexName = "vampn-ui";
    private const string ShowEventName = "vampn-ui-show";
    private static Mutex? _mutex;
    private static EventWaitHandle? _show;

    public static bool TryAcquire()
    {
        try
        {
            _mutex = new Mutex(initiallyOwned: true, MutexName, out var created);
            return created;
        }
        catch (Exception)
        {
            return true; // не получилось проверить - не мешаем запуску
        }
    }

    public static void SignalShow()
    {
        if (!OperatingSystem.IsWindows())
        {
            return;
        }
        try
        {
            if (EventWaitHandle.TryOpenExisting(ShowEventName, out var e))
            {
                e.Set();
                e.Dispose();
            }
        }
        catch (Exception)
        {
        }
    }

    public static void ListenShow(Action show)
    {
        if (!OperatingSystem.IsWindows())
        {
            return;
        }
        _show = new EventWaitHandle(false, EventResetMode.AutoReset, ShowEventName);
        var thread = new Thread(() =>
        {
            while (_show.WaitOne())
            {
                show();
            }
        })
        { IsBackground = true, Name = "vampn-show" };
        thread.Start();
    }
}
