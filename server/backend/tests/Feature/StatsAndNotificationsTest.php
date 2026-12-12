<?php

namespace Tests\Feature;

use App\Support\Time;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class StatsAndNotificationsTest extends TestCase
{
    public function test_key_stats_own_and_admin_all(): void
    {
        $this->user('ivan', 'ivan@example.com', ['cell' => 1]);
        $this->user('mio', 'mio@example.com');
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        DB::table('key_stats')->insert(['key_name' => 'ivan', 'up_total' => 100, 'down_total' => 900, 'connections' => 3,
            'last_seen_at' => Time::db(Time::now()->subMinute()), 'last_server' => 'основной']);
        DB::table('key_stats')->insert(['key_name' => 'mio', 'up_total' => 1, 'down_total' => 1]);
        DB::table('key_traffic')->insert([['key_name' => 'ivan', 'hour' => Time::db(Time::now()->subHours(2)->startOfHour()), 'up_bytes' => 10, 'down_bytes' => 20],
            ['key_name' => 'ivan', 'hour' => Time::db(Time::now()->subDays(3)->startOfHour()), 'up_bytes' => 1, 'down_bytes' => 2]]);
        DB::table('key_events')->insert(['key_name' => 'ivan', 'kind' => 'connect', 'new_value' => '1.2.3.4', 'ts' => Time::db(Time::now()->subHour())]);
        $h = $this->login('ivan@example.com');
        $s = $this->as($h)->getJson('/v1/stats/keys')->assertOk()->json();
        $this->assertSame(['ivan'], array_column($s['keys'], 'name'));
        $k = $s['keys'][0];
        $this->assertSame(['vampn1-ivan', true, 10, 20, 11, 22], [$k['profile'], $k['online'], $k['up_24h'], $k['down_24h'], $k['up_7d'], $k['down_7d']]);
        $this->assertSame(['connections' => 3, 'up_total' => 100, 'down_total' => 900, 'up_24h' => 10, 'down_24h' => 20, 'up_7d' => 11, 'down_7d' => 22,
            'up_30d' => 11, 'down_30d' => 22, 'keys' => 1, 'online' => 1], $s['totals']);
        $one = $this->as($h)->getJson('/v1/stats/keys/ivan')->assertOk()->json();
        $this->assertSame([['ip' => '1.2.3.4', 'connects' => 1, 'last_at' => '2026-12-12T09:00:00Z']], $one['client_ips']);
        $this->assertCount(2, $one['days']);
        $this->as($h)->getJson('/v1/stats/keys/mio')->assertStatus(404);
        $ha = $this->login('boss@example.com');
        $all = $this->as($ha)->getJson('/v1/stats/keys')->json('keys');
        $this->assertSame(['ivan', 'mio', 'boss'], array_column($all, 'name'));
    }

    public function test_notifications_marks_and_privacy(): void
    {
        $uid = $this->user('ivan', 'ivan@example.com');
        $other = $this->user('mio', 'mio@example.com');
        $nid = DB::table('notifications')->insertGetId(['user_id' => $uid, 'kind' => 'key', 'title' => 'Новый ключ VPN', 'created_at' => Time::db(Time::now())]);
        $foreign = DB::table('notifications')->insertGetId(['user_id' => $other, 'kind' => 'info', 'title' => 'x', 'created_at' => Time::db(Time::now())]);
        $h = $this->login('ivan@example.com');
        $n = $this->as($h)->getJson('/v1/notifications')->assertOk()->json('notifications');
        $this->assertSame([$nid], array_column($n, 'id'));
        $this->assertSame(['id', 'user_name', 'key_id', 'kind', 'title', 'email_sent_at', 'push_sent_at', 'delivered_at', 'read_at', 'created_at'], array_keys($n[0]));
        $this->as($h)->postJson("/v1/notifications/$foreign/read")->assertStatus(404);
        $this->as($h)->postJson("/v1/notifications/$nid/read")->assertOk();
        $this->as($h)->postJson("/v1/notifications/$nid/read")->assertOk();   // повтор - тоже «нашлось»
        $row = DB::table('notifications')->find($nid);
        $this->assertNotNull($row->read_at);
        $this->assertNotNull($row->delivered_at);
    }

    public function test_metrics_points(): void
    {
        $this->user('ivan', 'ivan@example.com');
        DB::table('metrics')->insert(['server' => 'vpn', 'metric' => 'users_online', 'value' => 4, 'ts' => Time::db(Time::now()->subHour())]);
        $h = $this->login('ivan@example.com');
        $this->as($h)->getJson('/v1/stats?metric=users_online&hours=2')->assertOk()
            ->assertExactJson(['metric' => 'users_online', 'points' => [['ts' => '2026-12-12T09:00:00Z', 'value' => 4]]]);
        $this->as($h)->getJson('/v1/stats?metric=a%20b')->assertStatus(400);
    }

    public function test_vpn_test_results_stored_for_admin(): void
    {
        $this->user('ivan', 'ivan@example.com', ['cell' => 2]);
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $h = $this->login('ivan@example.com');
        $this->assertNotEmpty($this->as($h)->getJson('/v1/tests/services')->assertOk()->json('services'));
        $body = ['platform' => 'android', 'tunnel_on' => true, 'target_kind' => 'app', 'target' => 'org.telegram.messenger', 'target_label' => 'Telegram',
            'duration_ms' => 15000, 'ping_avg_ms' => 84.5, 'loss_pct' => 0, 'down_kbps' => 5400, 'verdict' => 'ok',
            'details' => ['flows' => [['dst' => '149.154.167.51:443', 'bytes' => 123456, 'rtt_ms' => 80]]]];
        $t = $this->as($h)->postJson('/v1/tests', $body)->assertOk()->json();
        $this->assertSame(['ivan', 2, 'ok', 'ivan@example.com'], [$t['key'], $t['cell'], $t['verdict'], $t['email']]);
        $this->as($h)->postJson('/v1/tests', ['platform' => 'web'] + $body)->assertStatus(422);
        $this->assertCount(1, $this->as($h)->getJson('/v1/tests')->json('tests'));
        $ha = $this->login('boss@example.com');
        $all = $this->as($ha)->getJson('/v1/admin/tests?cell=2')->assertOk()->json('tests');
        $this->assertSame('149.154.167.51:443', $all[0]['details']['flows'][0]['dst']);
    }
}
