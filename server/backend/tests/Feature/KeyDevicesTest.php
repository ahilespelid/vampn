<?php

namespace Tests\Feature;

use App\Support\Settings;
use App\Support\Subs;
use App\Support\Time;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Один ключ - одно устройство: кто занял, кому отказано, как освободить. */
class KeyDevicesTest extends TestCase
{
    private const PHONE = 'phone';
    private const LAPTOP = 'laptop';

    /** Запросы с этого устройства; null - приложение прежней версии. */
    private function on(?string $device, string $token = ''): static
    {
        $this->defaultHeaders = [];
        if ($device !== null) {
            $this->withHeaders(['X-Vampn-Device' => hash('sha256', $device), 'X-Vampn-Device-Name' => rawurlencode($device)]);
        }
        return $token === '' ? $this : $this->as($token);
    }

    private function enter(string $email, ?string $device): string
    {
        $this->on($device);
        $this->postJson('/v1/buy/request', ['email' => $email])->assertOk();
        $code = end($this->mailer->codes)[1];
        return $this->postJson('/v1/buy/verify', ['email' => $email, 'code' => $code])->assertOk()->json('token');
    }

    private function keys(string $token, string $device): array
    {
        return array_values(array_filter($this->on($device, $token)->getJson('/v1/keys/mine')->assertOk()->json('keys'), fn ($k) => $k['in_pool']));
    }

    public function test_key_belongs_to_the_first_device_and_second_one_gets_its_own(): void
    {
        $this->user('anna', 'anna@example.com', ['subscription_exempt' => 1, 'cell' => 1]);
        $t = $this->login('anna@example.com');
        $this->assertSame('free', $this->keys($t, self::PHONE)[0]['place']);
        $this->on(self::PHONE, $t)->postJson('/v1/keys/anna/link')->assertOk();
        $this->on(self::PHONE, $t)->postJson('/v1/keys/anna/link')->assertOk();   // тот же телефон - сколько угодно
        $this->assertSame('here', $this->keys($t, self::PHONE)[0]['place']);
        $k = $this->keys($t, self::LAPTOP)[0];
        $this->assertSame(['other', 'phone'], [$k['place'], $k['place_name']]);
        $this->assertSame('other', $this->on(self::LAPTOP, $t)->getJson('/v1/me')->json('accounts.0.place'));
        $this->on(self::LAPTOP, $t)->postJson('/v1/keys/anna/link')->assertStatus(409)->assertJson(['error' => 'key_busy', 'device' => 'phone']);
        $this->on(null, $t)->postJson('/v1/keys/anna/link')->assertStatus(409)->assertJson(['error' => 'key_busy']);   // прежняя версия

        $this->assertTrue($this->on(self::LAPTOP, $t)->getJson('/v1/me')->json('can_create'));
        $second = $this->on(self::LAPTOP, $t)->postJson('/v1/keys/new', [])->assertOk()->json('name');
        $this->on(self::LAPTOP, $t)->postJson("/v1/keys/{$second}/link")->assertOk();
        $this->on(self::PHONE, $t)->postJson("/v1/keys/{$second}/link")->assertStatus(409);
        $this->on(self::PHONE, $t)->postJson('/v1/keys/anna/link')->assertOk();
    }

    public function test_deleted_key_frees_the_place_for_a_new_device(): void
    {
        $this->user('anna', 'anna@example.com', ['subscription_exempt' => 1, 'cell' => 1]);
        $t = $this->login('anna@example.com');
        $this->on(self::PHONE, $t)->postJson('/v1/keys/anna/link')->assertOk();
        // последний ключ удалить можно: вход остаётся
        $this->on(self::LAPTOP, $t)->postJson('/v1/keys/anna/delete')->assertOk();
        $this->assertContains(['del', 'anna'], $this->vampn->calls);
        $this->assertSame([], $this->keys($t, self::PHONE));
        $this->on(self::PHONE, $t)->postJson('/v1/keys/anna/link')->assertStatus(409);
        $t = $this->login('anna@example.com');
        $me = $this->on(self::LAPTOP, $t)->getJson('/v1/me')->assertOk();
        $this->assertSame([true, 'exempt'], [$me->json('accounts.0.removed'), $me->json('accounts.0.subscription.state')]);
        $name = $this->on(self::LAPTOP, $t)->postJson('/v1/keys/new', [])->assertOk()->json('name');
        $this->assertSame('free', $this->keys($t, self::PHONE)[0]['place']);
        $this->on(self::LAPTOP, $t)->postJson("/v1/keys/{$name}/link")->assertOk();
        $this->on(self::PHONE, $t)->postJson("/v1/keys/{$name}/link")->assertStatus(409);
        $this->assertCount(1, $this->keys($t, self::LAPTOP));
    }

