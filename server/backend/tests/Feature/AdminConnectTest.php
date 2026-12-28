<?php

namespace Tests\Feature;

use App\Filament\Pages\ConnectPage;
use App\Models\User;
use App\Services\AdminOps;
use App\Support\ApiError;
use App\Support\JobPending;
use App\Support\Settings;
use App\Support\Time;
use Filament\Actions\Testing\TestAction;
use Illuminate\Support\Facades\DB;
use Livewire\Livewire;
use Tests\TestCase;

/** «Подключение и ключи»: выпуск доступа на почту и кодом, отмена кода, шаги человека, настройки. */
class AdminConnectTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $this->actingAs(User::find($this->user('boss', 'boss@example.com', ['role' => 'admin'])));
    }

    public function test_issue_by_email_free_and_for_term(): void
    {
        $lw = Livewire::test(ConnectPage::class);
        $lw->callAction('issue', ['how' => 'mail', 'email' => 'Mama@example.com', 'plan' => 'free'])->assertActionMounted('issued')
            ->assertMountedActionModalSee(['mama@example.com', 'vpn://TESTLINK', 'Бесплатно'])->assertMountedActionModalSeeHtml('<div class="vp-key"');
        $this->assertSame(1, (int) DB::table('users')->where('email', 'mama@example.com')->value('subscription_exempt'));
        $lw = Livewire::test(ConnectPage::class);
        $lw->callAction('issue', ['how' => 'mail', 'email' => 'lena@example.com', 'plan' => 'term', 'months' => 3, 'name' => 'lena', 'cell' => 0])->assertActionMounted('issued');
        $this->assertSame('2027-03-12 10:00:00', DB::table('users')->where('name', 'lena')->value('paid_until'));
        Livewire::test(ConnectPage::class)->callAction('issue', ['how' => 'mail', 'email' => 'не почта', 'plan' => 'free'])->assertHasActionErrors(['email']);
    }

    public function test_issue_code_use_and_cancel(): void
    {
        $lw = Livewire::test(ConnectPage::class);
        $lw->callAction('issue', ['how' => 'code', 'note' => 'Лёша с работы', 'plan' => 'term', 'months' => 12])->assertActionMounted('codeReady');
        $c = DB::table('access_codes')->first();
        $this->assertSame(['Лёша с работы', 12, 'boss@example.com'], [$c->note, (int) $c->months, $c->created_by]);
        $lw->assertMountedActionModalSee([$c->code, 'Лёша с работы']);
        Livewire::test(ConnectPage::class)->set('tab', 'codes')->assertSee($c->code)
            ->callAction(TestAction::make('dropCode')->arguments(['id' => $c->id]))->assertDontSee($c->code);
        $this->assertNotNull(DB::table('access_codes')->value('cancelled_at'));
        Livewire::test(ConnectPage::class)->callAction(TestAction::make('dropCode')->arguments(['id' => $c->id]))->assertNotified('Код не отменён');
    }

    public function test_vampn_failure_is_not_success(): void
    {
        $this->vampn->fail = ['add'];
        Livewire::test(ConnectPage::class)->callAction('issue', ['how' => 'mail', 'email' => 'oops@example.com', 'plan' => 'free'])
            ->assertNotified('Доступ не выпущен')->assertActionMounted('issue');
        $this->assertSame(0, DB::table('users')->where('email', 'oops@example.com')->count());
    }

    public function test_slow_vampn_keeps_access_terms(): void
    {
        // vampn отвечает дольше, чем ждёт страница: ключ заведёт сам, условия доступа уже должны быть записаны
        $slow = new class extends \Tests\Support\FakeVampn
        {
            public function run(string $sub, string $arg = '', int $timeout = 0, string $stdin = '', ?int $cell = null): \App\Services\JobResult
            {
                return $sub === 'add' ? throw new JobPending(7) : parent::run($sub, $arg, $timeout, $stdin, $cell);
            }
        };
        $this->app->instance(\App\Services\Vampn::class, $slow);
        $this->app->forgetInstance(AdminOps::class);
        Livewire::test(ConnectPage::class)->callAction('issue', ['how' => 'mail', 'email' => 'slow@example.com', 'plan' => 'free'])->assertNotified('Ключ выпускается');
        $u = DB::table('users')->where('email', 'slow@example.com')->get();
        $this->assertCount(1, $u);
        $this->assertSame([1, 1], [(int) $u[0]->active, (int) $u[0]->subscription_exempt]);
    }

    public function test_flow_shows_steps(): void
    {
        $this->user('raven', 'raven@example.com', ['active' => 0, 'revoked_reason' => 'awaiting_payment']);
        $done = $this->user('novyi', 'novyi@example.com', ['cell' => 2, 'paid_until' => '2027-03-01 00:00:00']);
        $this->user('made', 'made@example.com', ['subscription_exempt' => 1]);
        $this->user('stuck', 'stuck@example.com', ['subscription_exempt' => 1]);
        foreach (['made' => ['done', 0], 'stuck' => ['failed', 1]] as $n => [$st, $exit]) {
            DB::table('jobs')->insert(['sub' => 'add', 'arg' => "{$n} {$n}@example.com", 'status' => $st, 'exit_code' => $exit, 'created_at' => Time::db(Time::now())]);
        }
        $this->user('old', 'old@example.com', ['created_at' => '2026-10-01 00:00:00']);
        DB::table('key_stats')->insert(['key_name' => 'novyi', 'last_seen_at' => '2026-12-12 09:00:00']);
        DB::table('orders')->insert(['user_id' => $done, 'email' => 'novyi@example.com', 'months' => 3, 'amount' => 600, 'status' => 'verified']);
        $flow = collect(Livewire::test(ConnectPage::class)->assertSee('raven@example.com')->instance()->flow())->mapWithKeys(fn ($r) => [$r['u']->name => [$r['stage'], $r['how']]])->all();
        $this->assertEquals(['raven' => [1, 'сам, пока не оплатил'], 'novyi' => [4, 'сам, оплатил 3 месяца'],
            'made' => [3, 'доступ выдали вы'], 'stuck' => [2, 'доступ выдали вы']], $flow);
    }

    public function test_settings_are_saved_and_checked(): void
    {
        $lw = Livewire::test(ConnectPage::class)->set('tab', 'settings')->assertSee('терминал Т-Банка не подключён');
        $lw->call('save', 'self_signup', '0')->assertSee('Регистрация закрыта')->call('save', 'key_limit', '5')->call('save', 'new_key_cell', '2');
        $this->assertSame(['0', '5', '2'], array_map([Settings::class, 'get'], ['self_signup', 'key_limit', 'new_key_cell']));
        config(['vampn.tbank.terminal' => 'T', 'vampn.tbank.password' => 'p']);
        $lw->call('save', 'key_limit', '99')->assertDontSee('терминал Т-Банка не подключён')->call('save', 'nothing', '1')->assertNotified('Настройка не сохранена');
        $this->assertSame('5', Settings::get('key_limit'));
    }
}
