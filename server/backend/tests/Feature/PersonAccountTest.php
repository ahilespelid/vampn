<?php

namespace Tests\Feature;

use App\Filament\Pages\PeoplePage;
use App\Filament\Resources\UserResource\Pages\ViewUser;
use App\Filament\Support\People;
use App\Models\User;
use App\Services\AdminOps;
use App\Services\Orders;
use App\Services\Store;
use App\Support\ApiError;
use App\Support\PersonSettings;
use App\Support\Time;
use Illuminate\Support\Facades\DB;
use Livewire\Livewire;
use Tests\TestCase;

/** Владелец управляет аккаунтом в админке: число ключей, доступ навсегда, подарить месяц, пауза. */
class PersonAccountTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $this->actingAs(User::find($this->user('boss', 'boss@example.com', ['role' => 'admin'])));
    }

    private function key(string $name): object
    {
        return DB::table('users')->where('name', $name)->first();
    }

    private function asPerson(string $email): self
    {
        $token = $this->login($email);
        $this->app['auth']->forgetGuards();
        return $this->withToken($token);
    }

    private function refuses(string $part, callable $try): void
    {
        try {
            $try();
        } catch (ApiError $e) {
            $this->assertStringContainsString($part, $e->getMessage());
            return;
        }
        $this->fail('должно быть отказано: '.$part);
    }

    public function test_forever_with_own_number_of_keys(): void
    {
        $id = $this->user('mama', 'mama@example.com', ['active' => 0, 'revoked_reason' => 'awaiting_payment']);
        Livewire::test(PeoplePage::class)->callTableAction('forever', $id, ['limit' => 10])->assertHasNoTableActionErrors();
        $this->assertSame([1, 1, 10], [(int) $this->key('mama')->active, (int) $this->key('mama')->subscription_exempt, PersonSettings::keyLimit('mama@example.com')]);
        Livewire::test(ViewUser::class, ['record' => $id])->assertSee('1 из 10');
        $me = $this->asPerson('mama@example.com');
        $me->getJson('/v1/keys/mine')->assertOk()->assertJsonPath('limit', 10);
        for ($i = 2; $i <= 10; $i++) {
            $me->postJson('/v1/keys/new')->assertOk();
        }
        $me->postJson('/v1/keys/new')->assertStatus(409);
        $me->getJson('/v1/me')->assertJsonPath('can_create', false);
    }

    public function test_key_limit_changes_and_never_deletes(): void
    {
        $until = Time::db(Time::now()->addMonth());
        $id = $this->user('lena', 'lena@example.com', ['paid_until' => $until]);
        $this->user('lena2', 'lena@example.com', ['paid_until' => $until]);
        $card = fn () => Livewire::test(ViewUser::class, ['record' => $id]);
        $card()->assertSee('2 из 3')->callAction('limit', ['limit' => 15])->assertHasNoActionErrors()->assertSee('2 из 15')->assertSee('сколько ключей можно');
        $card()->callAction('limit', ['limit' => 0])->assertHasActionErrors(['limit']);
        $card()->callAction('limit', ['limit' => 1])->assertHasNoActionErrors()->assertSee('2 из 1');
        $this->assertSame(2, DB::table('users')->where('email', 'lena@example.com')->where('active', 1)->count());
        $card()->callAction('limit', ['limit' => 3]);
        $this->assertNull(PersonSettings::keyLimit('lena@example.com'));   // как у всех: личного числа не остаётся
        // почту сменили целиком - число ключей переезжает
        app(AdminOps::class)->setKeyLimit('lena@example.com', 7, 'boss');
        app(AdminOps::class)->patchUser('lena', ['email' => 'elena@example.com'], 'boss');
        $this->assertSame([7, null], [PersonSettings::keyLimit('lena@example.com'), PersonSettings::keyLimit('elena@example.com')]);
        app(AdminOps::class)->patchUser('lena2', ['email' => 'elena@example.com'], 'boss');
        $this->assertSame(7, PersonSettings::keyLimit('elena@example.com'));
    }

    public function test_issue_to_new_person_with_limit(): void
    {
        Livewire::test(PeoplePage::class)->callAction('issue', ['email' => 'brat@example.com', 'plan' => 'term', 'months' => 3, 'limit' => 15])->assertActionMounted('issued');
        $this->assertSame(15, PersonSettings::keyLimit('brat@example.com'));
        $this->postJson('/v1/codes/redeem', ['code' => 'VAMP-7K2M-9QXD'])->assertNotFound();
    }

    public function test_gift_month(): void
    {
        $id = $this->user('ivan', 'ivan@example.com', ['paid_until' => Time::db(Time::now()->addDays(5))]);
        $off = $this->user('gleb', 'gleb@example.com', ['active' => 0, 'revoked_reason' => 'subscription_expired']);
        Livewire::test(ViewUser::class, ['record' => $id])->callAction('extend', ['months' => 1])->assertHasNoActionErrors();
        Livewire::test(PeoplePage::class)->callTableAction('extend', $off, ['months' => 1])->assertHasNoTableActionErrors();
        $this->assertSame('2027-01-17 10:00:00', $this->key('ivan')->paid_until);
        $this->assertSame([1, '2027-01-12 10:00:00'], [(int) $this->key('gleb')->active, $this->key('gleb')->paid_until]);
    }

    public function test_pause_keeps_days_and_resume_brings_them_back(): void
    {
        $until = Time::now()->addDays(20);
        $id = $this->user('ivan', 'ivan@example.com', ['paid_until' => Time::db($until)]);
        $this->user('own', 'ivan@example.com', ['paid_until' => Time::db($until), 'active' => 0, 'revoked_reason' => 'revoked_in_app']);
        $trial = $this->user('novyi', 'novyi@example.com', ['free' => 1, 'trial_until' => Time::db($until)]);
        Livewire::test(PeoplePage::class)->callTableAction('pause', $id)->assertHasNoTableActionErrors()->assertSee('На паузе')->assertSee('сохранено 20 дней');
        app(AdminOps::class)->pausePerson('novyi@example.com', 'boss');
        $this->assertContains(['del', 'ivan'], $this->vampn->calls);
        $this->assertSame(['ivan@example.com', 'novyi@example.com'], People::filter(People::query(), 'paused')->orderBy('users.id')->pluck('email')->all());
        $this->assertSame([], People::filter(People::query(), 'off')->pluck('email')->all());
        Livewire::test(ViewUser::class, ['record' => $id])->assertActionVisible('resume')->assertActionHidden('pause')->assertActionHidden('extend')->assertActionHidden('forever');

        // войти можно, ключей не прибавить, прошедшие дни срок не съедают
        $me = $this->asPerson('ivan@example.com');
        $me->getJson('/v1/me')->assertOk()->assertJsonPath('accounts.0.subscription.on_pause', true)->assertJsonPath('can_create', false);
        $me->postJson('/v1/keys/new')->assertStatus(409);
        $me->postJson('/v1/keys/ivan/link')->assertStatus(409);
        $this->travel2('+45 days');
        app(\App\Services\Subscriptions::class)->tick(Time::now());
        $ops = app(AdminOps::class);
        $this->refuses('на паузе', fn () => $ops->patchUser('ivan', ['extend_months' => 1], 'boss'));
        $this->refuses('на паузе', fn () => $ops->issueAccess('ivan@example.com', null, null, 0, 'boss'));

        $this->app['auth']->forgetGuards();
        $this->actingAs(User::where('name', 'boss')->first());
        Livewire::test(ViewUser::class, ['record' => $id])->callAction('resume')->assertHasNoActionErrors();
        $ops->resumePerson('novyi@example.com', 'boss');
        $later = Time::db($until->addDays(45));
        $this->assertSame([1, $later, 0], [(int) $this->key('ivan')->active, $this->key('ivan')->paid_until, (int) $this->key('own')->active]);
        $this->assertSame([1, $later], [(int) $this->key('novyi')->active, $this->key('novyi')->trial_until]);
        $this->refuses('не на паузе', fn () => $ops->resumePerson('ivan@example.com', 'boss'));
        $this->refuses('суперадмина', fn () => $ops->pausePerson('boss@example.com', 'boss'));
    }

    public function test_block_during_pause_returns_to_pause(): void
    {
        $this->user('ivan', 'ivan@example.com', ['subscription_exempt' => 1]);
        $ops = app(AdminOps::class);
        $ops->pausePerson('ivan@example.com', 'boss');
        $ops->blockPerson('ivan@example.com', 'boss');
        $this->refuses('заблокирован', fn () => $ops->resumePerson('ivan@example.com', 'boss'));
        $ops->unblockPerson('ivan@example.com', 'boss');
        $this->assertSame([0, 'paused_by_admin'], [(int) $this->key('ivan')->active, $this->key('ivan')->revoked_reason]);
        $ops->resumePerson('ivan@example.com', 'boss');
        $this->assertSame(1, (int) $this->key('ivan')->active);
    }

    public function test_payment_ends_pause_but_old_payment_does_not(): void
    {
        $until = Time::now()->addDays(10);
        $id = $this->user('ivan', 'ivan@example.com', ['paid_until' => Time::db($until)]);
        $order = fn (array $x) => DB::table('orders')->insertGetId($x + ['user_id' => $id, 'email' => 'ivan@example.com', 'months' => 1, 'amount' => 250, 'pay_kind' => 'tbank', 'created_at' => Time::db(Time::now())]);
        $old = $order(['status' => 'verified', 'period_until' => Time::db($until)]);
        app(AdminOps::class)->pausePerson('ivan@example.com', 'boss');
        $store = app(Store::class);
        app(Orders::class)->turnOn($store->getOrder($old), Time::now());
        $this->assertSame(0, (int) $this->key('ivan')->active);

        $this->travel2('+5 days');
        $new = $order(['status' => 'receipt_uploaded']);
        app(Orders::class)->verify($new, 'boss');
        $this->assertSame([1, null], [(int) $this->key('ivan')->active, PersonSettings::pausedAt('ivan@example.com')]);
        $this->assertSame(Time::db($until->addDays(5)->addMonthNoOverflow()), $this->key('ivan')->paid_until);
    }
}
