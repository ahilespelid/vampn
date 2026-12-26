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
}
