using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text.Json;
using Avalonia.Media.Imaging;

namespace Vampn.App.Platform;

/// <summary>Программа для списка выбора: имя, путь (.exe на Windows, .app на macOS) и значок.</summary>
public sealed record AppEntry(string Name, string Path, bool Running, bool Installed = false);

/// <summary>
/// Установленные и запущенные программы. Windows: ярлыки меню «Пуск» (всех пользователей и свои) и запущенные процессы.
/// macOS: /Applications, /System/Applications, ~/Applications и запущенные процессы.
/// </summary>
public static class AppCatalog
{
    private static readonly ConcurrentDictionary<string, Bitmap?> Icons = new(StringComparer.OrdinalIgnoreCase);

    public static Task<List<AppEntry>> ListAsync() => Task.Run(() =>
    {
        var all = new Dictionary<string, AppEntry>(StringComparer.OrdinalIgnoreCase);
        try
        {
            foreach (var e in OperatingSystem.IsWindows() ? WindowsInstalled() : OperatingSystem.IsMacOS() ? MacInstalled() : [])
            {
                all.TryAdd(e.Path, e with { Installed = true });
            }
        }
        catch (Exception)
        {
            // список установленных - не главное, запущенные всё равно покажем
        }
        foreach (var e in Running())
        {
            all[e.Path] = all.TryGetValue(e.Path, out var known) ? known with { Running = true } : e;
        }
        return all.Values.OrderByDescending(e => e.Running).ThenBy(e => e.Name, StringComparer.CurrentCultureIgnoreCase).ToList();
    });

    /// <summary>Значок программы (кэшируется). null - значка нет, показывается первая буква.</summary>
    public static Bitmap? Icon(string path) => Icons.GetOrAdd(path, p =>
    {
        try
        {
            return OperatingSystem.IsWindows() ? WindowsIcon(p) : OperatingSystem.IsMacOS() ? MacIcon(p) : null;
        }
        catch (Exception)
        {
            return null;
        }
    });

    // ---------- Windows ----------

