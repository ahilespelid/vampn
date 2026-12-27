using System.Net;
using System.Security.Cryptography;
using System.Text;
using Vampn.Core.Update;
using Xunit;

namespace Vampn.Core.Tests;

/// <summary>Обновление: выбор выпуска на GitHub, проверка скачанного установщика, тексты установки и помощника окна.</summary>
public class UpdateTests
{
    private static readonly AppVersion V020 = new(0, 2, 0);

    private static string Release(string tag, bool draft = false, bool pre = false, string[]? assets = null, string? digestFor = null, string digest = "") =>
        $$"""
        {"tag_name":"{{tag}}","name":"vampn {{tag}}","body":"что нового","draft":{{(draft ? "true" : "false")}},"prerelease":{{(pre ? "true" : "false")}},
         "html_url":"https://github.com/ahilespelid/vampn/releases/tag/{{tag}}",
         "assets":[{{string.Join(",", (assets ?? []).Select(a =>
             $$"""{"name":"{{a}}","size":{{(a == "SHA256SUMS" ? 300 : 1000)}},"browser_download_url":"https://github.com/ahilespelid/vampn/releases/download/{{tag}}/{{a}}"{{(a == digestFor ? $",\"digest\":\"{digest}\"" : "")}}}"""))}}]}
        """;

    private static string Feed(params string[] releases) => "[" + string.Join(",", releases) + "]";

    [Fact]
    public void BranchBuild_IsNotOlderThanItsRelease_AndShowsBuildNumber()
    {
        // сборка без тега: последний выпуск и номер сборки; три первых числа - как у выпуска
        var build = AppVersion.FromAssembly(new Version(0, 2, 2, 137));
        Assert.True(AppVersion.TryParse("0.2.2", out var release));
        Assert.True(AppVersion.TryParse("0.2.3", out var next));
        Assert.Equal(release, build);          // выпуск 0.2.2 для неё не «новее»: назад она не обновится
        Assert.True(next > build);             // а следующий выпуск - новее
        Assert.Equal("0.2.2.137", AppVersion.Display(new Version(0, 2, 2, 137)));
        Assert.Equal("0.2.3", AppVersion.Display(new Version(0, 2, 3, 0)));
        Assert.Equal("0.2.3", AppVersion.Display(new Version(0, 2, 3)));
        Assert.Equal("?", AppVersion.Display(null));
    }

    [Fact]
    public void VersionsParseAndCompare()
    {
        Assert.True(AppVersion.TryParse("0.2.10", out var v));
        Assert.Equal(new AppVersion(0, 2, 10), v);
        Assert.True(v > new AppVersion(0, 2, 9));
        Assert.True(new AppVersion(1, 0, 0) > new AppVersion(0, 99, 99));
        foreach (var bad in new[] { "", "1.2", "1.2.3.4", "v1.2.3", "1.2.x", "1..3", "1.2.3-rc1", " 1.2.3", "1.2.3+abc", "١.٢.٣" })
        {
            Assert.False(AppVersion.TryParse(bad, out _), bad);
        }
        Assert.Equal(new AppVersion(0, 1, 57), AppVersion.FromAssembly(new Version(0, 1, 57, 0)));
        Assert.Equal("0.1.57", AppVersion.FromAssembly(new Version(0, 1, 57)).ToString());
    }

    [Fact]
    public void AssetNamesMatchInstallers()
    {
        Assert.Equal("vampn-setup-0.2.0.exe", UpdatePlatform.AssetName(V020, "win-x64"));
        Assert.Equal("vampn-0.2.0-osx-arm64.pkg", UpdatePlatform.AssetName(V020, "osx-arm64"));
        Assert.Equal("vampn-0.2.0-osx-x64.pkg", UpdatePlatform.AssetName(V020, "osx-x64"));
        Assert.Throws<ArgumentException>(() => UpdatePlatform.AssetName(V020, "linux-x64"));
    }

