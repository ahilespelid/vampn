namespace Vampn.Core.Update;

/// <summary>Версия приложения X.Y.Z: как в тегах выпусков desktop-vX.Y.Z и в сборках 0.1.N.</summary>
public readonly record struct AppVersion(int Major, int Minor, int Patch) : IComparable<AppVersion>
{
    /// <summary>Ровно три числа через точку, без «v» и хвостов: «0.2.1».</summary>
    public static bool TryParse(string? text, out AppVersion version)
    {
        version = default;
        var parts = (text ?? "").Split('.');
        if (parts.Length != 3)
        {
            return false;
        }
        var n = new int[3];
        for (var i = 0; i < 3; i++)
        {
            if (parts[i].Length is 0 or > 6 || !parts[i].All(char.IsAsciiDigit) || !int.TryParse(parts[i], out n[i]))
            {
                return false;
            }
        }
        version = new AppVersion(n[0], n[1], n[2]);
        return true;
    }

    /// <summary>Версия сборки (Major.Minor.Build) - так её ставит dotnet publish -p:Version=X.Y.Z.</summary>
    public static AppVersion FromAssembly(Version? v) =>
        v is null ? default : new AppVersion(Math.Max(0, v.Major), Math.Max(0, v.Minor), Math.Max(0, v.Build));

    public int CompareTo(AppVersion other) =>
        Major != other.Major ? Major.CompareTo(other.Major) : Minor != other.Minor ? Minor.CompareTo(other.Minor) : Patch.CompareTo(other.Patch);

    public static bool operator <(AppVersion a, AppVersion b) => a.CompareTo(b) < 0;

    public static bool operator >(AppVersion a, AppVersion b) => a.CompareTo(b) > 0;

    public static bool operator <=(AppVersion a, AppVersion b) => a.CompareTo(b) <= 0;

    public static bool operator >=(AppVersion a, AppVersion b) => a.CompareTo(b) >= 0;

    public override string ToString() => $"{Major}.{Minor}.{Patch}";
}
