<?php

namespace Tests\Feature;

use App\Services\Subscriptions;
use App\Support\Time;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class SubscriptionTest extends TestCase
{
    private const PNG = "\x89PNG\r\n\x1a\n0000";

    private function method(string $kind = 'transfer'): void
    {
        DB::table('payment_methods')->insert($kind === 'alipay'
            ? ['kind' => 'alipay', 'bank' => 'Alipay', 'holder_name' => 'Li', 'alipay_account' => '+8613800000000']
            : ['kind' => 'transfer', 'bank' => 'Т-Банк', 'holder_name' => 'Иван И.', 'card_number' => '2200000000000000', 'sbp_phone' => '+79990000000']);
    }

    public function test_buy_order_receipt_opens_access_and_admin_verifies(): void
    {
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $this->postJson('/v1/buy/request', ['email' => 'new@example.com']);
        $h = $this->postJson('/v1/buy/verify', ['email' => 'new@example.com', 'code' => $this->mailer->codes[0][1]])->json('token');
        $name = DB::table('users')->where('email', 'new@example.com')->value('name');
        $this->as($h)->postJson("/v1/keys/$name/link")->assertStatus(402)->assertJson(['state' => 'pending', 'name' => $name]);
        $this->as($h)->postJson('/v1/orders', ['months' => 3])->assertStatus(409);   // нет реквизитов
        $this->method();
        $this->as($h)->postJson('/v1/orders', ['months' => 2])->assertStatus(400);
        $o = $this->as($h)->postJson('/v1/orders', ['months' => 3])->assertOk()->json();
        $this->assertSame(600, $o['amount']);
        $this->assertSame('created', $o['status']);
        $this->assertSame('Т-Банк', $o['requisites']['bank']);
        $this->assertSame('transfer', $o['requisites']['kind']);
        $r = $this->as($h)->postJson("/v1/orders/{$o['id']}/receipt", ['image' => base64_encode(self::PNG), 'mime' => 'image/png'])->assertOk()->json();
        $this->assertSame('receipt_uploaded', $r['order']['status']);
        $this->assertSame('2027-03-12T10:00:00Z', $r['order']['period_until']);
        $this->assertSame('active', $r['user']['accounts'][0]['subscription']['state']);
        $this->assertContains(['add', "$name new@example.com"], $this->vampn->calls);
        $this->as($h)->postJson("/v1/orders/{$o['id']}/receipt", ['image' => base64_encode(self::PNG), 'mime' => 'image/png'])->assertStatus(409);
        $this->as($h)->postJson("/v1/keys/$name/link")->assertOk();
        $ha = $this->login('boss@example.com');
        $list = $this->as($ha)->getJson('/v1/admin/orders?status=receipt_uploaded')->assertOk()->json('orders');
        $this->assertSame('new@example.com', $list[0]['email']);
        $this->assertSame(self::PNG, $this->as($ha)->get("/v1/admin/orders/{$o['id']}/receipt")->assertOk()->getContent());
        $this->as($ha)->postJson("/v1/admin/orders/{$o['id']}/verify")->assertOk()->assertJson(['status' => 'verified', 'checked_by' => 'boss@example.com']);
        $this->as($h)->getJson('/v1/admin/orders')->assertStatus(403);
    }

    public function test_reject_turns_keys_off_but_keeps_login(): void
    {
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $this->user('payer', 'payer@example.com');
        $this->method();
        $h = $this->login('payer@example.com');
        $o = $this->as($h)->postJson('/v1/orders', ['months' => 1])->json();
        $this->as($h)->postJson("/v1/orders/{$o['id']}/receipt", ['image' => base64_encode(self::PNG), 'mime' => 'image/png'])->assertOk();
        $ha = $this->login('boss@example.com');
        $this->as($ha)->postJson("/v1/admin/orders/{$o['id']}/reject", ['reason' => 'нет перевода'])->assertOk()->assertJson(['status' => 'rejected']);
        $u = DB::table('users')->where('name', 'payer')->first();
        $this->assertSame(0, (int) $u->active);
        $this->assertSame('payment_rejected', $u->revoked_reason);
        $this->assertNull($u->paid_until);
        $this->assertContains(['del', 'payer'], $this->vampn->calls);
        $this->assertSame('vampn: оплата не подтверждена', end($this->mailer->texts)[1]);
        $this->as($h)->getJson('/v1/me')->assertOk()->assertJsonPath('accounts.0.subscription.state', 'suspended');
    }

    public function test_alipay_order_and_method_validation(): void
    {
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $this->user('payer', 'payer@example.com');
        $ha = $this->login('boss@example.com');
        $this->as($ha)->postJson('/v1/admin/payment-methods', ['kind' => 'alipay', 'holder_name' => 'Li'])->assertStatus(400);
        $this->as($ha)->postJson('/v1/admin/payment-methods', ['kind' => 'alipay', 'holder_name' => 'Li', 'alipay_account' => 'bad;acc'])->assertStatus(400);
        $m = $this->as($ha)->postJson('/v1/admin/payment-methods', ['kind' => 'alipay', 'holder_name' => 'Li', 'alipay_account' => ' +86 138 0000 0000 '])
            ->assertOk()->json();
        $this->assertSame('+86 138 0000 0000', $m['alipay_account']);
        $this->assertSame('Alipay', $m['bank']);
        $this->as($ha)->postJson('/v1/admin/payment-methods', ['bank' => 'Сбер', 'holder_name' => 'И', 'card_number' => '12'])->assertStatus(400);
        $t = $this->as($ha)->postJson('/v1/admin/payment-methods', ['bank' => 'Сбер', 'holder_name' => 'И', 'sbp_phone' => '8 999 123-45-67'])->assertOk()->json();
        $this->assertSame('+79991234567', $t['sbp_phone']);
        $this->as($ha)->patchJson("/v1/admin/payment-methods/{$t['id']}", ['sbp_phone' => ''])->assertStatus(400);
        $this->as($ha)->patchJson("/v1/admin/payment-methods/{$t['id']}", ['active' => false])->assertOk()->assertJson(['active' => false]);
        $this->assertSame(['alipay'], $this->getJson('/v1/plans')->json('methods'));
        $h = $this->login('payer@example.com');
        $o = $this->as($h)->postJson('/v1/orders', ['months' => 12, 'kind' => 'alipay'])->assertOk()->json();
        $this->assertSame(['kind' => 'alipay', 'bank' => 'Alipay', 'holder' => 'Li', 'card' => null, 'phone' => null, 'alipay' => '+86 138 0000 0000'], $o['requisites']);
        $this->as($h)->postJson('/v1/orders', ['months' => 1, 'kind' => 'transfer'])->assertStatus(409);
    }

    public function test_tick_reminds_once_then_revokes_expired(): void
    {
        $this->user('soon', 'soon@example.com', ['paid_until' => Time::db(Time::now()->addDays(2))]);
        $this->user('gone', 'gone@example.com', ['paid_until' => Time::db(Time::now()->subHour())]);
        $this->user('legacy', 'legacy@example.com');
        $subs = app(Subscriptions::class);
        $this->assertSame([1, 1], $subs->tick(Time::now()));
        $this->assertSame([0, 0], $subs->tick(Time::now()));
        $this->assertSame('subscription_expired', DB::table('users')->where('name', 'gone')->value('revoked_reason'));
        $this->assertSame(1, (int) DB::table('users')->where('name', 'legacy')->value('active'));
        $subjects = array_column($this->mailer->texts, 1);
        $this->assertSame(['vampn: подписка скоро закончится', 'vampn: подписка закончилась'], $subjects);
    }

    public function test_exempt_and_admin_never_pay(): void
    {
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $this->user('free', 'free@example.com');
        $ha = $this->login('boss@example.com');
        $this->as($ha)->patchJson('/v1/admin/users/free', ['subscription_exempt' => true])->assertOk();
        $this->assertSame('exempt_changed', DB::table('user_events')->orderByDesc('id')->value('event'));
        $h = $this->login('free@example.com');
        $this->as($h)->postJson('/v1/keys/free/link')->assertOk();
        $this->method();
        $this->as($h)->postJson('/v1/orders', ['months' => 1])->assertStatus(400);
        $this->as($ha)->postJson('/v1/orders', ['months' => 1])->assertStatus(400);
    }
}
