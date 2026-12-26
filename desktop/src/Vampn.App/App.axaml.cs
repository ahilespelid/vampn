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

    /// <summary>Запуск: сначала заставка (крылан, стих, vampn), затем окно; заставка выключена или нет браузера системы - сразу окно.</summary>
    private void ShowIntroThenMain()
    {
        var c = AppController.Instance;
        var html = c.State.Intro && IntroWindow.CanRun() ? IntroWindow.Page() : null;
        if (html is null || _window is null)
        {
            ShowMain();
            _ = RefreshVerseAsync(null);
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

    /// <summary>Открыть прежнее окно на нужной странице: маршруты, ключи других VPN, служба и обновления.</summary>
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
        var c = AppController.Instance;
        var size = _window is null ? new PixelSize(1040, 720) : new PixelSize((int)_window.Width, (int)_window.Height);
        var intro = new IntroWindow(html, c.State.IntroVerse, size);
        intro.Finished += () =>
        {
            if (onDone is not null)
            {
                Dispatcher.UIThread.Post(onDone);
            }
        };
        intro.Show();
        _ = RefreshVerseAsync(intro);
    }

    /// <summary>Свежий стих с сервера: подставляется, пока крылан летит, и запоминается на следующий запуск.</summary>
    private static async Task RefreshVerseAsync(IntroWindow? intro)
    {
        var c = AppController.Instance;
        try
        {
            var verse = await c.Api.EpigraphAsync();
            if (IntroWindow.VerseJson(verse) != IntroWindow.VerseJson(c.State.IntroVerse))
            {
                c.State.IntroVerse = verse;
                c.Save();
                intro?.SetVerse(verse);
            }
        }
        catch (Exception)
        {
            // нет связи или старый сервер: остаётся стих из памяти
        }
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
        var quit = new NativeMenuItem("Выход (VPN остаётся включённым)");
        quit.Click += (_, _) => Quit();
        var quitOff = new NativeMenuItem("Выключить VPN и выйти");
        quitOff.Click += async (_, _) =>
        {
            await controller.DisconnectAsync();
            Quit();
        };
        var routes = new NativeMenuItem("Программы, сайты и другие ключи");
        routes.Click += (_, _) => OpenPage("routes");
        var menu = new NativeMenu { _toggle, open, routes, new NativeMenuItemSeparator(), quit, quitOff };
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
        new(AssetLoader.Open(new Uri(on ? "avares://vampn/Assets/vampn-on.ico" : "avares://vampn/Assets/vampn-off.ico")));   // vampn.ico - значок программы и окна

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
