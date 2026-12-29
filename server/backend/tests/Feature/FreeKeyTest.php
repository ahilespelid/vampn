<?php

namespace Tests\Feature;

use App\Services\AdminOps;
use App\Services\Subscriptions;
use App\Support\Settings;
use App\Support\Subs;
use App\Support\Time;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Бесплатные дни: один ключ, один раз. Новое приложение предлагает их само (trial=ask), в прежних они начинаются при входе. */
class FreeKeyTest extends TestCase
{
    private const MAIL = 'new@example.com';

    protected function setUp(): void
    {
        parent::setUp();
        Settings::set('free_key', '1');
    }

    private function signUp(string $email = self::MAIL, array $more = []): array
    {
        $this->postJson('/v1/buy/request', ['email' => $email])->assertOk();
        return $this->postJson('/v1/buy/verify', ['email' => $email, 'code' => end($this->mailer->codes)[1]] + $more)->assertOk()->json();
    }

    private function row(string $email = self::MAIL): object
    {
        return DB::table('users')->where('email', $email)->orderBy('id')->first();
    }

    public function test_default_is_on(): void
    {
        DB::table('app_settings')->where('name', 'free_key')->delete();
        $this->assertSame('1', Settings::get('free_key'));
    }

    public function test_sign_up_gives_one_working_key_at_once(): void
    {
        $in = $this->signUp();
        $name = $this->row()->name;
        $this->assertSame(['free', null], [$in['user']['accounts'][0]['subscription']['state'], $in['user']['accounts'][0]['subscription']['paid_until']]);
        $this->assertContains(['add', $name.' '.self::MAIL], $this->vampn->calls);
        $h = $this->as($in['token']);
        $h->postJson("/v1/keys/{$name}/link")->assertOk()->assertJsonStructure(['link', 'conf', 'confs']);
        $mine = $h->getJson('/v1/keys/mine')->assertOk()->json();
        $this->assertSame([1, 1, 'free'], [$mine['limit'], $mine['count'], $mine['keys'][0]['state']]);
        // второй ключ и передача - с подпиской
        $h->postJson('/v1/keys/new')->assertStatus(402);
        $h->postJson("/v1/keys/{$name}/share", ['file' => true])->assertStatus(402);
        // заменить свой ключ можно, он остаётся бесплатным и единственным
        $h->postJson('/v1/keys/new', ['replace' => $name])->assertOk();
        $this->assertSame(1, $h->getJson('/v1/keys/mine')->json('count'));
        $h->postJson("/v1/keys/{$name}/link")->assertOk();
        // последний ключ не удаляется
        $h->postJson("/v1/keys/{$name}/delete")->assertOk();   // и единственный: срок остаётся за человеком (KeyDevicesTest)
    }

    public function test_new_app_offers_days_and_person_starts_them(): void
    {
        $in = $this->signUp(more: ['trial' => 'ask']);
        $this->assertSame(['pending', Subs::TRIAL_DAYS], [$in['user']['accounts'][0]['subscription']['state'], $in['user']['trial_days']]);
        $h = $this->as($in['token']);
        $this->assertSame(Subs::TRIAL_DAYS, $h->getJson('/v1/me?trial=ask')->assertOk()->json('trial_days'));
        $this->assertNotContains('add', $this->vampn->subs());
        $u = $h->postJson('/v1/trial/start')->assertOk()->json('user');
        $this->assertSame(['free', null, Time::iso(Time::now()->addDays(Subs::TRIAL_DAYS))], [$u['accounts'][0]['subscription']['state'], $u['trial_days'], $u['accounts'][0]['subscription']['trial_until']]);
        $h->postJson('/v1/trial/start')->assertStatus(409);
        $h->postJson('/v1/keys/'.$this->row()->name.'/link')->assertOk();
    }

    public function test_days_end_once_and_for_all(): void
    {
        $in = $this->signUp();
        $name = $this->row()->name;
        $subs = app(Subscriptions::class);
        $this->travel2('+'.(Subs::TRIAL_DAYS - Subs::REMIND_DAYS - 1).' days');
        $this->assertSame([0, 0], $subs->tick(Time::now()));
        $this->travel2('+30 hours');
        $this->assertSame([1, 0], $subs->tick(Time::now()));   // осталось меньше трёх дней: одно письмо
        $this->assertSame([0, 0], $subs->tick(Time::now()));
        $this->travel2('+'.Subs::REMIND_DAYS.' days');
        $this->assertSame([0, 1], $subs->tick(Time::now()));   // и второе - когда VPN отключился
        $this->assertSame(['vampn: бесплатные дни заканчиваются', 'vampn: бесплатные дни закончились'],
            array_values(array_filter(array_column($this->mailer->texts, 1), fn ($s) => str_contains($s, 'бесплатные дни'))));
        $this->assertSame([0, 'subscription_expired'], [(int) $this->row()->active, $this->row()->revoked_reason]);
        $h = $this->as($this->login(self::MAIL));
        $this->assertSame(['suspended', null], [$h->getJson('/v1/me')->json('accounts.0.subscription.state'), $h->getJson('/v1/me')->json('trial_days')]);
        $h->postJson('/v1/trial/start')->assertStatus(409);
        $subs->open(self::MAIL, 1, Time::now());   // оплатил - тот же ключ снова работает
        $this->assertSame('active', $h->getJson('/v1/me')->json('accounts.0.subscription.state'));
        $this->travel2('+40 days');
        $subs->tick(Time::now());
        $this->assertSame(0, (int) DB::table('users')->where('name', $name)->value('active'));
    }

