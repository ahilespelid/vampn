using System.Security.Cryptography;

namespace Vampn.Core.Update;

/// <summary>Скачанный и проверенный установщик.</summary>
public sealed record DownloadedUpdate(string Path, string Sha256, AppVersion Version);

/// <summary>
/// Проверка выпусков на GitHub и скачивание установщика. Файл принимается, только если его SHA-256 совпал с SHA256SUMS выпуска
/// (и с суммой, которую посчитал сам GitHub, если она есть), а размер - с размером в выпуске. Иначе файл удаляется.
/// </summary>
public sealed class UpdateClient : IDisposable
{
    public const long MaxAssetBytes = 400L << 20;
    private const int MaxSumsBytes = 64 << 10;
    private static readonly TimeSpan CheckTimeout = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan DownloadTimeout = TimeSpan.FromMinutes(30);
    private readonly HttpClient _http;

    public UpdateClient(string userAgent, HttpMessageHandler? handler = null)
    {
        _http = handler is null ? new HttpClient() : new HttpClient(handler);
        _http.Timeout = Timeout.InfiniteTimeSpan;
        _http.DefaultRequestHeaders.UserAgent.ParseAdd(userAgent);
    }

    /// <summary>
    /// Новая версия: первым отвечает server - сервер vampn (/v1/app/latest), он отдаёт то, что выпущено на vampn.ru. GitHub - запасной,
    /// когда сервер молчит или не задан: выпуски там могут отставать, и «новее нет» оттуда ничего не значит.
    /// </summary>
    public async Task<UpdateCandidate?> CheckAsync(AppVersion current, string platform, CancellationToken ct, string? server = null)
    {
        if (server is { Length: > 0 })
        {
            try
            {
                return await CheckServerAsync(server, current, platform, ct);
            }
            catch (Exception e) when (!ct.IsCancellationRequested
                                      && e is HttpRequestException or OperationCanceledException or TimeoutException or IOException or System.Text.Json.JsonException)
            {
                try
                {
                    if (await CheckCoreAsync(current, platform, ct) is { } found)
                    {
                        return found;
                    }
                }
                catch (Exception) when (!ct.IsCancellationRequested)
                {
                    // и GitHub не открылся: говорим про сервер
                }
                throw;
            }
        }
        try
        {
            return await CheckCoreAsync(current, platform, ct);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw new TimeoutException("GitHub не ответил вовремя");
        }
    }

