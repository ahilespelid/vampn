<?php

namespace Tests\Feature;

use App\Services\OwnCells;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Свои ячейки людей: заявка с условием, ход разбора, свои ключи до 30 вне счёта трёх, суперадмин: все ячейки и закрепление ключей. */
class OwnCellTest extends TestCase
{
    private string $ha;
    private string $hu;
    private string $ho;

    protected function setUp(): void
    {
        parent::setUp();
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $this->user('ivan', 'ivan@example.com', ['cell' => 2, 'subscription_exempt' => 1]);
        $this->user('olga', 'olga@example.com', ['cell' => 2]);
        $this->ha = $this->login('boss@example.com');
        $this->hu = $this->login('ivan@example.com');
        $this->ho = $this->login('olga@example.com');
        $this->vampn->outputs['owncell-list'] = json_encode(['cells' => [
            ['cell' => 7, 'name' => 'vampn_7', 'ip' => '203.0.113.7', 'owner' => 'Ivan@Example.com', 'pool' => false, 'nopool' => '', 'state' => 'активна',
                'fails_min' => 0, 'pool_at' => 1765086400, 'disqualify_at' => null, 'keys' => 2, 'keys_max' => 30],
            ['cell' => 8, 'name' => 'vampn_8', 'ip' => '203.0.113.8', 'owner' => 'olga@example.com', 'pool' => true, 'nopool' => '', 'state' => 'активна',
                'fails_min' => 0, 'pool_at' => null, 'disqualify_at' => null, 'keys' => 30, 'keys_max' => 30],
        ], 'keys_max' => 30]);
        $this->vampn->outputs['owncell-status'] = json_encode(['ip' => '93.184.216.5', 'at' => 1765000000, 'state' => 'inventory',
            'text' => 'разбираю сервер', 'log' => 'внутренние строки']);
        $this->vampn->outputs['pins'] = json_encode([['name' => 'boss', 'pinned' => 4, 'current' => 4]]);
    }

    private function terms(): array
    {
        return ['terms' => true, 'terms_version' => OwnCells::TERMS_VERSION];
    }

    public function test_request_needs_accepted_terms(): void
    {
        $this->as($this->hu)->postJson('/v1/owncells', ['ip' => '93.184.216.5', 'password' => 'secret-pass'])->assertStatus(422);
        $this->as($this->hu)->postJson('/v1/owncells', ['ip' => '93.184.216.5', 'password' => 'secret-pass', 'terms' => false,
            'terms_version' => OwnCells::TERMS_VERSION])->assertStatus(422);
        $this->as($this->hu)->postJson('/v1/owncells', ['ip' => '93.184.216.5', 'password' => 'secret-pass', 'terms' => true, 'terms_version' => '0'])
            ->assertStatus(409)->assertJsonPath('terms.version', OwnCells::TERMS_VERSION);
        $this->assertSame([], $this->vampn->enqueued);
        $this->assertSame(0, DB::table('own_cell_requests')->count());
    }

    public function test_request_sends_secret_only_to_stdin_and_records_terms(): void
    {
        $r = $this->as($this->hu)->postJson('/v1/owncells', ['ip' => '93.184.216.5', 'port' => 2222, 'login' => 'debian', 'password' => 'secret-pass'] + $this->terms())
            ->assertOk()->json();
        $this->assertTrue($r['ok']);
        $this->assertSame([['owncell-add', '93.184.216.5 ivan@example.com 2222 debian']], array_map(fn ($e) => [$e[0], $e[1]], $this->vampn->enqueued));
        $row = DB::table('own_cell_requests')->first();
        $this->assertSame('ivan@example.com', $row->email);
        $this->assertSame(OwnCells::TERMS_VERSION, $row->terms_version);
        $this->assertNotNull($row->terms_accepted_at);
        $this->assertStringNotContainsString('secret-pass', json_encode(DB::table('jobs')->get()));
        $this->assertStringNotContainsString('secret-pass', json_encode(DB::table('own_cell_requests')->get()));
    }

    public function test_request_rejects_bad_address_and_empty_secret(): void
    {
        $this->as($this->hu)->postJson('/v1/owncells', ['ip' => '10.0.0.5; rm', 'password' => 'x'] + $this->terms())->assertStatus(400);
        $this->as($this->hu)->postJson('/v1/owncells', ['ip' => '93.184.216.5', 'login' => 'root;id', 'password' => 'x'] + $this->terms())->assertStatus(400);
        $this->as($this->hu)->postJson('/v1/owncells', ['ip' => '93.184.216.5'] + $this->terms())->assertStatus(400);
        $this->assertSame([], $this->vampn->enqueued);
    }

    public function test_requests_per_day_limited(): void
    {
        for ($i = 1; $i <= OwnCells::REQUESTS_PER_DAY; $i++) {
            $this->as($this->hu)->postJson('/v1/owncells', ['ip' => "93.184.216.{$i}", 'password' => 'p'] + $this->terms())->assertOk();
        }
        $this->as($this->hu)->postJson('/v1/owncells', ['ip' => '93.184.216.99', 'password' => 'p'] + $this->terms())->assertStatus(429);
    }

