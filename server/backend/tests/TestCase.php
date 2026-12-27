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
