namespace Vampn.App.Service;

/// <summary>Где служба держит ядро и свои файлы.</summary>
internal static class ServicePaths
{
    public const string ServiceName = "vampn";
    public const string LaunchdLabel = "com.vampn.service";

    /// <summary>Каталог службы: только для системы и администраторов (в конфиге ядра лежат приватные ключи).</summary>
    public static string DataDir => State.StateStore.DevHome is { } home ? Path.Combine(home, "service") : OperatingSystem.IsWindows()
        ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "vampn")
        : "/Library/Application Support/vampn";

    /// <summary>Ядро amnezia-box (sing-box с AmneziaWG) лежит рядом с программой в папке core.</summary>
    public static string CoreExe => Path.Combine(AppContext.BaseDirectory, "core", OperatingSystem.IsWindows() ? "amnezia-box.exe" : "amnezia-box");

    public static string ConfigFile => Path.Combine(DataDir, "config.json");

    /// <summary>Подключение, которое прежние версии включали вместе с компьютером: теперь только удаляется.</summary>
    public static string OldBootFile => Path.Combine(DataDir, "boot.json");

    public static string LogFile => Path.Combine(DataDir, "core.log");

    /// <summary>Подключение, которое было включено перед установкой обновления: новая служба подключается так же и удаляет файл.</summary>
    public static string ResumeFile => Path.Combine(DataDir, "resume.json");

    /// <summary>Настройки DNS на Mac, какими они были до включения VPN (см. MacDns): пока файл есть, их надо вернуть.</summary>
    public static string MacDnsFile => Path.Combine(DataDir, "dns.json");

    /// <summary>Скачанные установщики, сценарий установки и его журнал (в каталоге службы: писать туда могут только система и администраторы).</summary>
    public static string UpdateDir => Path.Combine(DataDir, "update");

    /// <summary>Настройки обновления: автообновление, неудачные попытки, ожидаемая после установки версия.</summary>
    public static string UpdateSettingsFile => Path.Combine(DataDir, "update.json");
}
