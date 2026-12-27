using System.IO.Pipes;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace Vampn.Core.Ipc;

/// <summary>
/// Обмен окна со службой: одна строка JSON на запрос и одна на ответ.
/// Windows - именованный канал \\.\pipe\vampn; macOS - сокет /var/run/vampn.sock.
/// </summary>
public static class IpcPaths
{
    public const string PipeName = "vampn";

    /// <summary>Канал, к которому обращается окно; другой - только для проверки сборки без настоящей службы (VAMPN_PIPE).</summary>
    public static string ClientPipe { get; } = Environment.GetEnvironmentVariable("VAMPN_PIPE") is { Length: > 0 } pipe ? pipe : PipeName;

    public static string UnixSocket => OperatingSystem.IsMacOS() ? "/var/run/vampn.sock" : "/run/vampn.sock";
}

public static class IpcOps
{
    public const string Status = "status";
    public const string Start = "start";
    public const string Stop = "stop";
    public const string Logs = "logs";
    public const string Check = "check";
    public const string Version = "version";

    /// <summary>Программа запущена: соединение остаётся открытым, пока она работает (см. WindowGuard).</summary>
    public const string Attend = "attend";
    public const string Select = "select";
    public const string UpdateCheck = "update_check";
    public const string UpdateInstall = "update_install";
    public const string UpdateAuto = "update_auto";
}

/// <summary>Обновление приложения: служба сама проверяет выпуски, качает, проверяет и ставит (окно только показывает и командует).</summary>
public sealed class UpdateStatus
{
    /// <summary>
    /// off (для этой системы выпусков нет), idle, checking, uptodate, available (есть новая, автообновление выключено),
    /// manual (vampn поставлен без установщика - обновить можно только вручную), downloading, ready (скачано и проверено, ставится в install_at),
    /// installing, error.
    /// </summary>
    [JsonPropertyName("state")] public string State { get; set; } = "idle";
    [JsonPropertyName("current")] public string Current { get; set; } = "";
    [JsonPropertyName("latest")] public string? Latest { get; set; }
    [JsonPropertyName("title")] public string? Title { get; set; }
    [JsonPropertyName("notes")] public string? Notes { get; set; }
    [JsonPropertyName("url")] public string? Url { get; set; }
    [JsonPropertyName("progress")] public int? Progress { get; set; }
    [JsonPropertyName("error")] public string? Error { get; set; }
    [JsonPropertyName("checked_at")] public long? CheckedAt { get; set; }
    [JsonPropertyName("auto")] public bool Auto { get; set; } = true;
    /// <summary>Когда служба начнёт ставить скачанное (unix, секунды): окно заранее закрывается и откроется само после установки.</summary>
    [JsonPropertyName("install_at")] public long? InstallAt { get; set; }
    /// <summary>С какой версии vampn только что обновился (после удачной установки, до следующей проверки).</summary>
    [JsonPropertyName("updated_from")] public string? UpdatedFrom { get; set; }
}

/// <summary>Группа ключа в работе: какой сервер сейчас держит служба и отвечает ли он.</summary>
public sealed class GroupStatus
{
    [JsonPropertyName("tag")] public string Tag { get; set; } = "";
    [JsonPropertyName("key_id")] public string KeyId { get; set; } = "";
    [JsonPropertyName("key_name")] public string KeyName { get; set; } = "";
    [JsonPropertyName("current")] public string Current { get; set; } = "";
    [JsonPropertyName("current_label")] public string CurrentLabel { get; set; } = "";
    [JsonPropertyName("delay_ms")] public int? DelayMs { get; set; }
    [JsonPropertyName("alive")] public bool? Alive { get; set; }
    [JsonPropertyName("checked_at")] public long? CheckedAt { get; set; }
}

public sealed class CoreStatus
{
    /// <summary>stopped, starting, running, error.</summary>
    [JsonPropertyName("state")] public string State { get; set; } = "stopped";
    [JsonPropertyName("error")] public string? Error { get; set; }
    [JsonPropertyName("since")] public long? Since { get; set; }
    [JsonPropertyName("up")] public long Up { get; set; }
    [JsonPropertyName("down")] public long Down { get; set; }
    [JsonPropertyName("connections")] public int Connections { get; set; }
    [JsonPropertyName("groups")] public List<GroupStatus> Groups { get; set; } = new();
    [JsonPropertyName("core_version")] public string? CoreVersion { get; set; }
    [JsonPropertyName("service_version")] public string? ServiceVersion { get; set; }

    /// <summary>Поколение конфига, на котором работает ядро (ConfigBuilder.Revision окна, которое его собрало); 0 - собран до появления поколений.</summary>
    [JsonPropertyName("config_rev")] public int ConfigRev { get; set; }
    [JsonPropertyName("update")] public UpdateStatus? Update { get; set; }