    private async Task<UpdateCandidate?> CheckServerAsync(string server, AppVersion current, string platform, CancellationToken ct)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(CheckTimeout);
        var url = server.TrimEnd('/') + "/v1/app/latest?platform=" + UpdatePlatform.ServerPlatform(platform);
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        HttpResponseMessage response;
        try
        {
            response = await Send(request, cts.Token);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw new TimeoutException("сервер vampn не ответил вовремя");
        }
        using (response)
        {
            var text = await response.Content.ReadAsStringAsync(cts.Token);
            if (!response.IsSuccessStatusCode)
            {
                throw new HttpRequestException($"сервер vampn ответил {(int)response.StatusCode}{Short(text)}");
            }
            using var doc = System.Text.Json.JsonDocument.Parse(text);
            var r = doc.RootElement;
            string? S(string k) => r.TryGetProperty(k, out var v) && v.ValueKind == System.Text.Json.JsonValueKind.String ? v.GetString() : null;
            if (S("version") is not { } ver || !AppVersion.TryParse(ver, out var v) || v.CompareTo(current) <= 0
                || S("url") is not { } file || S("sha256") is not { Length: 64 } sha || S("file") is not { } name)
            {
                return null;
            }
            if (name != UpdatePlatform.AssetName(v, platform))
            {
                return null;
            }
            return new UpdateCandidate
            {
                Version = v,
                Tag = S("tag") ?? UpdatePlatform.TagPrefix + ver,
                Title = "vampn desktop " + ver,
                Notes = S("notes") ?? "",
                PageUrl = $"https://github.com/{UpdatePlatform.Repo}/releases/tag/{S("tag")}",
                AssetName = name,
                AssetUrl = file,
                AssetSize = r.TryGetProperty("size", out var size) && size.TryGetInt64(out var n) ? n : 0,
                ServerSha256 = sha.ToLowerInvariant(),
            };
        }
    }

    /// <summary>Скачать файл выпуска в dir (имя - как в выпуске) и проверить. progress - проценты 0..100.</summary>
    public async Task<DownloadedUpdate> DownloadAsync(UpdateCandidate c, string dir, IProgress<int>? progress, CancellationToken ct)
    {
        try
        {
            return await DownloadCoreAsync(c, dir, progress, ct);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw new TimeoutException("файл обновления не скачался вовремя");
        }
    }

    private async Task<UpdateCandidate?> CheckCoreAsync(AppVersion current, string platform, CancellationToken ct)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(CheckTimeout);
        using var request = new HttpRequestMessage(HttpMethod.Get, UpdatePlatform.ReleasesUrl);
        request.Headers.Accept.ParseAdd("application/vnd.github+json");
        request.Headers.Add("X-GitHub-Api-Version", "2022-11-28");
        using var response = await Send(request, cts.Token);
        var text = await response.Content.ReadAsStringAsync(cts.Token);
        if (!response.IsSuccessStatusCode)
        {
            throw new HttpRequestException($"GitHub ответил {(int)response.StatusCode}{Short(text)}");
        }
        return ReleaseFeed.Pick(text, current, platform);
    }

    private async Task<DownloadedUpdate> DownloadCoreAsync(UpdateCandidate c, string dir, IProgress<int>? progress, CancellationToken ct)
    {
        if (c.AssetSize > MaxAssetBytes)
        {
            throw new InvalidDataException($"файл обновления слишком большой ({c.AssetSize} байт)");
        }
        string? want = c.ServerSha256;
        if (want is null)
        {
            var sums = Sha256Sums.Parse(await GetSmallTextAsync(c.SumsUrl, ct));
            if (!sums.TryGetValue(c.AssetName, out want))
            {
                throw new InvalidDataException($"в {UpdatePlatform.SumsName} выпуска нет {c.AssetName}");
            }
        }
        if (c.AssetDigest is { } digest && digest != want)
        {
            throw new InvalidDataException($"{UpdatePlatform.SumsName} не совпадает с суммой, которую посчитал GitHub: выпуск не трогаю");
        }
        Directory.CreateDirectory(dir);
        var final = System.IO.Path.Combine(dir, c.AssetName);
        var part = final + ".part";
        File.Delete(part);
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(DownloadTimeout);
            using var request = new HttpRequestMessage(HttpMethod.Get, c.AssetUrl);
            using var response = await Send(request, cts.Token, HttpCompletionOption.ResponseHeadersRead);
            if (!response.IsSuccessStatusCode)
            {
                throw new HttpRequestException($"файл обновления не скачался: GitHub ответил {(int)response.StatusCode}");
            }
            var total = response.Content.Headers.ContentLength ?? c.AssetSize;
            if (total > MaxAssetBytes)
            {
                throw new InvalidDataException($"файл обновления слишком большой ({total} байт)");
            }
            using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            long got = 0;
            await using (var src = await response.Content.ReadAsStreamAsync(cts.Token))
            await using (var dst = new FileStream(part, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1 << 16, useAsync: true))
            {
                var buffer = new byte[1 << 16];
                var last = -1;
                int n;
                while ((n = await src.ReadAsync(buffer, cts.Token)) > 0)
                {
                    got += n;
                    if (got > MaxAssetBytes)
                    {
                        throw new InvalidDataException("файл обновления больше допустимого");
                    }
                    hash.AppendData(buffer, 0, n);
                    await dst.WriteAsync(buffer.AsMemory(0, n), cts.Token);
                    if (total > 0)
                    {
                        var pct = (int)Math.Min(100, got * 100 / total);
                        if (pct != last)
                        {
                            last = pct;
                            progress?.Report(pct);
                        }
                    }
                }
            }
            if (c.AssetSize > 0 && got != c.AssetSize)
            {
                throw new InvalidDataException($"скачано {got} байт, а в выпуске {c.AssetSize}: загрузка оборвалась");
            }
            var hex = Convert.ToHexStringLower(hash.GetHashAndReset());
            if (hex != want)
            {
                throw new InvalidDataException("контрольная сумма не совпала: файл испорчен или подменён, не ставлю");
            }
            File.Move(part, final, overwrite: true);
            return new DownloadedUpdate(final, hex, c.Version);
        }
        catch
        {
            TryDelete(part);
            throw;
        }
    }

    /// <summary>SHA-256 файла (перед запуском установщик проверяется ещё раз).</summary>
    public static string FileSha256(string path)
    {
        using var s = File.OpenRead(path);
        return Convert.ToHexStringLower(SHA256.HashData(s));
    }

    public void Dispose() => _http.Dispose();

    private async Task<string> GetSmallTextAsync(string url, CancellationToken ct)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(CheckTimeout);
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        using var response = await Send(request, cts.Token, HttpCompletionOption.ResponseHeadersRead);
        if (!response.IsSuccessStatusCode)
        {
            throw new HttpRequestException($"{UpdatePlatform.SumsName} не скачался: GitHub ответил {(int)response.StatusCode}");
        }
        await using var s = await response.Content.ReadAsStreamAsync(cts.Token);
        var buffer = new MemoryStream();
        var chunk = new byte[8192];
        int n;
        while ((n = await s.ReadAsync(chunk, cts.Token)) > 0)
        {
            buffer.Write(chunk, 0, n);
            if (buffer.Length > MaxSumsBytes)
            {
                throw new InvalidDataException($"{UpdatePlatform.SumsName} слишком большой");
            }
        }
        return System.Text.Encoding.UTF8.GetString(buffer.ToArray());
    }

    private async Task<HttpResponseMessage> Send(HttpRequestMessage request, CancellationToken ct, HttpCompletionOption option = HttpCompletionOption.ResponseContentRead)
    {
        try
        {
            return await _http.SendAsync(request, option, ct);
        }
        catch (HttpRequestException e)
        {
            throw new HttpRequestException("GitHub недоступен: " + e.Message, e);
        }
    }

    private static string Short(string text)
    {
        var t = text.Replace('\n', ' ').Trim();
        return t.Length == 0 ? "" : ": " + (t.Length > 160 ? t[..160] + "…" : t);
    }

    private static void TryDelete(string path)
    {
        try
        {
            File.Delete(path);
        }
        catch (IOException)
        {
        }
        catch (UnauthorizedAccessException)
        {
        }
    }
}
