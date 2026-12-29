using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Vampn.App.Platform;
using Vampn.Core.Api;
using Vampn.Core.Keys;
using Vampn.Core.Routing;

namespace Vampn.App.State;

/// <summary>Сервер ключа на диске: настройки подключения (с приватным ключом) хранятся зашифрованными.</summary>
public sealed class StoredServer
{
    public string Label { get; set; } = "";
    public string? Host { get; set; }
    public bool Primary { get; set; }
    public string Protocol { get; set; } = "";
    public string? Dns { get; set; }
    public string Secret { get; set; } = "";
}

public sealed class StoredKey
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public KeySource Source { get; set; }
    public bool Enabled { get; set; } = true;
    public List<StoredServer> Servers { get; set; } = new();

    /// <summary>Ссылка подписки (для обновления списка серверов).</summary>
    public string? SubscriptionUrl { get; set; }

    public DateTimeOffset? UpdatedAt { get; set; }
}

/// <summary>Настройки окна vampn (по одному файлу на пользователя компьютера).</summary>
public sealed class AppState
{
    public string ApiUrl { get; set; } = VampnApi.DefaultUrl;
    public string? Email { get; set; }
    public string? SessionSecret { get; set; }
    public List<StoredKey> Keys { get; set; } = new();
    /// <summary>Без блокировки: все серверы молчат - интернет напрямую (см. Migrate).</summary>
    public RoutingProfile Routing { get; set; } = new() { KillSwitch = false };
    public string Theme { get; set; } = "auto";
    /// <summary>Свой DNS для прямых соединений (IP-адрес). Пусто - DNS той сети, в которой сейчас компьютер.</summary>
    public string DirectDns { get; set; } = "";

    /// <summary>Поколение файла настроек: по нему при загрузке видно, какие прежние значения по умолчанию надо заменить.</summary>
    public int StateRev { get; set; }

    /// <summary>Версия, про установку которой человек уже прочитал («vampn обновлён» больше не показываем).</summary>
    public string? SeenVersion { get; set; }

    /// <summary>Заставка при запуске (крылан, стих, надпись vampn), как на сайте.</summary>
    public bool Intro { get; set; } = true;

    /// <summary>Стих заставки с сервера (на следующий запуск без сети).</summary>
    public Epigraph? IntroVerse { get; set; }

    [JsonIgnore]
    public string? SessionToken
    {
        get => SecretBox.Unprotect(SessionSecret);
        set => SessionSecret = SecretBox.Protect(value);
    }

    public static StoredKey Store(VpnKey key, string? subscriptionUrl = null) => new()
    {
        Id = key.Id,
        Name = key.Name,
        Source = key.Source,
        Enabled = key.Enabled,
        SubscriptionUrl = subscriptionUrl,
        UpdatedAt = DateTimeOffset.Now,
        Servers = key.Servers.Select(s => new StoredServer
        {
            Label = s.Label,
            Host = s.Host,
            Primary = s.Primary,
            Protocol = s.Protocol,
            Dns = s.Dns,
            Secret = SecretBox.Protect(s.Outbound.ToJsonString()) ?? "",
        }).ToList(),
    };

    /// <summary>Ключ из файла; null - расшифровать не удалось (файл перенесли с другой учётной записи Windows).</summary>
    public static VpnKey? Load(StoredKey k)
    {
        var servers = new List<KeyServer>();
        foreach (var s in k.Servers)
        {
            var json = SecretBox.Unprotect(s.Secret);
            if (json is null || JsonNode.Parse(json) is not JsonObject ob)
            {
                return null;
            }
            servers.Add(new KeyServer { Label = s.Label, Host = s.Host, Primary = s.Primary, Protocol = s.Protocol, Dns = s.Dns, Outbound = ob });
        }
        return new VpnKey { Id = k.Id, Name = k.Name, Source = k.Source, Enabled = k.Enabled, Servers = servers };
    }
}

/// <summary>Файл настроек: Windows %APPDATA%\vampn\state.json, macOS ~/Library/Application Support/vampn/state.json (600).</summary>
public static class StateStore
{
    private static readonly JsonSerializerOptions Json = new()
    {
        WriteIndented = true,
        Converters = { new JsonStringEnumConverter() },
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    /// <summary>Отдельная папка настроек для проверки сборки рядом с установленным vampn (переменная VAMPN_HOME); обычно её нет.</summary>
    public static string? DevHome { get; } = Environment.GetEnvironmentVariable("VAMPN_HOME") is { Length: > 0 } home ? home : null;

    public static string Dir => DevHome ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "vampn");

    public static string File => Path.Combine(Dir, "state.json");

    public static AppState Load()
    {
        try
        {
            if (System.IO.File.Exists(File))
            {
                return Migrate(JsonSerializer.Deserialize<AppState>(System.IO.File.ReadAllText(File), Json) ?? new AppState());
            }
        }
        catch (Exception e) when (e is JsonException or IOException)
        {
            var broken = File + ".broken-" + DateTime.Now.ToString("yyyyMMdd-HHmmss");
            try
            {
                System.IO.File.Copy(File, broken, overwrite: true);
            }
            catch (IOException)
            {
            }
        }
        return Migrate(new AppState());
    }

    public const int CurrentRev = 1;

    /// <summary>
    /// Поколение 1: DNS для прямых соединений по умолчанию - DNS самой сети. Раньше по умолчанию стоял адрес 77.88.8.8:
    /// в файле он лежит не потому, что человек его выбрал, поэтому заменяется. Адрес, вписанный после этого, остаётся.
    /// </summary>
    public static AppState Migrate(AppState state)
    {
        if (state.StateRev < 1 && state.DirectDns.Trim() == "77.88.8.8")
        {
            state.DirectDns = "";
        }
        // Решение владельца 29.12.2026, переключателей больше нет, у всех одинаково:
        // - если не отвечает ни один сервер ключа, интернет идёт напрямую, как без VPN (блокировки нет); служба каждые 5 с
        //   пробует серверы и сама возвращает VPN, на главном в это время «Нет связи с сервером VPN»;
        // - домашняя сеть (роутер, принтер) всегда напрямую.
        state.Routing.KillSwitch = false;
        state.Routing.LanDirect = true;
        state.StateRev = CurrentRev;
        return state;
    }

    public static void Save(AppState state)
    {
        Directory.CreateDirectory(Dir);
        var tmp = File + ".tmp";
        System.IO.File.WriteAllText(tmp, JsonSerializer.Serialize(state, Json));
        if (!OperatingSystem.IsWindows())
        {
            System.IO.File.SetUnixFileMode(tmp, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        }
        System.IO.File.Move(tmp, File, overwrite: true);
    }
}
