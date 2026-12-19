using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging;
using Vampn.Core.Ipc;
using Vampn.Core.SingBox;

namespace Vampn.App.Service;

/// <summary>
/// Ядро amnezia-box в службе: запуск с конфигом от окна, перезапуск при падении, журнал, счётчики
/// и переход между серверами ключа (основной первым; не отвечает дважды подряд - следующий; основной ожил - обратно на него).
/// </summary>
internal sealed class CoreRunner : IAsyncDisposable
{
    private const int CheckEverySec = 15;
    private const int PrimaryRecheckSec = 180;
    private const int ProbeTimeoutMs = 6000;

    private readonly ILogger<CoreRunner> _log;
    private readonly SemaphoreSlim _op = new(1, 1);
    private readonly object _gate = new();
    private readonly LogRing _lines = new(3000);
    private readonly Dictionary<string, int> _fails = new();
    private readonly Dictionary<string, DateTime> _primaryChecked = new();

    private Process? _proc;
    private ClashApi? _api;
    private CancellationTokenSource? _loopCts;
    private Task? _loop;
    private List<CoreGroup> _groups = new();
    private CoreStatus _status = new();
    private bool _desired;
    private JsonObject? _lastStart;
    private bool _lastBoot;
    private int _restarts;
    private string? _coreVersion;

    public CoreRunner(ILogger<CoreRunner> log)
    {
        _log = log;
        _status.ServiceVersion = typeof(CoreRunner).Assembly.GetName().Version?.ToString(3);
        _status.Autostart = File.Exists(ServicePaths.BootFile);
    }

    public CoreStatus Status
    {
        get
        {
            lock (_gate)
            {
                return JsonSerializer.Deserialize<CoreStatus>(JsonSerializer.Serialize(_status, IpcJson.Options), IpcJson.Options)!;
            }
        }
    }

    public IReadOnlyList<LogLine> LogsAfter(long seq) => _lines.After(seq);

    /// <summary>Запустить ядро с конфигом от окна (прежнее ядро останавливается). boot - помнить и запускать при включении компьютера.</summary>
    public async Task StartAsync(JsonObject config, List<CoreGroup> groups, bool boot, CancellationToken ct)
    {
        await _op.WaitAsync(ct);
        try
        {
            await StopCoreAsync();
            EnsureDataDir();
            var bootDoc = new JsonObject { ["config"] = config.DeepClone(), ["groups"] = JsonSerializer.SerializeToNode(groups, IpcJson.Options) };
            lock (_gate)
            {
                _lastStart = (JsonObject)bootDoc.DeepClone();
                _lastBoot = boot;
            }
            File.Delete(ServicePaths.ResumeFile);
            if (boot)
            {
                WriteSecret(ServicePaths.BootFile, bootDoc.ToJsonString());
            }
            else
            {
                File.Delete(ServicePaths.BootFile);
            }
            var port = FreePort();
            var secret = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
            config["experimental"] = new JsonObject
            {
                ["clash_api"] = new JsonObject { ["external_controller"] = $"127.0.0.1:{port}", ["secret"] = secret },
            };
            WriteSecret(ServicePaths.ConfigFile, config.ToJsonString());
            var check = await CheckFileAsync(ServicePaths.ConfigFile, ct);
            if (check is not null)
            {
                SetState("error", "Ядро не приняло настройки: " + check);
                throw new InvalidOperationException("Ядро не приняло настройки: " + check);
            }
            lock (_gate)
            {
                _groups = groups;
                _fails.Clear();
                _primaryChecked.Clear();
                _status.Autostart = boot;
                _status.Groups = groups.Select(g => new GroupStatus
                {
                    Tag = g.Tag,
                    KeyId = g.KeyId,
                    KeyName = g.KeyName,
                    Current = g.Members.FirstOrDefault() ?? "",
                    CurrentLabel = g.Labels.FirstOrDefault() ?? "",
                }).ToList();
                _status.Up = 0;
                _status.Down = 0;
                _status.Connections = 0;
            }
            _api?.Dispose();
            _api = new ClashApi(port, secret);
            _desired = true;
            _restarts = 0;
            await LaunchAsync(ct);
            _loopCts = new CancellationTokenSource();
            _loop = Task.Run(() => LoopAsync(_loopCts.Token));
        }
        finally
        {
            _op.Release();
        }
    }

