<?php

namespace Tests\Feature;

use App\Services\AdminOps;
use App\Support\ApiError;
use App\Support\Settings;
use App\Support\Time;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Настройки подключения из админки: регистрация, чек, число ключей, сервер; выпуск доступа владельцем. */
class ConnectSettingsTest extends TestCase
{
    private const PNG = "\x89PNG\r\n\x1a\n0000";

    private function pay(string $h, int $months = 1): array
    {
        $o = $this->as($h)->postJson('/v1/orders', ['months' => $months])->assertOk()->json();
        return $this->as($h)->postJson("/v1/orders/{$o['id']}/receipt", ['image' => base64_encode(self::PNG), 'mime' => 'image/png'])->assertOk()->json();
    }

    protected function setUp(): void
    {
        parent::setUp();
        DB::table('payment_methods')->insert(['kind' => 'transfer', 'bank' => 'Т-Банк', 'holder_name' => 'Иван И.', 'card_number' => '2200000000000000']);
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
    }

    public function test_defaults_keep_current_behaviour(): void
    {
        $this->assertSame(['1', 'now', '3', '0'], array_map([Settings::class, 'get'], ['self_signup', 'receipt', 'key_limit', 'new_key_cell']));
        $this->expectException(\InvalidArgumentException::class);
        Settings::set('receipt', 'whatever');
    }

    public function test_closed_signup_does_not_create_people_and_does_not_tell(): void
    {
        $this->user('ivan', 'ivan@example.com');
        $open = $this->postJson('/v1/buy/request', ['email' => 'first@example.com'])->assertOk()->json();
        Settings::set('self_signup', '0');
        $sent = count($this->mailer->codes);
        $this->assertSame($open, $this->postJson('/v1/buy/request', ['email' => 'new@example.com'])->assertOk()->json());
        $this->assertCount($sent, $this->mailer->codes);
        $this->postJson('/v1/buy/verify', ['email' => 'first@example.com', 'code' => $this->mailer->codes[0][1]])->assertStatus(401);
        $this->assertSame(0, DB::table('users')->whereIn('email', ['new@example.com', 'first@example.com'])->count());
        // кто уже есть, входит как раньше
        $this->postJson('/v1/buy/request', ['email' => 'ivan@example.com'])->assertOk();
        $this->postJson('/v1/buy/verify', ['email' => 'ivan@example.com', 'code' => end($this->mailer->codes)[1]])->assertOk();
    }

    public function test_receipt_waits_for_check_and_period_starts_then(): void
    {
        Settings::set('receipt', 'check');
        $this->user('payer', 'payer@example.com', ['active' => 0, 'revoked_reason' => 'awaiting_payment']);
        $h = $this->login('payer@example.com');
        $r = $this->pay($h, 3);
        $this->assertSame(['receipt_uploaded', null], [$r['order']['status'], $r['order']['period_until']]);
        $this->assertSame('pending', $r['user']['accounts'][0]['subscription']['state']);
        $this->assertNotContains('add', $this->vampn->subs());
        $this->travel2('+2 days');
        $ha = $this->login('boss@example.com');
        $v = $this->as($ha)->postJson("/v1/admin/orders/{$r['order']['id']}/verify")->assertOk()->json();
        $this->assertSame(['verified', '2027-03-14T10:00:00Z'], [$v['status'], $v['period_until']]);
        $u = DB::table('users')->where('name', 'payer')->first();
        $this->assertSame([1, '2027-03-14 10:00:00'], [(int) $u->active, $u->paid_until]);
        $this->assertContains(['add', 'payer payer@example.com'], $this->vampn->calls);
        $this->assertSame('vampn: оплата подтверждена', end($this->mailer->texts)[1]);
        // второй раз тот же чек срок не добавит
        $this->as($ha)->postJson("/v1/admin/orders/{$r['order']['id']}/verify")->assertStatus(409);
        $this->assertSame('2027-03-14 10:00:00', DB::table('users')->where('name', 'payer')->value('paid_until'));
    }

    public function test_rejected_unchecked_receipt_keeps_paid_period(): void
    {
        Settings::set('receipt', 'check');
        $until = Time::db(Time::now()->addDays(20));
        $this->user('payer', 'payer@example.com', ['paid_until' => $until]);
        $r = $this->pay($this->login('payer@example.com'));
        $this->as($this->login('boss@example.com'))->postJson("/v1/admin/orders/{$r['order']['id']}/reject", ['reason' => 'нет перевода'])->assertOk();
        $u = DB::table('users')->where('name', 'payer')->first();
        $this->assertSame([1, $until], [(int) $u->active, $u->paid_until]);
        $this->assertSame('vampn: оплата не подтверждена', end($this->mailer->texts)[1]);
        $this->assertStringNotContainsString('отключён', end($this->mailer->texts)[2]);
    }

    public function test_key_limit_and_server_for_new_keys(): void
    {
        $this->user('ivan', 'ivan@example.com', ['paid_until' => Time::db(Time::now()->addDays(20))]);
        $h = $this->login('ivan@example.com');
        Settings::set('key_limit', '2');
        Settings::set('new_key_cell', '2');
        $this->as($h)->postJson('/v1/keys/new')->assertOk();
        $this->assertContains(['add', 'ivan2 ivan@example.com 2'], $this->vampn->calls);
        $this->as($h)->postJson('/v1/keys/new')->assertStatus(409)->assertJson(['limit' => 2]);
        $this->assertSame(2, $this->as($h)->getJson('/v1/keys/mine')->json('limit'));
    }

    public function test_owner_issues_access_by_email(): void
    {
        $ops = app(AdminOps::class);
        $r = $ops->issueAccess('Mama@example.com', null, null, 0, 'boss@example.com');
        $u = DB::table('users')->where('email', 'mama@example.com')->first();
        $this->assertSame([$r['name'], 1, 1], [$u->name, (int) $u->active, (int) $u->subscription_exempt]);
        $ops->issueAccess('sasha@example.com', 3, 'sasha', 2, 'boss@example.com');
        $this->assertSame('2027-03-12 10:00:00', DB::table('users')->where('name', 'sasha')->value('paid_until'));
        $this->assertContains(['add', 'sasha sasha@example.com 2'], $this->vampn->calls);
        // у кого доступ уже есть: ещё один ключ, срок прежний
        $ops->issueAccess('sasha@example.com', 12, null, 0, 'boss@example.com');
        $this->assertSame(['2027-03-12 10:00:00'], DB::table('users')->where('email', 'sasha@example.com')->distinct()->pluck('paid_until')->all());
        $this->assertSame(2, DB::table('users')->where('email', 'sasha@example.com')->count());
    }

    public function test_owner_opens_access_for_person_waiting_for_payment(): void
    {
        $this->user('amber-fox', 'raven@example.com', ['active' => 0, 'revoked_reason' => 'awaiting_payment']);
        app(AdminOps::class)->issueAccess('raven@example.com', null, null, 0, 'boss@example.com');
        $u = DB::table('users')->where('email', 'raven@example.com')->get();
        $this->assertCount(1, $u);   // та же учётка, а не вторая
        $this->assertSame([1, 1], [(int) $u[0]->active, (int) $u[0]->subscription_exempt]);
    }

    public function test_failed_vampn_leaves_nothing_behind(): void
    {
        $this->vampn->fail = ['add'];
        try {
            app(AdminOps::class)->issueAccess('oops@example.com', null, null, 0, 'boss@example.com');
            $this->fail('ошибка vampn должна дойти до владельца');
        } catch (ApiError) {
        }
        $this->assertSame(0, DB::table('users')->where('email', 'oops@example.com')->count());
    }
}
