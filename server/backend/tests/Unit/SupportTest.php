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
            ['account-add', 'third', ['account', 'add', 'third']], ['celldel', '5', ['celldel', '5', '--yes']], ['celldel', '1', ['celldel', '1', '--yes']], ['cellswap', '1', ['cellswap', '1', '--yes']],
            ['bots', '', ['bots']], ['move', 'a b 3', ['move', 'a', 'b', '3']], ['add', 'ivan i@example.com 2', ['add', 'ivan', 'i@example.com', '2']],
            ['rescue', '2 --hours 48 --dry', ['rescue', '2', '--hours', '48', '--dry']], ['adopt', '8.8.4.4 --no-rescue', ['adopt', '8.8.4.4', '--no-rescue']],
            ['alert', 'test', ['alert', 'test']], ['spawnstatus', '', ['spawnstatus', '40']],
            ['pool', '', ['pool']], ['pool', '12', ['pool', '12']],
            ['owncell-add', '8.8.8.8 o@example.com', ['owncell', 'add', '8.8.8.8', '--owner', 'o@example.com']],
            ['owncell-add', '8.8.8.8 o@example.com 2222 deploy', ['owncell', 'add', '8.8.8.8', '--owner', 'o@example.com', '--port', '2222', '--login', 'deploy']],
            ['owncell-list', '', ['owncell', 'list', '--json']], ['owncell-status', '8.8.8.8', ['owncell', 'status', '8.8.8.8', '--json']],
            ['owncell-key', '5 k1 o@example.com', ['owncell', 'key', '5', 'k1', 'o@example.com']], ['owncell-del', '5', ['owncell', 'del', '5', '--yes']],
            ['pin', 'ivan 5', ['pin', 'ivan', '5']], ['pin', 'ivan 1', ['pin', 'ivan', '1']], ['unpin', 'ivan', ['unpin', 'ivan']], ['pins', '', ['pins', '--json']],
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
            ['celldel', '0'], ['celldel', '31'], ['celldel', '1 2'], ['celldel', '07'], ['cellswap', '31'], ['bots', '0'], ['move', 'a a 2'], ['move', '-x 2'], ['add', 'ivan bad 2'],
            ['add', '-ivan i@example.com'], ['adopt', '10.0.0.1'], ['adopt', '192.168.1.1'], ['emergency-add', '127.0.0.1'],
            ['emergency-add', '8.8.8.8 70000'], ['rescue', '2 --hours 9999'], ['spawn', 'Bad'], ['account-add', ''], ['emergency-add', '01.2.3.4'],
            ['adopt', '100.64.0.1'], ['adopt', '224.0.0.1'],
            ['owncell-add', '10.0.0.1 o@example.com'], ['owncell-add', '8.8.8.8'], ['owncell-add', '8.8.8.8 bad'], ['owncell-add', '8.8.8.8 o@example.com 0'],
            ['owncell-add', '8.8.8.8 o@example.com 22 Root'], ['owncell-add', '8.8.8.8 o@example.com 22 a b'], ['owncell-key', '1 k o@example.com'],
            ['owncell-key', '5 -k o@example.com'], ['owncell-key', '5 k'], ['owncell-del', '5 --force'], ['owncell-list', 'x'], ['owncell-status', 'x'],
            ['pool', '0'], ['pool', '51'], ['pool', '07'], ['pool', 'delete on'], ['pin', 'ivan'], ['pin', '$(id) 5'], ['pin', 'ivan 31'], ['unpin', '-x'], ['pins', 'x'],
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
            ['cell' => 3, 'ip' => '203.0.113.3', 'primary' => true, 'name' => null, 'conf' => "[Interface]\nPrivateKey = A"],
            ['cell' => 4, 'ip' => null, 'primary' => false, 'name' => null, 'conf' => "[Interface]\nPrivateKey = B"],
        ], \App\Support\KeyConfs::parse($out));
        $this->assertSame([], \App\Support\KeyConfs::parse(''));
        $this->assertSame([], \App\Support\KeyConfs::parse("[Interface]\nPrivateKey = A\n"));
        // vampn с vampn cellname: последним - имя ячейки; кривая отметка - её .conf пропускается и к соседнему не прилипает
        $named = "# vampn-cell 2 203.0.113.2 primary ams-main\n[Interface]\nPrivateKey = A\n# vampn-cell 3 - backup vampn_3\n[Interface]\nPrivateKey = B\n";
        $this->assertSame([
            ['cell' => 2, 'ip' => '203.0.113.2', 'primary' => true, 'name' => 'ams-main', 'conf' => "[Interface]\nPrivateKey = A"],
            ['cell' => 3, 'ip' => null, 'primary' => false, 'name' => 'vampn_3', 'conf' => "[Interface]\nPrivateKey = B"],
        ], \App\Support\KeyConfs::parse($named));
        $this->assertSame([['cell' => 2, 'ip' => '203.0.113.2', 'primary' => true, 'name' => null, 'conf' => "[Interface]\nPrivateKey = A"]],
            \App\Support\KeyConfs::parse("# vampn-cell 2 203.0.113.2 primary\n[Interface]\nPrivateKey = A\n# vampn-cell 3 - backup имя с пробелом\n[Interface]\nPrivateKey = B\n"));
    }

    public function test_cell_test_parse(): void
    {
        $json = '{"cell":2,"name":"ams-main","ip":"203.0.113.9","ok":false,"ts":1700000000,"checks":[{"id":"address","ok":true,"text":"сервер отвечает"},'
            .'{"id":"vpn","ok":false,"text":"рукопожатия нет"},{"id":"users","ok":null,"text":"ключей 3"},{"id":"evil","ok":true,"text":"x"}],'
            .'"exit_ip":null,"handshake_s":null,"page_ms":null,"users":{"total":3,"online":1,"day":2}}';
        $t = \App\Support\Cells::parseTest($json);
        $this->assertSame(2, $t['cell']);
        $this->assertFalse($t['ok']);
        $this->assertSame(['address', 'vpn', 'users'], array_column($t['checks'], 'id'));
        $this->assertSame(['адрес', 'VPN', 'люди'], array_column($t['checks'], 'label'));
        $this->assertNull($t['checks'][2]['ok']);
        $this->assertSame(['total' => 3, 'online' => 1, 'day' => 2], $t['users']);
        $this->assertStringContainsString("ячейка 2 (ams-main): беда\nадрес: ок - сервер отвечает\nVPN: НЕТ - рукопожатия нет\nлюди: ключей 3", \App\Support\Cells::testSummary($t));
        try {
            \App\Support\Cells::parseTest('ячейка 2: не json');
            $this->fail('не JSON принят');
        } catch (\App\Support\ApiError $e) {
            $this->assertStringContainsString('celltest', $e->getMessage());
        }
        $this->assertTrue(\App\Support\Cells::validCellName('vampn-ams.2_x'));
        foreach (['', '-x', 'a b', 'Амстердам', str_repeat('a', 33), 'a/b'] as $bad) {
            $this->assertFalse(\App\Support\Cells::validCellName($bad), $bad);
        }
    }
}
