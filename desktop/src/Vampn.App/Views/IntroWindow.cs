using System.Reflection;
using System.Text.Json;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Input;
using Avalonia.Media;
using Avalonia.Platform;
using Avalonia.Threading;
using Vampn.Core.Api;
using Vampn.Core.Platform;

namespace Vampn.App.Views;

/// <summary>
/// Заставка при запуске - та же страница, что на сайте vampn: крылан летит от луны, проступает стих, встаёт надпись vampn,
/// затем открывается приложение. Страница (intro.html, встроена в сборку) работает без сети и в конце шлёт vampn:intro-done.
/// Браузер - системный (WebView2 на Windows, WebKit на macOS); нет его - заставка просто пропускается.
/// </summary>
public sealed class IntroWindow : Window
{
    private const string Done = "vampn:intro-done";
    private readonly SystemWebView _web = new();
    private readonly string _html;
    private readonly DispatcherTimer _limit = new() { Interval = TimeSpan.FromSeconds(45) };
    private readonly DispatcherTimer _noBrowser = new() { Interval = TimeSpan.FromSeconds(6) };
    private bool _finished;
    private bool _loaded;

    public event Action? Finished;

    /// <summary>Открытая сейчас заставка: сбой браузера системы закрывает её, не роняя приложение.</summary>
    public static IntroWindow? Current { get; private set; }

    /// <summary>
    /// Можно ли вообще показывать заставку. На Windows WebView2 нужна своя папка данных в профиле (рядом с программой, в Program Files,
    /// писать нельзя); нет такой папки - заставка пропускается.
    /// </summary>
    public static bool CanRun() => !OperatingSystem.IsWindows() || WebViewGuard.DataFolder() is not null;

    /// <summary>HTML заставки из сборки; null - нет (сборка без файла).</summary>
    public static string? Page()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("vampn.intro.html");
        if (stream is null)
        {
            return null;
        }
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    public static string VerseJson(Epigraph? e) =>
        e is null ? "null" : JsonSerializer.Serialize(new { title = e.Title, author = e.Author, lines = e.Lines }).Replace("<", "\\u003c");

    public IntroWindow(string html, Epigraph? verse, PixelSize size)
    {
        _html = html.Replace("/*EPIGRAPH*/null/*EPIGRAPH*/", VerseJson(verse));
        Title = "vampn";
        Icon = new WindowIcon(Avalonia.Platform.AssetLoader.Open(new Uri("avares://vampn/Assets/vampn.ico")));
        SystemDecorations = SystemDecorations.None;
        WindowStartupLocation = WindowStartupLocation.CenterScreen;
        Width = size.Width;
        Height = size.Height;
        CanResize = false;
        Background = new SolidColorBrush(Color.Parse("#040205"));
        Content = _web;
        _web.EnvironmentRequested += (_, e) =>
        {
            if (e is WindowsWebView2EnvironmentRequestedEventArgs windows)
            {
                windows.UserDataFolder = WebViewGuard.DataFolder();
                windows.AdditionalBrowserArguments = WebViewGuard.BrowserArguments;
            }
        };
        _web.AdapterCreated += (_, _) =>
        {
            _noBrowser.Stop();
            if (!_loaded)
            {
                _loaded = true;
                _web.NavigateToString(_html, new Uri("https://intro.vampn.local/"));
            }
        };
        _web.WebMessageReceived += (_, e) =>
        {
            if (e.Body == Done)
            {
                Finish();
            }
        };
        _web.NavigationStarted += (_, e) =>
        {
            if (e.Request?.Scheme == "vampn-intro")
            {
                e.Cancel = true;
                Finish();
            }
        };
        KeyDown += (_, e) =>
        {
            if (e.Key is Key.Escape or Key.Enter or Key.Space)
            {
                Finish();
            }
        };
        _limit.Tick += (_, _) => Finish();
        _noBrowser.Tick += (_, _) => Finish();   // браузер системы так и не поднялся (нет WebView2 или WebKit)
        Opened += (_, _) =>
        {
            Current = this;
            _limit.Start();
            _noBrowser.Start();
        };
        Closed += (_, _) => Finish();
    }

    /// <summary>Свежий стих с сервера, пока крылан ещё летит.</summary>
    public void SetVerse(Epigraph? verse)
    {
        if (!_finished && _loaded)
        {
            _ = _web.InvokeScript($"window.vampnSetEpigraph && window.vampnSetEpigraph({VerseJson(verse)});");
        }
    }

    /// <summary>Браузер системы не поднялся (или упал): заставка закрывается, приложение открывается как обычно.</summary>
    public void Abort() => Finish();

    private void Finish()
    {
        if (_finished)
        {
            return;
        }
        _finished = true;
        if (ReferenceEquals(Current, this))
        {
            Current = null;
        }
        _limit.Stop();
        _noBrowser.Stop();
        Finished?.Invoke();
        Dispatcher.UIThread.Post(Close);
    }
}