    public function test_free_days_go_on_after_delete_and_never_restart(): void
    {
        Settings::set('free_key', '1');
        $t = $this->enter('new@example.com', self::PHONE);
        $until = DB::table('users')->where('email', 'new@example.com')->value('trial_until');
        $this->assertNotNull($until);
        $this->assertFalse($this->on(self::LAPTOP, $t)->getJson('/v1/me')->json('can_create'));
        for ($i = 0; $i < 3; $i++) {
            $this->travel2('+3 days');
            $name = $this->keys($t, self::PHONE)[0]['name'];
            $this->on(self::PHONE, $t)->postJson("/v1/keys/{$name}/delete")->assertOk();
            $name = $this->on(self::LAPTOP, $t)->postJson('/v1/keys/new', [])->assertOk()->json('name');
            $this->on(self::LAPTOP, $t)->postJson("/v1/keys/{$name}/link")->assertOk();
            $this->assertSame($until, DB::table('users')->where('name', $name)->value('trial_until'));
            $this->on(self::LAPTOP, $t)->postJson("/v1/keys/new", [])->assertStatus(402);   // бесплатный ключ один
        }
        // удалён, а дни вышли: новый - только с подпиской
        $this->on(self::PHONE, $t)->postJson("/v1/keys/{$name}/delete")->assertOk();
        $this->assertTrue($this->on(self::LAPTOP, $t)->getJson('/v1/me')->json('can_create'));
        $this->travel2('+'.Subs::TRIAL_DAYS.' days');
        $this->on(self::PHONE, $t)->postJson('/v1/keys/new', [])->assertStatus(402);
        $this->assertFalse($this->on(self::LAPTOP, $t)->getJson('/v1/me')->json('can_create'));
        $this->assertNull($this->on(self::PHONE, $t)->getJson('/v1/me')->assertOk()->json('trial_days'));
    }

    public function test_free_days_once_per_device(): void
    {
        Settings::set('free_key', '1');
        $this->enter('first@example.com', self::PHONE);
        $t = $this->enter('second@example.com', self::PHONE);   // другая почта, тот же телефон
        $me = $this->on(self::PHONE, $t)->getJson('/v1/me')->assertOk();
        $this->assertSame(['pending', null], [$me->json('accounts.0.subscription.state'), $me->json('trial_days')]);
        $t = $this->enter('third@example.com', self::LAPTOP);
        $this->assertSame('free', $this->on(self::LAPTOP, $t)->getJson('/v1/me')->json('accounts.0.subscription.state'));
    }

    public function test_foreign_key_is_second_and_outlives_the_free_one(): void
    {
        Settings::set('free_key', '1');
        $this->user('oleg', 'oleg@example.com', ['subscription_exempt' => 1, 'cell' => 1]);
        $owner = $this->login('oleg@example.com');
        $this->on('oleg-phone', $owner)->postJson('/v1/keys/oleg/link')->assertOk();
        $gift = $this->on('oleg-phone', $owner)->postJson('/v1/keys/new', [])->json('name');
        $code = $this->on('oleg-phone', $owner)->postJson("/v1/keys/{$gift}/share", ['file' => true])->assertOk()->json('file.code');
        $this->assertSame('sent', collect($this->keys($owner, 'oleg-laptop'))->firstWhere('name', $gift)['place']);   // отданный сам собой не занимается

        $t = $this->enter('wife@example.com', self::PHONE);
        $free = $this->keys($t, self::PHONE)[0]['name'];
        $this->on(self::PHONE, $t)->postJson("/v1/keys/{$free}/link")->assertOk();
        $sid = $this->on(self::LAPTOP, $t)->postJson('/v1/shares/redeem', ['code' => $code])->assertOk()->json('id');
        $this->on(self::LAPTOP, $t)->postJson("/v1/shares/{$sid}/conf")->assertOk();
        $this->on(self::PHONE, $t)->postJson("/v1/shares/{$sid}/conf")->assertStatus(409)->assertJson(['error' => 'key_busy']);
        $this->assertSame(['here', 'other'], [$this->on(self::LAPTOP, $t)->getJson('/v1/me')->json('shared_keys.0.place'), $this->on(self::PHONE, $t)->getJson('/v1/me')->json('shared_keys.0.place')]);

        // бесплатные дни вышли: свой ключ отключён, чужой работает
        $this->travel2('+'.(Subs::TRIAL_DAYS + 1).' days');
        app(\App\Services\Subscriptions::class)->tick(Time::now());
        $this->on(self::PHONE, $t)->postJson("/v1/keys/{$free}/link")->assertStatus(402);
        $this->on(self::LAPTOP, $t)->postJson("/v1/shares/{$sid}/conf")->assertOk();
    }

