using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace Vampn.Core.Platform;

/// <summary>
/// Метка этого компьютера для сервера: один ключ работает на одном устройстве. Наружу уходит только хеш; переустановка программы
/// его не меняет.
/// </summary>
public static partial class DeviceId
{
    public const string Header = "X-Vampn-Device";
    public const string NameHeader = "X-Vampn-Device-Name";

    private static readonly Lazy<string?> Id = new(() => Hash(Machine()));

    /// <summary>64 знака; null - система номер не отдала.</summary>
    public static string? Value => Id.Value;

    public static string Name => OperatingSystem.IsMacOS() ? "Mac" : "Windows";

    public static string? Hash(string? machine) => string.IsNullOrWhiteSpace(machine)
        ? null
        : Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes("vampn-device:" + machine.Trim())));

    private static string? Machine()
    {
        try
        {
            if (OperatingSystem.IsWindows())
            {
                using var root = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64);
                using var key = root.OpenSubKey(@"SOFTWARE\Microsoft\Cryptography");
                return key?.GetValue("MachineGuid") as string;
            }
            if (OperatingSystem.IsMacOS())
            {
                using var p = Process.Start(new ProcessStartInfo("/usr/sbin/ioreg", "-rd1 -c IOPlatformExpertDevice") { RedirectStandardOutput = true, UseShellExecute = false });
                return p is null ? null : FromIoreg(p.StandardOutput.ReadToEnd());
            }
            return File.Exists("/etc/machine-id") ? File.ReadAllText("/etc/machine-id") : null;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.Security.SecurityException or System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            return null;
        }
    }

    public static string? FromIoreg(string text) => PlatformUuid().Match(text) is { Success: true } m ? m.Groups[1].Value : null;

    [GeneratedRegex("\"IOPlatformUUID\"\\s*=\\s*\"([^\"]+)\"")]
    private static partial Regex PlatformUuid();
}