    [JsonIgnore] public bool Running => State == "running";
}

public sealed class LogLine
{
    [JsonPropertyName("seq")] public long Seq { get; set; }
    [JsonPropertyName("t")] public long Time { get; set; }
    [JsonPropertyName("text")] public string Text { get; set; } = "";
}

public static class IpcJson
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);

    public static async Task WriteAsync(Stream stream, JsonNode message, CancellationToken ct)
    {
        var bytes = Encoding.UTF8.GetBytes(message.ToJsonString() + "\n");
        await stream.WriteAsync(bytes, ct);
        await stream.FlushAsync(ct);
    }

    /// <summary>Одна строка до \n (не больше 16 МБ: в запросе start едет конфиг ядра с ключами).</summary>
    public static async Task<JsonObject?> ReadAsync(Stream stream, CancellationToken ct)
    {
        var buffer = new MemoryStream();
        var one = new byte[4096];
        while (true)
        {
            var n = await stream.ReadAsync(one, ct);
            if (n == 0)
            {
                break;
            }
            var nl = Array.IndexOf(one, (byte)'\n', 0, n);
            if (nl >= 0)
            {
                buffer.Write(one, 0, nl);
                break;
            }
            buffer.Write(one, 0, n);
            if (buffer.Length > 16 << 20)
            {
                throw new InvalidDataException("слишком длинное сообщение");
            }
        }
        if (buffer.Length == 0)
        {
            return null;
        }
        return JsonNode.Parse(buffer.ToArray()) as JsonObject;
    }
}

/// <summary>Окно -> служба. Каждый запрос - своё короткое соединение.</summary>
public sealed class IpcClient
{
    public async Task<JsonObject> SendAsync(JsonObject request, TimeSpan? timeout = null, CancellationToken ct = default)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(timeout ?? TimeSpan.FromSeconds(30));
        await using var stream = await ConnectAsync(cts.Token);
        await IpcJson.WriteAsync(stream, request, cts.Token);
        var response = await IpcJson.ReadAsync(stream, cts.Token) ?? throw new IOException("служба закрыла соединение без ответа");
        if (response["ok"]?.GetValue<bool>() != true)
        {
            throw new IpcException(response["error"]?.ToString() ?? "служба вернула ошибку");
        }
        return response;
    }

    public async Task<CoreStatus> StatusAsync(CancellationToken ct = default)
    {
        var r = await SendAsync(new JsonObject { ["op"] = IpcOps.Status }, TimeSpan.FromSeconds(5), ct);
        return r["status"].Deserialize<CoreStatus>(IpcJson.Options) ?? new CoreStatus();
    }

    /// <summary>
    /// Держать связь со службой, пока программа запущена (см. WindowGuard). ready - служба ответила: если VPN остался от прошлого
    /// запуска, она его уже выключила. Возвращается, когда служба закрыла соединение; служба прежней версии такого не знает - IpcException.
    /// </summary>
    public async Task AttendAsync(bool fresh, Action ready, CancellationToken ct = default)
    {
        await using var stream = await ConnectAsync(ct);
        await IpcJson.WriteAsync(stream, new JsonObject { ["op"] = IpcOps.Attend, ["fresh"] = fresh }, ct);
        var response = await IpcJson.ReadAsync(stream, ct) ?? throw new IOException("служба закрыла соединение без ответа");
        if (response["ok"]?.GetValue<bool>() != true)
        {
            throw new IpcException(response["error"]?.ToString() ?? "служба вернула ошибку");
        }
        ready();
        await stream.ReadAsync(new byte[1], ct);
    }

    private static async Task<Stream> ConnectAsync(CancellationToken ct)
    {
        try
        {
            if (OperatingSystem.IsWindows())
            {
                var pipe = new NamedPipeClientStream(".", IpcPaths.ClientPipe, PipeDirection.InOut, PipeOptions.Asynchronous);
                await pipe.ConnectAsync(3000, ct);
                return pipe;
            }
            var socket = new Socket(AddressFamily.Unix, SocketType.Stream, ProtocolType.Unspecified);
            await socket.ConnectAsync(new UnixDomainSocketEndPoint(IpcPaths.UnixSocket), ct);
            return new NetworkStream(socket, ownsSocket: true);
        }
        catch (Exception e) when (e is TimeoutException or IOException or SocketException or UnauthorizedAccessException)
        {
            throw new IpcException(ServiceMissingMessage);
        }
    }

    public static string ServiceMissingMessage => OperatingSystem.IsWindows()
        ? "Служба vampn не отвечает. Переустановите vampn или в «Настройках» нажмите «установить службу»."
        : "Служба vampn не отвечает. Переустановите пакет vampn.pkg.";
}

public sealed class IpcException(string message) : Exception(message);