    [Fact]
    public void PicksNewestDesktopReleaseWithFiles()
    {
        var json = Feed(
            Release("desktop-v0.3.0", draft: true, assets: ["vampn-setup-0.3.0.exe", "SHA256SUMS"]),
            Release("desktop-v0.2.9", pre: true, assets: ["vampn-setup-0.2.9.exe", "SHA256SUMS"]),
            Release("mobile-v9.0.0", assets: ["vampn-setup-9.0.0.exe", "SHA256SUMS"]),
            Release("desktop-v0.2.5", assets: ["vampn-0.2.5-osx-arm64.pkg", "SHA256SUMS"]),
            Release("desktop-v0.2.3", assets: ["vampn-setup-0.2.3.exe", "vampn-0.2.3-osx-arm64.pkg", "SHA256SUMS"]),
            Release("desktop-v0.2.4", assets: ["vampn-setup-0.2.4.exe"]),
            Release("desktop-v0.2.1", assets: ["vampn-setup-0.2.1.exe", "SHA256SUMS"]));
        var win = ReleaseFeed.Pick(json, V020, "win-x64");
        Assert.NotNull(win);
        Assert.Equal(new AppVersion(0, 2, 3), win!.Version); // черновик, предварительный, чужой тег, выпуск без SHA256SUMS - мимо
        Assert.Equal("vampn-setup-0.2.3.exe", win.AssetName);
        Assert.Equal(1000, win.AssetSize);
        Assert.Equal("https://github.com/ahilespelid/vampn/releases/download/desktop-v0.2.3/SHA256SUMS", win.SumsUrl);
        Assert.Equal("vampn desktop-v0.2.3", win.Title);
        Assert.Equal("что нового", win.Notes);
        Assert.Equal(new AppVersion(0, 2, 5), ReleaseFeed.Pick(json, V020, "osx-arm64")!.Version); // у mac свой самый новый выпуск
        Assert.Null(ReleaseFeed.Pick(json, V020, "osx-x64"));
        Assert.Null(ReleaseFeed.Pick(json, new AppVersion(0, 2, 3), "win-x64")); // та же версия - не новее
        Assert.Null(ReleaseFeed.Pick("[]", V020, "win-x64"));
    }

    [Fact]
    public void IgnoresFilesOutsideGitHub()
    {
        var json = Feed(Release("desktop-v0.2.1", assets: ["vampn-setup-0.2.1.exe", "SHA256SUMS"])
            .Replace("https://github.com/ahilespelid/vampn/releases/download/desktop-v0.2.1/vampn-setup-0.2.1.exe", "http://evil.example/vampn-setup-0.2.1.exe"));
        Assert.Null(ReleaseFeed.Pick(json, V020, "win-x64"));
    }

    [Fact]
    public void GitHubErrorIsReported()
    {
        var e = Assert.Throws<InvalidDataException>(() => ReleaseFeed.Pick("""{"message":"API rate limit exceeded"}""", V020, "win-x64"));
        Assert.Contains("rate limit", e.Message);
    }

    [Fact]
    public void DigestIsTakenWhenValid()
    {
        var hex = new string('a', 64);
        var c = ReleaseFeed.Pick(Feed(Release("desktop-v0.2.1", assets: ["vampn-setup-0.2.1.exe", "SHA256SUMS"], digestFor: "vampn-setup-0.2.1.exe", digest: "sha256:" + hex.ToUpperInvariant())), V020, "win-x64");
        Assert.Equal(hex, c!.AssetDigest);
        var c2 = ReleaseFeed.Pick(Feed(Release("desktop-v0.2.1", assets: ["vampn-setup-0.2.1.exe", "SHA256SUMS"], digestFor: "vampn-setup-0.2.1.exe", digest: "md5:abc")), V020, "win-x64");
        Assert.Null(c2!.AssetDigest);
    }

    [Fact]
    public void SumsFileIsParsed()
    {
        var a = new string('a', 64);
        var b = new string('B', 64);
        var sums = Sha256Sums.Parse($"{a}  vampn-setup-0.2.1.exe\r\n{b} *vampn-0.2.1-osx-arm64.pkg\n# комментарий\nмусор\n{a[..63]}  короткий\n");
        Assert.Equal(2, sums.Count);
        Assert.Equal(a, sums["vampn-setup-0.2.1.exe"]);
        Assert.Equal(b.ToLowerInvariant(), sums["vampn-0.2.1-osx-arm64.pkg"]);
    }

