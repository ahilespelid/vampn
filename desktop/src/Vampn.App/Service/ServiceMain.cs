using System.ComponentModel;
using System.Diagnostics;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Win32.SafeHandles;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Vampn.Core.Ipc;

namespace Vampn.App.Service;

/// <summary>Режим службы: vampn --service (Windows - служба «vampn», macOS - демон launchd com.vampn.service).</summary>
internal static class ServiceMain
{
    public static int Run(string[] args)
    {
        var builder = Host.CreateApplicationBuilder(args.Where(a => a != "--service").ToArray());
        builder.Services.AddWindowsService(o => o.ServiceName = ServicePaths.ServiceName);
        builder.Services.AddSingleton<CoreRunner>();
        builder.Services.AddSingleton<Updater>();
        builder.Services.AddHostedService(sp => sp.GetRequiredService<Updater>());
        builder.Services.AddHostedService<IpcServer>();
        builder.Services.Configure<HostOptions>(o => o.ShutdownTimeout = TimeSpan.FromSeconds(15));
        using var host = builder.Build();
        host.Run();
        return 0;
    }
}

/// <summary>Установка службы Windows (из установщика или кнопкой в настройках с запросом прав администратора).</summary>
internal static class ServiceInstaller
{
    private const string Description = "vampn: ядро VPN, маршруты по программам, сайтам и адресам";

    public static int Install()
    {
        if (!OperatingSystem.IsWindows())
        {
            Console.Error.WriteLine("Служба ставится пакетом vampn.pkg (launchd).");
            return 1;
        }
        var exe = Environment.ProcessPath ?? throw new InvalidOperationException("не найден путь к vampn.exe");
        Sc($"stop {ServicePaths.ServiceName}");
        Sc($"delete {ServicePaths.ServiceName}");
        Thread.Sleep(1500);
        var create = Sc($"create {ServicePaths.ServiceName} binPath= \"\\\"{exe}\\\" --service\" start= auto obj= LocalSystem DisplayName= vampn");
        if (create != 0)
        {
            return create;
        }
        Sc($"description {ServicePaths.ServiceName} \"{Description}\"");
        Sc($"failure {ServicePaths.ServiceName} reset= 86400 actions= restart/5000/restart/5000/restart/30000");
        var start = Sc($"start {ServicePaths.ServiceName}");
        return start == 0 ? CheckStartedServiceAsync().GetAwaiter().GetResult() : start;
    }

    [SupportedOSPlatform("windows")]
    private static async Task<int> CheckStartedServiceAsync()
    {
        var version = typeof(ServiceInstaller).Assembly.GetName().Version!.ToString(3);
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        try
        {
            using var controller = new ServiceController(ServicePaths.ServiceName);
            // Установщик работает с повышенными правами. Проверяем штатный канал и его владельца через SCM.
            using var pipe = new NamedPipeClientStream(".", IpcPaths.PipeName, PipeDirection.InOut,
                PipeOptions.Asynchronous, TokenImpersonationLevel.Anonymous);
            await pipe.ConnectAsync(limit.Token);
            if (!GetNamedPipeServerProcessId(pipe.SafePipeHandle, out var pipePid)
                || !QueryServiceStatusEx(controller.ServiceHandle, 0, out var service, Marshal.SizeOf<ServiceStatusProcess>(), out _))
            {
                throw new Win32Exception(Marshal.GetLastWin32Error());
            }
            if (pipePid == 0 || pipePid != service.ProcessId)
            {
                throw new InvalidDataException("на канале vampn отвечает другой процесс");
            }
            await IpcJson.WriteAsync(pipe, new JsonObject { ["op"] = IpcOps.Status }, limit.Token);
            var reply = await IpcJson.ReadAsync(pipe, limit.Token);
            if (reply?["ok"]?.GetValue<bool>() != true || reply["status"]?["service_version"]?.GetValue<string>() != version)
            {
                throw new InvalidDataException($"служба не подтвердила версию {version}");
            }
            return 0;
        }
        catch (OperationCanceledException) when (limit.IsCancellationRequested)
        {
            Console.Error.WriteLine("Служба vampn не ответила за 30 секунд.");
            return 1460; // ERROR_TIMEOUT
        }
        catch (Exception e) when (e is IOException or InvalidDataException or Win32Exception
            or InvalidOperationException or UnauthorizedAccessException or JsonException)
        {
            Console.Error.WriteLine($"Ошибка проверки службы vampn: {e.Message}");
            return 1;
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ServiceStatusProcess
    {
        public uint ServiceType, CurrentState, ControlsAccepted, Win32ExitCode, ServiceSpecificExitCode;
        public uint CheckPoint, WaitHint, ProcessId, ServiceFlags;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe, out uint processId);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool QueryServiceStatusEx(SafeHandle service, int infoLevel, out ServiceStatusProcess status,
        int bufferSize, out int bytesNeeded);

    public static int Uninstall()
    {
        if (!OperatingSystem.IsWindows())
        {
            return 1;
        }
        Sc($"stop {ServicePaths.ServiceName}");
        Thread.Sleep(2000);
        return Sc($"delete {ServicePaths.ServiceName}");
    }

    /// <summary>Поставить службу из окна: Windows спросит права администратора.</summary>
    public static bool InstallElevated()
    {
        if (!OperatingSystem.IsWindows() || Environment.ProcessPath is not { } exe)
        {
            return false;
        }
        try
        {
            using var p = Process.Start(new ProcessStartInfo(exe, "--install-service") { UseShellExecute = true, Verb = "runas" });
            return p is not null && p.WaitForExit(60000) && p.ExitCode == 0;
        }
        catch (System.ComponentModel.Win32Exception)
        {
            return false; // человек отказал в правах
        }
    }

    private static int Sc(string args)
    {
        var psi = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "sc.exe"), args)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        using var p = Process.Start(psi)!;
        var output = p.StandardOutput.ReadToEnd() + p.StandardError.ReadToEnd();
        p.WaitForExit();
        Console.WriteLine($"sc {args}: {p.ExitCode} {output.Trim()}");
        return p.ExitCode;
    }
}
