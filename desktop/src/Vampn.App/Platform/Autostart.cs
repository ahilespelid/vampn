using Microsoft.Win32;

namespace Vampn.App.Platform;

/// <summary>Запуск окна vampn (в трее) при входе в систему.</summary>
internal static class Autostart
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string Name = "vampn";

    private static string MacAgent => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Library", "LaunchAgents", "com.vampn.app.plist");

    public static bool IsEnabled()
    {
        if (OperatingSystem.IsWindows())
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKey);
            return key?.GetValue(Name) is string;
        }
        return OperatingSystem.IsMacOS() && File.Exists(MacAgent);
    }

    public static void Set(bool enabled)
    {
        var exe = Environment.ProcessPath;
        if (exe is null)
        {
            return;
        }
        if (OperatingSystem.IsWindows())
        {
            using var key = Registry.CurrentUser.CreateSubKey(RunKey);
            if (enabled)
            {
                key.SetValue(Name, $"\"{exe}\" --tray");
            }
            else
            {
                key.DeleteValue(Name, throwOnMissingValue: false);
            }
            return;
        }
        if (!OperatingSystem.IsMacOS())
        {
            return;
        }
        if (!enabled)
        {
            File.Delete(MacAgent);
            return;
        }
        Directory.CreateDirectory(Path.GetDirectoryName(MacAgent)!);
        File.WriteAllText(MacAgent, $"""
            <?xml version="1.0" encoding="UTF-8"?>
            <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
            <plist version="1.0">
            <dict>
              <key>Label</key><string>com.vampn.app</string>
              <key>ProgramArguments</key>
              <array><string>{System.Security.SecurityElement.Escape(exe)}</string><string>--tray</string></array>
              <key>RunAtLoad</key><true/>
              <key>ProcessType</key><string>Interactive</string>
            </dict>
            </plist>
            """);
    }
}
