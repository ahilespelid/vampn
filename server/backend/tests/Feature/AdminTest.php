<?php

namespace Tests\Feature;

use App\Services\AdminOps;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class AdminTest extends TestCase
{
    private string $ha;
    private string $hu;

    protected function setUp(): void
    {
        parent::setUp();
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $this->user('ivan', 'ivan@example.com', ['cell' => 2]);
        $this->ha = $this->login('boss@example.com');
        $this->hu = $this->login('ivan@example.com');
    }

    public function test_ordinary_user_cannot_see_admin(): void
    {
        foreach (['/v1/admin/users', '/v1/admin/cells', '/v1/admin/jobs', '/v1/admin/votes', '/v1/admin/tests', '/v1/admin/mail-status'] as $u) {
            $this->as($this->hu)->getJson($u)->assertStatus(403)->assertJson(['error' => 'forbidden']);
        }
    }

    public function test_users_list_has_cell_and_subscription(): void
    {
        $u = collect($this->as($this->ha)->getJson('/v1/admin/users')->assertOk()->json('users'))->firstWhere('name', 'ivan');
        $this->assertSame(2, $u['cell']);
        $this->assertSame('unpaid', $u['subscription']['state']);
        $this->assertTrue($u['active']);
    }

    public function test_cells_accounts_spawn_users_parsed(): void
    {
        $cells = $this->as($this->ha)->getJson('/v1/admin/cells')->assertOk()->json('cells');
        $this->assertSame(['cell' => 1, 'name' => 'vampn', 'ip' => '82.97.246.204', 'users' => 18, 'limit' => 1000, 'handshake' => '89s',
            'state' => 'активна', 'bots' => true], $cells[0]);
        $acc = $this->as($this->ha)->getJson('/v1/admin/hosting/accounts')->assertOk()->json('accounts');
        $this->assertSame(['name' => 'spare', 'status' => 'denied', 'balance' => null, 'currency' => null, 'default' => false, 'message' => 'Unauthorized',
            'provider' => 'Timeweb'], $acc[1]);
        $this->assertSame(['name' => 'od', 'status' => 'ok', 'balance' => 500, 'currency' => 'RUB', 'default' => false, 'message' => null,
            'provider' => 'OneDash'], $acc[2]);
        $this->assertSame('running', $this->as($this->ha)->getJson('/v1/admin/spawn')->assertOk()->json('state'));
        $users = $this->as($this->ha)->getJson('/v1/admin/cells/users')->assertOk()->json('users');
        $this->assertSame(['name' => 'mio', 'cell' => 2, 'ip' => null, 'email' => 'mio@example.com', 'last' => 'ещё не создан на сервере'], $users[1]);
    }

    public function test_account_token_goes_only_to_stdin(): void
    {
        $tok = str_repeat('a', 40);
        $this->as($this->ha)->postJson('/v1/admin/hosting/accounts', ['name' => 'main', 'token' => $tok])->assertStatus(400);
        $this->as($this->ha)->postJson('/v1/admin/hosting/accounts', ['name' => 'third', 'token' => $tok])->assertOk();
        $this->assertContains(['account-add', 'third'], $this->vampn->calls);
        $this->assertSame([['account-add', $tok."\n"]], $this->vampn->stdins);
    }

    public function test_emergency_add_secret_and_rate_limit(): void
    {
        $this->as($this->ha)->postJson('/v1/admin/emergency', ['host' => '10.0.0.1', 'secret' => 'pw'])->assertStatus(400);
        $this->as($this->ha)->postJson('/v1/admin/emergency', ['host' => '198.51.100.7', 'secret' => ''])->assertStatus(400);
        for ($i = 0; $i < 5; $i++) {
            $this->as($this->ha)->postJson('/v1/admin/emergency', ['host' => '8.8.8.8', 'port' => 2222, 'secret' => 'pw'])->assertOk();
        }
        $this->assertContains(['emergency-add', '8.8.8.8 2222'], $this->vampn->calls);
        $this->assertSame(['emergency-add', "pw\n"], $this->vampn->stdins[0]);
        $this->as($this->ha)->postJson('/v1/admin/emergency', ['host' => '8.8.8.8', 'secret' => 'pw'])->assertStatus(429);
        $st = $this->as($this->ha)->getJson('/v1/admin/emergency')->assertOk()->json();
        $this->assertTrue($st['connected']);
        $this->assertSame('198.51.100.7', $st['host']);
    }

    public function test_cell_actions_and_validation(): void
    {
        $this->as($this->ha)->postJson('/v1/admin/cells/2/rotate', ['force' => true])->assertOk();
        $this->assertContains(['rotate', '--force', 2], $this->vampn->cellCalls);
        $this->as($this->ha)->postJson('/v1/admin/cells/0/users')->assertOk();
        $this->assertContains(['users', ''], $this->vampn->calls);
        $this->as($this->ha)->postJson('/v1/admin/cells/31/sync')->assertStatus(400);
        $this->as($this->ha)->postJson('/v1/admin/cells/1/mailkey')->assertStatus(400);
        $this->as($this->ha)->postJson('/v1/admin/cells/3/delete', [])->assertStatus(400);
        $this->as($this->ha)->postJson('/v1/admin/cells/3/delete', ['confirm' => true])->assertOk();
        $this->as($this->ha)->postJson('/v1/admin/cells/move', ['names' => ['a b'], 'cell' => 2, 'confirm' => true])->assertStatus(400);
        $this->as($this->ha)->postJson('/v1/admin/cells/move', ['names' => ['ivan', 'mio'], 'cell' => 2, 'confirm' => true])->assertOk();
        $this->assertContains(['move', 'ivan mio 2'], $this->vampn->calls);
        $this->as($this->ha)->postJson('/v1/admin/cells/rescue', ['cell' => 2])->assertOk()->assertJson(['dry' => true]);
        $this->assertContains(['rescue', '2 --dry'], $this->vampn->calls);
        $this->as($this->ha)->postJson('/v1/admin/cells/adopt', ['ip' => '8.8.4.4', 'rescue' => false, 'confirm' => true])->assertOk();
        $this->assertContains(['adopt', '8.8.4.4 --no-rescue'], $this->vampn->calls);
    }

    public function test_cell_rename_and_test(): void
    {
        $this->as($this->ha)->postJson('/v1/admin/cells/2/name', ['name' => 'ams-main'])->assertOk()->assertJson(['ok' => true, 'name' => 'ams-main']);
        $this->assertContains(['cellname', '2 ams-main'], $this->vampn->calls);
        foreach (['-x', 'a b', 'Амстердам', 'a/b'] as $bad) {
            $this->as($this->ha)->postJson('/v1/admin/cells/2/name', ['name' => $bad])->assertStatus(400);
        }
        $this->as($this->ha)->postJson('/v1/admin/cells/2/name', ['name' => ''])->assertStatus(422);
        $this->as($this->ha)->postJson('/v1/admin/cells/1/name', ['name' => 'home'])->assertOk();   // у ячейки 1 имя меняется так же
        $this->assertContains(['cellname', '1 home'], $this->vampn->calls);
        $this->as($this->ha)->postJson('/v1/admin/cells/0/name', ['name' => 'home'])->assertStatus(400);
        $this->as($this->ha)->postJson('/v1/admin/cells/31/name', ['name' => 'x'])->assertStatus(400);
        $this->as($this->hu)->postJson('/v1/admin/cells/2/name', ['name' => 'x'])->assertStatus(403);
        $t = $this->as($this->ha)->postJson('/v1/admin/cells/2/test')->assertOk()->json();
        $this->assertContains(['celltest', '2'], $this->vampn->calls);
        $this->assertTrue($t['ok']);
        $this->assertSame(['address', 'tunnel', 'vpn', 'users', 'script'], array_column($t['checks'], 'id'));
        $this->assertSame('VPN', $t['checks'][2]['label']);
        $this->assertNull($t['checks'][3]['ok']);
        $this->assertSame(['total' => 3, 'online' => 1, 'day' => 2], $t['users']);
        $this->assertSame('203.0.113.9', $t['exit_ip']);
        $this->assertArrayNotHasKey('job', $t);
        $this->as($this->ha)->postJson('/v1/admin/cells/1/test')->assertOk();   // проверить можно и ячейку 1
        $this->as($this->ha)->postJson('/v1/admin/cells/0/test')->assertStatus(400);
        $this->as($this->hu)->postJson('/v1/admin/cells/2/test')->assertStatus(403);
        $this->vampn->outputs['celltest'] = 'ячейка 2: что-то не то';
        $this->as($this->ha)->postJson('/v1/admin/cells/2/test')->assertStatus(502);
    }

    public function test_mail_checks_once_a_minute_and_only_to_admin(): void
    {
        $this->as($this->ha)->postJson('/v1/admin/mail/test')->assertOk()->assertJson(['to' => 'boss@example.com']);
        $this->as($this->ha)->postJson('/v1/admin/mail/test')->assertStatus(429);
        $this->as($this->ha)->postJson('/v1/admin/mail/alert')->assertOk();
        $this->assertSame('alert', $this->vampn->stdins[0][0]);
    }

    public function test_keys_are_not_mailed(): void
    {
        $this->as($this->ha)->postJson('/v1/admin/keys/resendall')->assertOk()->assertExactJson(['ok' => false, 'summary' => AdminOps::NO_KEY_MAIL]);
        $this->as($this->ha)->postJson('/v1/admin/cells/1/resendall')->assertStatus(409);
        $this->assertNotContains('resendall', array_column($this->vampn->calls, 0));
    }

    public function test_create_user_in_cell_and_revoke_rules(): void
    {
        $this->as($this->ha)->postJson('/v1/admin/users', ['name' => 'a b', 'email' => 'x@example.com'])->assertStatus(400);
        $this->as($this->ha)->postJson('/v1/admin/users', ['name' => 'ivan', 'email' => 'x@example.com'])->assertStatus(409);
        $r = $this->as($this->ha)->postJson('/v1/admin/users', ['name' => 'newbie', 'email' => 'New@Example.com', 'cell' => 2])->assertOk()->json();
        $this->assertTrue($r['placed']);
        $this->assertContains(['add', 'newbie new@example.com 2'], $this->vampn->calls);
        $this->as($this->ha)->postJson('/v1/admin/users', ['name' => 'quiet', 'email' => 'q@example.com'])->assertOk()->assertJson(['placed' => false]);
        $this->as($this->ha)->patchJson('/v1/admin/users/boss', ['active' => false])->assertStatus(409);
        $this->as($this->ha)->patchJson('/v1/admin/users/boss', ['role' => 'user'])->assertStatus(409);
        $this->as($this->ha)->patchJson('/v1/admin/users/ivan', ['active' => false])->assertOk();
        $this->as($this->hu)->getJson('/v1/me')->assertStatus(401);
        $ev = $this->as($this->ha)->getJson('/v1/admin/events?name=ivan')->assertOk()->json('events.0');
        $this->assertSame(['revoked', 'ivan'], [$ev['event'], $ev['name']]);
    }

    public function test_status_server_and_emergency_status_for_user(): void
    {
        $this->vampn->outputs['emergency'] = "аварийный: выключен\nадрес 198.51.100.7\n";
        $this->as($this->hu)->getJson('/v1/status')->assertOk()->assertJson(['text' => 'ok status']);
        $this->as($this->hu)->postJson('/v1/control/emergency', ['mode' => 'status'])->assertOk()->assertExactJson(['text' => "аварийный: выключен\n"]);
        $this->as($this->hu)->postJson('/v1/control/use', ['server' => 1])->assertStatus(403);
    }
}
