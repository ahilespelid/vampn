using Avalonia;
using Vampn.App.Platform;
using Vampn.App.Service;

namespace Vampn.App;

internal static class Program
{
    /// <summary>Запуск в трее без окна (автозапуск при входе в систему).</summary>
    public static bool StartHidden { get; private set; }

    [STAThread]
    public static int Main(string[] args)
    {
        if (args.Contains("--service"))
        {
            return ServiceMain.Run(args);
        }
        if (args.Contains("--install-service"))
        {
            return ServiceInstaller.Install();
        }
        if (args.Contains("--uninstall-service"))
        {
            return ServiceInstaller.Uninstall();
        }
        if (!SingleInstance.TryAcquire())
        {
            SingleInstance.SignalShow();
            return 0;
        }
        StartHidden = args.Contains("--tray");
        return BuildAvaloniaApp().StartWithClassicDesktopLifetime(args, Avalonia.Controls.ShutdownMode.OnExplicitShutdown);
    }

    public static AppBuilder BuildAvaloniaApp() =>
        AppBuilder.Configure<App>()
            .UsePlatformDetect()
            .With(new MacOSPlatformOptions { ShowInDock = true })
            .LogToTrace();
}
