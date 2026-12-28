using System.IO.Pipes;
using System.Net.Sockets;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Vampn.Core.Ipc;
using Vampn.Core.SingBox;

namespace Vampn.App.Service;

/// <summary>
/// Приём команд от окна. Windows: канал \\.\pipe\vampn (система и администраторы - полный доступ, вошедшие пользователи -
/// чтение и запись). macOS: сокет /var/run/vampn.sock (rw для всех пользователей этого Mac).
/// </summary>
internal sealed class IpcServer(CoreRunner runner, Updater updater, ILogger<IpcServer> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await runner.StartFromUpdateAsync(stoppingToken);
        if (OperatingSystem.IsWindows())
        {
            await PipeLoopAsync(stoppingToken);
        }
        else
        {
            await SocketLoopAsync(stoppingToken);
        }
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        await base.StopAsync(cancellationToken);
        await runner.StopAsync(forgetResume: false);
    }

    private async Task PipeLoopAsync(CancellationToken ct)
    {
        var security = new PipeSecurity();
        security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
        security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
        // Synchronize нужен клиенту: CreateFile с GENERIC_READ|GENERIC_WRITE включает SYNCHRONIZE.
        security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.AuthenticatedUserSid, null),
            PipeAccessRights.ReadWrite | PipeAccessRights.Synchronize, AccessControlType.Allow));
        while (!ct.IsCancellationRequested)
        {
            NamedPipeServerStream? server = null;
            try
            {
                server = NamedPipeServerStreamAcl.Create(IpcPaths.ClientPipe, PipeDirection.InOut, NamedPipeServerStream.MaxAllowedServerInstances,
                    PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 0, 0, security);
                await server.WaitForConnectionAsync(ct);
                var s = server;
                server = null;
                _ = Task.Run(() => HandleAsync(s, ct), ct);
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch (Exception e)
            {
                log.LogError(e, "pipe");
                await Task.Delay(1000, ct);
            }
            finally
            {
                server?.Dispose();
            }
        }
    }

    private async Task SocketLoopAsync(CancellationToken ct)
    {
        var path = IpcPaths.UnixSocket;
        File.Delete(path);
        using var listener = new Socket(AddressFamily.Unix, SocketType.Stream, ProtocolType.Unspecified);
        listener.Bind(new UnixDomainSocketEndPoint(path));
        File.SetUnixFileMode(path, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.GroupRead | UnixFileMode.GroupWrite
            | UnixFileMode.OtherRead | UnixFileMode.OtherWrite);
        listener.Listen(16);
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var client = await listener.AcceptAsync(ct);
                _ = Task.Run(() => HandleAsync(new NetworkStream(client, ownsSocket: true), ct), ct);
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch (Exception e)
            {
                log.LogError(e, "socket");
                await Task.Delay(1000, ct);
            }
        }
    }

    private async Task HandleAsync(Stream stream, CancellationToken ct)
    {
        await using (stream)
        {
            JsonObject response;
            JsonObject? request = null;
            try
            {
                using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                cts.CancelAfter(TimeSpan.FromMinutes(2));
                request = await IpcJson.ReadAsync(stream, cts.Token);
                if (request?["op"]?.ToString() == IpcOps.Attend)
                {
                    cts.CancelAfter(Timeout.Infinite);
                    await AttendAsync(stream, request["fresh"]?.GetValue<bool>() ?? false, ct);
                    return;
                }
                response = request is null ? Error("пустой запрос") : await DispatchAsync(request, cts.Token);
            }
            catch (Exception e) when (e is not OperationCanceledException || !ct.IsCancellationRequested)
            {
                response = Error(e.Message);
            }
            try
            {
                await IpcJson.WriteAsync(stream, response, ct);
            }
            catch (IOException)
            {
            }
        }
    }

    /// <summary>Программа запущена, пока открыто это соединение. Закрылось последнее - через пару секунд VPN выключается.</summary>
    private async Task AttendAsync(Stream stream, bool fresh, CancellationToken ct)
    {
        var stale = runner.Windows.Enter(fresh);
        if (fresh)
        {
            updater.ProgramOpened();
        }
        try
        {
            if (stale)
            {
                await runner.StopAbandonedAsync("программа только запущена: VPN выключен");
            }
            await IpcJson.WriteAsync(stream, Ok(), ct);
            await stream.ReadAsync(new byte[1], ct);
        }
        catch (IOException)
        {
        }
        finally
        {
            runner.Windows.Leave();
        }
        await Task.Delay(2000, ct); // связь могла оборваться на миг
        if (runner.Windows.Abandoned)
        {
            await runner.StopAbandonedAsync("программа закрыта: выключаю VPN");
        }
    }

    private async Task<JsonObject> DispatchAsync(JsonObject request, CancellationToken ct)
    {
        var op = request["op"]?.ToString();
        switch (op)
        {
            case IpcOps.Status:
                var status = runner.Status;
                status.Update = updater.Status;
                return Ok(new JsonObject { ["status"] = JsonSerializer.SerializeToNode(status, IpcJson.Options) });
            case IpcOps.Start:
                var config = request["config"] as JsonObject ?? throw new InvalidDataException("нет config");
                var groups = request["groups"].Deserialize<List<CoreGroup>>(IpcJson.Options) ?? new List<CoreGroup>();
                await runner.StartAsync((JsonObject)config.DeepClone(), groups, ct, request["rev"]?.GetValue<int>() ?? 0);
                return Ok();
            case IpcOps.Stop:
                await runner.StopAsync(forgetResume: true);
                return Ok();
            case IpcOps.Logs:
                var after = request["after"]?.GetValue<long>() ?? 0;
                return Ok(new JsonObject { ["lines"] = JsonSerializer.SerializeToNode(runner.LogsAfter(after), IpcJson.Options) });
            case IpcOps.Check:
                var cfg = request["config"] as JsonObject ?? throw new InvalidDataException("нет config");
                var problem = await runner.CheckJsonAsync((JsonObject)cfg.DeepClone(), ct);
                return problem is null ? Ok() : Error(problem);
            case IpcOps.Version:
                return Ok(new JsonObject
                {
                    ["service"] = typeof(IpcServer).Assembly.GetName().Version?.ToString(3),
                    ["build"] = Vampn.Core.Update.AppVersion.Display(typeof(IpcServer).Assembly.GetName().Version),
                    ["core"] = await runner.CoreVersionAsync(ct),
                });
            case IpcOps.Select:
                var ok = await runner.SelectAsync(request["group"]?.ToString() ?? "", request["member"]?.ToString() ?? "", ct);
                return ok ? Ok() : Error("сервер не выбран: VPN выключен или сервера нет");
            case IpcOps.UpdateCheck:
                return Ok(new JsonObject { ["update"] = JsonSerializer.SerializeToNode(updater.RequestCheck(), IpcJson.Options) });
            case IpcOps.UpdateInstall:
                return Ok(new JsonObject { ["update"] = JsonSerializer.SerializeToNode(updater.RequestInstall(), IpcJson.Options) });
            case IpcOps.UpdateAuto:
                var auto = request["auto"]?.GetValue<bool>() ?? throw new InvalidDataException("нет auto");
                return Ok(new JsonObject { ["update"] = JsonSerializer.SerializeToNode(updater.SetAuto(auto), IpcJson.Options) });
            default:
                return Error($"неизвестная команда «{op}»");
        }
    }

    private static JsonObject Ok(JsonObject? extra = null)
    {
        var r = extra ?? new JsonObject();
        r["ok"] = true;
        return r;
    }

    private static JsonObject Error(string message) => new() { ["ok"] = false, ["error"] = message };
}
