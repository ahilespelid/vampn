using System.Text.RegularExpressions;
using Vampn.Core.Routing;

namespace Vampn.Core.Tests;

/// <summary>Запись «программа» на Windows: какие процессы она берёт.</summary>
public class AppRuleTests
{
    private const string Claude = @"C:\Program Files\WindowsApps\Claude_20.3155.1.0_x64__pzs8sxrjxfjjc\app\claude.exe";
    private const string Codex = @"C:\Program Files\WindowsApps\OpenAI.Codex_26.1218.6710.0_x64__2p2nqsd0c76g0\app\ChatGPT.exe";

    private static bool Takes(string rule, string process) => Regex.IsMatch(process, RuleValues.AppRegex(rule, windows: true));

    [Theory]
    [InlineData(Claude, @"C:\Program Files\WindowsApps\Claude_20.3155.1.0_x64__pzs8sxrjxfjjc\app\Claude.exe")]
    [InlineData(Claude, @"C:\Program Files\WindowsApps\Claude_21.7.0.0_x64__pzs8sxrjxfjjc\app\resources\cowork-svc.exe")]
    [InlineData(Claude, @"C:\Users\Me\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\claude-code\2.1.358\30b9c0b19dc4\claude.exe")]
    [InlineData(Codex, @"C:\Program Files\WindowsApps\OpenAI.Codex_26.1218.6710.0_x64__2p2nqsd0c76g0\app\resources\codex.exe")]
    [InlineData(Codex, @"C:\Program Files\WindowsApps\OpenAI.Codex_27.1.0.0_x64__2p2nqsd0c76g0\app\ChatGPT.exe")]
    [InlineData(Codex, @"C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt\dependencies\node\bin\node.exe")]
    public void Store_program_is_taken_whole_and_after_updates(string rule, string process) => Assert.True(Takes(rule, process));

    [Theory]
    [InlineData(Claude, @"C:\Program Files\Google\Chrome\Application\chrome.exe")]
    [InlineData(Claude, Codex)]
    [InlineData(Codex, Claude)]
    [InlineData(Claude, @"C:\Program Files\WindowsApps\ClaudeHelper_1.0.0.0_x64__aaaaaaaaaaaaa\claude.exe")]
    [InlineData(Codex, @"C:\Program Files\WindowsApps\OpenAIxCodex_1.0.0.0_x64__2p2nqsd0c76g0\app\ChatGPT.exe")]
    public void Store_program_does_not_take_others(string rule, string process) => Assert.False(Takes(rule, process));

    [Fact]
    public void Version_in_folder_name_does_not_matter()
    {
        const string discord = @"C:\Users\Me\AppData\Local\Discord\app-1.0.9100\Discord.exe";
        Assert.True(Takes(discord, @"C:\Users\Me\AppData\Local\Discord\app-1.0.9200\Discord.exe"));
        Assert.False(Takes(discord, @"C:\Users\Me\AppData\Local\Discord\app-1.0.9100\other\Discord.exe"));
        Assert.False(Takes(discord, @"C:\Users\Me\AppData\Local\Discord\Update.exe"));
    }

    [Fact]
    public void Ordinary_program_is_only_itself()
    {
        const string steam = @"C:\Program Files (x86)\Steam\steam.exe";
        Assert.True(Takes(steam, @"c:\program files (x86)\steam\Steam.exe"));
        Assert.False(Takes(steam, @"C:\Program Files (x86)\Steam\steamapps\common\Game\game.exe"));
    }

    /// <summary>Ярлык сайта-приложения ведёт на «*_proxy.exe», а в сеть ходит сам браузер из той же папки.</summary>
    [Theory]
    [InlineData(@"C:\Program Files\Yandex\YandexBrowser\Application\browser_proxy.exe", @"C:\Program Files\Yandex\YandexBrowser\Application\browser.exe")]
    [InlineData(@"C:\Program Files\Google\Chrome\Application\chrome_proxy.exe", @"C:\Program Files\Google\Chrome\Application\chrome.exe")]
    [InlineData(@"C:\Program Files (x86)\Microsoft\Edge\Application\msedge_proxy.exe", @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")]
    [InlineData(@"C:\Program Files\BraveSoftware\Brave-Browser\Application\chrome_proxy.exe", @"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe")]
    public void Web_app_shortcut_takes_its_browser(string rule, string browser)
    {
        Assert.True(Takes(rule, browser));
        Assert.True(Takes(rule, rule));
        Assert.False(Takes(rule, @"C:\Other\Application\" + browser[(browser.LastIndexOf('\\') + 1)..]));
    }

    [Fact]
    public void Other_proxy_programs_are_only_themselves()
    {
        const string proxy = @"C:\Tools\my_proxy.exe";
        Assert.True(Takes(proxy, proxy));
        Assert.False(Takes(proxy, @"C:\Tools\my.exe"));
    }

    private const string WebKit = "/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking";

    private static bool MacTakes(string rule, string process) => Regex.IsMatch(process, RuleValues.AppRegex(rule, windows: false));

    /// <summary>В сеть за Safari ходит системный процесс WebKit, он лежит вне Safari.app.</summary>
    [Theory]
    [InlineData("/Applications/Safari.app")]
    [InlineData("/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app")]
    public void Mac_safari_takes_its_network_process(string rule)
    {
        Assert.True(MacTakes(rule, "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices" + WebKit));
        Assert.True(MacTakes(rule, "/System/Volumes/Preboot/Cryptexes/OS/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices" + WebKit));
        Assert.True(MacTakes(rule, "/System/Volumes/Preboot/Cryptexes/App/System/Library/StagedFrameworks/Safari/WebKit.framework/Versions/A/XPCServices" + WebKit));
        Assert.True(MacTakes(rule, "/Applications/Safari.app/Contents/MacOS/Safari"));
        Assert.True(MacTakes(rule, "/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari"));
        Assert.False(MacTakes(rule, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"));
        Assert.False(MacTakes(rule, "/Users/me/Downloads" + WebKit));
    }

    /// <summary>Сайт-приложение браузера на Mac лежит в «Chrome Apps.localized», а в сеть ходит сам браузер.</summary>
    [Theory]
    [InlineData("/Users/me/Applications/Chrome Apps.localized/Telegram.app", "/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Versions/159.0/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper")]
    [InlineData("/Users/me/Applications/Edge Apps.localized/Telegram.app", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge")]
    [InlineData("/Users/me/Applications/Brave Browser Apps.localized/Telegram.app", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser")]
    public void Mac_web_app_takes_its_browser(string rule, string process)
    {
        Assert.True(MacTakes(rule, process));
        Assert.True(MacTakes(rule, rule + "/Contents/MacOS/app_mode_loader"));
        Assert.False(MacTakes(rule, "/Applications/Firefox.app/Contents/MacOS/firefox"));
    }

    [Fact]
    public void Mac_ordinary_program_is_only_itself()
    {
        const string telegram = "/Applications/Telegram.app";
        Assert.True(MacTakes(telegram, "/Applications/Telegram.app/Contents/MacOS/Telegram"));
        Assert.False(MacTakes(telegram, "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices" + WebKit));
    }
}
