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
using Vampn.Core.Platform;

namespace Vampn.App;

public partial class App : Application
{
    private MainWindow? _window;
    private ShellWindow? _shell;
    /// <summary>Новые экраны не открылись (нет браузера системы): до выхода работает прежнее окно.</summary>
    private bool _noShell = !ShellWindow.CanRun();
    private MainWindowViewModel? _vm;
    private TrayIcon? _tray;
    private NativeMenuItem? _toggle;
    private NativeMenuItem? _update;
    private bool _trayOn;

    /// <summary>Выход по-настоящему (а не закрытие окна в трей).</summary>
    public static bool Exiting { get; private set; }

    public override void Initialize() => AvaloniaXamlLoader.Load(this);

    public override void OnFrameworkInitializationCompleted()
    {
        if (ApplicationLifetime is IClassicDesktopStyleApplicationLifetime life)
        {
            // выключение компьютера, выход из системы, Cmd+Q на Mac: это выход, а не крестик, окна в трей не прячем
            life.ShutdownRequested += (_, _) => Leaving();
            var controller = AppController.Instance;
            ApplyTheme(controller.State.Theme);
            _vm = new MainWindowViewModel(controller);
            _window = new MainWindow { DataContext = _vm };
            SetupTray(controller);
            Dispatcher.UIThread.UnhandledException += OnUiThreadException;
            SingleInstance.ListenShow(() => Dispatcher.UIThread.Post(ShowMain));
            controller.StatusChanged += UpdateTray;
            controller.UpdateExitRequested += Quit;
            controller.Start();
            if (!Program.StartHidden)
            {
                if (UseShell)
                {
                    ShowMain();   // заставка у новых экранов своя
                }
                else
                {
                    ShowIntroThenMain();
                }
            }
        }
        base.OnFrameworkInitializationCompleted();
    }

    /// <summary>Запуск: сначала заставка (крылан и vampn), затем окно; заставка выключена или нет браузера системы - сразу окно.</summary>
    private void ShowIntroThenMain()
    {
        var c = AppController.Instance;
        var html = c.State.Intro && IntroWindow.CanRun() ? IntroWindow.Page() : null;
        if (html is null || _window is null)
        {
            ShowMain();
            return;
        }
        ShowIntro(html, onDone: ShowMain);
    }

    /// <summary>
    /// Браузер системы для заставки не поднялся или упал (WebView2 сообщает об этом исключением из async void): гасим только его,
    /// заставка закрывается, окно приложения открывается как обычно. Остальные ошибки идут своим чередом.
    /// </summary>
    private static void OnUiThreadException(object sender, DispatcherUnhandledExceptionEventArgs e)
    {
        if (!WebViewGuard.IsWebViewFailure(e.Exception))
        {
            return;
        }
        e.Handled = true;
        System.Diagnostics.Trace.WriteLine("vampn: браузер системы для заставки не поднялся: " + e.Exception.Message);
        IntroWindow.Current?.Abort();
        (Current as App)?._shell?.Abort();
    }

    /// <summary>
    /// Новые экраны - для входа vampn. Без входа, но со своими ключами других VPN человек сразу попадает в прежнее окно: они там.
    /// </summary>
    private bool UseShell =>
        !_noShell && (AppController.Instance.LoggedIn || AppController.Instance.State.Keys.All(k => k.Source != Vampn.Core.Keys.KeySource.Imported));

    public static bool HasShell => Current is App { _noShell: false };

    /// <summary>Открыть прежнее окно на нужной странице: ключи других VPN, служба и обновления.</summary>
    public static void OpenPage(string page)
    {
        if (Current is App { _window: not null } app)
        {
            app._vm?.GoCommand.Execute(page);
            Raise(app._window);
        }
    }

    private ShellWindow NewShell()
    {
        var shell = new ShellWindow(AppController.Instance, _vm!);
        shell.Broken += () => Dispatcher.UIThread.Post(() =>
        {
            _noShell = true;
            _shell = null;
            var visible = shell.IsVisible;
            shell.Close();
            if (visible)
            {
                ShowMain();
            }
        });
        return shell;
    }

    /// <summary>Заставка ещё раз (кнопка в настройках): поверх окна, окно остаётся.</summary>
    public static void ReplayIntro()
    {
        if (Current is App app && IntroWindow.CanRun() && IntroWindow.Page() is { } html)
        {
            app.ShowIntro(html, onDone: null);
        }
    }

    private void ShowIntro(string html, Action? onDone)
    {
        var size = _window is null ? new PixelSize(1040, 720) : new PixelSize((int)_window.Width, (int)_window.Height);
        var intro = new IntroWindow(html, null, size);
        intro.Finished += () =>
        {
            if (onDone is not null)
            {
                Dispatcher.UIThread.Post(onDone);
            }
        };
        intro.Show();
    }

    public static void ApplyTheme(string theme)
    {
        if (Current is { } app)
        {
            // ночь, как на сайте vampn; светлая - только если выбрать её («как в системе» - тоже ночь)
            app.RequestedThemeVariant = theme == "light" ? ThemeVariant.Light : ThemeVariant.Dark;
        }
    }

    public void ShowMain()
    {
        if (_window is null || _vm is null)
        {
            return;
        }
        Raise(UseShell ? _shell ??= NewShell() : _window);
    }

    private static void Raise(Window window)
    {
        window.Show();
        if (window.WindowState == WindowState.Minimized)
        {
            window.WindowState = WindowState.Normal;
        }
        window.Activate();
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
        var quit = new NativeMenuItem("Выключить VPN и выйти");
        quit.Click += (_, _) => Quit(); // без программы служба VPN не держит, см. WindowGuard
        var other = new NativeMenuItem("Ключи других VPN");
        other.Click += (_, _) => OpenPage("keys");
        _update = new NativeMenuItem("Обновить vampn") { IsVisible = false };
        _update.Click += (_, _) => ShowMain();   // дальше - квадратик на главном экране
        var menu = new NativeMenu { _toggle, open, _update, other, new NativeMenuItemSeparator(), quit };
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
        if (_update is not null)
        {
            var latest = c.Status.Update is { State: "available" or "manual", Latest: { Length: > 0 } v } ? v : null;
            _update.IsVisible = latest is not null;
            _update.Header = $"Вышла версия {latest}";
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

    private static void Leaving()
    {
        if (Exiting)
        {
            return;
        }
        Exiting = true;
        AppController.Instance.Leave();
        // окно или браузер внутри него могут зависнуть при закрытии: процесс без окна и значка не остаётся
        new Thread(() =>
        {
            Thread.Sleep(5000);
            Environment.Exit(0);
        })
        { IsBackground = true, Name = "vampn-exit" }.Start();
    }

    private static WindowIcon LoadIcon(bool on) =>
        new(AssetLoader.Open(new Uri(on ? "avares://vampn/Assets/vampn-on.ico" : "avares://vampn/Assets/vampn-off.ico")));   // vampn.ico - значок программы и окна

    private void Quit()
    {
        Leaving();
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
