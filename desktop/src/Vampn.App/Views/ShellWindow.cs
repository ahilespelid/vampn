using Avalonia;
using Avalonia.Controls;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Layout;
using Avalonia.Media;
using Avalonia.Platform;
using Avalonia.Threading;
using Vampn.App.Controller;
using Vampn.App.State;
using Vampn.App.ViewModels;
using Vampn.Core.Platform;

namespace Vampn.App.Views;

/// <summary>
/// Главное окно: те же экраны, что в мобильном приложении (desktop/ui, одна страница Ui/index.html рядом с программой), в браузере системы.
/// Маршруты, другие ключи и служба - в прежнем окне (MainWindow), оно открывается из «Настроек».
/// Браузера системы нет или экран не открылся - событие Broken, программа показывает прежнее окно.
/// </summary>
public sealed class ShellWindow : Window
{
    private const double PageWidth = 500;
    private const double PageHeight = 1000;
    /// <summary>Шапка окна и просвет до края экрана.</summary>
    private const double Caption = 48;
    private static readonly Color Night = Color.Parse("#08080b");
    private readonly SystemWebView _web = new() { Background = new SolidColorBrush(Night) };
    private readonly UiHost _host;
    // WebKit (macOS) страницу с диска по ссылке может не открыть: ей отдаётся текст страницы, а адрес - условный, как у заставки
    private readonly Uri _page = OperatingSystem.IsMacOS() ? new Uri("https://app.vampn.local/") : new Uri(PagePath);
    private readonly DispatcherTimer _limit = new() { Interval = TimeSpan.FromSeconds(20) };
    private bool _shown;
    /// <summary>Mac: программу спрятали целиком (Cmd+H, «Скрыть»), окно при этом считается видимым.</summary>
    private bool _appHidden;
    private bool _broken;

    private static string PagePath => Path.Combine(AppContext.BaseDirectory, "Ui", "index.html");

    public static bool CanRun() => File.Exists(PagePath) && (!OperatingSystem.IsWindows() || WebViewGuard.DataFolder(StateStore.DevHome) is not null);

    public event Action? Broken;

    public ShellWindow(AppController c, MainWindowViewModel vm)
    {
        _host = new UiHost(c);
        DataContext = vm;
        Title = "vampn";
        Icon = new WindowIcon(AssetLoader.Open(new Uri("avares://vampn/Assets/vampn.ico")));
        Background = new SolidColorBrush(Night);
        WindowStartupLocation = WindowStartupLocation.CenterScreen;
        // окно одного размера на всех компьютерах, растянуть нельзя (решение владельца 27.12.2026): экраны рассчитаны на него.
        // На мониторе, куда 1000 не помещается (обычный ноутбук, MacBook), окно той же ширины, но ниже
        var screen = Screens.Primary;
        var room = screen is null ? PageHeight : Math.Floor(screen.WorkingArea.Height / screen.Scaling) - Caption;
        Width = PageWidth;
        Height = Math.Clamp(room, 480, PageHeight);
        CanResize = false;
        CanMaximize = false;

        Content = _web;

        _web.EnvironmentRequested += (_, e) =>
        {
            e.EnableDevTools = StateStore.DevHome is not null;
            if (e is WindowsWebView2EnvironmentRequestedEventArgs windows)
            {
                windows.UserDataFolder = WebViewGuard.DataFolder(StateStore.DevHome);
                windows.AdditionalBrowserArguments = WebViewGuard.BrowserArguments;
                if (StateStore.DevHome is not null)
                {
                    windows.AdditionalBrowserArguments += " " + Environment.GetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS");
                }
            }
        };
        _web.AdapterCreated += (_, _) => OpenPage();
        _web.NavigationStarted += (_, e) =>
        {
            // окно показывает только свою страницу
            if (e.Request is { } to && to != _page && to.Scheme != "about")
            {
                e.Cancel = true;
            }
        };
        _web.NewWindowRequested += (_, e) => e.Handled = true;
        _web.WebMessageReceived += async (_, e) =>
        {
            if (e.Body is { } body && await _host.HandleAsync(body) is { } script && !_broken)
            {
                await RunAsync(script);
            }
        };
        _host.Shown += () =>
        {
            _shown = true;
            _limit.Stop();
            // окно могли свернуть, пока страница грузилась: тот сигнал до неё не дошёл, повторяем
            TellVisible();
        };
        _host.Failed += text =>
        {
            System.Diagnostics.Trace.WriteLine("vampn: экран сломался: " + text);
            Abort();
        };
        _host.Restart += OpenPage;
        _limit.Tick += (_, _) => Abort();
        Opened += (_, _) =>
        {
            NightCaption();
            if (!_shown)
            {
                _limit.Start();
            }
        };
        Activated += (_, _) =>
        {
            Dialogs.Owner = this;
            _web.TakeKeyboard();
        };
        if (Application.Current?.TryGetFeature<IActivatableLifetime>() is { } life)
        {
            life.Activated += (_, e) =>
            {
                if (e.Kind == ActivationKind.Background && _appHidden)
                {
                    _appHidden = false;
                    TellVisible();
                }
            };
            life.Deactivated += (_, e) =>
            {
                if (e.Kind == ActivationKind.Background)
                {
                    _appHidden = true;
                    TellVisible();
                }
            };
        }
        PropertyChanged += (_, e) =>
        {
            if (e.Property == IsVisibleProperty || e.Property == WindowStateProperty)
            {
                var on = TellVisible();
                if (on)
                {
                    _web.TakeKeyboard();
                }
            }
        };
    }

