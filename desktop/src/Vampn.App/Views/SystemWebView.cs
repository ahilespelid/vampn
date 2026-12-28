using System.Runtime.InteropServices;
using Avalonia.Controls;
using Avalonia.Input;
using Avalonia.Threading;
using Vampn.Core.Platform;

namespace Vampn.App.Views;

/// <summary>
/// Браузер системы, который не роняет программу из-за клавиатуры. Окно, нажатое в панели задач, Windows делает активным ещё свёрнутым;
/// NativeWebView сразу передаёт браузеру клавиатуру, а невидимый WebView2 отвечает исключением. Оно приходит из обработчика окна,
/// мимо Dispatcher.UnhandledException, и закрывало всю программу.
/// </summary>
internal sealed class SystemWebView : NativeWebView
{
    protected override Type StyleKeyOverride => typeof(NativeWebView);

    protected override void OnGotFocus(GotFocusEventArgs e)
    {
        try
        {
            base.OnGotFocus(e);
        }
        catch (Exception error) when (WebViewGuard.IsWebViewFailure(error))
        {
            // окно ещё свёрнуто: клавиатуру отдаст TakeKeyboard, когда оно развернётся
        }
    }

    /// <summary>
    /// Окно снова на экране: клавиатура должна быть у страницы, а не у самого окна (Windows). Браузер показывается чуть позже окна,
    /// поэтому попыток несколько; если клавиатура уже у браузера, ничего не меняется.
    /// </summary>
    public void TakeKeyboard(int attempts = 6)
    {
        if (!OperatingSystem.IsWindows())
        {
            return;
        }
        DispatcherTimer.RunOnce(() =>
        {
            if (TopLevel.GetTopLevel(this) is not Window { IsActive: true, IsVisible: true } window
                || window.WindowState == WindowState.Minimized || BrowserHasKeyboard())
            {
                return;
            }
            window.FocusManager?.ClearFocus();   // без этого Focus() решит, что клавиатура уже там
            Focus();
            if (attempts > 1)
            {
                TakeKeyboard(attempts - 1);
            }
        }, TimeSpan.FromMilliseconds(150));
    }

    private static bool BrowserHasKeyboard()
    {
        var name = new char[64];
        var length = GetClassName(GetFocus(), name, name.Length);
        return new string(name, 0, length).StartsWith("Chrome_", StringComparison.Ordinal);
    }

    [DllImport("user32.dll")]
    private static extern IntPtr GetFocus();

    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "GetClassNameW")]
    private static extern int GetClassName(IntPtr window, [Out] char[] name, int size);
}
