<?php

namespace Tests\Feature;

use App\Support\Time;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class VotesTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        config(['vampn.votes.alert_percent' => 30]);   // проверки написаны под порог 30%
    }

    /** Ячейка 2: 10 активных за сутки; ячейка 1: 1 активный. */
    private function population(): void
    {
        for ($i = 1; $i <= 10; $i++) {
            $this->user("u$i", "u$i@example.com", ['cell' => 2]);
            DB::table('key_stats')->insert(['key_name' => "u$i", 'last_seen_at' => Time::db(Time::now()->subHours($i))]);
        }
        $this->user('old', 'old@example.com', ['cell' => 2]);
        DB::table('key_stats')->insert(['key_name' => 'old', 'last_seen_at' => Time::db(Time::now()->subDays(3))]);
        $this->user('one', 'one@example.com', ['cell' => 1]);
        DB::table('key_stats')->insert(['key_name' => 'one', 'last_seen_at' => Time::db(Time::now()->subMinutes(5))]);
        $this->user('boss', 'boss@example.com', ['role' => 'admin', 'cell' => 1]);
    }

    public function test_user_press_is_recorded_not_executed(): void
    {
        $this->population();
        $h = $this->login('u1@example.com');
        $r = $this->as($h)->postJson('/v1/control/rotate', [])->assertOk()->json();
        $this->assertStringContainsString('передан администратору', $r['text']);
        $v = $r['vote'];
        $this->assertSame(['rotate', 2, 'open', 1, 1, 10, 10.0], [$v['action'], $v['cell'], $v['status'], $v['presses'], $v['voters'], $v['active'], (float) $v['percent']]);
        $this->assertSame([], $this->vampn->calls);   // сервер не тронут
        $this->assertSame(1, DB::table('votes')->count());
        $this->as($h)->postJson('/v1/control/rotate', [])->assertStatus(429);   // повтор сразу
        $this->travel2('+30 seconds');
        $v = $this->as($h)->postJson('/v1/votes', ['action' => 'rotate'])->assertOk()->json();
        $this->assertSame([2, 1, 2], [$v['presses'], $v['voters'], $v['my_presses']]);
        $this->as($h)->postJson('/v1/control/rotate', ['force' => true])->assertStatus(403);
        $this->as($h)->postJson('/v1/control/emergency', ['mode' => 'off'])->assertStatus(403);
    }

    public function test_critical_mass_alerts_admin_and_approve_creates_job(): void
    {
        $this->population();
        $this->postJson('/v1/auth/request', ['email' => 'boss@example.com']);
        $ha = $this->postJson('/v1/auth/verify', ['email' => 'boss@example.com', 'code' => end($this->mailer->codes)[1],
            'device' => ['platform' => 'ios', 'push_token' => 'ExponentPushToken[boss]']])->json('token');
        foreach ([1, 2] as $i) {
            $h = $this->login("u$i@example.com");
            $v = $this->as($h)->postJson('/v1/control/reboot', ['hard' => true])->assertOk()->json('vote');
        }
        $this->assertSame('open', $v['status']);
        $this->assertSame([], $this->push->sent);
        $h = $this->login('u3@example.com');
        $v = $this->as($h)->postJson('/v1/control/reboot', [])->json('vote');
        $this->assertSame(['alerted', 3, 30.0], [$v['status'], $v['voters'], (float) $v['percent']]);
        // Telegram - заданием для исполнителя, push и уведомление - суперадмину
        $notify = array_values(array_filter($this->vampn->enqueued, fn ($e) => $e[0] === 'notify'));
        $this->assertCount(1, $notify);
        $this->assertStringContainsString('Ячейка 2: просят перезагрузить сервер - 3 из 10 активных за 24 ч (30%)', $notify[0][1]);
        $this->assertSame('vote', $notify[0][3]['source']);
        $this->assertCount(1, $this->push->sent);
        $this->assertSame('alert', DB::table('notifications')->orderByDesc('id')->value('kind'));
        // админ видит счётчик и решает
        $list = $this->as($ha)->getJson('/v1/admin/votes?status=live')->assertOk()->json('votes');
        $this->assertCount(1, $list);
        $this->assertCount(3, $list[0]['voters_list']);
        $this->as($h)->postJson("/v1/admin/votes/{$list[0]['id']}/approve")->assertStatus(403);
        $d = $this->as($ha)->postJson("/v1/admin/votes/{$list[0]['id']}/approve", ['hard' => true])->assertOk()->json();
        $this->assertSame('approved', $d['status']);
        $job = end($this->vampn->enqueued);
        $this->assertSame(['reboot', 'hard', 2], array_slice($job, 0, 3));
        $this->assertSame('boss@example.com', $job[3]['by']);
        $this->as($ha)->postJson("/v1/admin/votes/{$list[0]['id']}/reject")->assertStatus(409);
        // голосовавшие узнают о решении
        $this->assertStringContainsString('сервер перезагружен', $this->as($h)->getJson('/v1/notifications')->json('notifications.0.title'));
    }

    public function test_round_expires_after_window_and_percent_never_over_100(): void
    {
        $this->population();
        $h = $this->login('one@example.com');
        $v = $this->as($h)->postJson('/v1/control/emergency', ['mode' => 'on'])->assertOk()->json('vote');
        $this->assertSame(['emergency', 1, 100.0, 'alerted'], [$v['action'], $v['cell'], (float) $v['percent'], $v['status']]);
        $this->assertSame([], $this->vampn->calls);   // аварийный не включён: решает суперадмин
        $hu = $this->login('u5@example.com');
        $first = $this->as($hu)->postJson('/v1/votes', ['action' => 'rotate'])->json('id');
        $this->travel2('+16 minutes');
        $second = $this->as($hu)->postJson('/v1/votes', ['action' => 'rotate'])->json('id');
        $this->assertNotSame($first, $second);
        $this->assertSame('expired', DB::table('vote_rounds')->where('id', $first)->value('status'));
    }

    public function test_admin_presses_execute_directly(): void
    {
        $this->population();
        $ha = $this->login('boss@example.com');
        $this->as($ha)->postJson('/v1/control/rotate', ['force' => true, 'server' => 2])->assertOk()->assertJson(['text' => 'ok rotate']);
        $this->assertContains(['rotate', '--force 2'], $this->vampn->calls);
        $this->as($ha)->postJson('/v1/control/emergency', ['mode' => 'on'])->assertOk();
        $this->assertContains(['emergency', 'on'], $this->vampn->calls);
        $this->assertSame(0, DB::table('votes')->count());
    }

    public function test_user_sees_live_rounds_of_own_cell(): void
    {
        $this->population();
        $h1 = $this->login('u1@example.com');
        $this->as($h1)->postJson('/v1/votes', ['action' => 'rotate'])->assertOk();
        $h2 = $this->login('u2@example.com');
        $mine = $this->as($h2)->getJson('/v1/votes')->assertOk()->json('votes');
        $this->assertSame([['rotate', 1, 0]], array_map(fn ($v) => [$v['action'], $v['voters'], $v['my_presses']], $mine));
        $ho = $this->login('one@example.com');
        $this->assertSame([], $this->as($ho)->getJson('/v1/votes')->json('votes'));
    }
}
