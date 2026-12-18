namespace Vampn.App.Service;

/// <summary>Где служба держит ядро и свои файлы.</summary>
internal static class ServicePaths
{
    public const string ServiceName = "vampn";
    public const string LaunchdLabel = "com.vampn.service";

    /// <summary>Каталог службы: только для системы и администраторов (в конфиге ядра лежат приватные ключи).</summary>
    public static string DataDir => OperatingSystem.IsWindows()
        ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "vampn")
        : "/Library/Application Support/vampn";

    /// <summary>Ядро amnezia-box (sing-box с AmneziaWG) лежит рядом с программой в папке core.</summary>
    public static string CoreExe => Path.Combine(AppContext.BaseDirectory, "core", OperatingSystem.IsWindows() ? "amnezia-box.exe" : "amnezia-box");

    public static string ConfigFile => Path.Combine(DataDir, "config.json");

    /// <summary>Последнее подключение, если человек включил «подключаться при включении компьютера».</summary>
    public static string BootFile => Path.Combine(DataDir, "boot.json");

    public static string LogFile => Path.Combine(DataDir, "core.log");
}