    /// <summary>Остановить ядро. forgetBoot - больше не подключаться при включении компьютера.</summary>
    public async Task StopAsync(bool forgetBoot)
    {
        await _op.WaitAsync();
        try
        {
            await StopCoreAsync();
            if (forgetBoot)
            {
                File.Delete(ServicePaths.ResumeFile);
                File.Delete(ServicePaths.BootFile);
                lock (_gate)
                {
                    _status.Autostart = false;
                }
            }
        }
        finally
        {
            _op.Release();
        }
    }

    /// <summary>Перед установкой обновления: запомнить включённое подключение, чтобы новая служба сразу подключилась так же.</summary>
    public void SaveResume()
    {
        JsonObject doc;
        lock (_gate)
        {
            if (!_desired || _lastStart is null)
            {
                return;
            }
            doc = (JsonObject)_lastStart.DeepClone();
            doc["boot"] = _lastBoot;
        }
        doc["at"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        EnsureDataDir();
        WriteSecret(ServicePaths.ResumeFile, doc.ToJsonString());
    }

    /// <summary>Обновление не встало, служба осталась прежней: запомненное подключение больше не нужно.</summary>
    public static void DropResume() => File.Delete(ServicePaths.ResumeFile);

    /// <summary>
    /// Запуск службы: подключение, которое было включено перед обновлением (не старше 30 минут), иначе - запомненное для включения
    /// компьютера (если человек это разрешил).
    /// </summary>
    public async Task StartFromBootAsync(CancellationToken ct)
    {
        if (await StartFromResumeAsync(ct))
        {
            return;
        }
        if (!File.Exists(ServicePaths.BootFile))
        {
            return;
        }
        try
        {
            var doc = JsonNode.Parse(await File.ReadAllTextAsync(ServicePaths.BootFile, ct))!.AsObject();
            var config = doc["config"]!.AsObject();
            var groups = doc["groups"].Deserialize<List<CoreGroup>>(IpcJson.Options) ?? new List<CoreGroup>();
            Line("подключение при включении компьютера");
            await StartAsync((JsonObject)config.DeepClone(), groups, boot: true, ct);
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            _log.LogError(e, "boot start failed");
            Line("не удалось подключиться при включении: " + e.Message);
        }
    }

    private async Task<bool> StartFromResumeAsync(CancellationToken ct)
    {
        if (!File.Exists(ServicePaths.ResumeFile))
        {
            return false;
        }
        try
        {
            var doc = JsonNode.Parse(await File.ReadAllTextAsync(ServicePaths.ResumeFile, ct))!.AsObject();
            File.Delete(ServicePaths.ResumeFile);
            var at = doc["at"]?.GetValue<long>() ?? 0;
            if (DateTimeOffset.UtcNow.ToUnixTimeSeconds() - at > 1800)
            {
                return false;
            }
            var config = doc["config"]!.AsObject();
            var groups = doc["groups"].Deserialize<List<CoreGroup>>(IpcJson.Options) ?? new List<CoreGroup>();
            Line("подключение после обновления vampn");
            await StartAsync((JsonObject)config.DeepClone(), groups, boot: doc["boot"]?.GetValue<bool>() ?? false, ct);
            return true;
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            _log.LogError(e, "resume start failed");
            Line("не удалось подключиться после обновления: " + e.Message);
            File.Delete(ServicePaths.ResumeFile);
            return false;
        }
    }

    /// <summary>Ручной выбор сервера ключа из окна.</summary>
    public async Task<bool> SelectAsync(string group, string member, CancellationToken ct)
    {
        if (_api is null || !_status.Running)
        {
            return false;
        }
        var ok = await _api.SelectAsync(group, member, ct);
        if (ok)
        {
            UpdateGroup(group, member, null, null);
            Line($"{group}: выбран вручную {member}");
        }
        return ok;
    }

    /// <summary>Проверка конфига самим ядром: null - всё хорошо, иначе текст ошибки.</summary>
    public async Task<string?> CheckJsonAsync(JsonObject config, CancellationToken ct)
    {
        EnsureDataDir();
        var file = Path.Combine(ServicePaths.DataDir, $"check-{Guid.NewGuid():N}.json");
        WriteSecret(file, config.ToJsonString());
        try
        {
            return await CheckFileAsync(file, ct);
        }
        finally
        {
            File.Delete(file);
        }
    }

    public async Task<string?> CoreVersionAsync(CancellationToken ct)
    {
        if (_coreVersion is not null)
        {
            return _coreVersion;
        }
        try
        {
            var (code, output) = await RunCoreAsync(["version"], ct);
            if (code == 0)
            {
                var first = output.Split('\n').FirstOrDefault() ?? "";
                _coreVersion = first.Replace("sing-box version", "").Trim();
            }
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or IOException)
        {
            return null;
        }
        return _coreVersion;
    }

    // ---------- процесс ядра ----------

    private async Task LaunchAsync(CancellationToken ct)
    {
        if (!File.Exists(ServicePaths.CoreExe))
        {
            SetState("error", "Нет файла ядра: " + ServicePaths.CoreExe);
            throw new FileNotFoundException("Нет файла ядра", ServicePaths.CoreExe);
        }
        SetState("starting", null);
        var psi = new ProcessStartInfo(ServicePaths.CoreExe, ["run", "-c", ServicePaths.ConfigFile, "-D", ServicePaths.DataDir, "--disable-color"])
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            WorkingDirectory = ServicePaths.DataDir,
        };
        var p = new Process { StartInfo = psi, EnableRaisingEvents = true };
        p.OutputDataReceived += (_, e) => Line(e.Data);
        p.ErrorDataReceived += (_, e) => Line(e.Data);
        p.Start();
        p.BeginOutputReadLine();
        p.BeginErrorReadLine();
        _proc = p;
        Line($"ядро запущено (pid {p.Id})");

        // Ядро готово, когда отвечает его API.
        var until = DateTime.UtcNow.AddSeconds(20);
        while (DateTime.UtcNow < until && !p.HasExited)
        {
            if (await _api!.VersionAsync(ct) is { } v)
            {
                _coreVersion ??= v;
                lock (_gate)
                {
                    _status.State = "running";
                    _status.Error = null;
                    _status.Since = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    _status.CoreVersion = _coreVersion;
                }
                return;
            }
            await Task.Delay(300, ct);
        }
        var tail = string.Join(" | ", _lines.Tail(6).Select(l => l.Text));
        SetState("error", p.HasExited ? $"Ядро сразу завершилось (код {p.ExitCode}): {tail}" : "Ядро не ответило за 20 секунд.");
        if (p.HasExited)
        {
            throw new InvalidOperationException(_status.Error);
        }
    }

