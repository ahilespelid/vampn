<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class AuthTest extends TestCase
{
    public function test_health(): void
    {
        $this->getJson('/health')->assertOk()->assertExactJson(['ok' => true]);
    }

    public function test_login_by_code_and_me(): void
    {
        $this->user('griga', 'griga@example.com', ['cell' => 2]);
        $token = $this->login('GRIGA@example.com ');
        $me = $this->as($token)->getJson('/v1/me')->assertOk()->json();
        $this->assertSame('griga@example.com', $me['email']);
        $this->assertSame('user', $me['role']);
        $this->assertSame('griga', $me['accounts'][0]['name']);
        $this->assertSame('vampn2-griga', $me['accounts'][0]['profile']);
        $this->assertSame('unpaid', $me['accounts'][0]['subscription']['state']);
        $this->assertNull($me['shared_key']);
        $this->assertSame(0, $me['offers']);
        $this->assertSame([], $me['lent']);
    }

    public function test_unknown_email_gets_no_letter_but_same_answer(): void
    {
        $this->postJson('/v1/auth/request', ['email' => 'nobody@example.com'])->assertOk()->assertExactJson(['ok' => true, 'resend_in' => 30]);
        $this->assertSame([], $this->mailer->codes);
        $this->assertSame(1, DB::table('login_codes')->count());
    }

    public function test_mail_with_typo_in_domain_gets_no_code(): void
    {
        foreach (['ivan@mail..ru', 'ivan@.ru', 'ivan@mail'] as $bad) {
            $this->postJson('/v1/buy/request', ['email' => $bad])->assertOk();
        }
        $this->assertSame([], $this->mailer->codes);
        $this->postJson('/v1/buy/request', ['email' => 'ivan@post.mail.ru'])->assertOk();
        $this->assertCount(1, $this->mailer->codes);
    }

    public function test_wrong_code_counts_attempts_then_locks(): void
    {
        $this->user('griga', 'griga@example.com');
        $this->postJson('/v1/auth/request', ['email' => 'griga@example.com'])->assertOk();
        $code = $this->mailer->codes[0][1];
        $bad = $code === '0000' ? '1111' : '0000';
        $r = $this->postJson('/v1/auth/verify', ['email' => 'griga@example.com', 'code' => $bad])->assertStatus(401);
        $this->assertSame('invalid_code', $r->json('error'));
        $this->assertSame(5, $r->json('attempts_left'));
        for ($i = 0; $i < 4; $i++) {
            $this->postJson('/v1/auth/verify', ['email' => 'griga@example.com', 'code' => $bad])->assertStatus(401);
        }
        $r = $this->postJson('/v1/auth/verify', ['email' => 'griga@example.com', 'code' => $bad])->assertStatus(429);
        $this->assertSame('locked', $r->json('error'));
        $this->assertSame('3600', $r->headers->get('Retry-After'));
        $this->postJson('/v1/auth/verify', ['email' => 'griga@example.com', 'code' => $code])->assertStatus(429);
    }

    private function ask(string $path = 'auth', string $email = 'griga@example.com'): int
    {
        return $this->postJson("/v1/{$path}/request", ['email' => $email])->assertOk()->json('resend_in');
    }

    public function test_repeat_sends_same_code_with_growing_pauses(): void
    {
        $this->user('griga', 'griga@example.com');
        $this->assertSame(30, $this->ask());
        $this->travel2('+10 seconds');
        $this->assertSame(20, $this->ask());             // рано: письма нет, но и отказа нет
        $this->assertCount(1, $this->mailer->codes);
        $this->travel2('+20 seconds');
        $this->assertSame(60, $this->ask());
        $this->travel2('+1 minute');
        $this->assertSame(120, $this->ask());
        $this->assertCount(3, $this->mailer->codes);
        $this->assertCount(1, array_unique(array_column($this->mailer->codes, 1)));   // во всех письмах один код
        $this->travel2('+29 minutes');                   // первое письмо шло полчаса и всё равно подошло
        $this->postJson('/v1/auth/verify', ['email' => 'griga@example.com', 'code' => $this->mailer->codes[0][1]])->assertOk();
    }

    public function test_repeat_does_not_give_new_attempts(): void
    {
        $this->user('griga', 'griga@example.com');
        $this->ask();
        $bad = $this->mailer->codes[0][1] === '0000' ? '1111' : '0000';
        for ($i = 0; $i < 5; $i++) {
            $this->postJson('/v1/auth/verify', ['email' => 'griga@example.com', 'code' => $bad])->assertStatus(401);
        }
        $this->travel2('+1 minute');
        $this->ask();
        $this->postJson('/v1/auth/verify', ['email' => 'griga@example.com', 'code' => $bad])->assertStatus(429);
    }

    public function test_old_code_is_replaced_by_new(): void
    {
        $this->user('griga', 'griga@example.com');
        $this->ask();
        $this->travel2('+31 minutes');
        $this->assertSame(30, $this->ask());
        $this->assertSame(2, DB::table('login_codes')->count());
        $this->postJson('/v1/auth/verify', ['email' => 'griga@example.com', 'code' => $this->mailer->codes[1][1]])->assertOk();
    }

    public function test_registration_right_after_login_attempt_gets_letter(): void
    {
        $this->ask('auth', 'new@example.com');           // «забыли пароль» с незнакомой почтой: письма нет
        $this->assertSame([], $this->mailer->codes);
        $this->ask('buy', 'new@example.com');            // сразу после этого регистрация: письмо уходит без ожидания
        $this->assertCount(1, $this->mailer->codes);
        $this->postJson('/v1/buy/verify', ['email' => 'new@example.com', 'code' => $this->mailer->codes[0][1]])->assertOk();
    }

    public function test_session_hash_compatible_with_old_api(): void
    {
        // токен хранится как sha256, код - как HMAC-SHA256(API_SECRET, "почта:код"): как у прежнего API
        $this->user('griga', 'griga@example.com');
        $token = $this->login('griga@example.com');
        $this->assertSame(1, DB::table('sessions')->where('token_hash', hash('sha256', $token))->count());
        $this->assertSame(43, strlen($token));
        $row = DB::table('login_codes')->first();
        $this->assertSame(hash_hmac('sha256', 'griga@example.com:'.$this->mailer->codes[0][1], 'test-secret'), $row->code_hash);
    }

    public function test_logout_and_bad_token(): void
    {
        $this->user('griga', 'griga@example.com');
        $token = $this->login('griga@example.com');
        $this->as($token)->postJson('/v1/auth/logout')->assertOk();
        $this->as($token)->getJson('/v1/me')->assertStatus(401)->assertJson(['error' => 'unauthorized']);
        $this->withHeaders(['Authorization' => ''])->getJson('/v1/me')->assertStatus(401)->assertJson(['message' => 'нужен вход']);
    }

    public function test_device_on_login_and_register(): void
    {
        $this->user('griga', 'griga@example.com');
        $this->postJson('/v1/auth/request', ['email' => 'griga@example.com']);
        $token = $this->postJson('/v1/auth/verify', ['email' => 'griga@example.com', 'code' => $this->mailer->codes[0][1],
            'device' => ['platform' => 'ios', 'name' => 'iPhone', 'push_token' => 'ExponentPushToken[abc]']])->assertOk()->json('token');
        $this->assertSame(1, DB::table('devices')->count());
        $this->as($token)->postJson('/v1/devices', ['platform' => 'android'])->assertStatus(400);
        $id = $this->as($token)->postJson('/v1/devices', ['platform' => 'android', 'push_token' => 'ExponentPushToken[abc]'])->assertOk()->json('id');
        $this->assertSame('android', DB::table('devices')->find($id)->platform);
    }

    public function test_validation_error_shape(): void
    {
        $r = $this->postJson('/v1/auth/request', [])->assertStatus(422);
        $this->assertSame('validation', $r->json('error'));
        $this->assertIsArray($r->json('detail'));
    }

    public function test_buy_creates_pending_account_with_pretty_name(): void
    {
        $this->postJson('/v1/buy/request', ['email' => 'new@example.com'])->assertOk();
        $this->assertCount(1, $this->mailer->codes);
        $r = $this->postJson('/v1/buy/verify', ['email' => 'new@example.com', 'code' => $this->mailer->codes[0][1]])->assertOk();
        $acc = $r->json('user.accounts.0');
        $this->assertMatchesRegularExpression('/^[a-z]+-[a-z]+(\d\d)?$/', $acc['name']);
        $this->assertSame('pending', $acc['subscription']['state']);
        $u = DB::table('users')->where('email', 'new@example.com')->first();
        $this->assertSame(0, (int) $u->active);
        $this->assertSame('awaiting_payment', $u->revoked_reason);
    }

    public function test_plans(): void
    {
        DB::table('payment_methods')->insert(['kind' => 'alipay', 'bank' => 'Alipay', 'holder_name' => 'X', 'alipay_account' => '+8613800000000']);
        $this->getJson('/v1/plans')->assertOk()->assertExactJson(['plans' => [
            ['months' => 1, 'per_month' => 250, 'total' => 250], ['months' => 3, 'per_month' => 200, 'total' => 600],
            ['months' => 12, 'per_month' => 180, 'total' => 2160]], 'currency' => 'RUB', 'methods' => ['alipay']]);
    }
}
