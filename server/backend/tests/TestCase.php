<?php

namespace Tests;

use App\Services\Mailer;
use App\Services\Push;
use App\Services\Vampn;
use App\Support\Time;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\Support\FakeMailer;
use Tests\Support\FakePush;
use Tests\Support\FakeVampn;

abstract class TestCase extends BaseTestCase
{
    use RefreshDatabase;

    protected FakeVampn $vampn;
    protected FakeMailer $mailer;
    protected FakePush $push;

    protected function setUp(): void
    {
        parent::setUp();
        CarbonImmutable::setTestNow(CarbonImmutable::parse('2026-12-12 10:00:00', 'UTC'));
        $this->vampn = new FakeVampn;
        $this->mailer = new FakeMailer;
        $this->push = new FakePush;
        $this->app->instance(Vampn::class, $this->vampn);
        $this->app->instance(Mailer::class, $this->mailer);
        $this->app->instance(Push::class, $this->push);
        \App\Support\Settings::set('free_key', '0');   // по умолчанию в тестах новый человек сначала платит; бесплатный ключ - FreeKeyTest
        config(['vampn.tbank.terminal' => '', 'vampn.tbank.password' => '']);   // оплата закрыта, пока тест не позовёт bank()
        config(['vampn.receipts_dir' => sys_get_temp_dir().'/vampn-receipts-test']);
    }

    protected function tearDown(): void
    {
        CarbonImmutable::setTestNow();
        parent::tearDown();
    }

    protected function travel2(string $modify): void
    {
        CarbonImmutable::setTestNow(Time::now()->modify($modify));
    }

    /** Пользователь (ключ) в базе. */
    protected function user(string $name, string $email, array $f = []): int
    {
        return DB::table('users')->insertGetId($f + ['name' => $name, 'email' => $email, 'role' => 'user', 'active' => 1, 'in_file' => 1,
            'created_at' => Time::db(Time::now())]);
    }

    /** Банк подключён: счета открываются, о платеже отвечает $this->bankSays. */
    protected function bank(): void
    {
        config(['vampn.tbank.terminal' => 'TestDEMO', 'vampn.tbank.password' => 'secret', 'vampn.tbank.url' => 'https://bank.test/v2']);
        Http::fake([
            'bank.test/v2/Init' => fn ($r) => Http::response(['Success' => true, 'ErrorCode' => '0', 'Status' => 'NEW', 'OrderId' => $r['OrderId'], 'Amount' => $r['Amount'],
                'PaymentId' => '9'.substr($r['OrderId'], 6), 'PaymentURL' => 'https://bank.test/pay/'.$r['OrderId']]),
            'bank.test/v2/GetState' => fn ($r) => Http::response(['Success' => true, 'ErrorCode' => '0', 'PaymentId' => $r['PaymentId'], 'OrderId' => 'vampn-'.substr($r['PaymentId'], 1)] + $this->bankSays),
        ]);
    }

    protected array $bankSays = ['Status' => 'NEW', 'Amount' => 0];

    /** Уведомление банка о заказе, подписанное как настоящее. */
    protected function bankNotice(array $order, string $status = 'CONFIRMED', array $over = []): \Illuminate\Testing\TestResponse
    {
        $n = $over + ['TerminalKey' => 'TestDEMO', 'OrderId' => "vampn-{$order['id']}", 'Success' => true, 'Status' => $status, 'PaymentId' => (int) "9{$order['id']}",
            'ErrorCode' => '0', 'Amount' => $order['amount'] * 100, 'Pan' => '430000******0777', 'ExpDate' => '1230', 'Data' => ['Route' => 'ACQ']];
        return $this->postJson('/v1/tbank/notify', $n + ['Token' => app(\App\Services\Tbank::class)->token($n)]);
    }

    /** Вход: код на почту и его проверка, возвращает токен. */
    protected function login(string $email): string
    {
        $this->postJson('/v1/auth/request', ['email' => $email])->assertOk();
        $code = end($this->mailer->codes)[1];
        return $this->postJson('/v1/auth/verify', ['email' => $email, 'code' => $code])->assertOk()->json('token');
    }

    protected function as(string $token): static
    {
        return $this->withHeader('Authorization', 'Bearer '.$token);
    }
}
