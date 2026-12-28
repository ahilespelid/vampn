<?php

namespace Tests\Feature;

use App\Support\Time;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Суперадмин управляет людьми: срок подписки, «без подписки», снятие подписки, новые ключи, ключ человека. */
class AdminPeopleTest extends TestCase
{
    private string $ha;

    protected function setUp(): void
    {
        parent::setUp();
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $this->user('ivan', 'ivan@example.com', ['cell' => 2]);
        $this->user('ivan2', 'ivan@example.com', ['cell' => 2]);
        $this->ha = $this->login('boss@example.com');
    }

    private function row(string $name): object
    {
        return DB::table('users')->where('name', $name)->first();
    }

    public function test_extend_from_now_then_from_end_and_reactivate(): void
    {
        $r = $this->as($this->ha)->patchJson('/v1/admin/users/ivan', ['extend_months' => 1])->assertOk()->json();
        $this->assertSame('active', $r['subscription']['state']);
        $this->assertSame('2027-01-12 10:00:00', $this->row('ivan')->paid_until);
        $this->assertSame('2027-01-12 10:00:00', $this->row('ivan2')->paid_until);   // срок - про человека
        $this->as($this->ha)->patchJson('/v1/admin/users/ivan2', ['extend_months' => 3])->assertOk();
        $this->assertSame('2027-04-12 10:00:00', $this->row('ivan')->paid_until);
        $ev = DB::table('user_events')->where('event', 'subscription_changed')->orderByDesc('id')->first();
        $this->assertSame(['до 12.01.2027 13:00', 'до 12.04.2027 13:00'], [$ev->old_value, $ev->new_value]);

        // ключ, отключённый за неоплату, после продления включается (vampn add)
        DB::table('users')->where('name', 'ivan2')->update(['active' => 0, 'revoked_reason' => 'subscription_expired', 'revoked_at' => Time::db(Time::now())]);
        $this->as($this->ha)->patchJson('/v1/admin/users/ivan', ['extend_months' => 1])->assertOk()->assertJsonFragment(['ключ ivan2 включён']);
        $this->assertSame(1, (int) $this->row('ivan2')->active);
        $this->assertContains(['add', 'ivan2 ivan@example.com'], $this->vampn->calls);
    }

    public function test_paid_until_date_clear_and_validation(): void
    {
        $this->as($this->ha)->patchJson('/v1/admin/users/ivan', ['paid_until' => '2027-03-01'])->assertOk();
        $this->assertSame('2027-03-01 20:59:59', $this->row('ivan')->paid_until);   // конец дня по Москве
        $this->as($this->ha)->patchJson('/v1/admin/users/ivan', ['paid_until' => '2026-12-01'])->assertStatus(400);
        $this->as($this->ha)->patchJson('/v1/admin/users/ivan', ['paid_until' => 'когда-нибудь'])->assertStatus(400);
        $this->as($this->ha)->patchJson('/v1/admin/users/ivan', ['paid_until' => '2027-05-01', 'extend_months' => 1])->assertStatus(400);
        $this->as($this->ha)->patchJson('/v1/admin/users/ivan', ['extend_months' => 37])->assertStatus(422);
        // без поля срок не трогается, с null - снимается («без срока», ключи работают)
        $this->as($this->ha)->patchJson('/v1/admin/users/ivan', ['role' => 'user'])->assertOk();
        $this->assertNotNull($this->row('ivan')->paid_until);
        $r = $this->as($this->ha)->patchJson('/v1/admin/users/ivan', ['paid_until' => null])->assertOk()->json();
        $this->assertSame('unpaid', $r['subscription']['state']);
        $this->assertNull($this->row('ivan2')->paid_until);
        $this->assertSame(1, (int) $this->row('ivan')->active);
    }

