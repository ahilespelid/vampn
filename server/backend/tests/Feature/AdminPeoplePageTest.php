<?php

namespace Tests\Feature;

use App\Filament\Pages\PeoplePage;
use App\Filament\Resources\UserResource\Pages\ViewUser;
use App\Filament\Support\People;
use App\Models\User;
use App\Support\Time;
use Filament\Actions\Testing\TestAction;
use Illuminate\Support\Facades\DB;
use Livewire\Livewire;
use Tests\TestCase;

/** Люди: одна строка на почту, фильтры, поиск, карточка с действиями по каждому ключу. */
class AdminPeoplePageTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $soon = Time::db(Time::now()->addDays(5));
        $this->actingAs(User::find($this->user('boss', 'boss@example.com', ['role' => 'admin'])));
        $this->user('ivan', 'ivan@example.com', ['cell' => 1, 'paid_until' => $soon]);
        $this->user('laptop', 'ivan@example.com', ['cell' => 2, 'paid_until' => $soon]);
        $this->user('old.1101', 'ivan@example.com', ['active' => 0, 'revoked_reason' => 'replaced']);
        $this->user('mama', 'mama@example.com', ['subscription_exempt' => 1]);
        $this->user('raven', 'raven@example.com', ['active' => 0, 'revoked_reason' => 'awaiting_payment']);
        $this->user('gleb', 'gleb@example.com', ['active' => 0, 'revoked_reason' => 'subscription_expired']);
        $this->user('anna', 'anna@example.com', ['paid_until' => null]);
        $this->user('gone', 'gone@example.com', ['active' => 0, 'revoked_reason' => 'deleted']);
    }

    private function emails(string $filter): array
    {
        return People::filter(People::query(), $filter)->orderBy('users.id')->pluck('email')->all();
    }

    public function test_one_row_per_person_and_filters(): void
    {
        $this->assertSame(['boss@example.com', 'ivan@example.com', 'mama@example.com', 'raven@example.com', 'gleb@example.com', 'anna@example.com'], $this->emails('all'));
        $this->assertSame([['ivan@example.com'], ['ivan@example.com'], ['raven@example.com'], ['mama@example.com'], ['anna@example.com'], ['gleb@example.com']],
            array_map(fn ($f) => $this->emails($f), ['paid', 'soon', 'wait', 'free', 'open', 'off']));
        DB::table('key_prefs')->insert(['email' => 'ivan@example.com', 'key_name' => 'laptop', 'kind' => 'laptop']);
        DB::table('key_stats')->insert(['key_name' => 'laptop', 'last_seen_at' => Time::db(Time::now()->subMinute())]);
        $ivan = People::find('ivan@example.com');
        $this->assertSame(['2 ключа: ноутбук', 'сейчас в сети', 'осталось 5 дней'], [People::keys($ivan), People::seen(People::seenAt($ivan))[0], People::subscription($ivan)[1]]);
    }

    public function test_device_and_last_connection_come_from_app_and_servers(): void
    {
        $row = fn (string $name, string $last) => sprintf("%-20s 2       10.77.0.9       ivan@example.com               %s\n", $name, $last);
        $msk = fn (int $min) => Time::now()->subMinutes($min)->setTimezone('Europe/Moscow')->format('Y-m-d H:i:s');
        $this->vampn->outputs['list'] = $row('laptop', $msk(1)).$row('ivan', 'никогда');
        DB::table('key_prefs')->insert(['email' => 'ivan@example.com', 'key_name' => 'laptop', 'device' => 'Samsung SM-A336B']);
        Livewire::test(ViewUser::class, ['record' => User::where('name', 'laptop')->value('id')])
            ->assertSee('Samsung SM-A336B')->assertSee('сейчас в сети')->assertSee('ещё не подключался');
        $this->assertSame(['сейчас в сети', 1], [People::seen(People::seenAt(People::find('ivan@example.com')))[0], People::online()]);
        // сервер перезапустился и забыл подключения, потом не ответил: известное время остаётся
        $this->vampn->outputs['list'] = $row('laptop', 'никогда').$row('ivan', 'ячейка не отвечает');
        $this->travel(10)->minutes();
        $this->assertSame(['11 минут назад', 0], [People::seen(People::seenAt(People::find('ivan@example.com')))[0], People::online()]);
    }

    public function test_search_finds_person_by_any_key(): void
    {
        Livewire::test(PeoplePage::class)->assertSee('mama@example.com')
            ->searchTable('laptop')->assertSee('ivan@example.com')->assertDontSee('mama@example.com')
            ->searchTable('nobody')->assertSee('Никого не нашлось')
            ->searchTable('')->call('pick', 'wait')->assertSee('raven@example.com')->assertDontSee('ivan@example.com')
            ->call('pick', 'all')->callTableAction('extend', People::find('ivan@example.com'), ['period' => 'extend', 'months' => 1, 'exempt' => false])->assertHasNoTableActionErrors();
        $this->assertSame(['2027-01-17 10:00:00'], DB::table('users')->where('email', 'ivan@example.com')->where('active', 1)->distinct()->pluck('paid_until')->all());
    }

    public function test_card_acts_on_each_key(): void
    {
        $id = fn (string $n) => User::where('name', $n)->value('id');
        $lw = Livewire::test(ViewUser::class, ['record' => $id('ivan')])->assertSee('laptop')->assertSee('old.1101')->assertSee('Выдать ещё ключ');
        $lw->callAction(TestAction::make('revoke')->arguments(['id' => $id('laptop')]));
        $this->assertSame([1, 0], [(int) User::find($id('ivan'))->active, (int) User::find($id('laptop'))->active]);
        $lw->callAction(TestAction::make('restore')->arguments(['id' => $id('laptop')]));
        $lw->callAction(TestAction::make('move')->arguments(['id' => $id('laptop')]), ['cell' => 1])->assertHasNoActionErrors();
        $this->assertContains(['move', 'laptop 1'], $this->vampn->calls);
        $lw->callAction(TestAction::make('issue')->arguments(['email' => 'ivan@example.com']), ['name' => 'tv', 'cell' => 0])->assertActionMounted('issued');
        $this->assertSame('2026-12-17 10:00:00', DB::table('users')->where('name', 'tv')->value('paid_until'));
    }

    public function test_free_subscription_turns_on_waiting_key(): void
    {
        $raven = User::where('name', 'raven')->first();
        Livewire::test(ViewUser::class, ['record' => $raven->id])->callAction('subscription', ['period' => 'keep', 'exempt' => true])->assertHasNoActionErrors();
        $this->assertSame([1, 1], [(int) $raven->refresh()->active, (int) $raven->subscription_exempt]);
    }
}
