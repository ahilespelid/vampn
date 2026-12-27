using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Vampn.Core.Ipc;
using Vampn.Core.Update;

namespace Vampn.App.Service;

/// <summary>
/// Обновление vampn. Служба (система или root) смотрит выпуски: когда программу открыли, потом раз в 15 минут, пока она открыта, и раз
/// в 6 часов без неё. Нашла новую версию - на главном экране появляется квадратик; ставится она только после нажатия (или сама,
/// если человек включил «Обновлять автоматически»). Служба качает установщик своей системы в свой каталог (писать туда могут только
/// система и администраторы), сверяет SHA-256 с SHA256SUMS выпуска и с суммой GitHub и ставит:
/// Windows - установщик Inno Setup тихо (без UAC: служба уже от имени системы), macOS - пакет через installer отдельным заданием launchd.
/// Включённый VPN запоминается (resume.json) и новая служба сразу подключается так же; окно закрывается и открывается само.
/// Адрес выпусков и имена файлов служба берёт сама: окно может только попросить «проверь» и «поставь», а не подсунуть файл.
/// </summary>
internal sealed class Updater : BackgroundService
{
    private static readonly TimeSpan FirstCheck = TimeSpan.FromSeconds(90);
    private static readonly TimeSpan EveryOpen = TimeSpan.FromMinutes(15);   // программа открыта
    private static readonly TimeSpan Every = TimeSpan.FromHours(6);
    private static readonly TimeSpan RetryAfterError = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan ResultWait = TimeSpan.FromMinutes(15);
    private const int GraceSec = 60;        // автообновление: столько окно показывает «обновится через N с»
    private const int ManualGraceSec = 6;   // человек нажал: окно успевает показать, что скачано
    private const int WindowCloseSec = 6;   // от «устанавливается» до закрытия окон, которые не закрылись сами
    private const int MaxTries = 2;         // столько раз одна версия ставится сама; дальше - только кнопкой
    private const int CheckGapSec = 30;     // «проверить» из окна не чаще

    private readonly CoreRunner _runner;
    private readonly ILogger<Updater> _log;
    private readonly AppVersion _current = AppVersion.FromAssembly(typeof(Updater).Assembly.GetName().Version);
    private readonly string? _platform = UpdatePlatform.Current;
    private readonly bool _canInstall = InstalledByInstaller();
    private readonly object _gate = new();
    private readonly SemaphoreSlim _wake = new(0);
    private readonly UpdateClient _client;
    private UpdateStatus _status = new();
    private JsonObject _settings = new();
    private bool _installRequested;
    private bool _installNow;
    private bool _autoCancelled;
    private bool _graceManual;
    private CancellationTokenSource? _grace;
    private long _lastManualCheck;

    public Updater(CoreRunner runner, ILogger<Updater> log)
    {
        _runner = runner;
        _log = log;
        _client = new UpdateClient($"vampn-desktop/{_current}");
        _status.Current = _current.ToString();
    }

    public UpdateStatus Status
    {
        get
        {
            lock (_gate)
            {
                return JsonSerializer.Deserialize<UpdateStatus>(JsonSerializer.Serialize(_status, IpcJson.Options), IpcJson.Options)!;
            }
        }
    }

    /// <summary>vampn поставлен установщиком (а не распакован из архива): только такой обновляется сам.</summary>
    private static bool InstalledByInstaller() =>
        OperatingSystem.IsWindows() ? File.Exists(Path.Combine(AppContext.BaseDirectory, "unins000.exe"))
        : OperatingSystem.IsMacOS() && AppContext.BaseDirectory.StartsWith("/Applications/vampn.app/", StringComparison.Ordinal);

    // ---------- команды из окна ----------

    /// <summary>«Проверить обновления».</summary>
    public UpdateStatus RequestCheck()
    {
        lock (_gate)
        {
            var now = Now();
            // прошлая проверка не удалась - пробуем сразу
            if (!Busy && (now - _lastManualCheck >= CheckGapSec || _status.State == "error"))
            {
                _lastManualCheck = now;
                Wake();
            }
        }
        return Status;
    }

    /// <summary>Программу открыли: сразу смотрим, нет ли новой версии.</summary>
    public void ProgramOpened()
    {
        lock (_gate)
        {
            if (!Busy && _platform is not null)
            {
                Wake();
            }
        }
    }

    /// <summary>«Обновить»: скачать и поставить новую версию (уже скачанную - сразу).</summary>
    public UpdateStatus RequestInstall()
    {
        lock (_gate)
        {
            if (_status.State == "ready" && _grace is not null)
            {
                _installNow = true;
                _grace.Cancel();
            }
            else if (!Busy && _status.State != "off")
            {
                _installRequested = true;
                _status.State = "downloading";   // окно отвечает на кнопку сразу
                _status.Progress = 0;
                Wake();
            }
        }
        return Status;
    }