    private static IEnumerable<AppEntry> WindowsInstalled()
    {
        var roots = new[]
        {
            Environment.GetFolderPath(Environment.SpecialFolder.CommonStartMenu),
            Environment.GetFolderPath(Environment.SpecialFolder.StartMenu),
        };
        dynamic? shell = null;
        try
        {
            var type = Type.GetTypeFromProgID("WScript.Shell");
            shell = type is null ? null : Activator.CreateInstance(type);
        }
        catch (Exception)
        {
            shell = null;
        }
        if (shell is null)
        {
            yield break;
        }
        foreach (var root in roots.Where(Directory.Exists))
        {
            IEnumerable<string> links;
            try
            {
                // на русской Windows внутри есть закрытая папка-ссылка «Программы»: без IgnoreInaccessible терялся весь список
                links = Directory.EnumerateFiles(root, "*.lnk", new EnumerationOptions { RecurseSubdirectories = true, IgnoreInaccessible = true }).ToList();
            }
            catch (Exception)
            {
                continue;
            }
            foreach (var lnk in links)
            {
                string? target = null;
                try
                {
                    target = (string)shell.CreateShortcut(lnk).TargetPath;
                }
                catch (Exception)
                {
                }
                if (target is null || !target.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) || !File.Exists(target))
                {
                    continue;
                }
                var name = System.IO.Path.GetFileNameWithoutExtension(lnk);
                if (name.Contains("uninstall", StringComparison.OrdinalIgnoreCase) || name.StartsWith("удал", StringComparison.OrdinalIgnoreCase)
                    || System.IO.Path.GetFileName(target).StartsWith("unins", StringComparison.OrdinalIgnoreCase)
                    || target.StartsWith(Environment.GetFolderPath(Environment.SpecialFolder.Windows), StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                yield return new AppEntry(name, target, false);
            }
        }
    }

    private static Bitmap? WindowsIcon(string exe)
    {
        if (!OperatingSystem.IsWindows())
        {
            return null;
        }
        using var icon = System.Drawing.Icon.ExtractAssociatedIcon(exe);
        if (icon is null)
        {
            return null;
        }
        using var bmp = icon.ToBitmap();
        using var ms = new MemoryStream();
        bmp.Save(ms, System.Drawing.Imaging.ImageFormat.Png);
        ms.Position = 0;
        return new Bitmap(ms);
    }

    // ---------- macOS ----------

    private static IEnumerable<AppEntry> MacInstalled()
    {
        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var roots = new[] { "/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", System.IO.Path.Combine(home, "Applications") };
        foreach (var root in roots.Where(Directory.Exists))
        {
            foreach (var app in Directory.EnumerateDirectories(root, "*.app"))
            {
                yield return new AppEntry(System.IO.Path.GetFileNameWithoutExtension(app), app, false);
            }
        }
    }

    /// <summary>Значок .app: Contents/Resources/*.icns -> PNG системной утилитой sips (кэш в ~/Library/Caches/vampn).</summary>
    private static Bitmap? MacIcon(string app)
    {
        var plist = System.IO.Path.Combine(app, "Contents", "Info.plist");
        var iconName = PlistValue(plist, "CFBundleIconFile");
        if (iconName is null)
        {
            return null;
        }
        if (!iconName.EndsWith(".icns", StringComparison.OrdinalIgnoreCase))
        {
            iconName += ".icns";
        }
        var icns = System.IO.Path.Combine(app, "Contents", "Resources", iconName);
        if (!File.Exists(icns))
        {
            return null;
        }
        var cache = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Library", "Caches", "vampn", "icons");
        Directory.CreateDirectory(cache);
        var png = System.IO.Path.Combine(cache, Convert.ToHexString(System.Security.Cryptography.SHA1.HashData(System.Text.Encoding.UTF8.GetBytes(icns))) + ".png");
        if (!File.Exists(png))
        {
            Run("/usr/bin/sips", ["-s", "format", "png", "-Z", "64", icns, "--out", png]);
        }
        return File.Exists(png) ? new Bitmap(png) : null;
    }

    private static string? PlistValue(string plist, string key)
    {
        if (!File.Exists(plist))
        {
            return null;
        }
        var json = Run("/usr/bin/plutil", ["-convert", "json", "-o", "-", plist]);
        try
        {
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.TryGetProperty(key, out var v) ? v.GetString() : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    // ---------- запущенные ----------

    private static IEnumerable<AppEntry> Running()
    {
        var self = Environment.ProcessId;
        foreach (var p in Process.GetProcesses())
        {
            string? path = null;
            try
            {
                if (p.Id != self && p.Id > 4)
                {
                    path = p.MainModule?.FileName;
                }
            }
            catch (Exception)
            {
                // чужие и системные процессы без прав - пропускаем
            }
            finally
            {
                p.Dispose();
            }
            if (path is null)
            {
                continue;
            }
            if (OperatingSystem.IsWindows())
            {
                if (path.StartsWith(Environment.GetFolderPath(Environment.SpecialFolder.Windows), StringComparison.OrdinalIgnoreCase))
                {
                    continue; // системные службы Windows в выбор не кладём
                }
                string name;
                try
                {
                    name = FileVersionInfo.GetVersionInfo(path).FileDescription is { Length: > 0 } d ? d : System.IO.Path.GetFileNameWithoutExtension(path);
                }
                catch (Exception)
                {
                    name = System.IO.Path.GetFileNameWithoutExtension(path);
                }
                yield return new AppEntry(name, path, true);
            }
            else if (OperatingSystem.IsMacOS())
            {
                var app = path.IndexOf(".app/", StringComparison.Ordinal);
                if (app > 0)
                {
                    var bundle = path[..(app + 4)];
                    yield return new AppEntry(System.IO.Path.GetFileNameWithoutExtension(bundle), bundle, true);
                }
                else if (!path.StartsWith("/System/", StringComparison.Ordinal) && !path.StartsWith("/usr/", StringComparison.Ordinal))
                {
                    yield return new AppEntry(System.IO.Path.GetFileName(path), path, true);
                }
            }
        }
    }

    private static string Run(string exe, string[] args)
    {
        try
        {
            using var p = Process.Start(new ProcessStartInfo(exe, args) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false })!;
            var output = p.StandardOutput.ReadToEnd();
            p.WaitForExit(5000);
            return output;
        }
        catch (Exception)
        {
            return "";
        }
    }
}
