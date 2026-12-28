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

    public function test_code_with_leading_zero_works(): void
    {
        // код из письма - строка из 4 цифр: «0496» не должен превращаться в число 496 (раньше так терялся каждый десятый вход)
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $lw = Livewire::test(CodeLogin::class)->set('data.email', 'boss@example.com')->call('authenticate')->assertSet('codeSent', true);
        DB::table('login_codes')->where('email', 'boss@example.com')
            ->update(['code_hash' => \App\Support\Security::hashCode((string) config('vampn.secret'), 'boss@example.com', '0496')]);
        $lw->set('data.code', '0496')->call('authenticate');
        $this->assertAuthenticatedAs(User::query()->where('name', 'boss')->first());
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
        $this->get('/admin')->assertSee('Требует внимания')->assertSee('Просят: сменить IP');
        Livewire::test(\App\Filament\Widgets\LiveVotes::class)->assertSee('сменить IP')->assertSee('ivan@example.com')
            ->call('decide', $rid, true)->assertOk();
        $this->assertSame('approved', DB::table('vote_rounds')->where('id', $rid)->value('status'));
        $this->assertSame(['rotate', '', 2], array_slice(end($this->vampn->enqueued), 0, 3));
    }

    public function test_pulse_for_night_scene(): void
    {
        $boss = $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $ivan = $this->user('ivan', 'ivan@example.com', ['cell' => 2]);
        DB::table('key_stats')->insert(['key_name' => 'ivan', 'last_seen_at' => Time::db(Time::now()->subMinute())]);
        DB::table('vote_rounds')->insert(['cell' => 2, 'action' => 'reboot', 'status' => 'open', 'presses' => 3, 'voters' => 2,
            'active_users' => 5, 'percent' => 40, 'alert_percent' => 20, 'window_minutes' => 15, 'opened_at' => Time::db(Time::now()), 'last_press_at' => Time::db(Time::now())]);
        DB::table('jobs')->insert(['sub' => 'notify', 'status' => 'failed', 'created_at' => Time::db(Time::now())]);
        DB::table('vpn_tests')->insert(['email' => 'ivan@example.com', 'platform' => 'android', 'target_kind' => 'app', 'target' => 'org.telegram.messenger',
            'target_label' => 'Telegram', 'verdict' => 'ok', 'details' => '{}', 'created_at' => Time::db(Time::now())]);
        $this->get('/admin/pulse')->assertRedirect();
        $this->actingAs(User::find($ivan))->get('/admin/pulse')->assertForbidden();
        $r = $this->actingAs(User::find($boss))->get('/admin/pulse')->assertOk()->json();
        $this->assertSame(1, $r['online']);
        $this->assertSame(['reboot', 2], [$r['votes'][0]['action'], $r['votes'][0]['cell']]);
        $this->assertEqualsCanonicalizing(['id', 'cell', 'action', 'title', 'status', 'presses', 'voters', 'active', 'percent', 'last_press_at'], array_keys($r['votes'][0]));
        $this->assertSame(['telegram', 'failed'], [$r['jobs'][0]['sub'], $r['jobs'][0]['status']]);
        $this->assertSame('Telegram', $r['tests'][0]['target']);
        // город - только на входе; значка приложения в админке нет нигде
        $this->get('/admin')->assertDontSee('vampn/city.js', false)->assertDontSee('vampn/icon.png', false)->assertDontSee('vampn/favicon.png', false);
        auth()->logout();
        $this->get('/admin/login')->assertOk()->assertSee('vampn/city.js', false)->assertDontSee('vampn/night.js', false)
            ->assertDontSee('vampn/icon.png', false)->assertDontSee('vampn/favicon.png', false);
    }

    public function test_login_can_return_from_code_to_email(): void
    {
        \Livewire\Livewire::test(\App\Filament\Auth\CodeLogin::class)
            ->set('data.email', 'mistake@example.com')->call('authenticate')->assertSet('codeSent', true)->assertSee('Другая почта или новый код')
            ->call('startOver')->assertSet('codeSent', false)->assertSet('data.email', 'mistake@example.com')->assertDontSee('Другая почта или новый код');
    }

    public function test_menu_has_five_sections_and_tabs(): void
    {
        $this->actingAs(User::find($this->user('boss', 'boss@example.com', ['role' => 'admin'])));
        $html = $this->get('/admin/hosting')->assertOk()->getContent();
        preg_match_all('~class="fi-sidebar-item-label"\s*>\s*(.*?)\s*</span>~su', $html, $m);
        $this->assertSame(['Обзор', 'Люди', 'Оплаты', 'Серверы', 'Журнал'], array_map('html_entity_decode', $m[1]));
        preg_match('~<nav class="vp-tabs".*?</nav>~s', $html, $nav);
        foreach (['Наши серверы', 'Серверы людей', 'Аренда и деньги'] as $t) {
            $this->assertStringContainsString($t, $nav[0]);
        }
        $this->assertMatchesRegularExpression('~aria-current="page"\s*>Аренда и деньги~u', $nav[0]);
        foreach (['/admin', '/admin/connect', '/admin/connect?tab=settings', '/admin/codes', '/admin/people', '/admin/orders?show=all', '/admin/epigraph'] as $u) {
            $this->get($u)->assertOk();
        }
        foreach (['/admin/connect', '/admin/codes', '/admin/users'] as $u) {
            $this->get($u)->assertSee('Назад: Люди');
        }
        $this->get('/admin/people')->assertSee('Коды доступа')->assertSee('Настройка подключения')->assertDontSee('Назад: Люди');
    }

    public function test_overview_shows_what_needs_attention_and_money(): void
    {
        $this->actingAs(User::find($this->user('boss', 'boss@example.com', ['role' => 'admin'])));
        $this->user('boris', 'boris@example.com', ['paid_until' => Time::db(Time::now()->addDays(2))]);
        $this->user('vera', 'vera@example.com', ['paid_until' => Time::db(Time::now()->addDays(200))]);
        $order = fn (int $sum, string $st, string $at) => DB::table('orders')->insert(['user_id' => 1 + DB::table('users')->min('id'), 'email' => 'boris@example.com',
            'months' => 1, 'amount' => $sum, 'status' => $st, 'created_at' => $at]);
        $order(250, 'receipt_uploaded', '2026-12-03 10:00:00');
        $order(600, 'verified', '2026-12-05 10:00:00');
        $order(2160, 'rejected', '2026-12-06 10:00:00');
        $order(9999, 'created', '2026-12-07 10:00:00');
        $order(1000, 'verified', '2026-11-30 22:30:00');   // в Москве это уже декабрь
        $order(100, 'verified', '2026-11-10 10:00:00');
        $page = Livewire::test(\App\Filament\Pages\Dashboard::class)->assertSee('Проверить чек')->assertSee('Подписка кончится через 2 дня')->assertDontSee('vera@example.com');
        $money = $page->instance()->money();
        $this->assertSame([100, 1850, 250], [$money[4]['sum'], $money[5]['sum'], $money[5]['unchecked']]);
        Livewire::test(\App\Filament\Widgets\RightNow::class)->assertSee('0 из 3')->assertSee('Сервер 2');
        $this->vampn->fail = ['cells'];
        \Illuminate\Support\Facades\Cache::flush();
        Livewire::test(\App\Filament\Widgets\RightNow::class)->assertSee('Серверы не ответили');
    }
}