    public function test_key_in_use_is_reissued_when_given_away_and_when_taken_back(): void
    {
        $this->user('oleg', 'oleg@example.com', ['subscription_exempt' => 1, 'cell' => 1]);
        $this->user('anna', 'anna@example.com', ['subscription_exempt' => 1, 'cell' => 1]);
        $owner = $this->login('oleg@example.com');
        $anna = $this->login('anna@example.com');
        $give = fn () => $this->on(self::PHONE, $owner)->postJson('/v1/keys/oleg/share', ['file' => true])->assertOk()->json('file.code');

        // ключ никуда не ставили: перевыпускать нечего
        $code = $give();
        $sid = $this->on(self::LAPTOP, $anna)->postJson('/v1/shares/redeem', ['code' => $code])->assertOk()->json('id');
        $this->assertNotContains(['reissue', 'oleg'], $this->vampn->calls);
        $this->on(self::LAPTOP, $anna)->postJson("/v1/shares/{$sid}/conf")->assertOk();
        $this->on(self::PHONE, $owner)->postJson('/v1/keys/oleg/recall')->assertOk();
        $this->assertSame('free', $this->keys($owner, self::PHONE)[0]['place']);

        // стоял на телефоне хозяина: у хозяина копия перестаёт работать
        $this->on(self::PHONE, $owner)->postJson('/v1/keys/oleg/link')->assertOk();
        $this->vampn->calls = [];
        $code = $give();
        $sid = $this->on(self::LAPTOP, $anna)->postJson('/v1/shares/redeem', ['code' => $code])->assertOk()->json('id');
        $this->assertContains(['reissue', 'oleg'], $this->vampn->calls);
        $this->on(self::LAPTOP, $anna)->postJson("/v1/shares/{$sid}/conf")->assertOk();
    }

    public function test_own_key_can_be_pasted_on_another_device(): void
    {
        $this->user('anna', 'anna@example.com', ['subscription_exempt' => 1, 'cell' => 1]);
        $t = $this->login('anna@example.com');
        $this->on(self::PHONE, $t)->postJson('/v1/keys/anna/link')->assertOk();
        $new = $this->on(self::PHONE, $t)->postJson('/v1/keys/new', [])->json('name');
        $code = $this->on(self::PHONE, $t)->postJson("/v1/keys/{$new}/share", ['file' => true])->json('file.code');
        $r = $this->on(self::LAPTOP, $t)->postJson('/v1/shares/redeem', ['code' => $code])->assertOk();
        $this->assertSame([true, $new], [$r->json('own'), $r->json('name')]);
        $this->assertSame('here', collect($this->keys($t, self::LAPTOP))->firstWhere('name', $new)['place']);
        $this->assertNull(collect($this->keys($t, self::LAPTOP))->firstWhere('name', $new)['share']);
        // занятый на телефоне ключ так не увести
        $code = $this->on(self::PHONE, $t)->postJson('/v1/keys/anna/share', ['file' => true])->json('file.code');
        $this->on(self::LAPTOP, $t)->postJson('/v1/shares/redeem', ['code' => $code])->assertStatus(409)->assertJson(['error' => 'key_busy']);
    }

    public function test_payment_after_delete_gives_the_key_back(): void
    {
        $this->bank();
        $this->user('anna', 'anna@example.com', ['cell' => 1, 'paid_until' => Time::db(Time::now()->addDay())]);
        $t = $this->login('anna@example.com');
        $this->on(self::PHONE, $t)->postJson('/v1/keys/anna/delete')->assertOk();
        $this->travel2('+2 days');
        $order = $this->on(self::PHONE, $t)->postJson('/v1/orders', ['months' => 1, 'kind' => 'tbank'])->assertOk()->json();
        $this->bankNotice($order)->assertOk();
        $this->assertSame(1, (int) DB::table('users')->where('name', 'anna')->value('active'));
    }

    public function test_key_replaced_or_paused_can_be_taken_again(): void
    {
        $this->user('anna', 'anna@example.com', ['subscription_exempt' => 1, 'cell' => 1]);
        $t = $this->login('anna@example.com');
        $this->on(self::PHONE, $t)->postJson('/v1/keys/anna/link')->assertOk();
        $this->on(self::LAPTOP, $t)->postJson('/v1/keys/new', ['replace' => 'anna'])->assertOk();
        $this->assertSame('free', $this->keys($t, self::LAPTOP)[0]['place']);
        $this->on(self::LAPTOP, $t)->postJson('/v1/keys/anna/link')->assertOk();
    }

    public function test_admin_looking_at_a_key_does_not_take_it(): void
    {
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $this->user('anna', 'anna@example.com', ['subscription_exempt' => 1, 'cell' => 1]);
        $boss = $this->login('boss@example.com');
        $this->on(self::LAPTOP, $boss)->postJson('/v1/keys/anna/link')->assertOk();
        $t = $this->login('anna@example.com');
        $this->on(self::PHONE, $t)->postJson('/v1/keys/anna/link')->assertOk();
        $this->on(self::LAPTOP, $boss)->postJson('/v1/keys/anna/link')->assertOk();
        $this->assertSame('here', $this->keys($t, self::PHONE)[0]['place']);
    }
}
