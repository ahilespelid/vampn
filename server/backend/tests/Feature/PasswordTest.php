<?php

namespace Tests\Feature;

use App\Support\Time;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/** Вход по почте и паролю, новый пароль по коду, защита от перебора. */
class PasswordTest extends TestCase
{
    private const MAIL = 'griga@example.com';
    private const PASS = 'zima-2026-ok';

    private function signIn(string $password, string $email = self::MAIL, array $more = [], string $ip = '198.51.100.1'): TestResponse
    {
        return $this->withHeader('X-Forwarded-For', $ip)->postJson('/v1/auth/login', ['email' => $email, 'password' => $password] + $more);
    }

    /** Новый пароль: код на почту и вход с ним. */
    private function setPassword(string $password, string $email = self::MAIL): string
    {
        $this->postJson('/v1/auth/request', ['email' => $email])->assertOk();
        return $this->postJson('/v1/auth/verify', ['email' => $email, 'code' => end($this->mailer->codes)[1], 'password' => $password])
            ->assertOk()->json('token');
    }

    public function test_register_with_password_then_login_without_code(): void
    {
        $this->postJson('/v1/buy/request', ['email' => 'New@example.com'])->assertOk();
        $this->postJson('/v1/buy/verify', ['email' => 'New@example.com', 'code' => $this->mailer->codes[0][1], 'password' => self::PASS])->assertOk();
        $token = $this->signIn(self::PASS, ' NEW@example.com')->assertOk()->json('token');
        $this->assertSame('new@example.com', $this->as($token)->getJson('/v1/me')->assertOk()->json('email'));
        $this->assertCount(1, $this->mailer->codes);   // для входа письмо не понадобилось
        $hash = DB::table('login_passwords')->value('hash');
        $this->assertStringNotContainsString(self::PASS, $hash);
        $this->assertStringStartsWith('$2y$', $hash);
    }

    public function test_wrong_unknown_and_unset_password_answer_the_same(): void
    {
        $this->user('griga', self::MAIL);
        $this->user('old', 'old@example.com');
        $this->setPassword(self::PASS);
        $wrong = $this->signIn('не-тот-пароль')->assertStatus(401);
        $this->assertSame('invalid_password', $wrong->json('error'));
        $this->assertSame($wrong->json(), $this->signIn('не-тот-пароль', 'nobody@example.com')->assertStatus(401)->json());
        $this->assertSame($wrong->json(), $this->signIn('не-тот-пароль', 'old@example.com')->assertStatus(401)->json());
        $this->assertCount(1, $this->mailer->codes);
    }

    public function test_reset_replaces_password_and_closes_other_sessions(): void
    {
        $this->user('griga', self::MAIL);
        $old = $this->setPassword(self::PASS);
        $this->travel2('+1 hour');
        $new = $this->setPassword('drugoy7');
        $this->as($old)->getJson('/v1/me')->assertStatus(401);
        $this->as($new)->getJson('/v1/me')->assertOk();
        $this->signIn(self::PASS)->assertStatus(401);
        $this->signIn('drugoy7')->assertOk();
    }

    public function test_first_password_keeps_sessions_of_people_who_logged_in_by_code(): void
    {
        $this->user('griga', self::MAIL);
        $old = $this->login(self::MAIL);
        $this->setPassword(self::PASS);
        $this->as($old)->getJson('/v1/me')->assertOk();
    }

    public function test_reset_for_unknown_mail_creates_nothing(): void
    {
        $this->postJson('/v1/auth/request', ['email' => 'nobody@example.com'])->assertOk();
        $this->postJson('/v1/auth/verify', ['email' => 'nobody@example.com', 'code' => '1234', 'password' => self::PASS])->assertStatus(401);
        $this->assertSame(0, DB::table('login_passwords')->count());
        $this->assertSame(0, DB::table('users')->count());
    }

    public function test_weak_password_does_not_spend_the_code(): void
    {
        $this->user('griga', self::MAIL);
        $this->postJson('/v1/auth/request', ['email' => self::MAIL])->assertOk();
        $code = $this->mailer->codes[0][1];
        foreach (['ab12', 'пароль123', 'zима2026', "ab123\n", 'ab 123'] as $bad) {
            $r = $this->postJson('/v1/auth/verify', ['email' => self::MAIL, 'code' => $code, 'password' => $bad])->assertStatus(422);
            $this->assertSame('weak_password', $r->json('error'), $bad);
        }
        $this->postJson('/v1/auth/verify', ['email' => self::MAIL, 'code' => $code, 'password' => self::PASS])->assertOk();
    }

