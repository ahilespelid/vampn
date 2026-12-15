<?php

namespace Tests\Unit;

use App\Support\ApiError;
use App\Support\EmergencyParse;
use App\Support\KeyPool;
use App\Support\Subs;
use App\Support\VampnArgs;
use Carbon\CarbonImmutable;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

class SupportTest extends TestCase
{
    public static function allowed(): array
    {
        return [
            ['status', '', ['status']], ['link', 'ivan', ['link', 'ivan']], ['reissue', 'a.b-c_1', ['reissue', 'a.b-c_1']],
            ['rotate', '', ['rotate']], ['rotate', '--force 1', ['rotate', '--force', '1']], ['use', '2', ['use', '2']],
            ['reboot', 'hard', ['reboot', 'hard']], ['emergency', 'on', ['emergency', 'on']], ['emergency-status', '', ['emergency', 'status', '--json']],
            ['emergency-add', '8.8.8.8 2222', ['emergency', 'add', '8.8.8.8', '--port', '2222']], ['account-list', '', ['account', 'list', '--tsv']],
            ['account-add', 'third', ['account', 'add', 'third']], ['celldel', '5', ['celldel', '5', '--yes']], ['cellswap', '1', ['cellswap', '1', '--yes']],
            ['bots', '', ['bots']], ['move', 'a b 3', ['move', 'a', 'b', '3']], ['add', 'ivan i@example.com 2', ['add', 'ivan', 'i@example.com', '2']],
            ['rescue', '2 --hours 48 --dry', ['rescue', '2', '--hours', '48', '--dry']], ['adopt', '8.8.4.4 --no-rescue', ['adopt', '8.8.4.4', '--no-rescue']],
            ['alert', 'test', ['alert', 'test']], ['spawnstatus', '', ['spawnstatus', '40']],
        ];
    }

    #[DataProvider('allowed')]
    public function test_allowed(string $sub, string $arg, array $argv): void
    {
        $this->assertSame($argv, VampnArgs::build($sub, $arg));
    }

    public static function forbidden(): array
    {
        return array_map(fn ($x) => $x, [
            ['status', 'x'], ['link', ''], ['link', 'a b'], ['link', 'a;rm'], ['link', '../x'], ['link', '$(id)'],
            ['rotate', '--evil'], ['rotate', '3'], ['rotate', '1 2'], ['rotate', '2 --force'], ['use', ''], ['use', '3'],
            ['reboot', 'soft'], ['emergency', 'maybe'], ['mirror', 'x'], ['bash', ''], ['', ''], ['mailtest', 'a b'], ['alert', 'что-то'],
            ['celldel', '1'], ['celldel', '07'], ['cellswap', '31'], ['bots', '0'], ['move', 'a a 2'], ['move', '-x 2'], ['add', 'ivan bad 2'],
            ['add', '-ivan i@example.com'], ['adopt', '10.0.0.1'], ['adopt', '192.168.1.1'], ['emergency-add', '127.0.0.1'],
            ['emergency-add', '8.8.8.8 70000'], ['rescue', '2 --hours 9999'], ['spawn', 'Bad'], ['account-add', ''], ['emergency-add', '01.2.3.4'],
            ['adopt', '100.64.0.1'], ['adopt', '224.0.0.1'],
        ]);
    }

    #[DataProvider('forbidden')]
    public function test_forbidden(string $sub, string $arg): void
    {
        $this->expectException(ApiError::class);
        VampnArgs::build($sub, $arg);
    }

    public function test_extract_link(): void
    {
        $this->assertSame('vpn://abc', VampnArgs::extractLink("текст\n  vpn://abc \nещё"));
        $this->expectException(ApiError::class);
        VampnArgs::extractLink('нет ссылки');
    }

    public function test_qr_token_parsing(): void
    {
        $this->assertSame('abcdefghijklmnopqrstuvwx', KeyPool::tokenFromText(' vampn://share/abcdefghijklmnopqrstuvwx/ '));
        $this->assertNull(KeyPool::tokenFromText('vampn://share/short'));
        $this->assertNull(KeyPool::tokenFromText('https://x/abcdefghijklmnopqrstuvwx'));
        [$t, $h] = KeyPool::newToken();
        $this->assertSame(24, strlen($t));
        $this->assertSame(hash('sha256', $t), $h);
    }

    public function test_add_months_keeps_calendar_edges(): void
    {
        $this->assertSame('2027-02-28', Subs::addMonths(CarbonImmutable::parse('2027-01-31'), 1)->toDateString());
        $this->assertSame('2028-02-29', Subs::addMonths(CarbonImmutable::parse('2027-02-28'), 12)->addDay()->toDateString());
    }

    public function test_receipt_types_checked_by_content(): void
    {
        [$data, $mime, $ext] = Subs::decodeReceipt('data:image/jpeg;base64,'.base64_encode("\xff\xd8\xff123"), 'image/jpg', 1000);
        $this->assertSame(['image/jpeg', 'jpg'], [$mime, $ext]);
        $this->expectException(ApiError::class);
        Subs::decodeReceipt(base64_encode('GIF89a'), 'image/png', 1000);
    }

    public function test_pretty_names(): void
    {
        $seen = [];
        for ($i = 0; $i < 50; $i++) {
            $n = Subs::prettyName(fn ($x) => isset($seen[$x]));
            $this->assertMatchesRegularExpression('/^[a-z]+-[a-z]+$/', $n);
            $this->assertLessThanOrEqual(15, strlen($n));
            $seen[$n] = true;
        }
    }

    public function test_emergency_secret_and_status(): void
    {
        $this->assertSame(["pw\n", 'password'], EmergencyParse::prepareSecret("pw\r\n"));
        $key = "-----BEGIN OPENSSH PRIVATE KEY-----\n".base64_encode("openssh-key-v1\x00\x00\x00\x00\x04none")."\n-----END OPENSSH PRIVATE KEY-----";
        $this->assertSame('key', EmergencyParse::prepareSecret($key)[1]);
        $enc = "-----BEGIN OPENSSH PRIVATE KEY-----\n".base64_encode("openssh-key-v1\x00\x00\x00\x00\x0aaes256-ctr")."\n-----END OPENSSH PRIVATE KEY-----";
        try {
            EmergencyParse::prepareSecret($enc);
            $this->fail('ключ с фразой принят');
        } catch (ApiError $e) {
            $this->assertStringContainsString('парольной фразой', $e->getMessage());
        }
        $s = EmergencyParse::parseStatus("лог\n{\"connected\":false,\"host\":\"1.2.3.4\",\"job\":{\"state\":\"weird\"}}");
        $this->assertNull($s['host']);
        $this->assertSame('idle', $s['job']['state']);
    }

    public function test_key_confs_parse(): void
    {
        $out = "# vampn-cell 3 203.0.113.3 primary\n[Interface]\nPrivateKey = A\n\n# vampn-cell 4 - backup\n[Interface]\nPrivateKey = B\n"
            ."# vampn-cell 5 1.2.3.4 backup\nмусор без интерфейса\n";
        $this->assertSame([
            ['cell' => 3, 'ip' => '203.0.113.3', 'primary' => true, 'conf' => "[Interface]\nPrivateKey = A"],
            ['cell' => 4, 'ip' => null, 'primary' => false, 'conf' => "[Interface]\nPrivateKey = B"],
        ], \App\Support\KeyConfs::parse($out));
        $this->assertSame([], \App\Support\KeyConfs::parse(''));
        $this->assertSame([], \App\Support\KeyConfs::parse("[Interface]\nPrivateKey = A\n"));
    }
}
