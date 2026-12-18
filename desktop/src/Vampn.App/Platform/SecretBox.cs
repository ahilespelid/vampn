using System.Security.Cryptography;
using System.Text;

namespace Vampn.App.Platform;

/// <summary>
/// Секреты на диске (вход в аккаунт, ключи): на Windows шифруются DPAPI под учётную запись Windows,
/// на macOS файл настроек доступен только владельцу (права 600).
/// </summary>
internal static class SecretBox
{
    private const string Prefix = "dpapi:";

    public static string? Protect(string? plain)
    {
        if (plain is null)
        {
            return null;
        }
        if (!OperatingSystem.IsWindows())
        {
            return plain;
        }
        var data = ProtectedData.Protect(Encoding.UTF8.GetBytes(plain), null, DataProtectionScope.CurrentUser);
        return Prefix + Convert.ToBase64String(data);
    }

    public static string? Unprotect(string? stored)
    {
        if (stored is null || !stored.StartsWith(Prefix, StringComparison.Ordinal))
        {
            return stored;
        }
        if (!OperatingSystem.IsWindows())
        {
            return null;
        }
        try
        {
            var data = ProtectedData.Unprotect(Convert.FromBase64String(stored[Prefix.Length..]), null, DataProtectionScope.CurrentUser);
            return Encoding.UTF8.GetString(data);
        }
        catch (CryptographicException)
        {
            return null;
        }
    }
}
