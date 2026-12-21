using Vampn.Core.Platform;
using Xunit;

namespace Vampn.Core.Tests;

/// <summary>Заставка в браузере системы: безопасная папка данных и гашение сбоя браузера, чтобы приложение запускалось.</summary>
public class WebViewGuardTests
{
    /// <summary>Исключение с заданным стеком: настоящий стек падения лежит в журнале Windows, подделать его иначе нельзя.</summary>
    private sealed class WithTrace(string trace, Exception? inner = null) : Exception("Отказано в доступе.", inner)
    {
        public override string? StackTrace => trace;
    }

    // Стек падения 0.2.2 на Windows (журнал .NET Runtime, событие 1026).
    private const string RealCrash =
        "   at Avalonia.Controls.Win.WebView2.WebView2HwndAdapter.CreateBuilder(WindowsWebView2EnvironmentRequestedEventArgs environmentArgs)\n" +
        "   at Avalonia.Controls.WebViewAdapter.CreateFactory(Action`1 environmentRequested)\n" +
        "   at Avalonia.Controls.NativeWebView.OnAttached()\n" +
        "   at System.Threading.Tasks.Task.<>c.<ThrowAsync>b__124_0(Object state)\n" +
        "   at Avalonia.Threading.SendOrPostCallbackDispatcherOperation.InvokeCore()";

    [Fact]
    public void DataFolderIsCreatedInProfileAndWritable()
    {
        var root = Path.Combine(Path.GetTempPath(), "vampn-wv-" + Guid.NewGuid().ToString("N"));
        try
        {
            var dir = WebViewGuard.DataFolder(root);
            Assert.Equal(Path.Combine(root, "vampn", "WebView2"), dir);
            Assert.True(Directory.Exists(dir));
            Assert.Empty(Directory.GetFiles(dir)); // пробная запись за собой убирается
        }
        finally
        {
            if (Directory.Exists(root))
            {
                Directory.Delete(root, recursive: true);
            }
        }
    }

    [Fact]
    public void DataFolderIsNullWhenProfileFolderCannotBeUsed()
    {
        var file = Path.GetTempFileName(); // вместо папки профиля лежит файл: создать внутри него каталог нельзя
        try
        {
            Assert.Null(WebViewGuard.DataFolder(file));
            Assert.Null(WebViewGuard.DataFolder(""));
        }
        finally
        {
            File.Delete(file);
        }
    }

    [Fact]
    public void RealCrashOfVersion022IsRecognised()
    {
        Assert.True(WebViewGuard.IsWebViewFailure(new WithTrace(RealCrash)));
        Assert.True(WebViewGuard.IsWebViewFailure(new InvalidOperationException("внешнее", new WithTrace(RealCrash))));
        Assert.True(WebViewGuard.IsWebViewFailure(new AggregateException(new WithTrace(RealCrash))));
    }

    [Fact]
    public void OwnErrorsAreNotSwallowed()
    {
        Assert.False(WebViewGuard.IsWebViewFailure(null));
        Assert.False(WebViewGuard.IsWebViewFailure(new InvalidOperationException("ошибка приложения")));
        Assert.False(WebViewGuard.IsWebViewFailure(new WithTrace(
            "   at Vampn.App.Views.IntroWindow.Finish()\n   at Avalonia.Threading.Dispatcher.ExecuteJob(DispatcherOperation job)")));
        Assert.False(WebViewGuard.IsWebViewFailure(new WithTrace("   at Vampn.App.ViewModels.KeysViewModel.Load()")));
    }
}