    public function test_cancel_subscription_suspends_keys_and_mails(): void
    {
        DB::table('users')->where('email', 'ivan@example.com')->update(['subscription_exempt' => 1]);
        $this->as($this->ha)->patchJson('/v1/admin/users/boss', ['cancel_subscription' => true])->assertStatus(409);
        $r = $this->as($this->ha)->patchJson('/v1/admin/users/ivan', ['cancel_subscription' => true])->assertOk()->json();
        $this->assertSame('suspended', $r['subscription']['state']);
        foreach (['ivan', 'ivan2'] as $n) {
            $row = $this->row($n);
            $this->assertSame([0, 'subscription_expired', 0], [(int) $row->active, $row->revoked_reason, (int) $row->subscription_exempt]);
        }
        $this->assertContains(['del', 'ivan'], $this->vampn->calls);
        $this->assertContains(['del', 'ivan2'], $this->vampn->calls);
        $mail = end($this->mailer->texts);
        $this->assertSame(['ivan@example.com', 'vampn: подписка снята'], [$mail[0], $mail[1]]);
        // войти и оплатить он может: отключённые за неоплату ключи остаются его ключами
        $this->postJson('/v1/auth/request', ['email' => 'ivan@example.com'])->assertOk();
        $this->assertSame('ivan@example.com', end($this->mailer->codes)[0]);
    }

    public function test_new_key_for_person_inherits_subscription_and_name_rule(): void
    {
        DB::table('users')->where('email', 'ivan@example.com')->update(['subscription_exempt' => 1, 'paid_until' => '2027-02-01 00:00:00']);
        $this->as($this->ha)->getJson('/v1/admin/users/suggest-name?email=IVAN@example.com')->assertOk()->assertExactJson(['name' => 'ivan3']);
        $this->as($this->ha)->getJson('/v1/admin/users/suggest-name?email=new@example.com')->assertOk()->assertExactJson(['name' => null]);
        $this->as($this->ha)->postJson('/v1/admin/users', ['name' => 'ivan3', 'email' => 'ivan@example.com', 'cell' => 0])->assertOk()->assertJson(['placed' => true]);
        $this->assertContains(['add', 'ivan3 ivan@example.com'], $this->vampn->calls);
        $row = $this->row('ivan3');
        $this->assertSame([1, '2027-02-01 00:00:00'], [(int) $row->subscription_exempt, $row->paid_until]);
        // новый человек - без подписки и срока
        $this->as($this->ha)->postJson('/v1/admin/users', ['name' => 'olga', 'email' => 'olga@example.com', 'role' => 'admin', 'cell' => 2])->assertOk();
        $this->assertSame(['admin', 0, null], [$this->row('olga')->role, (int) $this->row('olga')->subscription_exempt, $this->row('olga')->paid_until]);
    }

    public function test_key_link_reissue_for_any_person_and_no_key_mail(): void
    {
        $k = $this->as($this->ha)->getJson('/v1/admin/users/ivan/key')->assertOk()->json();
        $this->assertSame(['ivan', 'vampn2-ivan', 'vpn://TESTLINK', null], [$k['name'], $k['profile'], $k['link'], $k['with_friend']]);
        $this->assertStringContainsString('PrivateKey', $k['conf']);
        $this->as($this->ha)->postJson('/v1/admin/users/ivan/resend')->assertStatus(409);   // ключи по почте не ходят
        $this->assertNotContains(['resend', 'ivan'], $this->vampn->calls);
        $this->as($this->ha)->postJson('/v1/admin/users/ivan/reissue')->assertOk();
        $this->assertContains(['reissue', 'ivan'], $this->vampn->calls);
        $this->as($this->ha)->getJson('/v1/admin/users/nobody/key')->assertStatus(404);
        $this->as($this->ha)->patchJson('/v1/admin/users/ivan', ['active' => false])->assertOk();
        $this->as($this->ha)->postJson('/v1/admin/users/ivan/resend')->assertStatus(409);
        $hu = $this->login('ivan@example.com');
        $this->as($hu)->getJson('/v1/admin/users/ivan2/key')->assertStatus(403);
    }
}