    /// <summary>Галочка «обновлять автоматически». Выключили, пока ждём установки, - установка отменяется.</summary>
    public UpdateStatus SetAuto(bool auto)
    {
        lock (_gate)
        {
            _settings["auto"] = auto;
            _status.Auto = auto;
            SaveSettings();
            if (!auto && _status.State == "ready" && _grace is not null && !_installNow && !_graceManual)
            {
                _autoCancelled = true;
                _grace.Cancel();
            }
            else if (auto && _status.State == "available")
            {
                Wake();
            }
        }
        return Status;
    }

    private bool Busy => _status.State is "checking" or "downloading" or "ready" or "installing";

    // ---------- цикл ----------

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        if (_platform is null)
        {
            Set(s => s.State = "off");
            return;
        }
        lock (_gate)
        {
            LoadSettings();
            _status.Auto = _settings["auto"]?.GetValue<bool>() ?? false;
        }
        FinishPrevious();
        var next = DateTime.UtcNow + FirstCheck;
        while (!ct.IsCancellationRequested)
        {
            var wait = next - DateTime.UtcNow;
            try
            {
                if (wait > TimeSpan.Zero)
                {
                    await _wake.WaitAsync(wait, ct);
                }
                while (_wake.CurrentCount > 0)
                {
                    _wake.Wait(0, CancellationToken.None);
                }
            }
            catch (OperationCanceledException)
            {
                return;
            }
            bool install;
            lock (_gate)
            {
                install = _installRequested;
                _installRequested = false;
            }
            var pause = _runner.Windows.Open ? EveryOpen : Every;
            var offered = !install && Status is { State: "available" or "manual" } before ? before.State : null;
            try
            {
                await CycleAsync(install, ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return;
            }
            catch (Exception e)
            {
                _log.LogWarning(e, "update");
                Set(s =>
                {
                    // очередная проверка не удалась, а новая версия уже найдена - продолжаем её предлагать
                    s.State = offered ?? "error";
                    s.Error = offered is null ? e.Message : null;
                    s.Progress = null;
                    s.InstallAt = null;
                });
                pause = RetryAfterError; // например, GitHub недоступен без VPN - пробуем раньше
            }
            next = DateTime.UtcNow + pause + TimeSpan.FromMinutes(Random.Shared.NextDouble());
        }
    }

    private async Task CycleAsync(bool install, CancellationToken ct)
    {
        Set(s =>
        {
            // новая версия уже на экране - перепроверяем молча, кнопка «Обновить» не мигает
            s.State = install ? "downloading" : s.State is "available" or "manual" ? s.State : "checking";
            s.Error = null;
            s.Progress = install ? 0 : null;
        });
        // GitHub не открылся (бывает в Китае) - выпуск через сервер vampn: он сам берёт его с GitHub и сверяет SHA-256
        var c = await _client.CheckAsync(_current, _platform!, ct, Vampn.Core.Api.VampnApi.DefaultUrl);
        Set(s =>
        {
            s.CheckedAt = Now();
            s.Latest = c?.Version.ToString();
            s.Title = c?.Title;
            s.Notes = c?.Notes;
            s.Url = c?.PageUrl;
            s.UpdatedFrom = c is null ? s.UpdatedFrom : null;
            s.State = c is null ? "uptodate" : !_canInstall ? "manual" : install ? "downloading" : "available";
        });
        if (c is null || !_canInstall)
        {
            return;
        }
        bool auto;
        int tries;
        lock (_gate)
        {
            auto = _status.Auto;
            tries = (_settings["failed"] as JsonObject)?[c.Version.ToString()]?.GetValue<int>() ?? 0;
        }
        if (!install && !auto)
        {
            return;
        }
        if (!install && tries >= MaxTries)
        {
            Set(s =>
            {
                s.State = "error";
                s.Error = $"версия {c.Version} уже {tries} раза не встала сама - нажмите «Обновить» или поставьте её вручную";
            });
            return;
        }

        Set(s =>
        {
            s.State = "downloading";
            s.Progress = 0;
        });
        CoreRunner.EnsureDataDir();
        Directory.CreateDirectory(ServicePaths.UpdateDir);
        CleanUpdateDir();
        var file = await _client.DownloadAsync(c, ServicePaths.UpdateDir, new Progress<int>(p => Set(s => s.Progress = p)), ct);
        _log.LogInformation("update {Version} downloaded and verified: {Path}", c.Version, file.Path);

        if (!await GraceAsync(install ? ManualGraceSec : GraceSec, install, ct))
        {
            return;
        }
        await InstallAsync(file, ct);
    }

