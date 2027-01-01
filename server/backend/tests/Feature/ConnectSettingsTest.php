<?php

namespace Tests\Feature;

use App\Services\AdminOps;
use App\Support\ApiError;
use App\Support\Settings;
use App\Support\Time;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Настройки подключения из админки: регистрация, число ключей, сервер; выпуск доступа владельцем. */
class ConnectSettingsTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
    }

    public function test_defaults_keep_current_behaviour(): void
    {
        $this->assertSame(['1', '3', '0'], array_map([Settings::class, 'get'], ['self_signup', 'key_limit', 'new_key_cell']));
        $this->expectException(\InvalidArgumentException::class);
        Settings::set('key_limit', 'whatever');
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
        // письмо - только новым людям, один раз, и ключа в нём нет
        $this->assertSame([['mama@example.com', 'vampn: вам открыт доступ'], ['sasha@example.com', 'vampn: вам открыт доступ']],
            array_map(fn ($t) => [$t[0], $t[1]], $this->mailer->texts));
        $this->assertStringContainsString('на сайте vampn.ru', $this->mailer->texts[0][2]);
        $this->assertStringNotContainsString('vpn://', $this->mailer->texts[0][2]);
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