    private void OpenPage()
    {
        if (OperatingSystem.IsMacOS())
        {
            _web.NavigateToString(File.ReadAllText(PagePath), _page);
        }
        else
        {
            _web.Navigate(_page);
        }
    }

    /// <summary>Шапка окна цвета ночи (Windows 11; раньше - обычная).</summary>
    private void NightCaption()
    {
        if (OperatingSystem.IsWindows() && TryGetPlatformHandle() is { } handle)
        {
            var color = Night.R | Night.G << 8 | Night.B << 16;
            _ = DwmSetWindowAttribute(handle.Handle, 35, ref color, sizeof(int));   // DWMWA_CAPTION_COLOR
            var dark = 1;
            _ = DwmSetWindowAttribute(handle.Handle, 20, ref dark, sizeof(int));    // DWMWA_USE_IMMERSIVE_DARK_MODE: светлые кнопки
        }
    }

    [System.Runtime.InteropServices.DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

    /// <summary>Экран не открылся или браузер системы упал.</summary>
    public void Abort()
    {
        if (_broken)
        {
            return;
        }
        _broken = true;
        _limit.Stop();
        Broken?.Invoke();
    }

    /// <summary>Сказать странице, видно ли окно: спрятанное ничего не рисует и не опрашивает.</summary>
    private bool TellVisible()
    {
        var on = IsVisible && WindowState != WindowState.Minimized && !_appHidden;
        _ = RunAsync($"window.vampnHost&&window.vampnHost.visible({(on ? "true" : "false")})");
        return on;
    }

    private async Task RunAsync(string script)
    {
        try
        {
            await _web.InvokeScript(script);
        }
        catch (Exception e) when (e is InvalidOperationException or System.Runtime.InteropServices.COMException or ObjectDisposedException)
        {
            // страница ещё не открыта или уже закрыта
        }
    }

    /// <summary>Крестик прячет окно в трей: VPN продолжает работать. Выход - из меню значка.</summary>
    protected override void OnClosing(WindowClosingEventArgs e)
    {
        if (!App.Exiting && !_broken)
        {
            e.Cancel = true;
            Hide();
        }
        base.OnClosing(e);
    }
}
