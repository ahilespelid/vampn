using System.Text.RegularExpressions;

namespace Vampn.Core.Platform;

/// <summary>
/// Встроенный браузер заставки (WebView2 на Windows) не должен мешать запуску приложения.
/// Без явной папки данных WebView2 пишет рядом с vampn.exe, то есть в Program Files, куда обычному пользователю писать нельзя:
/// создание окружения падает с «Отказано в доступе», а исключение приходит из async void и закрывает всё приложение.
/// </summary>
public static partial class WebViewGuard
{
    /// <summary>
    /// Звук заставки и живого шара - без ожидания первого нажатия (WebView2). У всех окон одинаково: с общей папкой данных и разными
    /// параметрами второе окно не откроется.
    /// </summary>
    public const string BrowserArguments = "--autoplay-policy=no-user-gesture-required";

    /// <summary>
    /// Папка данных браузера заставки в профиле человека (%LOCALAPPDATA%\vampn\WebView2). null - создать её или писать в неё нельзя:
    /// тогда заставка пропускается.
    /// </summary>
    public static string? DataFolder(string? localAppData = null)
    {
        try
        {
            var root = localAppData ?? Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (string.IsNullOrWhiteSpace(root))
            {
                return null;
            }
            var dir = Path.Combine(root, "vampn", "WebView2");
            Directory.CreateDirectory(dir);
            var probe = Path.Combine(dir, ".write-test");
            File.WriteAllText(probe, "");
            File.Delete(probe);
            return dir;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or NotSupportedException or ArgumentException)
        {
            return null;
        }
    }

    /// <summary>
    /// Сбой пришёл из браузера системы (Avalonia.Controls.NativeWebView, WebViewAdapter, WebView2...), а не из кода приложения:
    /// такое исключение гасится, закрывается только заставка.
    /// </summary>
    public static bool IsWebViewFailure(Exception? error)
    {
        for (var e = error; e is not null; e = e.InnerException)
        {
            if (e is AggregateException agg && agg.InnerExceptions.Any(IsWebViewFailure))
            {
                return true;
            }
            if (e.StackTrace is { } trace && FromWebView().IsMatch(trace))
            {
                return true;
            }
        }
        return false;
    }

    [GeneratedRegex(@"Avalonia\.Controls\.[\w.]*WebView")]
    private static partial Regex FromWebView();
}
