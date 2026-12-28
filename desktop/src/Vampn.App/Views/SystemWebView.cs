using Avalonia.Controls;
using Avalonia.Input;
using Vampn.Core.Platform;

namespace Vampn.App.Views;

/// <summary>
/// Браузер системы, который не роняет программу из-за клавиатуры. Окно, нажатое в панели задач, Windows делает активным ещё свёрнутым;
/// NativeWebView сразу передаёт браузеру клавиатуру, а невидимый WebView2 отвечает исключением. Оно приходит из обработчика окна,
/// мимо Dispatcher.UnhandledException, и закрывало всю программу.
/// </summary>
internal sealed class SystemWebView : NativeWebView
{
    private bool _missed;

    protected override Type StyleKeyOverride => typeof(NativeWebView);

    protected override void OnGotFocus(GotFocusEventArgs e)
    {
        try
        {
            base.OnGotFocus(e);
            _missed = false;
        }
        catch (Exception error) when (WebViewGuard.IsWebViewFailure(error))
        {
            _missed = true;
        }
    }

    /// <summary>Окно снова на экране: отдать браузеру клавиатуру, которую он не смог принять, пока был свёрнут.</summary>
    public void RetryFocus()
    {
        if (_missed && IsFocused && TopLevel.GetTopLevel(this) is { } top)
        {
            _missed = false;
            top.FocusManager?.ClearFocus();
            Focus();
        }
    }
}