    public function test_replacing_the_key_does_not_prolong_days(): void
    {
        $in = $this->signUp();
        $this->as($in['token'])->postJson('/v1/keys/new', ['replace' => $this->row()->name])->assertOk();
        $this->travel2('+'.(Subs::TRIAL_DAYS + 1).' days');
        app(Subscriptions::class)->tick(Time::now());
        $this->assertSame(0, DB::table('users')->where('email', self::MAIL)->where('active', 1)->count());
    }

    public function test_earlier_free_keys_stay_without_term(): void
    {
        $this->user('old', 'old@example.com', ['free' => 1]);
        $this->travel2('+400 days');
        app(Subscriptions::class)->tick(Time::now());
        $this->assertSame('free', $this->as($this->login('old@example.com'))->getJson('/v1/me')->json('accounts.0.subscription.state'));
    }

    public function test_forever_gives_five_keys_without_payment(): void
    {
        $in = $this->signUp(more: ['trial' => 'ask']);
        $name = $this->row()->name;
        app(AdminOps::class)->patchUser($name, ['subscription_exempt' => true], 'boss@example.com');
        $h = $this->as($in['token']);
        $this->assertSame(['exempt', null], [$h->getJson('/v1/me?trial=ask')->json('accounts.0.subscription.state'), $h->getJson('/v1/me?trial=ask')->json('trial_days')]);
        $this->assertSame(5, $h->getJson('/v1/keys/mine')->json('limit'));
        foreach (range(2, 5) as $_) {
            $h->postJson('/v1/keys/new')->assertOk();
        }
        $h->postJson('/v1/keys/new')->assertStatus(409);
        $this->travel2('+900 days');
        app(Subscriptions::class)->tick(Time::now());
        $this->assertSame(5, DB::table('users')->where('email', self::MAIL)->where('active', 1)->count());
        app(AdminOps::class)->patchUser($name, ['cancel_subscription' => true], 'boss@example.com');
        $this->assertSame(0, DB::table('users')->where('email', self::MAIL)->where('active', 1)->count());
    }

    public function test_forever_by_mail_does_not_make_second_key(): void
    {
        $this->signUp(more: ['trial' => 'ask']);
        app(AdminOps::class)->issueAccess(self::MAIL, null, null, 0, 'boss@example.com');
        $this->assertSame([1, 1], [DB::table('users')->where('email', self::MAIL)->count(), (int) $this->row()->active]);
    }

    public function test_second_login_does_not_issue_again(): void
    {
        $this->signUp();
        $this->signUp();
        $this->login(self::MAIL);
        $this->assertCount(1, array_filter($this->vampn->subs(), fn ($s) => $s === 'add'));
        $this->assertSame(1, DB::table('users')->where('email', self::MAIL)->count());
    }

    public function test_key_is_on_even_if_vampn_is_silent(): void
    {
        $this->vampn->fail = ['add'];
        $this->assertSame('free', $this->signUp()['user']['accounts'][0]['subscription']['state']);
        $this->assertSame([1, null], [(int) $this->row()->active, $this->row()->revoked_reason]);
    }

    public function test_who_waited_for_payment_gets_it_on_opening_the_app(): void
    {
        Settings::set('free_key', '0');
        $in = $this->signUp();
        $this->assertSame('pending', $in['user']['accounts'][0]['subscription']['state']);
        Settings::set('free_key', '1');
        $this->assertSame('free', $this->as($in['token'])->getJson('/v1/me')->assertOk()->json('accounts.0.subscription.state'));
    }

    public function test_expired_and_removed_people_do_not_get_it(): void
    {
        foreach (['subscription_expired', 'payment_rejected'] as $i => $why) {
            $this->user("gone{$i}", "gone{$i}@example.com", ['active' => 0, 'revoked_reason' => $why]);
            $this->login("gone{$i}@example.com");
            $this->assertSame(0, (int) $this->row("gone{$i}@example.com")->active);
        }
        $this->assertNotContains('add', $this->vampn->subs());
    }

    public function test_subscription_opens_more_keys_and_all_stop_after_it(): void
    {
        $in = $this->signUp();
        $name = $this->row()->name;
        app(Subscriptions::class)->open(self::MAIL, 1, Time::now());
        $h = $this->as($in['token']);
        $this->assertSame([3, 'active'], [$h->getJson('/v1/keys/mine')->json('limit'), $h->getJson('/v1/me')->json('accounts.0.subscription.state')]);
        $second = $h->postJson('/v1/keys/new')->assertOk()->json('name');
        $this->travel2('+40 days');
        app(Subscriptions::class)->tick(Time::now());
        $this->assertSame([0, 0], [(int) DB::table('users')->where('name', $name)->value('active'), (int) DB::table('users')->where('name', $second)->value('active')]);
    }

    public function test_owner_opens_full_access_without_second_key(): void
    {
        $this->signUp();
        app(AdminOps::class)->issueAccess(self::MAIL, null, null, 0, 'boss@example.com');
        $this->assertSame(1, DB::table('users')->where('email', self::MAIL)->count());
        $this->assertSame(1, (int) $this->row()->subscription_exempt);
    }
}
