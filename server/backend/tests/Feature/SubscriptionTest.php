<?php

namespace Tests\Feature;

use App\Services\Subscriptions;
use App\Services\Tbank;
use App\Support\Time;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class SubscriptionTest extends TestCase
{
    private const PNG = "\x89PNG\r\n\x1a\n0000";

    /** Старый заказ с чеком, загруженным до перехода на Т-Банк. */
    private function oldOrder(int $uid, string $email, array $f = []): int
    {
        return DB::table('orders')->insertGetId($f + ['user_id' => $uid, 'email' => $email, 'months' => 1, 'amount' => 250, 'status' => 'receipt_uploaded',
            'pay_kind' => 'transfer', 'pay_bank' => 'Т-Банк', 'receipt_file' => 'order-1-a.png', 'receipt_mime' => 'image/png']);
    }

    public function test_buy_and_pay_opens_access_once(): void
    {
        $this->postJson('/v1/buy/request', ['email' => 'new@example.com']);
        $h = $this->postJson('/v1/buy/verify', ['email' => 'new@example.com', 'code' => $this->mailer->codes[0][1]])->json('token');
        $name = DB::table('users')->where('email', 'new@example.com')->value('name');
        $this->as($h)->postJson("/v1/keys/$name/link")->assertStatus(402)->assertJson(['state' => 'pending', 'name' => $name]);
        $this->as($h)->postJson('/v1/orders', ['months' => 3, 'kind' => 'tbank'])->assertStatus(409);   // терминал не подключён
        $this->bank();
        $this->as($h)->postJson('/v1/orders', ['months' => 2, 'kind' => 'tbank'])->assertStatus(400);
        $this->as($h)->postJson('/v1/orders', ['months' => 3])->assertStatus(409);   // старое приложение: перевод закрыт
        $o = $this->as($h)->postJson('/v1/orders', ['months' => 3, 'kind' => 'tbank'])->assertOk()->json();
        $this->assertSame([600, 'created', "https://bank.test/pay/vampn-{$o['id']}"], [$o['amount'], $o['status'], $o['pay_url']]);
        Http::assertSent(fn ($r) => str_ends_with($r->url(), '/Init') && $r['Amount'] === 60000 && $r['PayType'] === 'O' && ! isset($r['SuccessURL']) && ! isset($r['FailURL']) && ! isset($r['Receipt'])
            && str_ends_with($r['NotificationURL'], '/v1/tbank/notify') && $r['Token'] === app(Tbank::class)->token($r->data()));
        // деньги только удержаны - ещё не оплата
        $this->bankNotice($o, 'AUTHORIZED')->assertOk();
        $this->assertSame('created', $this->as($h)->getJson("/v1/orders/{$o['id']}")->assertOk()->json('order.status'));
        $r = $this->bankNotice($o)->assertOk();
        $this->assertSame('OK', $r->getContent());
        $this->assertContains(['add', "$name new@example.com"], $this->vampn->calls);
        $r = $this->as($h)->getJson("/v1/orders/{$o['id']}")->assertOk()->json();
        $this->assertSame(['verified', '2027-03-12T10:00:00Z', null], [$r['order']['status'], $r['order']['period_until'], $r['order']['pay_url']]);
        $this->assertSame('active', $r['user']['accounts'][0]['subscription']['state']);
        // банк повторяет уведомление: второй раз срок не добавляется, ключ не заводится
        $calls = count($this->vampn->calls);
        $this->bankNotice($o)->assertOk();
        $this->assertSame('2027-03-12 10:00:00', DB::table('users')->where('name', $name)->value('paid_until'));
        $this->assertCount($calls, $this->vampn->calls);
        $this->assertSame('', $this->as($h)->getJson("/v1/orders/{$o['id']}")->json('note'));   // ключ уже работает - обещать нечего
        // платёж другого человека не виден
        $this->user('ivan', 'ivan@example.com');
        $this->as($this->login('ivan@example.com'))->getJson("/v1/orders/{$o['id']}")->assertStatus(404);
    }

    public function test_forged_or_wrong_notice_gives_nothing(): void
    {
        $this->bank();
        $this->user('payer', 'payer@example.com');
        $o = $this->as($this->login('payer@example.com'))->postJson('/v1/orders', ['months' => 1, 'kind' => 'tbank'])->assertOk()->json();
        $n = ['TerminalKey' => 'TestDEMO', 'OrderId' => "vampn-{$o['id']}", 'Success' => true, 'Status' => 'CONFIRMED', 'PaymentId' => "9{$o['id']}", 'Amount' => 25000];
        $this->postJson('/v1/tbank/notify', $n)->assertStatus(403);
        $this->postJson('/v1/tbank/notify', $n + ['Token' => str_repeat('a', 64)])->assertStatus(403);
        $this->bankNotice($o, over: ['TerminalKey' => 'Other'])->assertStatus(403);
        $this->bankNotice($o, over: ['Amount' => 100])->assertOk();         // заплатили не столько
        $this->bankNotice($o, over: ['OrderId' => 'vampn-999'])->assertOk();
        $this->bankNotice($o, 'REJECTED')->assertOk();
        $this->assertSame(['created', null], [DB::table('orders')->value('status'), DB::table('users')->where('name', 'payer')->value('paid_until')]);
        config(['vampn.tbank.password' => '']);   // терминал не настроен - не верим никому
        $this->postJson('/v1/tbank/notify', $n + ['Token' => app(Tbank::class)->token($n)])->assertStatus(403);
    }

    public function test_app_asks_bank_when_notice_is_late_and_replaced_order_still_counts(): void
    {
        $this->bank();
        $this->user('payer', 'payer@example.com', ['active' => 0, 'revoked_reason' => 'subscription_expired']);
        $h = $this->login('payer@example.com');
        $first = $this->as($h)->postJson('/v1/orders', ['months' => 1, 'kind' => 'tbank'])->json();
        $second = $this->as($h)->postJson('/v1/orders', ['months' => 3, 'kind' => 'tbank'])->json();
        $this->assertSame(['cancelled', 'created'], DB::table('orders')->orderBy('id')->pluck('status')->all());
        $this->bankSays = ['Status' => 'CONFIRMED', 'Amount' => 60000];
        $r = $this->as($h)->getJson("/v1/orders/{$second['id']}")->assertOk()->json();
        $this->assertSame(['verified', 'active'], [$r['order']['status'], $r['user']['accounts'][0]['subscription']['state']]);
        // заплатил и по первой странице: деньги не пропадают, срок складывается
        $this->bankNotice($first)->assertOk();
        $this->assertSame('2027-04-12 10:00:00', DB::table('users')->where('name', 'payer')->value('paid_until'));
        // банк молчит - ответ всё равно есть
        $third = $this->as($h)->postJson('/v1/orders', ['months' => 1, 'kind' => 'tbank'])->json();
        config(['vampn.tbank.url' => 'https://down.test/v2']);
        Http::fake(['down.test/*' => Http::failedConnection()]);
        $this->as($h)->getJson("/v1/orders/{$third['id']}")->assertOk()->assertJsonPath('order.status', 'created');
        $this->as($h)->postJson('/v1/orders', ['months' => 1, 'kind' => 'tbank'])->assertStatus(502);
    }

    public function test_daily_check_finds_lost_payment_before_turning_keys_off(): void
    {
        $this->bank();
        $this->user('payer', 'payer@example.com', ['paid_until' => Time::db(Time::now()->addHour())]);
        $this->as($this->login('payer@example.com'))->postJson('/v1/orders', ['months' => 1, 'kind' => 'tbank'])->assertOk();
        $this->travel2('+2 hours');
        $this->bankSays = ['Status' => 'CONFIRMED', 'Amount' => 25000];
        $this->artisan('vampn:subscriptions')->assertSuccessful();
        $this->assertSame(1, (int) DB::table('users')->where('name', 'payer')->value('active'));
        $this->assertNotContains('del', $this->vampn->subs());
    }

    public function test_refund_takes_period_back(): void
    {
        $this->bank();
        $this->user('payer', 'payer@example.com');
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $o = $this->as($this->login('payer@example.com'))->postJson('/v1/orders', ['months' => 1, 'kind' => 'tbank'])->json();
        $this->bankNotice($o)->assertOk();
        $this->as($this->login('boss@example.com'))->postJson("/v1/admin/orders/{$o['id']}/reject", [])->assertStatus(409);   // возврат делают в банке
        $this->bankNotice($o, 'REFUNDED')->assertOk();
        $u = DB::table('users')->where('name', 'payer')->first();
        $this->assertSame([0, null, 'payment_rejected'], [(int) $u->active, $u->paid_until, $u->revoked_reason]);
        $this->assertSame('vampn: деньги возвращены', end($this->mailer->texts)[1]);
        $mails = count($this->mailer->texts);
        $this->bankNotice($o, 'REFUNDED')->assertOk();
        $this->bankNotice($o)->assertOk();   // запоздавшее «оплачено» после возврата ничего не включает
        $this->assertSame([0, $mails], [(int) DB::table('users')->where('name', 'payer')->value('active'), count($this->mailer->texts)]);
    }

    public function test_receipt_for_tax_goes_to_bank_when_cash_desk_is_set(): void
    {
        $this->bank();
        config(['vampn.tbank.taxation' => 'usn_income']);
        $this->user('payer', 'payer@example.com');
        $this->as($this->login('payer@example.com'))->postJson('/v1/orders', ['months' => 1, 'kind' => 'tbank'])->assertOk();
        Http::assertSent(fn ($r) => str_ends_with($r->url(), '/Init') && $r['Receipt']['Email'] === 'payer@example.com' && $r['Receipt']['Taxation'] === 'usn_income'
            && $r['Receipt']['Items'][0]['Amount'] === 25000 && $r['Token'] === app(Tbank::class)->token($r->data()));
    }

    /** Примеры подписи из документации банка. */
    public function test_signature_matches_bank_documentation(): void
    {
        config(['vampn.tbank.password' => '11111111111111']);
        $this->assertSame('72dd466f8ace0a37a1f740ce5fb78101712bc0665d91a8108c7c8a0ccd426db2', app(Tbank::class)->token(['TerminalKey' => 'MerchantTerminalKey',
            'Amount' => 19200, 'OrderId' => '00000', 'Description' => 'Подарочная карта на 1000 рублей', 'Receipt' => ['Email' => 'a@test.ru']]));
    }

    public function test_old_receipt_opens_and_is_checked(): void
    {
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $id = $this->oldOrder($this->user('payer', 'payer@example.com', ['active' => 0, 'revoked_reason' => 'awaiting_payment']), 'payer@example.com');
        $dir = (string) config('vampn.receipts_dir');
        @mkdir($dir, 0700, true);
        $path = $dir.'/order-1-a.png';
        file_put_contents($path, self::PNG);
        $ha = $this->login('boss@example.com');
        $this->assertSame(self::PNG, $this->as($ha)->get("/v1/admin/orders/$id/receipt")->assertOk()->getContent());
        // команда закрывает чек, который лежал открытым; повтор ничего не портит
        $this->artisan('vampn:seal-receipts')->assertSuccessful();
        $this->assertStringNotContainsString(self::PNG, file_get_contents($path));
        $this->artisan('vampn:seal-receipts')->assertSuccessful();
        $this->assertSame(self::PNG, $this->as($ha)->get("/v1/admin/orders/$id/receipt")->assertOk()->getContent());
        $this->as($ha)->postJson("/v1/admin/orders/$id/verify")->assertOk()->assertJson(['status' => 'verified', 'checked_by' => 'boss@example.com', 'period_until' => '2027-01-12T10:00:00Z']);
        $this->assertContains(['add', 'payer payer@example.com'], $this->vampn->calls);
        $this->as($ha)->postJson("/v1/admin/orders/$id/verify")->assertStatus(409);
        $this->as($this->login('payer@example.com'))->getJson('/v1/admin/orders')->assertStatus(403);
    }

    public function test_reject_turns_keys_off_but_keeps_login(): void
    {
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $id = $this->oldOrder($this->user('payer', 'payer@example.com', ['paid_until' => '2027-01-12 10:00:00']), 'payer@example.com',
            ['period_from' => '2026-12-12 10:00:00', 'period_until' => '2027-01-12 10:00:00']);
        $this->as($this->login('boss@example.com'))->postJson("/v1/admin/orders/$id/reject", ['reason' => 'нет перевода'])->assertOk()->assertJson(['status' => 'rejected']);
        $u = DB::table('users')->where('name', 'payer')->first();
        $this->assertSame([0, 'payment_rejected', null], [(int) $u->active, $u->revoked_reason, $u->paid_until]);
        $this->assertContains(['del', 'payer'], $this->vampn->calls);
        $this->assertSame('vampn: оплата не подтверждена', end($this->mailer->texts)[1]);
        $this->as($this->login('payer@example.com'))->getJson('/v1/me')->assertOk()->assertJsonPath('accounts.0.subscription.state', 'suspended');
    }

    public function test_rejected_unchecked_receipt_keeps_paid_period(): void
    {
        $until = Time::db(Time::now()->addDays(20));
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $id = $this->oldOrder($this->user('payer', 'payer@example.com', ['paid_until' => $until]), 'payer@example.com');
        $this->as($this->login('boss@example.com'))->postJson("/v1/admin/orders/$id/reject", ['reason' => 'нет перевода'])->assertOk();
        $u = DB::table('users')->where('name', 'payer')->first();
        $this->assertSame([1, $until], [(int) $u->active, $u->paid_until]);
        $this->assertStringNotContainsString('тключ', end($this->mailer->texts)[2]);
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
        $this->bank();
        $this->as($h)->postJson('/v1/orders', ['months' => 1, 'kind' => 'tbank'])->assertStatus(400);
        $this->as($ha)->postJson('/v1/orders', ['months' => 1, 'kind' => 'tbank'])->assertStatus(400);
    }
}
