using System.ComponentModel;
using System.Diagnostics;
using System.Text;
using Vampn.Core.Update;

namespace Vampn.App.Platform;

/// <summary>
/// Окно перед установкой обновления закрывается, а этот помощник (от имени человека, без окна) ждёт конца установки
/// и открывает vampn снова: обновлял человек - окном, поставилось само - в трее. Тексты помощников - в InstallScripts.
/// </summary>
internal static class Relauncher
{
    /// <summary>false - помощник не запустился: окно всё равно закроется, vampn откроется при следующем входе в систему.</summary>
    public static bool Spawn(AppVersion want, bool window)
    {
        try
        {
            if (OperatingSystem.IsWindows() && Environment.ProcessPath is { } exe)
            {
                var script = InstallScripts.WindowsRelaunch(exe, want, window);
                var psi = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "WindowsPowerShell", "v1.0", "powershell.exe"))
                {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                };
                foreach (var a in new[] { "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
                             "-EncodedCommand", Convert.ToBase64String(Encoding.Unicode.GetBytes(script)) })
                {
                    psi.ArgumentList.Add(a);
                }
                Process.Start(psi)?.Dispose();
                return true;
            }
            if (OperatingSystem.IsMacOS() && BundlePath() is { } app)
            {
                var psi = new ProcessStartInfo("/bin/sh") { UseShellExecute = false };
                psi.ArgumentList.Add("-c");
                psi.ArgumentList.Add(InstallScripts.MacRelaunch(app, want, window));
                Process.Start(psi)?.Dispose();
                return true;
            }
        }
        catch (Exception e) when (e is Win32Exception or InvalidOperationException or IOException)
        {
        }
        return false;
    }

    /// <summary>Открыть страницу (выпуск на GitHub) в браузере.</summary>
    public static void OpenUrl(string url)
    {
        if (Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme == Uri.UriSchemeHttps)
        {
            OpenLink(url);
        }
    }

    /// <summary>Открыть ссылку системой: сайт, письмо или ключ в AmneziaVPN (vpn://). false - нечем или нельзя.</summary>
    public static bool OpenLink(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var u) || u.Scheme is not ("https" or "mailto" or "vpn"))
        {
            return false;
        }
        try
        {
            if (OperatingSystem.IsMacOS())
            {
                Process.Start("/usr/bin/open", u.OriginalString)?.Dispose();
            }
            else
            {
                Process.Start(new ProcessStartInfo(u.OriginalString) { UseShellExecute = true })?.Dispose();
            }
            return true;
        }
        catch (Exception e) when (e is Win32Exception or InvalidOperationException)
        {
            return false;
        }
    }

    /// <summary>.../vampn.app/Contents/MacOS/ -> .../vampn.app</summary>
    private static string? BundlePath()
    {
        var app = new DirectoryInfo(AppContext.BaseDirectory.TrimEnd('/')).Parent?.Parent;
        return app is not null && app.Name.EndsWith(".app", StringComparison.Ordinal) ? app.FullName : null;
    }
}
