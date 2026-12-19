using Avalonia;
using Avalonia.Controls;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Markup.Xaml;
using Avalonia.Platform;
using Avalonia.Styling;
using Avalonia.Threading;
using Vampn.App.Controller;
using Vampn.App.Platform;
using Vampn.App.ViewModels;
using Vampn.App.Views;

namespace Vampn.App;

public partial class App : Application
{
    private MainWindow? _window;
    private MainWindowViewModel? _vm;
    private TrayIcon? _tray;
    private NativeMenuItem? _toggle;
    private bool _trayOn;

    /// <summary>Выход по-настоящему (а не закрытие окна в трей).</summary>
    public static bool Exiting { get; private set; }

    public override void Initialize() => AvaloniaXamlLoader.Load(this);

    public override void OnFrameworkInitializationCompleted()
    {
        if (ApplicationLifetime is IClassicDesktopStyleApplicationLifetime)
        {
            var controller = AppController.Instance;
            ApplyTheme(controller.State.Theme);
            _vm = new MainWindowViewModel(controller);
            _window = new MainWindow { DataContext = _vm };
            SetupTray(controller);
            SingleInstance.ListenShow(() => Dispatcher.UIThread.Post(ShowMain));
            controller.StatusChanged += UpdateTray;
            controller.UpdateExitRequested += Quit;
            controller.Start();
            if (!Program.StartHidden)
            {
                ShowMain();
            }
        }
        base.OnFrameworkInitializationCompleted();
    }

    public static void ApplyTheme(string theme)
    {
        if (Current is { } app)
        {
            app.RequestedThemeVariant = theme switch
            {
                "light" => ThemeVariant.Light,
                "dark" => ThemeVariant.Dark,
                _ => ThemeVariant.Default,
            };
        }
    }

    public void ShowMain()
    {
        if (_window is null)
        {
            return;
        }
        _window.Show();
        if (_window.WindowState == WindowState.Minimized)
        {
            _window.WindowState = WindowState.Normal;
        }
        _window.Activate();
    }

    private void SetupTray(AppController controller)
    {
        _toggle = new NativeMenuItem("Включить VPN");
        _toggle.Click += async (_, _) =>
        {
            if (controller.Status.Running)
            {
                await controller.DisconnectAsync();
            }
            else
            {
                await controller.ConnectAsync();
            }
        };
        var open = new NativeMenuItem("Открыть vampn");
        open.Click += (_, _) => ShowMain();
        var quit = new NativeMenuItem("Выход (VPN остаётся включённым)");
        quit.Click += (_, _) => Quit();
        var quitOff = new NativeMenuItem("Выключить VPN и выйти");
        quitOff.Click += async (_, _) =>
        {
            await controller.DisconnectAsync();
            Quit();
        };
        var menu = new NativeMenu { _toggle, open, new NativeMenuItemSeparator(), quit, quitOff };
        _tray = new TrayIcon
        {
            Icon = LoadIcon(false),
            ToolTipText = "vampn: VPN выключен",
            Menu = menu,
            IsVisible = true,
        };
        _tray.Clicked += (_, _) => ShowMain();
        TrayIcon.SetIcons(this, new TrayIcons { _tray });
    }

    private void UpdateTray()
    {
        var c = AppController.Instance;
        var on = c.Status.Running;
        if (_toggle is not null)
        {
            _toggle.Header = on ? "Выключить VPN" : "Включить VPN";
        }
        if (_tray is null)
        {
            return;
        }
        _tray.ToolTipText = on ? "vampn: VPN включён" : c.ServiceError is not null ? "vampn: служба не отвечает" : "vampn: VPN выключен";
        if (on != _trayOn)
        {
            _trayOn = on;
            _tray.Icon = LoadIcon(on);
        }
    }

    private static WindowIcon LoadIcon(bool on) =>
        new(AssetLoader.Open(new Uri(on ? "avares://vampn/Assets/vampn-on.ico" : "avares://vampn/Assets/vampn.ico")));

    private void Quit()
    {
        Exiting = true;
        if (_tray is not null)
        {
            _tray.IsVisible = false;
        }
        if (ApplicationLifetime is IClassicDesktopStyleApplicationLifetime desktop)
        {
            desktop.Shutdown();
        }
    }
}