    public function test_simple_password_and_forgotten_layout(): void
    {
        $this->user('griga', self::MAIL);
        $this->setPassword('qwe12');
        $this->assertNull(\App\Support\Security::weakPassword('ivan@mail.ru'));   // пароль как почта: без цифр, с @
        $this->assertNull(\App\Support\Security::weakPassword('abcdefgh'));
        $this->signIn('йцу12')->assertOk();   // те же клавиши в русской раскладке
        $this->signIn('йцу13')->assertStatus(401);
        // прежний пароль с кириллицей продолжает работать
        DB::table('login_passwords')->update(['hash' => \App\Support\Security::hashPassword('зима-2026')]);
        $this->signIn('зима-2026')->assertOk();
    }

    public function test_wrong_code_does_not_set_password(): void
    {
        $this->user('griga', self::MAIL);
        $this->postJson('/v1/auth/request', ['email' => self::MAIL]);
        $bad = $this->mailer->codes[0][1] === '0000' ? '1111' : '0000';
        $this->postJson('/v1/auth/verify', ['email' => self::MAIL, 'code' => $bad, 'password' => self::PASS])->assertStatus(401);
        $this->assertSame(0, DB::table('login_passwords')->count());
    }

    public function test_guessing_is_paused_but_owner_still_gets_in(): void
    {
        $this->user('griga', self::MAIL);
        $this->setPassword(self::PASS);
        for ($i = 0; $i < 10; $i++) {
            $this->signIn("перебор-{$i}")->assertStatus(401);
        }
        $r = $this->signIn(self::PASS)->assertStatus(429);
        $this->assertSame('locked', $r->json('error'));
        $this->assertSame(900, $r->json('retry_after'));
        $this->signIn(self::PASS, ip: '203.0.113.9')->assertOk();   // хозяин с другого адреса входит
        $this->login(self::MAIL);                                   // и по коду тоже
        $this->travel2('+16 minutes');
        $this->signIn(self::PASS)->assertOk();
    }

    public function test_guessing_from_many_addresses_is_paused(): void
    {
        $this->user('griga', self::MAIL);
        $this->setPassword(self::PASS);
        for ($i = 0; $i < 50; $i++) {
            $this->signIn('перебор', ip: "203.0.113.{$i}")->assertStatus(401);
        }
        $this->signIn('перебор', ip: '203.0.113.200')->assertStatus(429);
    }

    public function test_admin_needs_code_after_password(): void
    {
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $this->setPassword(self::PASS, 'boss@example.com');
        $this->mailer->codes = [];
        $r = $this->signIn(self::PASS, 'boss@example.com')->assertOk();
        $this->assertTrue($r->json('code_required'));
        $this->assertNull($r->json('token'));
        $this->assertCount(1, $this->mailer->codes);
        $code = $this->mailer->codes[0][1];
        $this->signIn('не-тот-пароль', 'boss@example.com', ['code' => $code])->assertStatus(401);
        $bad = $code === '0000' ? '1111' : '0000';
        $this->assertSame('invalid_code', $this->signIn(self::PASS, 'boss@example.com', ['code' => $bad])->assertStatus(401)->json('error'));
        $this->assertNotEmpty($this->signIn(self::PASS, 'boss@example.com', ['code' => $code])->assertOk()->json('token'));
    }

    public function test_removed_person_cannot_login_by_password(): void
    {
        $this->user('griga', self::MAIL);
        $this->setPassword(self::PASS);
        DB::table('users')->update(['active' => 0, 'revoked_reason' => 'removed']);
        $this->signIn(self::PASS)->assertStatus(401);
    }

    public function test_session_lives_while_app_is_used(): void
    {
        $this->user('griga', self::MAIL);
        $token = $this->login(self::MAIL);
        $this->assertSame(Time::iso(Time::now()->addDays(30)), $this->as($token)->getJson('/v1/me')->json('expires_at'));
        for ($i = 0; $i < 3; $i++) {
            $this->travel2('+20 days');
            $this->assertSame(Time::iso(Time::now()->addDays(30)), $this->as($token)->getJson('/v1/me')->assertOk()->json('expires_at'));
        }
        $this->travel2('+31 days');
        $this->as($token)->getJson('/v1/me')->assertStatus(401);
    }
}