    private async Task StopCoreAsync()
    {
        _desired = false;
        if (_loopCts is not null)
        {
            await _loopCts.CancelAsync();
            try
            {
                if (_loop is not null)
                {
                    await _loop;
                }
            }
            catch (OperationCanceledException)
            {
            }
            _loopCts.Dispose();
            _loopCts = null;
        }
        var p = _proc;
        _proc = null;
        if (p is not null && !p.HasExited)
        {
            Line("остановка ядра");
            try
            {
                if (!OperatingSystem.IsWindows())
                {
                    _ = kill(p.Id, 15); // SIGTERM: ядро само уберёт маршруты и utun
                    if (!p.WaitForExit(5000))
                    {
                        p.Kill(entireProcessTree: true);
                    }
                }
                else
                {
                    // Адаптер wintun и правила брандмауэра ядра живут, пока жив процесс, и исчезают вместе с ним.
                    p.Kill(entireProcessTree: true);
                    p.WaitForExit(5000);
                }
            }
            catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception)
            {
            }
        }
        p?.Dispose();
        SetState("stopped", null);
    }

    private async Task LoopAsync(CancellationToken ct)
    {
        var lastCheck = DateTime.MinValue;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(3000, ct);
                var p = _proc;
                if (_desired && (p is null || p.HasExited))
                {
                    await RestartAsync(ct);
                    continue;
                }
                if (_api is null)
                {
                    continue;
                }
                if (await _api.TrafficAsync(ct) is { } t)
                {
                    lock (_gate)
                    {
                        _status.Up = t.Up;
                        _status.Down = t.Down;
                        _status.Connections = t.Connections;
                    }
                }
                if ((DateTime.UtcNow - lastCheck).TotalSeconds >= CheckEverySec)
                {
                    lastCheck = DateTime.UtcNow;
                    foreach (var g in _groups.ToList())
                    {
                        await CheckGroupAsync(g, ct);
                    }
                }
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch (Exception e)
            {
                _log.LogWarning(e, "core loop");
                Line("сторож ядра: " + e.Message);
            }
        }
    }

    private async Task RestartAsync(CancellationToken ct)
    {
        var wait = Math.Min(30, 1 << Math.Min(_restarts, 5));
        _restarts++;
        var code = _proc is { HasExited: true } dead ? dead.ExitCode : -1;
        SetState("error", $"Ядро остановилось (код {code}), перезапуск через {wait} с.");
        Line($"ядро остановилось (код {code}), перезапуск через {wait} с");
        await Task.Delay(TimeSpan.FromSeconds(wait), ct);
        try
        {
            await LaunchAsync(ct);
            if (_status.Running)
            {
                _restarts = 0;
            }
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            Line("перезапуск не удался: " + e.Message);
        }
    }

    /// <summary>Сервер группы ключа: жив ли; не отвечает дважды подряд - следующий; основной ожил - назад на основной.</summary>
    private async Task CheckGroupAsync(CoreGroup g, CancellationToken ct)
    {
        var api = _api!;
        var current = await api.CurrentAsync(g.Tag, ct) ?? g.Members[0];
        if (current == ConfigBuilder.DirectTag)
        {
            // Все серверы ключа не отвечали (kill switch выключен): пробуем вернуться на сервер.
            foreach (var m in g.Members.Where(m => m != ConfigBuilder.DirectTag))
            {
                if (await api.DelayAsync(m, ProbeTimeoutMs, ct) is { } d && await api.SelectAsync(g.Tag, m, ct))
                {
                    Line($"{g.KeyName}: сервер {Label(g, m)} снова отвечает, ушла с «напрямую»");
                    UpdateGroup(g.Tag, m, d, true);
                    return;
                }
            }
            UpdateGroup(g.Tag, current, null, true);
            return;
        }
        var delay = await api.DelayAsync(current, ProbeTimeoutMs, ct);
        if (delay is not null)
        {
            _fails[current] = 0;
            UpdateGroup(g.Tag, current, delay, true);
            await MaybeBackToPrimaryAsync(g, current, ct);
            return;
        }
        var fails = _fails.GetValueOrDefault(current) + 1;
        _fails[current] = fails;
        UpdateGroup(g.Tag, current, null, false);
        if (fails < 2 || g.Members.Count < 2)
        {
            return;
        }
        // Следующие по кругу; «напрямую» - только когда не ответил ни один сервер.
        var start = g.Members.IndexOf(current);
        var order = Enumerable.Range(1, g.Members.Count - 1).Select(i => g.Members[(start + i) % g.Members.Count]).ToList();
        foreach (var m in order.Where(m => m != ConfigBuilder.DirectTag))
        {
            if (await api.DelayAsync(m, ProbeTimeoutMs, ct) is { } d && await api.SelectAsync(g.Tag, m, ct))
            {
                Line($"{g.KeyName}: {Label(g, current)} не отвечает, переход на {Label(g, m)}");
                _fails[m] = 0;
                UpdateGroup(g.Tag, m, d, true);
                return;
            }
        }
        if (g.DirectFallback && await api.SelectAsync(g.Tag, ConfigBuilder.DirectTag, ct))
        {
            Line($"{g.KeyName}: не отвечает ни один сервер, трафик ключа идёт напрямую (kill switch выключен)");
            UpdateGroup(g.Tag, ConfigBuilder.DirectTag, null, true);
        }
        else
        {
            Line($"{g.KeyName}: не отвечает ни один сервер, трафик ключа заблокирован (kill switch)");
        }
    }

    private async Task MaybeBackToPrimaryAsync(CoreGroup g, string current, CancellationToken ct)
    {
        var primary = g.Members[0];
        if (current == primary)
        {
            return;
        }
        if (_primaryChecked.TryGetValue(g.Tag, out var at) && (DateTime.UtcNow - at).TotalSeconds < PrimaryRecheckSec)
        {
            return;
        }
        _primaryChecked[g.Tag] = DateTime.UtcNow;
        if (await _api!.DelayAsync(primary, ProbeTimeoutMs, ct) is { } d && await _api.SelectAsync(g.Tag, primary, ct))
        {
            Line($"{g.KeyName}: основной сервер {Label(g, primary)} снова отвечает, вернулась на него");
            _fails[primary] = 0;
            UpdateGroup(g.Tag, primary, d, true);
        }
    }

    private static string Label(CoreGroup g, string member)
    {
        var i = g.Members.IndexOf(member);
        return i >= 0 && i < g.Labels.Count ? g.Labels[i] : member;
    }

    private void UpdateGroup(string tag, string current, int? delay, bool? alive)
    {
        lock (_gate)
        {
            var s = _status.Groups.FirstOrDefault(x => x.Tag == tag);
            var g = _groups.FirstOrDefault(x => x.Tag == tag);
            if (s is null || g is null)
            {
                return;
            }
            s.Current = current;
            s.CurrentLabel = Label(g, current);
            s.DelayMs = delay;
            s.Alive = alive;
            s.CheckedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        }
    }

    private void SetState(string state, string? error)
    {
        lock (_gate)
        {
            _status.State = state;
            _status.Error = error;
            if (state != "running")
            {
                _status.Since = null;
            }
        }
    }

    // ---------- вспомогательное ----------

    private async Task<string?> CheckFileAsync(string file, CancellationToken ct)
    {
        var (code, output) = await RunCoreAsync(["check", "-c", file, "--disable-color"], ct);
        return code == 0 ? null : (output.Trim().Length > 0 ? output.Trim() : $"код {code}");
    }

    private static async Task<(int Code, string Output)> RunCoreAsync(string[] args, CancellationToken ct)
    {
        var psi = new ProcessStartInfo(ServicePaths.CoreExe, args)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        using var p = Process.Start(psi) ?? throw new IOException("ядро не запустилось");
        var stdout = p.StandardOutput.ReadToEndAsync(ct);
        var stderr = p.StandardError.ReadToEndAsync(ct);
        await p.WaitForExitAsync(ct);
        return (p.ExitCode, (await stdout) + (await stderr));
    }

    private void Line(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return;
        }
        _lines.Add(text);
        try
        {
            var info = new FileInfo(ServicePaths.LogFile);
            if (info.Exists && info.Length > 4 << 20)
            {
                File.Move(ServicePaths.LogFile, ServicePaths.LogFile + ".1", overwrite: true);
            }
            File.AppendAllText(ServicePaths.LogFile, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {text}{Environment.NewLine}");
        }
        catch (IOException)
        {
        }
    }

    private static int FreePort()
    {
        var l = new TcpListener(IPAddress.Loopback, 0);
        l.Start();
        var port = ((IPEndPoint)l.LocalEndpoint).Port;
        l.Stop();
        return port;
    }

    /// <summary>Каталог службы доступен только системе и администраторам.</summary>
    internal static void EnsureDataDir()
    {
        var dir = ServicePaths.DataDir;
        if (OperatingSystem.IsWindows())
        {
            var security = new DirectorySecurity();
            security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
            foreach (var sid in new[] { WellKnownSidType.LocalSystemSid, WellKnownSidType.BuiltinAdministratorsSid })
            {
                security.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(sid, null), FileSystemRights.FullControl,
                    InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
            }
            var info = new DirectoryInfo(dir);
            if (!info.Exists)
            {
                info.Create(security);
            }
            else
            {
                info.SetAccessControl(security);
            }
        }
        else
        {
            Directory.CreateDirectory(dir);
            File.SetUnixFileMode(dir, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }
    }

    internal static void WriteSecret(string file, string text)
    {
        File.WriteAllText(file, text);
        if (!OperatingSystem.IsWindows())
        {
            File.SetUnixFileMode(file, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        }
    }

    [DllImport("libc", SetLastError = true)]
    private static extern int kill(int pid, int sig);

    public async ValueTask DisposeAsync()
    {
        await StopCoreAsync();
        _api?.Dispose();
    }
}

/// <summary>Последние строки журнала ядра с номерами (окно забирает только новые).</summary>
internal sealed class LogRing(int capacity)
{
    private readonly LinkedList<LogLine> _items = new();
    private long _seq;

    public void Add(string text)
    {
        lock (_items)
        {
            _items.AddLast(new LogLine { Seq = ++_seq, Time = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), Text = text });
            while (_items.Count > capacity)
            {
                _items.RemoveFirst();
            }
        }
    }

    public IReadOnlyList<LogLine> After(long seq)
    {
        lock (_items)
        {
            return _items.Where(l => l.Seq > seq).ToList();
        }
    }

    public IReadOnlyList<LogLine> Tail(int n)
    {
        lock (_items)
        {
            return _items.Skip(Math.Max(0, _items.Count - n)).ToList();
        }
    }
}