    // ---------- скачивание ----------

    private sealed class FakeHandler : HttpMessageHandler
    {
        public readonly Dictionary<string, (HttpStatusCode Code, byte[] Body)> Responses = new();
        public readonly List<string> Requests = new();
        public string? UserAgent;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Requests.Add(request.RequestUri!.AbsoluteUri);
            UserAgent = request.Headers.UserAgent.ToString();
            var (code, body) = Responses.TryGetValue(request.RequestUri!.AbsoluteUri, out var r) ? r : (HttpStatusCode.NotFound, "{}"u8.ToArray());
            return Task.FromResult(new HttpResponseMessage(code) { Content = new ByteArrayContent(body) });
        }
    }

    private static (UpdateCandidate C, FakeHandler H, byte[] Data, string Dir) Setup(string? sumsHash = null, string? digest = null, long? size = null)
    {
        var data = Encoding.UTF8.GetBytes(new string('x', 5000));
        var hash = Convert.ToHexStringLower(SHA256.HashData(data));
        var h = new FakeHandler();
        var c = new UpdateCandidate
        {
            Version = new AppVersion(0, 2, 1),
            AssetName = "vampn-setup-0.2.1.exe",
            AssetUrl = "https://github.com/ahilespelid/vampn/releases/download/desktop-v0.2.1/vampn-setup-0.2.1.exe",
            AssetSize = size ?? data.Length,
            AssetDigest = digest,
            SumsUrl = "https://github.com/ahilespelid/vampn/releases/download/desktop-v0.2.1/SHA256SUMS",
        };
        h.Responses[c.AssetUrl] = (HttpStatusCode.OK, data);
        h.Responses[c.SumsUrl] = (HttpStatusCode.OK, Encoding.UTF8.GetBytes($"{sumsHash ?? hash}  vampn-setup-0.2.1.exe\n{new string('0', 64)}  vampn-0.2.1-osx-arm64.pkg\n"));
        var dir = Path.Combine(Path.GetTempPath(), "vampn-upd-" + Guid.NewGuid().ToString("N"));
        return (c, h, data, dir);
    }

    [Fact]
    public async Task DownloadVerifiesAndKeepsFile()
    {
        var (c, h, data, dir) = Setup();
        try
        {
            using var client = new UpdateClient("vampn-desktop/0.2.0", h);
            var progress = new List<int>();
            var file = await client.DownloadAsync(c, dir, new SyncProgress(progress), CancellationToken.None);
            Assert.Equal(Path.Combine(dir, "vampn-setup-0.2.1.exe"), file.Path);
            Assert.Equal(data, await File.ReadAllBytesAsync(file.Path));
            Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(data)), file.Sha256);
            Assert.Equal(file.Sha256, UpdateClient.FileSha256(file.Path));
            Assert.False(File.Exists(file.Path + ".part"));
            Assert.Equal(100, progress[^1]);
            Assert.Equal("vampn-desktop/0.2.0", h.UserAgent);
        }
        finally
        {
            Directory.Delete(dir, true);
        }
    }

    [Fact]
    public async Task WrongHashRemovesFile()
    {
        var (c, h, _, dir) = Setup(sumsHash: new string('f', 64));
        try
        {
            using var client = new UpdateClient("t", h);
            var e = await Assert.ThrowsAsync<InvalidDataException>(() => client.DownloadAsync(c, dir, null, CancellationToken.None));
            Assert.Contains("контрольная сумма не совпала", e.Message);
            Assert.Empty(Directory.GetFiles(dir));
        }
        finally
        {
            Directory.Delete(dir, true);
        }
    }

    [Fact]
    public async Task SumsMustAgreeWithGitHubDigest()
    {
        var (c, h, _, dir) = Setup(digest: new string('e', 64));
        using var client = new UpdateClient("t", h);
        var e = await Assert.ThrowsAsync<InvalidDataException>(() => client.DownloadAsync(c, dir, null, CancellationToken.None));
        Assert.Contains("посчитал GitHub", e.Message);
        Assert.DoesNotContain(c.AssetUrl, h.Requests); // сам установщик даже не качается
        Assert.False(Directory.Exists(dir) && Directory.GetFiles(dir).Length > 0);
    }

    [Fact]
    public async Task ShortDownloadIsRejected()
    {
        var (c, h, _, dir) = Setup(size: 6000);
        try
        {
            using var client = new UpdateClient("t", h);
            var e = await Assert.ThrowsAsync<InvalidDataException>(() => client.DownloadAsync(c, dir, null, CancellationToken.None));
            Assert.Contains("оборвалась", e.Message);
            Assert.Empty(Directory.GetFiles(dir));
        }
        finally
        {
            Directory.Delete(dir, true);
        }
    }

    [Fact]
    public async Task MissingSumsEntryIsRejected()
    {
        var (c, h, _, dir) = Setup();
        h.Responses[c.SumsUrl] = (HttpStatusCode.OK, Encoding.UTF8.GetBytes($"{new string('0', 64)}  другой-файл.exe\n"));
        using var client = new UpdateClient("t", h);
        var e = await Assert.ThrowsAsync<InvalidDataException>(() => client.DownloadAsync(c, dir, null, CancellationToken.None));
        Assert.Contains("нет vampn-setup-0.2.1.exe", e.Message);
    }

    [Fact]
    public async Task CheckUsesGitHubApi()
    {
        var h = new FakeHandler();
        h.Responses[UpdatePlatform.ReleasesUrl] = (HttpStatusCode.OK, Encoding.UTF8.GetBytes(Feed(Release("desktop-v0.2.1", assets: ["vampn-setup-0.2.1.exe", "SHA256SUMS"]))));
        using var client = new UpdateClient("t", h);
        var c = await client.CheckAsync(V020, "win-x64", CancellationToken.None);
        Assert.Equal(new AppVersion(0, 2, 1), c!.Version);
        Assert.Equal("https://api.github.com/repos/ahilespelid/vampn/releases?per_page=30", h.Requests.Single());

        h.Responses[UpdatePlatform.ReleasesUrl] = (HttpStatusCode.Forbidden, Encoding.UTF8.GetBytes("""{"message":"API rate limit exceeded"}"""));
        var e = await Assert.ThrowsAsync<HttpRequestException>(() => client.CheckAsync(V020, "win-x64", CancellationToken.None));
        Assert.Contains("403", e.Message);
    }

    private sealed class SyncProgress(List<int> into) : IProgress<int>
    {
        public void Report(int value) => into.Add(value);
    }

    // ---------- тексты установки ----------

    [Fact]
    public void WindowsCmdRestartsServiceAlways()
    {
        var cmd = InstallScripts.WindowsCmd(@"C:\ProgramData\vampn\update\vampn-setup-0.2.1.exe", @"C:\ProgramData\vampn\update\install.log",
            @"C:\ProgramData\vampn\update\install.result", "vampn");
        Assert.Equal("@echo off\r\n"
            + "\"C:\\ProgramData\\vampn\\update\\vampn-setup-0.2.1.exe\" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /FORCECLOSEAPPLICATIONS /LOG=\"C:\\ProgramData\\vampn\\update\\install.log\"\r\n"
            + ">\"C:\\ProgramData\\vampn\\update\\install.result\" echo %ERRORLEVEL%\r\n"
            + "sc start vampn >nul 2>&1\r\n", cmd);
        Assert.Throws<ArgumentException>(() => InstallScripts.WindowsCmd("C:\\a&b.exe", "l", "r", "vampn"));
        Assert.Throws<ArgumentException>(() => InstallScripts.WindowsCmd("C:\\a.exe", "l", "r", "vampn & calc"));
    }

    [Fact]
    public void MacScriptsQuotePathsWithSpaces()
    {
        const string dir = "/Library/Application Support/vampn/update";
        var sh = InstallScripts.MacSh($"{dir}/vampn-0.2.1-osx-arm64.pkg", $"{dir}/install.result", "com.vampn.service", "/Library/LaunchDaemons/com.vampn.service.plist");
        Assert.Contains("/usr/sbin/installer -pkg '/Library/Application Support/vampn/update/vampn-0.2.1-osx-arm64.pkg' -target /\n", sh);
        Assert.Contains("echo $? > '/Library/Application Support/vampn/update/install.result'\n", sh);
        Assert.Contains("/bin/launchctl print system/com.vampn.service >/dev/null 2>&1 || /bin/launchctl bootstrap system '/Library/LaunchDaemons/com.vampn.service.plist'", sh);
        Assert.Equal("'it'\\''s'", InstallScripts.Sh("it's"));
        var plist = InstallScripts.MacPlist($"{dir}/install.sh", $"{dir}/install.log");
        Assert.Contains("<string>com.vampn.update</string>", plist);
        Assert.Contains("<string>/Library/Application Support/vampn/update/install.sh</string>", plist);
        Assert.Contains("<key>KeepAlive</key><false/>", plist);
        Assert.Contains("<key>LaunchOnlyOnce</key><true/>", plist);
        Assert.Contains("&amp;", InstallScripts.MacPlist("/a&b/install.sh", "/l"));
    }

    [Fact]
    public void RelaunchHelpersWaitForNewVersion()
    {
        var ps = InstallScripts.WindowsRelaunch(@"C:\Program Files\vampn's\vampn.exe", new AppVersion(0, 2, 1));
        Assert.StartsWith("$exe = 'C:\\Program Files\\vampn''s\\vampn.exe'; $want = '0.2.1'\n", ps);
        Assert.Contains("Get-Process -Name 'vampn-setup*'", ps);
        Assert.Contains("Start-Process -FilePath $exe -ArgumentList '--tray'", ps);
        Assert.DoesNotContain("\"", ps); // в -EncodedCommand кавычки не мешают, но и не нужны
        var sh = InstallScripts.MacRelaunch("/Applications/vampn.app", new AppVersion(0, 2, 1));
        Assert.Contains("app='/Applications/vampn.app'; want='0.2.1'", sh);
        Assert.Contains("/usr/bin/pgrep -xq installer", sh);
        Assert.Contains("Print :CFBundleShortVersionString", sh);
        Assert.EndsWith("/usr/bin/open -a \"$app\" --args --tray\n", sh);
        // обновлял человек - vampn открывается окном
        Assert.EndsWith("Start-Process -FilePath $exe\n", InstallScripts.WindowsRelaunch(@"C:\vampn.exe", new AppVersion(0, 2, 1), window: true));
        Assert.EndsWith("/usr/bin/open -a \"$app\"\n", InstallScripts.MacRelaunch("/Applications/vampn.app", new AppVersion(0, 2, 1), window: true));
    }

    [Fact]
    public void MacRelaunchScriptIsValidShell()
    {
        if (OperatingSystem.IsWindows())
        {
            return;
        }
        foreach (var script in new[]
                 {
                     InstallScripts.MacRelaunch("/Applications/vampn.app", new AppVersion(0, 2, 1)),
                     InstallScripts.MacSh("/Library/Application Support/vampn/update/x.pkg", "/tmp/r", "com.vampn.service", "/Library/LaunchDaemons/com.vampn.service.plist"),
                 })
        {
            var psi = new System.Diagnostics.ProcessStartInfo("/bin/sh") { RedirectStandardError = true, UseShellExecute = false };
            psi.ArgumentList.Add("-n");
            psi.ArgumentList.Add("-c");
            psi.ArgumentList.Add(script);
            using var p = System.Diagnostics.Process.Start(psi)!;
            var err = p.StandardError.ReadToEnd();
            p.WaitForExit();
            Assert.True(p.ExitCode == 0, err);
        }
    }

    [Fact]
    public async Task VampnServerIsAskedFirstAndGithubIsSpare()
    {
        const string latest = "https://srv.test/v1/app/latest?platform=windows";
        var h = new FakeHandler();
        // GitHub открыт, но выпуски там старые: верим серверу
        h.Responses[UpdatePlatform.ReleasesUrl] = (HttpStatusCode.OK, Encoding.UTF8.GetBytes(Feed(Release("desktop-v0.2.0", assets: ["vampn-setup-0.2.0.exe", "SHA256SUMS"]))));
        h.Responses[latest] = (HttpStatusCode.OK, Encoding.UTF8.GetBytes(
            $$"""{"platform":"windows","version":"0.3.0","tag":"desktop-v0.3.0","file":"vampn-setup-0.3.0.exe","size":3,"sha256":"{{new string('a', 64)}}","url":"https://srv.test/f","notes":""}"""));
        using var client = new UpdateClient("t", h);
        Assert.Equal(new AppVersion(0, 3, 0), (await client.CheckAsync(V020, "win-x64", CancellationToken.None, "https://srv.test"))!.Version);
        Assert.Equal(latest, h.Requests.Single());
        // сервер молчит, а на GitHub нового нет: это «не получилось», а не «стоит последняя»
        h.Responses[latest] = (HttpStatusCode.BadGateway, "{}"u8.ToArray());
        var e = await Assert.ThrowsAsync<HttpRequestException>(() => client.CheckAsync(V020, "win-x64", CancellationToken.None, "https://srv.test"));
        Assert.Contains("502", e.Message);
        // сервер молчит, на GitHub есть новая - берём оттуда
        h.Responses[UpdatePlatform.ReleasesUrl] = (HttpStatusCode.OK, Encoding.UTF8.GetBytes(Feed(Release("desktop-v0.2.1", assets: ["vampn-setup-0.2.1.exe", "SHA256SUMS"]))));
        Assert.Equal(new AppVersion(0, 2, 1), (await client.CheckAsync(V020, "win-x64", CancellationToken.None, "https://srv.test"))!.Version);
    }

    [Fact]
    public async Task GithubClosedFallsBackToVampnServer()
    {
        var data = Encoding.UTF8.GetBytes(new string('y', 3000));
        var hash = Convert.ToHexStringLower(SHA256.HashData(data));
        var h = new FakeHandler();
        h.Responses[UpdatePlatform.ReleasesUrl] = (HttpStatusCode.ServiceUnavailable, "{}"u8.ToArray());
        h.Responses["https://srv.test/v1/app/latest?platform=windows"] = (HttpStatusCode.OK, Encoding.UTF8.GetBytes(
            $$"""{"platform":"windows","version":"0.3.0","tag":"desktop-v0.3.0","file":"vampn-setup-0.3.0.exe","size":{{data.Length}},"sha256":"{{hash}}","url":"https://srv.test/v1/app/download/desktop-v0.3.0/vampn-setup-0.3.0.exe","notes":"что нового"}"""));
        h.Responses["https://srv.test/v1/app/download/desktop-v0.3.0/vampn-setup-0.3.0.exe"] = (HttpStatusCode.OK, data);
        using var client = new UpdateClient("t", h);
        Assert.Null(await client.CheckAsync(new AppVersion(0, 3, 0), "win-x64", CancellationToken.None, "https://srv.test/"));
        var c = await client.CheckAsync(V020, "win-x64", CancellationToken.None, "https://srv.test/");
        Assert.NotNull(c);
        Assert.Equal(new AppVersion(0, 3, 0), c!.Version);
        Assert.Equal(hash, c.ServerSha256);
        var dir = Path.Combine(Path.GetTempPath(), "vampn-upd-" + Guid.NewGuid().ToString("N"));
        try
        {
            var file = await client.DownloadAsync(c, dir, null, CancellationToken.None);
            Assert.Equal(hash, file.Sha256);
            Assert.DoesNotContain(h.Requests, u => u.EndsWith("SHA256SUMS"));
        }
        finally
        {
            Directory.Delete(dir, true);
        }
        // без сервера - как раньше: ошибка GitHub
        await Assert.ThrowsAsync<HttpRequestException>(() => client.CheckAsync(V020, "win-x64", CancellationToken.None));
        // подменённый файл с сервера не ставится
        h.Responses["https://srv.test/v1/app/download/desktop-v0.3.0/vampn-setup-0.3.0.exe"] = (HttpStatusCode.OK, Encoding.UTF8.GetBytes(new string('z', 3000)));
        var dir2 = Path.Combine(Path.GetTempPath(), "vampn-upd-" + Guid.NewGuid().ToString("N"));
        await Assert.ThrowsAsync<InvalidDataException>(() => client.DownloadAsync(c, dir2, null, CancellationToken.None));
    }
}
