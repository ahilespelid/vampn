using System.Diagnostics;
using System.Net;
using System.Net.NetworkInformation;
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
/// Сервер жив, если через него идут данные; когда данных нет - если отвечает проверочный запрос через него (HealthProbe).
/// </summary>
internal sealed class CoreRunner : IAsyncDisposable
{
    private const int PrimaryRecheckSec = 180;

    private readonly ILogger<CoreRunner> _log;
    private readonly SemaphoreSlim _op = new(1, 1);
    private readonly object _gate = new();
    private readonly LogRing _lines = new(3000);
    private readonly Dictionary<string, int> _fails = new();
    private readonly Dictionary<string, DateTime> _primaryChecked = new();
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, DateTime> _probed = new();   // запасные проверяются одновременно
    private readonly TrafficWatch _traffic = new();

    /// <summary>Ключи, про которые уже сказано в журнале «не отвечает ни один сервер, трафик заблокирован»: не повторять каждую проверку.</summary>
    private readonly HashSet<string> _blocked = new();

    /// <summary>Режим DNS, который сейчас стоит в ядре (см. ConfigBuilder.ModeName).</summary>
    private string _dnsMode = ConfigBuilder.ModeName(0);
    private volatile bool _networkChanged;

    /// <summary>В журнале ядра появилась строка о неполадке со связью (см. HealthPolicy.IsTroubleLine).</summary>
    private volatile bool _trouble;
    private DateTime _troubleAt;
    private DateTime _launchedAt;
    private DateTime _networkRecheckAt;

    private Process? _proc;
    private ClashApi? _api;
    private CancellationTokenSource? _loopCts;
    private Task? _loop;
    private List<CoreGroup> _groups = new();
    private CoreStatus _status = new();
    private volatile bool _desired;

    /// <summary>С какого времени VPN работает без единой программы (см. WatchOwner); null - программа на связи.</summary>
    private DateTime? _aloneSince;

    /// <summary>Запущенные программы vampn: без них VPN не работает.</summary>
    public WindowGuard Windows { get; } = new();

    private JsonObject? _lastStart;

    /// <summary>Конфиг до подгонки под сеть (см. ConfigBuilder.ForNetwork) и был ли в сети IPv6, когда его подогнали.</summary>
    private JsonObject? _baseConfig;
    private bool _ipv6;
    private int _restarts;

    /// <summary>DNS системы на время VPN; только Mac. _networkDns - DNS самой сети, который сейчас стоит в конфиге ядра.</summary>
    private readonly MacDns? _macDns;
    private string? _networkDns;
    private string? _coreVersion;

