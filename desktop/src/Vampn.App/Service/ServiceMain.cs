using System.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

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
    private const string Description = "vampn: ядро VPN (AmneziaWG и другие протоколы), маршруты по программам, сайтам и адресам";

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
        return Sc($"start {ServicePaths.ServiceName}");
    }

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
            p?.WaitForExit(60000);
            return p?.ExitCode == 0;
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
