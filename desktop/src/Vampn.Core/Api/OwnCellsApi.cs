using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace Vampn.Core.Api;

/// <summary>Своя ячейка человека: его сервер, отданный системе (до 30 своих ключей, в пул - после суток без обрывов).</summary>
public sealed record OwnCell(
    [property: JsonPropertyName("cell")] int Cell,
    [property: JsonPropertyName("name")] string? Name,
    [property: JsonPropertyName("ip")] string? Ip,
    [property: JsonPropertyName("owner")] string? Owner,
    [property: JsonPropertyName("pool")] bool Pool,
    [property: JsonPropertyName("nopool")] string? NoPool,
    [property: JsonPropertyName("state")] string? State,
    [property: JsonPropertyName("fails_min")] int FailsMin,
    [property: JsonPropertyName("pool_at")] long? PoolAt,
    [property: JsonPropertyName("disqualify_at")] long? DisqualifyAt,
    [property: JsonPropertyName("keys")] int Keys,
    [property: JsonPropertyName("keys_max")] int KeysMax,
    [property: JsonPropertyName("key_names")] List<string>? KeyNames = null,
    [property: JsonPropertyName("hoster")] string? Hoster = null);

/// <summary>Заявка на свою ячейку и ход разбора сервера: queued (ждёт), running, ok, refused (не взят), failed.</summary>
public sealed record OwnCellRequest(
    [property: JsonPropertyName("ip")] string Ip,
    [property: JsonPropertyName("state")] string? State,
    [property: JsonPropertyName("text")] string? Text,
    [property: JsonPropertyName("at")] string? At,
    [property: JsonPropertyName("created_at")] string? CreatedAt);

/// <summary>Условие, которое человек принимает, отдавая сервер.</summary>
public sealed record OwnCellTerms(
    [property: JsonPropertyName("version")] string Version,
    [property: JsonPropertyName("text")] string Text);

public sealed record OwnCells(
    [property: JsonPropertyName("cells")] List<OwnCell> Cells,
    [property: JsonPropertyName("requests")] List<OwnCellRequest>? Requests,
    [property: JsonPropertyName("keys_max")] int KeysMax,
    [property: JsonPropertyName("terms")] OwnCellTerms? Terms);

/// <summary>Ключ закреплён за ячейкой: ходит только через неё (лежит - временно через живую, ожила - обратно).</summary>
public sealed record KeyPin(
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("pinned")] int Pinned,
    [property: JsonPropertyName("current")] int? Current);

public sealed record AdminOwnCells(
    [property: JsonPropertyName("cells")] List<OwnCell> Cells,
    [property: JsonPropertyName("pins")] List<KeyPin>? Pins,
    [property: JsonPropertyName("keys_max")] int KeysMax);

public sealed partial class VampnApi
{
    /// <summary>Свои ячейки, заявки с ходом разбора и текст условия (старый сервер - 404).</summary>
    public Task<OwnCells> OwnCellsAsync(CancellationToken ct = default) =>
        SendAsync<OwnCells>(HttpMethod.Get, "/v1/owncells", null, auth: true, TimeSpan.FromMinutes(2), Json, ct);

    /// <summary>
    /// Отдать свой сервер: адрес, порт и логин ssh, пароль или приватный ключ (уходит один раз, сервер его не хранит),
    /// принятое условие (его версия). Разбор идёт в фоне, ход - в OwnCellsAsync, итог - на почту.
    /// </summary>
    public Task<JsonObject> OwnCellRequestAsync(string ip, int port, string login, string? password, string? key, string termsVersion,
        CancellationToken ct = default)
    {
        var body = new JsonObject { ["ip"] = ip, ["port"] = port, ["login"] = login, ["terms"] = true, ["terms_version"] = termsVersion };
        if (key is { Length: > 0 })
        {
            body["key"] = key;
        }
        else
        {
            body["password"] = password ?? "";
        }
        return SendAsync<JsonObject>(HttpMethod.Post, "/v1/owncells", body, auth: true, TimeSpan.FromMinutes(1), Json, ct);
    }

    /// <summary>Свой ключ ячейки n (до 30, в счёт трёх не идёт); суперадмин - в любую ячейку человека.</summary>
    public Task<JsonObject> OwnCellKeyAsync(int n, CancellationToken ct = default) =>
        SendAsync<JsonObject>(HttpMethod.Post, $"/v1/owncells/{n}/keys", null, auth: true, TimeSpan.FromMinutes(4), Json, ct);

    /// <summary>Убрать свою ячейку: её ключи перестают работать, сервер не трогается.</summary>
    public Task<JsonObject> OwnCellDeleteAsync(int n, CancellationToken ct = default) =>
        SendAsync<JsonObject>(HttpMethod.Post, $"/v1/owncells/{n}/delete", new { confirm = true }, auth: true, TimeSpan.FromMinutes(11), Json, ct);

    /// <summary>Суперадмин: все ячейки людей и закрепления ключей.</summary>
    public Task<AdminOwnCells> AdminOwnCellsAsync(CancellationToken ct = default) =>
        AdminAsync<AdminOwnCells>(HttpMethod.Get, "/owncells", null, TimeSpan.FromMinutes(2), ct);

    /// <summary>Суперадмин: ключ name ходит только через ячейку cell; null - снять закрепление.</summary>
    public Task<CommandResult> AdminPinKeyAsync(string name, int? cell, CancellationToken ct = default) =>
        AdminAsync<CommandResult>(HttpMethod.Post, $"/keys/{Seg(name)}/pin", cell is { } c ? new { cell = c } : new { }, TimeSpan.FromMinutes(6), ct);
}
