<?php

namespace Tests\Feature;

use App\Filament\Auth\CodeLogin;
use App\Models\User;
use App\Support\Time;
use Illuminate\Support\Facades\DB;
use Livewire\Livewire;
use Tests\TestCase;

class AdminPanelTest extends TestCase
{
    public function test_code_login_only_for_superadmin(): void
    {
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $this->user('ivan', 'ivan@example.com');
        Livewire::test(CodeLogin::class)->set('data.email', 'ivan@example.com')->call('authenticate')->assertSet('codeSent', true);
        $this->assertSame([], $this->mailer->codes);   // не суперадмину код не уходит, ответ тот же
        $lw = Livewire::test(CodeLogin::class)->set('data.email', 'boss@example.com')->call('authenticate')->assertSet('codeSent', true);
        $code = $this->mailer->codes[0][1];
        $bad = $code === '0000' ? '1111' : '0000';
        $lw->set('data.code', $bad)->call('authenticate')->assertHasErrors();
        $this->assertGuest();
        $lw->set('data.code', $code)->call('authenticate');
        $this->assertAuthenticatedAs(User::query()->where('name', 'boss')->first());
        $this->assertSame(0, DB::table('sessions')->count());   // сессия приложения не создаётся
    }

    public function test_pages_render_for_admin_and_not_for_user(): void
    {
        $boss = $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $ivan = $this->user('ivan', 'ivan@example.com', ['cell' => 2]);
        $rid = DB::table('vote_rounds')->insertGetId(['cell' => 2, 'action' => 'rotate', 'status' => 'alerted', 'presses' => 2, 'voters' => 1,
            'active_users' => 3, 'percent' => 33.3, 'alert_percent' => 30, 'window_minutes' => 15, 'opened_at' => Time::db(Time::now())]);
        DB::table('votes')->insert(['round_id' => $rid, 'action' => 'rotate', 'cell' => 2, 'email' => 'ivan@example.com', 'key_name' => 'ivan', 'created_at' => Time::db(Time::now())]);
        $jid = DB::table('jobs')->insertGetId(['sub' => 'status', 'status' => 'done', 'exit_code' => 0, 'output' => 'ok', 'created_at' => Time::db(Time::now())]);
        $tid = DB::table('vpn_tests')->insertGetId(['email' => 'ivan@example.com', 'platform' => 'ios', 'target_kind' => 'service', 'target' => 'youtube',
            'details' => '{"a":1}', 'created_at' => Time::db(Time::now())]);
        $oid = DB::table('orders')->insertGetId(['user_id' => $ivan, 'email' => 'ivan@example.com', 'months' => 1, 'amount' => 250, 'status' => 'created']);
        $this->actingAs(User::find($ivan));
        $this->get('/admin')->assertForbidden();
        $this->actingAs(User::find($boss));
        foreach (['/admin', '/admin/vote-rounds', "/admin/vote-rounds/$rid", '/admin/jobs', "/admin/jobs/$jid", '/admin/vpn-tests', "/admin/vpn-tests/$tid",
            '/admin/users', "/admin/users/$ivan", '/admin/orders', "/admin/orders/$oid"] as $u) {
            $this->get($u)->assertOk();
        }
        $this->get('/admin')->assertSee('Ночная смена');
        Livewire::test(\App\Filament\Widgets\LiveVotes::class)->assertSee('сменить IP')->assertSee('ivan@example.com')
            ->call('decide', $rid, true)->assertOk();
        $this->assertSame('approved', DB::table('vote_rounds')->where('id', $rid)->value('status'));
        $this->assertSame(['rotate', '', 2], array_slice(end($this->vampn->enqueued), 0, 3));
    }
}