    /// <summary>Ждать установки: окно показывает обратный отсчёт. false - человек выключил автообновление (не после своей кнопки «Обновить»).</summary>
    private async Task<bool> GraceAsync(int seconds, bool manual, CancellationToken ct)
    {
        using var grace = CancellationTokenSource.CreateLinkedTokenSource(ct);
        lock (_gate)
        {
            _grace = grace;
            _installNow = false;
            _autoCancelled = false;
            _graceManual = manual;
            _status.State = "ready";
            _status.Progress = null;
            _status.InstallAt = Now() + seconds;
        }
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(seconds), grace.Token);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
        }
        finally
        {
            lock (_gate)
            {
                _grace = null;
            }
        }
        ct.ThrowIfCancellationRequested();
        lock (_gate)
        {
            if (_autoCancelled)
            {
                _status.State = "available";
                _status.InstallAt = null;
                return false;
            }
            if (_installNow)
            {
                _status.InstallAt = Now();
            }
            return true;
        }
    }

    private async Task InstallAsync(DownloadedUpdate file, CancellationToken ct)
    {
        Set(s => s.State = "installing");
        if (UpdateClient.FileSha256(file.Path) != file.Sha256)
        {
            throw new InvalidDataException("установщик изменился после проверки - не запускаю");
        }
        _runner.SaveResume();
        lock (_gate)
        {
            var failed = _settings["failed"] as JsonObject ?? new JsonObject();
            var v = file.Version.ToString();
            failed[v] = (failed[v]?.GetValue<int>() ?? 0) + 1;
            _settings["failed"] = failed;
            _settings["pending"] = new JsonObject { ["version"] = v, ["from"] = _current.ToString(), ["at"] = Now() };
            SaveSettings();
        }
        var result = Path.Combine(ServicePaths.UpdateDir, "install.result");
        File.Delete(result);
        // окно уже видит «устанавливается» и закрывается само, оставив помощника; не закрылось - закрываем
        await Task.Delay(TimeSpan.FromSeconds(WindowCloseSec), ct);
        CloseWindows();
        await Task.Delay(TimeSpan.FromSeconds(1), ct);
        _log.LogInformation("installing update {Version}", file.Version);
        try
        {
            if (OperatingSystem.IsWindows())
            {
                LaunchWindows(file.Path, result);
            }
            else if (OperatingSystem.IsMacOS())
            {
                LaunchMac(file.Path, result);
            }
            else
            {
                throw new PlatformNotSupportedException("для этой системы обновлений нет");
            }
        }
        catch (Exception e)
        {
            // установщик не запустился: служба прежняя, ждать нечего
            CoreRunner.DropResume();
            lock (_gate)
            {
                _settings.Remove("pending");
                SaveSettings();
            }
            throw new InvalidOperationException("установщик не запустился: " + e.Message, e);
        }

        // установщик остановит службу; если служба всё ещё жива - установка не дошла до замены файлов
        var deadline = DateTime.UtcNow + ResultWait;
        while (!File.Exists(result) && DateTime.UtcNow < deadline)
        {
            await Task.Delay(TimeSpan.FromSeconds(3), ct);
        }
        await Task.Delay(TimeSpan.FromSeconds(10), ct);
        var code = File.Exists(result) ? (await File.ReadAllTextAsync(result, ct)).Trim() : "нет ответа";
        CoreRunner.DropResume();
        lock (_gate)
        {
            _settings.Remove("pending");
            SaveSettings();
        }
        throw new InvalidOperationException($"обновление до {file.Version} не встало (код {code}), журнал: {Path.Combine(ServicePaths.UpdateDir, "install.log")}");
    }

    /// <summary>После установки (служба уже новая): сверить версию и убрать установщики.</summary>
    private void FinishPrevious()
    {
        lock (_gate)
        {
            if (_settings["pending"] is JsonObject p && AppVersion.TryParse(p["version"]?.ToString(), out var want))
            {
                var from = p["from"]?.ToString();
                if (_current >= want)
                {
                    (_settings["failed"] as JsonObject)?.Remove(want.ToString());
                    _status.State = "uptodate";
                    _status.UpdatedFrom = from;
                    _log.LogInformation("updated from {From} to {Current}", from, _current);
                }
                else
                {
                    var result = Path.Combine(ServicePaths.UpdateDir, "install.result");
                    var code = File.Exists(result) ? File.ReadAllText(result).Trim() : "нет ответа";
                    _status.State = "error";
                    _status.Error = $"обновление до {want} не встало (код {code}), журнал: {Path.Combine(ServicePaths.UpdateDir, "install.log")}";
                }
                _settings.Remove("pending");
                SaveSettings();
            }
        }
        CleanUpdateDir();
    }

    // ---------- платформы ----------

    private static void LaunchWindows(string installer, string result)
    {
        var cmd = Path.Combine(ServicePaths.UpdateDir, "install.cmd");
        File.WriteAllText(cmd, InstallScripts.WindowsCmd(installer, Path.Combine(ServicePaths.UpdateDir, "install.log"), result, ServicePaths.ServiceName));
        var psi = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"))
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            WorkingDirectory = ServicePaths.UpdateDir,
        };
        psi.ArgumentList.Add("/d");
        psi.ArgumentList.Add("/c");
        psi.ArgumentList.Add(cmd);
        using var _ = Process.Start(psi) ?? throw new InvalidOperationException("cmd.exe не запустился");
    }

    [System.Runtime.Versioning.SupportedOSPlatform("macos")]
    private static void LaunchMac(string pkg, string result)
    {
        var dir = ServicePaths.UpdateDir;
        var sh = Path.Combine(dir, "install.sh");
        var plist = Path.Combine(dir, InstallScripts.UpdateLabel + ".plist");
        var daemonPlist = $"/Library/LaunchDaemons/{ServicePaths.LaunchdLabel}.plist";
        File.WriteAllText(sh, InstallScripts.MacSh(pkg, result, ServicePaths.LaunchdLabel, daemonPlist));
        File.SetUnixFileMode(sh, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        File.WriteAllText(plist, InstallScripts.MacPlist(sh, Path.Combine(dir, "install.log")));
        File.SetUnixFileMode(plist, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.GroupRead | UnixFileMode.OtherRead);
        Launchctl("bootout", $"system/{InstallScripts.UpdateLabel}");
        if (Launchctl("bootstrap", "system", plist) is var (code, output) && code != 0)
        {
            throw new InvalidOperationException($"launchd не принял задание установки ({code}): {output}");
        }
    }

    private static (int Code, string Output) Launchctl(params string[] args)
    {
        var psi = new ProcessStartInfo("/bin/launchctl")
        {
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        foreach (var a in args)
        {
            psi.ArgumentList.Add(a);
        }
        using var p = Process.Start(psi)!;
        var output = p.StandardOutput.ReadToEnd() + p.StandardError.ReadToEnd();
        p.WaitForExit(30000);
        return (p.HasExited ? p.ExitCode : -1, output.Trim());
    }

    /// <summary>Окна vampn у всех вошедших, которые не закрылись сами (иначе установщик не заменит файлы на Windows).</summary>
    private void CloseWindows()
    {
        foreach (var p in Process.GetProcessesByName("vampn"))
        {
            using (p)
            {
                try
                {
                    if (p.Id == Environment.ProcessId || (OperatingSystem.IsWindows() && p.SessionId == 0))
                    {
                        continue;
                    }
                    if (OperatingSystem.IsWindows())
                    {
                        p.Kill();
                    }
                    else
                    {
                        _ = kill(p.Id, 15);
                    }
                }
                catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception or NotSupportedException)
                {
                    _log.LogDebug(e, "close window {Pid}", p.Id);
                }
            }
        }
    }

    [DllImport("libc", SetLastError = true)]
    private static extern int kill(int pid, int sig);

    // ---------- файлы ----------

    private static void CleanUpdateDir()
    {
        if (!Directory.Exists(ServicePaths.UpdateDir))
        {
            return;
        }
        foreach (var f in Directory.EnumerateFiles(ServicePaths.UpdateDir))
        {
            var name = Path.GetFileName(f);
            if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) || name.EndsWith(".pkg", StringComparison.Ordinal) || name.EndsWith(".part", StringComparison.Ordinal))
            {
                try
                {
                    File.Delete(f);
                }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException)
                {
                }
            }
        }
    }

    private void LoadSettings()
    {
        try
        {
            _settings = File.Exists(ServicePaths.UpdateSettingsFile)
                ? JsonNode.Parse(File.ReadAllText(ServicePaths.UpdateSettingsFile)) as JsonObject ?? new JsonObject()
                : new JsonObject();
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException)
        {
            _settings = new JsonObject();
        }
    }

    private void SaveSettings()
    {
        try
        {
            CoreRunner.EnsureDataDir();
            CoreRunner.WriteSecret(ServicePaths.UpdateSettingsFile, _settings.ToJsonString());
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            _log.LogWarning(e, "update settings");
        }
    }

    private void Set(Action<UpdateStatus> change)
    {
        lock (_gate)
        {
            change(_status);
        }
    }

    private void Wake()
    {
        if (_wake.CurrentCount == 0)
        {
            _wake.Release();
        }
    }

    private static long Now() => DateTimeOffset.UtcNow.ToUnixTimeSeconds();

    public override void Dispose()
    {
        _client.Dispose();
        base.Dispose();
    }
}