    public CoreRunner(ILogger<CoreRunner> log)
    {
        _log = log;
        _macDns = OperatingSystem.IsMacOS() ? new MacDns(ServicePaths.MacDnsFile, RunSystemAsync, Line) : null;
        _status.ServiceVersion = typeof(CoreRunner).Assembly.GetName().Version?.ToString(3);
        try
        {
            // Компьютер перешёл в другую сеть (другой Wi-Fi, другая страна): серверы ключей проверяются сразу, а не по расписанию.
            NetworkChange.NetworkAddressChanged += (_, _) => _networkChanged = true;
        }
        catch (Exception e) when (e is NetworkInformationException or PlatformNotSupportedException)
        {
            _log.LogWarning(e, "network change events are unavailable");
        }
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

    /// <summary>Запустить ядро с конфигом от окна (прежнее ядро останавливается).</summary>
    /// <remarks>rev - поколение конфига (ConfigBuilder.Revision у окна, которое его собрало); 0 - собран до того, как поколения появились.</remarks>
    public async Task StartAsync(JsonObject config, List<CoreGroup> groups, CancellationToken ct, int rev = 0)
    {
        await _op.WaitAsync(ct);
        try
        {
            await StopCoreAsync();
            EnsureDataDir();
            var last = new JsonObject
            {
                ["config"] = config.DeepClone(),
                ["groups"] = JsonSerializer.SerializeToNode(groups, IpcJson.Options),
                ["rev"] = rev,
            };
            lock (_gate)
            {
                _lastStart = last;
            }
            File.Delete(ServicePaths.ResumeFile);
            var port = FreePort();
            var secret = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
            config["experimental"] = new JsonObject
            {
                ["clash_api"] = new JsonObject
                {
                    ["external_controller"] = $"127.0.0.1:{port}",
                    ["secret"] = secret,
                    ["default_mode"] = ConfigBuilder.ModeName(0),
                },
            };
            _baseConfig = config;
            _networkDns = _macDns is null ? null : await _macDns.NetworkServerAsync();
            WriteConfig(NetworkIpv6());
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
                _probed.Clear();
                _blocked.Clear();
                _status.ConfigRev = rev;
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
            await SetMacDnsAsync();
            _loopCts = new CancellationTokenSource();
            _loop = Task.Run(() => LoopAsync(_loopCts.Token));
        }
        finally
        {
            _op.Release();
        }
    }

    /// <summary>Остановить ядро. forgetResume - и не подключаться снова после обновления.</summary>
    public async Task StopAsync(bool forgetResume)
    {
        await _op.WaitAsync();
        try
        {
            await StopCoreAsync();
            if (forgetResume)
            {
                File.Delete(ServicePaths.ResumeFile);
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
        Windows.UpdateStarted();
        WaitForWindow(TimeSpan.FromMinutes(20));
        JsonObject doc;
        lock (_gate)
        {
            if (!_desired || _lastStart is null)
            {
                return;
            }
            doc = (JsonObject)_lastStart.DeepClone();
        }
        doc["at"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        EnsureDataDir();
        WriteSecret(ServicePaths.ResumeFile, doc.ToJsonString());
    }

    /// <summary>Обновление не встало, служба осталась прежней: запомненное подключение больше не нужно.</summary>
    public static void DropResume() => File.Delete(ServicePaths.ResumeFile);

    /// <summary>
    /// Запуск службы: включается только подключение, которое работало перед обновлением (не старше 30 минут). Сама по себе служба
    /// VPN не включает: это делает человек в программе. Программа после обновления не открылась за 5 минут - VPN выключается.
    /// </summary>
    public async Task StartFromUpdateAsync(CancellationToken ct)
    {
        EnsureDataDir(); // на новом компьютере папки службы ещё нет
        CoreJob.KillLeftovers(ServicePaths.CoreExe); // ядро, оставшееся от упавшей службы: VPN без хозяина
        await RestoreMacDnsAsync(); // прошлую службу прервали, не дав вернуть настройки
        File.Delete(ServicePaths.OldBootFile); // прежние версии включали VPN вместе с компьютером
        Windows.UpdateStarted();
        if (!await StartFromResumeAsync(ct))
        {
            Windows.UpdateWaitOver();
            return;
        }
        WaitForWindow(TimeSpan.FromMinutes(5));
    }

    private void WaitForWindow(TimeSpan limit) => _ = Task.Run(async () =>
    {
        await Task.Delay(limit);
        Windows.UpdateWaitOver();
        if (Windows.Abandoned)
        {
            await StopAbandonedAsync("программа не открылась после обновления: выключаю VPN");
        }
    });

    /// <summary>VPN остался без программы: выключить (если он включён).</summary>
    public async Task StopAbandonedAsync(string why)
    {
        if (_desired)
        {
            Line(why);
            await StopAsync(forgetResume: true);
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
            await StartAsync((JsonObject)config.DeepClone(), groups, ct, doc["rev"]?.GetValue<int>() ?? 0);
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
            await SyncDnsModeAsync(ct);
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
        p.OutputDataReceived += (_, e) => CoreLine(e.Data);
        p.ErrorDataReceived += (_, e) => CoreLine(e.Data);
        p.Start();
        _proc = p;
        CoreJob.Attach(p);
        p.BeginOutputReadLine();
        p.BeginErrorReadLine();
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
                // Новое ядро: соединений ещё нет, режим DNS - начальный, серверы ключей - первые в списке.
                _traffic.Reset();
                _dnsMode = ConfigBuilder.ModeName(0);
                _launchedAt = DateTime.UtcNow;
                _networkChanged = false;
                _trouble = false;
                _troubleAt = default;
                return;
            }
            await Task.Delay(300, ct);
        }
        // подробности - в журнале: человеку они не помогут
        Line(p.HasExited ? $"ядро сразу завершилось (код {p.ExitCode})" : "ядро не ответило за 20 секунд");
        SetState("error", "VPN не включился. Попробуйте ещё раз.");
        if (p.HasExited)
        {
            throw new InvalidOperationException(_status.Error);
        }
    }

    /// <summary>Адреса сайтов - через VPN. Только когда ядро отвечает: иначе спрашивать было бы не у кого.</summary>
    private async Task SetMacDnsAsync()
    {
        if (_macDns is null || !_status.Running)
        {
            return;
        }
        try
        {
            await _macDns.ApplyAsync();
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            Line("DNS: " + e.Message);
        }
    }

    private async Task RestoreMacDnsAsync()
    {
        if (_macDns is null)
        {
            return;
        }
        try
        {
            await _macDns.RestoreAsync();
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            Line("DNS: " + e.Message);
        }
    }

    /// <summary>Системная команда macOS. Не запустилась или зависла - ненулевой код, без исключения.</summary>
    private static async Task<(int Code, string Output)> RunSystemAsync(string file, string[] args)
    {
        try
        {
            using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            var psi = new ProcessStartInfo(file, args) { UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true };
            using var p = Process.Start(psi) ?? throw new IOException("команда не запустилась");
            try
            {
                var stdout = p.StandardOutput.ReadToEndAsync(limit.Token);
                var stderr = p.StandardError.ReadToEndAsync(limit.Token);
                await p.WaitForExitAsync(limit.Token);
                return (p.ExitCode, await stdout + await stderr);
            }
            catch (OperationCanceledException)
            {
                p.Kill(entireProcessTree: true);
                return (-1, "нет ответа");
            }
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or IOException or InvalidOperationException)
        {
            return (-1, e.Message);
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
        await RestoreMacDnsAsync();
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
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(2000, ct);
                if (WatchOwner())
                {
                    return;
                }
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
                var now = DateTime.UtcNow;
                if (await _api.TrafficAsync(ct) is { } t)
                {
                    lock (_gate)
                    {
                        _status.Up = t.Up;
                        _status.Down = t.Down;
                        _status.Connections = t.Count;
                    }
                    _traffic.Feed(t.Connections, now);
                }
                // Сеть сменилась (первые секунды после запуска не в счёт: это появляется адаптер самого ядра).
                if (_networkChanged && (now - _launchedAt).TotalSeconds > 5 && (now - _networkRecheckAt).TotalSeconds >= 10)
                {
                    // Прежние отметки «через сервер идут данные» относятся к прежней сети: серверы проверяются запросом заново.
                    _networkChanged = false;
                    _networkRecheckAt = now;
                    _probed.Clear();
                    _traffic.Forget();
                    Line("сеть изменилась: проверяю серверы ключей");
                    await SetMacDnsAsync();
                    var ipv6 = NetworkIpv6();
                    var dns = _macDns is null ? null : await _macDns.NetworkServerAsync() ?? _networkDns;
                    if (ipv6 != _ipv6 || dns != _networkDns)
                    {
                        Line(ipv6 == _ipv6 ? "у сети другой DNS: перезапускаю ядро" : ipv6 ? "в сети появился IPv6: перезапускаю ядро" : "в сети нет IPv6: перезапускаю ядро");
                        _networkDns = dns;
                        WriteConfig(ipv6);
                        if (_proc is { HasExited: false } old)
                        {
                            old.Kill(entireProcessTree: true);
                            old.WaitForExit(5000);
                        }
                        await LaunchAsync(ct);
                        continue;
                    }
                }
                if (_trouble)
                {
                    _trouble = false;
                    _troubleAt = now;
                }
                // Каждый раз смотрим на все ключи; слать ли проверочный запрос, решает HealthPolicy.
                foreach (var g in _groups.ToList())
                {
                    await CheckGroupAsync(g, ct);
                }
                await SyncDnsModeAsync(ct);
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

    /// <summary>
    /// Сторож: VPN не работает без программы, как бы он ни включился. Программу могли закрыть, пока ядро ещё запускалось, - тогда
    /// в миг закрытия выключать было нечего. Пара секунд терпения - на случай, если связь с программой оборвалась на миг.
    /// true - VPN выключается, следить дальше не за чем.
    /// </summary>
    private bool WatchOwner()
    {
        if (!Windows.Abandoned)
        {
            _aloneSince = null;
            return false;
        }
        var now = DateTime.UtcNow;
        _aloneSince ??= now;
        if ((now - _aloneSince.Value).TotalSeconds < 3)
        {
            return false;
        }
        _aloneSince = null;
        // отдельной задачей: остановка ждёт, пока закончится этот сторож
        _ = Task.Run(() => StopAbandonedAsync("программы нет: выключаю VPN"));
        return true;
    }

    private void WriteConfig(bool ipv6)
    {
        var config = (JsonObject)_baseConfig!.DeepClone();
        ConfigBuilder.ForNetwork(config, ipv6);
        ConfigBuilder.UseNetworkDns(config, _networkDns);
        WriteSecret(ServicePaths.ConfigFile, config.ToJsonString());
        _ipv6 = ipv6;
    }

    /// <summary>
    /// Есть ли IPv6 в самой сети: внешний IPv6-адрес и шлюз у настоящего адаптера. Туннели (наш и чужих VPN) не считаются.
    /// Не удалось узнать - считаем, что есть: тогда всё работает, как раньше.
    /// </summary>
    private static bool NetworkIpv6()
    {
        try
        {
            return NetworkInterface.GetAllNetworkInterfaces().Any(i =>
                i.OperationalStatus == OperationalStatus.Up
                && i.NetworkInterfaceType is not (NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel)
                && i.Name != ConfigBuilder.TunName
                && i.GetIPProperties() is var ip
                && ip.UnicastAddresses.Any(a => a.Address.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6 && (a.Address.GetAddressBytes()[0] & 0xE0) == 0x20)
                && ip.GatewayAddresses.Any(g => g.Address.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6));
        }
        catch (Exception e) when (e is NetworkInformationException or PlatformNotSupportedException)
        {
            return true;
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

    /// <summary>Проверочный запрос через сервер (см. HealthProbe): задержка ответа или null.</summary>
    private async Task<int?> ProbeAsync(string member, CancellationToken ct)
    {
        try
        {
            return await _api!.DelayAsync(member, ct);
        }
        finally
        {
            _probed[member] = DateTime.UtcNow;   // сроки между проверками считаются от конца прошлой
        }
    }

    /// <summary>Сколько прошло с конца прошлой проверки сервера (null - не проверяли).</summary>
    private TimeSpan? SinceProbe(string member) => _probed.TryGetValue(member, out var at) ? DateTime.UtcNow - at : null;

    /// <summary>
    /// Сервер группы ключа: жив ли; не отвечает дважды подряд - первый живой по порядку; основной ожил - назад на основной.
    /// Жив - значит, через него только что приходили данные или ответил проверочный запрос.
    /// </summary>
    private async Task CheckGroupAsync(CoreGroup g, CancellationToken ct)
    {
        var api = _api!;
        var current = await api.CurrentAsync(g.Tag, ct) ?? g.Members[0];
        if (current == ConfigBuilder.DirectTag)
        {
            // Все серверы ключа не отвечали (kill switch выключен): пробуем вернуться на сервер.
            UpdateGroup(g.Tag, current, null, true);
            foreach (var m in g.Members.Where(m => m != ConfigBuilder.DirectTag))
            {
                if (SinceProbe(m) is { } since && since < HealthPolicy.DirectProbeEvery)
                {
                    continue;
                }
                if (await ProbeAsync(m, ct) is { } d && await api.SelectAsync(g.Tag, m, ct))
                {
                    Line($"{g.KeyName}: сервер {Label(g, m)} снова отвечает, ушла с «напрямую»");
                    _fails[m] = 0;
                    UpdateGroup(g.Tag, m, d, true);
                    return;
                }
            }
            return;
        }
        var now = DateTime.UtcNow;
        if (_traffic.Received(current, now, HealthPolicy.Fresh))
        {
            // Через сервер только что приходили данные: он жив, запрос не нужен.
            _fails[current] = 0;
            _blocked.Remove(g.Tag);
            UpdateGroup(g.Tag, current, null, true, keepDelay: true);
            await MaybeBackToPrimaryAsync(g, current, ct);
            return;
        }
        var fails = _fails.GetValueOrDefault(current);
        var tried = _traffic.Tried(current, now, HealthPolicy.Recent) || now - _troubleAt <= HealthPolicy.Recent;
        if (!HealthPolicy.ShouldProbe(received: false, tried, fails, SinceProbe(current)))
        {
            // Проверяли недавно, новых поводов нет: не тратим трафик.
            UpdateGroup(g.Tag, current, null, null, keepDelay: true);
            return;
        }
        var delay = await ProbeAsync(current, ct);
        if (delay is not null)
        {
            _fails[current] = 0;
            _blocked.Remove(g.Tag);
            UpdateGroup(g.Tag, current, delay, true);
            await MaybeBackToPrimaryAsync(g, current, ct);
            return;
        }
        // Промолчал: сразу переспрашиваем его и одновременно ищем живой запасной, чтобы человек не ждал. Уходим, только если свой
        // промолчал дважды, а запасной ответил: когда пропала вся сеть, молчат все, и метаться между серверами незачем.
        var again = ProbeAsync(current, ct);
        var spare = await FirstAliveAsync(g.Members.Where(m => m != current && m != ConfigBuilder.DirectTag).ToList(), ct);
        delay = await again;
        if (delay is not null)
        {
            _fails[current] = 0;
            _blocked.Remove(g.Tag);
            UpdateGroup(g.Tag, current, delay, true);
            return;
        }
        if (spare is { } found && await api.SelectAsync(g.Tag, found.Member, ct))
        {
            Line($"{g.KeyName}: {Label(g, current)} не отвечает, переход на {Label(g, found.Member)}");
            _fails[found.Member] = 0;
            _blocked.Remove(g.Tag);
            _primaryChecked[g.Tag] = DateTime.UtcNow;   // только что молчал: возвращаться пробуем не сразу
            UpdateGroup(g.Tag, found.Member, found.Delay, true);
            return;
        }
        fails++;
        _fails[current] = fails;
        UpdateGroup(g.Tag, current, null, false);
        if (fails < HealthPolicy.FailsToDirect || g.Members.Count < 2)
        {
            return;
        }
        if (g.DirectFallback && await api.SelectAsync(g.Tag, ConfigBuilder.DirectTag, ct))
        {
            Line($"{g.KeyName}: не отвечает ни один сервер, трафик ключа идёт напрямую (kill switch выключен)");
            UpdateGroup(g.Tag, ConfigBuilder.DirectTag, null, true);
        }
        else if (_blocked.Add(g.Tag))
        {
            Line($"{g.KeyName}: не отвечает ни один сервер, трафик ключа заблокирован (kill switch)");
        }
    }

    /// <summary>Первый по порядку сервер, который отвечает. Спрашиваются по несколько сразу: мёртвый в начале списка не задерживает живых.</summary>
    private async Task<(string Member, int Delay)?> FirstAliveAsync(List<string> members, CancellationToken ct)
    {
        foreach (var batch in members.Chunk(6))
        {
            var answers = await Task.WhenAll(batch.Select(m => ProbeAsync(m, ct)));
            for (var i = 0; i < batch.Length; i++)
            {
                if (answers[i] is { } delay)
                {
                    return (batch[i], delay);
                }
            }
        }
        return null;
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
        if (await ProbeAsync(primary, ct) is { } d && await _api!.SelectAsync(g.Tag, primary, ct))
        {
            Line($"{g.KeyName}: основной сервер {Label(g, primary)} снова отвечает, вернулась на него");
            _fails[primary] = 0;
            UpdateGroup(g.Tag, primary, d, true);
        }
    }

    /// <summary>
    /// Режим DNS ядра по тому, какие ключи сейчас идут «напрямую»: их имена разрешает DNS сети, а не DNS за туннелем.
    /// Вызывается после каждой проверки серверов и после ручного выбора: расхождение, если оно возникло, исправляется само.
    /// </summary>
    private async Task SyncDnsModeAsync(CancellationToken ct)
    {
        if (_api is null)
        {
            return;
        }
        var mask = 0;
        var names = new List<string>();
        lock (_gate)
        {
            if (_groups.All(g => g.DnsMask == 0))
            {
                return;
            }
            foreach (var g in _groups.Where(g => g.DnsMask != 0))
            {
                if (_status.Groups.FirstOrDefault(s => s.Tag == g.Tag)?.Current == ConfigBuilder.DirectTag)
                {
                    mask |= g.DnsMask;
                    names.Add(g.KeyName);
                }
            }
        }
        var mode = ConfigBuilder.ModeName(mask);
        if (mode == _dnsMode || !await _api.SetModeAsync(mode, ct))
        {
            return;
        }
        _dnsMode = mode;
        Line(mask == 0
            ? "DNS: имена ключей снова разрешаются через их серверы"
            : $"DNS: пока {string.Join(", ", names)} идёт напрямую, имена разрешает DNS этой сети");
    }

    private static string Label(CoreGroup g, string member)
    {
        var i = g.Members.IndexOf(member);
        return i >= 0 && i < g.Labels.Count ? g.Labels[i] : member;
    }

    /// <remarks>keepDelay - задержку и (при alive = null) отметку «жив» не трогать: сервер в этот раз запросом не проверяли.</remarks>
    private void UpdateGroup(string tag, string current, int? delay, bool? alive, bool keepDelay = false)
    {
        lock (_gate)
        {
            var s = _status.Groups.FirstOrDefault(x => x.Tag == tag);
            var g = _groups.FirstOrDefault(x => x.Tag == tag);
            if (s is null || g is null)
            {
                return;
            }
            var same = s.Current == current;
            s.Current = current;
            s.CurrentLabel = Label(g, current);
            if (!keepDelay || !same)
            {
                s.DelayMs = delay;
            }
            if (alive is not null || !keepDelay || !same)
            {
                s.Alive = alive;
                s.CheckedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            }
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

    /// <summary>Строка из вывода ядра: в журнал, а если она о неполадке со связью - серверы ключей проверяются вне очереди.</summary>
    private void CoreLine(string? text)
    {
        if (HealthPolicy.IsTroubleLine(text))
        {
            _trouble = true;
        }
        Line(text);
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