    public function test_owner_sees_only_own_cells_and_request_progress_without_log(): void
    {
        $this->as($this->hu)->postJson('/v1/owncells', ['ip' => '93.184.216.5', 'password' => 'p'] + $this->terms())->assertOk();
        $j = $this->as($this->hu)->getJson('/v1/owncells')->assertOk()->json();
        $this->assertSame([7], array_column($j['cells'], 'cell'));   // почта владельца без учёта регистра
        $this->assertSame(30, $j['keys_max']);
        $this->assertSame(OwnCells::TERMS_VERSION, $j['terms']['version']);
        $this->assertSame('inventory', $j['requests'][0]['state']);
        $this->assertArrayNotHasKey('log', $j['requests'][0]);
        $this->assertSame([8], array_column($this->as($this->ho)->getJson('/v1/owncells')->assertOk()->json('cells'), 'cell'));
    }

    public function test_own_key_goes_to_own_cell_and_not_into_three(): void
    {
        \App\Support\Settings::set('open_key_limit', '3');   // тут проверяем сам предел, а не сколько ключей у «навсегда»
        $this->user('ivan2', 'ivan@example.com', ['cell' => 2, 'subscription_exempt' => 1]);
        $this->user('ivan3', 'ivan@example.com', ['cell' => 2, 'subscription_exempt' => 1]);
        $this->as($this->hu)->postJson('/v1/keys/new')->assertStatus(409);   // три обычных уже есть
        $r = $this->as($this->hu)->postJson('/v1/owncells/7/keys')->assertOk()->json();
        $this->assertSame('ivan4', $r['name']);
        $this->assertContains(['owncell-key', '7 ivan4 Ivan@Example.com'], $this->vampn->calls);
        $u = DB::table('users')->where('name', 'ivan4')->first();
        $this->assertSame(7, (int) $u->own_cell);
        $this->assertSame(1, (int) $u->active);
        $list = $this->as($this->hu)->getJson('/v1/keys/mine')->assertOk()->json();
        $this->assertSame(3, $list['count']);
        $this->assertSame(7, collect($list['keys'])->firstWhere('name', 'ivan4')['own_cell']);
        $this->as($this->hu)->postJson('/v1/keys/new', ['replace' => 'ivan4'])->assertStatus(409);
    }

    public function test_own_key_limits_and_foreign_cell(): void
    {
        $this->as($this->ho)->postJson('/v1/owncells/8/keys')->assertStatus(409);   // уже 30
        $this->as($this->ho)->postJson('/v1/owncells/7/keys')->assertStatus(404);   // чужая ячейка
        $this->as($this->hu)->postJson('/v1/owncells/9/keys')->assertStatus(404);
        $this->assertNotContains('owncell-key', $this->vampn->subs());
    }

    public function test_superadmin_issues_into_any_own_cell(): void
    {
        $r = $this->as($this->ha)->postJson('/v1/owncells/7/keys')->assertOk()->json();
        $this->assertStringStartsWith('ivan', $r['name']);   // ключ ячейки - ключ её владельца
        $this->assertContains(['owncell-key', "7 {$r['name']} Ivan@Example.com"], $this->vampn->calls);
    }

    public function test_remove_needs_confirm_and_revokes_own_keys(): void
    {
        $this->user('ivan4', 'ivan@example.com', ['cell' => 7, 'own_cell' => 7]);
        $this->as($this->hu)->postJson('/v1/owncells/7/delete')->assertStatus(400);
        $this->as($this->ho)->postJson('/v1/owncells/7/delete', ['confirm' => true])->assertStatus(404);
        $this->as($this->hu)->postJson('/v1/owncells/7/delete', ['confirm' => true])->assertOk();
        $this->assertContains(['owncell-del', '7'], $this->vampn->calls);
        $u = DB::table('users')->where('name', 'ivan4')->first();
        $this->assertSame(0, (int) $u->active);
        $this->assertSame('cell_removed', $u->revoked_reason);
        $this->assertSame(1, (int) DB::table('users')->where('name', 'ivan')->value('active'));
    }

    public function test_admin_list_and_pin(): void
    {
        $this->as($this->hu)->getJson('/v1/admin/owncells')->assertStatus(403);
        $this->as($this->hu)->postJson('/v1/admin/keys/ivan/pin', ['cell' => 7])->assertStatus(403);
        $j = $this->as($this->ha)->getJson('/v1/admin/owncells')->assertOk()->json();
        $this->assertSame([7, 8], array_column($j['cells'], 'cell'));
        $this->assertSame(['name' => 'boss', 'pinned' => 4, 'current' => 4], $j['pins'][0]);
        $this->as($this->ha)->postJson('/v1/admin/keys/ivan/pin', ['cell' => 7])->assertOk();
        $this->as($this->ha)->postJson('/v1/admin/keys/ivan/pin', [])->assertOk();
        $this->as($this->ha)->postJson('/v1/admin/keys/ivan%3Bid/pin', ['cell' => 7])->assertStatus(400);
        $this->assertContains(['pin', 'ivan 7'], $this->vampn->calls);
        $this->assertContains(['unpin', 'ivan'], $this->vampn->calls);
    }

    public function test_superadmin_key_into_own_cell_through_users(): void
    {
        $this->as($this->ha)->postJson('/v1/admin/users', ['name' => 'boss-7', 'email' => 'boss@example.com', 'cell' => 7])->assertOk();
        $this->assertContains(['add', 'boss-7 boss@example.com 7'], $this->vampn->calls);
    }

    public function test_no_owncell_command_on_host_means_no_cells_not_an_error(): void
    {
        $this->user('zoe', 'zoe@example.com', ['subscription_exempt' => 1]);
        $this->vampn->fail = ['owncell-list'];
        $r = $this->as($this->login('zoe@example.com'))->getJson('/v1/owncells')->assertOk()->json();
        $this->assertSame([[], []], [$r['cells'], $r['requests']]);
    }
}
