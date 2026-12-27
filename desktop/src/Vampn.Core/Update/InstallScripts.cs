using System.Security;

namespace Vampn.Core.Update;

/// <summary>
/// Тексты, которыми ставится обновление. Установщик запускает служба, но не своим дочерним процессом напрямую:
/// установщик сам останавливает службу (Windows - PrepareToInstall в vampn.iss, macOS - preinstall пакета), и служба при этом
/// гибнет. Поэтому на Windows установщик идёт через install.cmd (после него служба поднимается в любом случае), на macOS -
/// отдельным заданием launchd. Окно перед установкой закрывается и оставляет помощника, который откроет его снова.
/// </summary>
public static class InstallScripts
{
    public const string UpdateLabel = "com.vampn.update";

    /// <summary>Windows: тихая установка Inno Setup, код выхода в файл, служба запускается в любом случае (уже работает - не страшно).</summary>
    public static string WindowsCmd(string installer, string log, string result, string serviceName)
    {
        foreach (var p in new[] { installer, log, result })
        {
            if (p.IndexOfAny(['"', '%', '\r', '\n', '^', '&', '|', '<', '>']) >= 0)
            {
                throw new ArgumentException($"путь «{p}» нельзя подставить в cmd");
            }
        }
        if (!serviceName.All(char.IsAsciiLetterOrDigit))
        {
            throw new ArgumentException("имя службы - только буквы и цифры", nameof(serviceName));
        }
        return "@echo off\r\n"
            + $"\"{installer}\" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /FORCECLOSEAPPLICATIONS /LOG=\"{log}\"\r\n"
            + $">\"{result}\" echo %ERRORLEVEL%\r\n"
            + $"sc start {serviceName} >nul 2>&1\r\n";
    }

    /// <summary>macOS: установка пакета, код выхода в файл; если демон после этого не загружен (пакет не встал) - загрузить прежний.</summary>
    public static string MacSh(string pkg, string result, string daemonLabel, string daemonPlist) =>
        "#!/bin/sh\n"
        + $"/usr/sbin/installer -pkg {Sh(pkg)} -target /\n"
        + $"echo $? > {Sh(result)}\n"
        + $"/bin/launchctl print system/{Label(daemonLabel)} >/dev/null 2>&1 || /bin/launchctl bootstrap system {Sh(daemonPlist)}\n"
        + "exit 0\n";

    /// <summary>macOS: разовое задание launchd (не из /Library/LaunchDaemons - после перезагрузки его нет).</summary>
    public static string MacPlist(string script, string log) =>
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
        + "<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n"
        + "<plist version=\"1.0\">\n<dict>\n"
        + $"  <key>Label</key><string>{UpdateLabel}</string>\n"
        + "  <key>ProgramArguments</key>\n  <array>\n"
        + "    <string>/bin/sh</string>\n"
        + $"    <string>{Xml(script)}</string>\n"
        + "  </array>\n"
        + "  <key>RunAtLoad</key><true/>\n"
        + "  <key>KeepAlive</key><false/>\n"
        + "  <key>LaunchOnlyOnce</key><true/>\n"
        + $"  <key>StandardOutPath</key><string>{Xml(log)}</string>\n"
        + $"  <key>StandardErrorPath</key><string>{Xml(log)}</string>\n"
        + "</dict>\n</plist>\n";

    /// <summary>
    /// Windows, помощник окна (PowerShell от имени человека): ждёт, пока установщик закончит и на месте окажется новая версия, и открывает
    /// vampn: окном (window) или в трее. Установщик так и не появился (2 мин) или закончил, а версия прежняя (не встала), - открывает то, что есть.
    /// </summary>
    public static string WindowsRelaunch(string exe, AppVersion want, bool window = false) =>
        $"$exe = {Ps(exe)}; $want = '{want}'\n"
        + "$deadline = (Get-Date).AddMinutes(15); $seen = $false; $quiet = 0\n"
        + "Start-Sleep -Seconds 4\n"
        + "while ((Get-Date) -lt $deadline) {\n"
        + "  $busy = @(Get-Process -Name 'vampn-setup*' -ErrorAction SilentlyContinue).Count -gt 0\n"
        + "  if ($busy) { $seen = $true; $quiet = 0 } else { $quiet++ }\n"
        + "  $v = ''\n"
        + "  try { $i = (Get-Item -LiteralPath $exe).VersionInfo; $v = '{0}.{1}.{2}' -f $i.FileMajorPart, $i.FileMinorPart, $i.FileBuildPart } catch { }\n"
        + "  if ($quiet -ge 2 -and $v -eq $want) { break }\n"
        + "  if (-not $seen -and $quiet -ge 60) { break }\n"
        + "  if ($seen -and $quiet -ge 10) { break }\n"
        + "  Start-Sleep -Seconds 2\n"
        + "}\n"
        + "Start-Sleep -Seconds 2\n"
        + (window ? "Start-Process -FilePath $exe\n" : "Start-Process -FilePath $exe -ArgumentList '--tray'\n");

    /// <summary>macOS, помощник окна (sh от имени человека): то же, версия - из Info.plist пакета, установщик - процесс installer.</summary>
    public static string MacRelaunch(string app, AppVersion want, bool window = false) =>
        "exec >/dev/null 2>&1\n"
        + "trap '' HUP\n"
        + $"app={Sh(app)}; want='{want}'\n"
        + "sleep 4\n"
        + "seen=0; quiet=0; i=0\n"
        + "while [ $i -lt 450 ]; do\n"
        + "  i=$((i+1))\n"
        + "  if /usr/bin/pgrep -xq installer; then seen=1; quiet=0; else quiet=$((quiet+1)); fi\n"
        + "  v=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' \"$app/Contents/Info.plist\" 2>/dev/null)\n"
        + "  if [ $quiet -ge 2 ] && [ \"$v\" = \"$want\" ]; then break; fi\n"
        + "  if [ $seen -eq 0 ] && [ $quiet -ge 60 ]; then break; fi\n"
        + "  if [ $seen -eq 1 ] && [ $quiet -ge 10 ]; then break; fi\n"
        + "  sleep 2\n"
        + "done\n"
        + "sleep 2\n"
        + (window ? "/usr/bin/open -a \"$app\"\n" : "/usr/bin/open -a \"$app\" --args --tray\n");

    /// <summary>Строка в одинарных кавычках для sh.</summary>
    public static string Sh(string s) => "'" + s.Replace("'", "'\\''") + "'";

    /// <summary>Строка в одинарных кавычках для PowerShell.</summary>
    public static string Ps(string s) => "'" + s.Replace("'", "''") + "'";

    private static string Xml(string s) => SecurityElement.Escape(s) ?? "";

    private static string Label(string label) =>
        label.All(ch => char.IsAsciiLetterOrDigit(ch) || ch is '.' or '-' or '_') ? label : throw new ArgumentException("плохая метка launchd", nameof(label));
}
