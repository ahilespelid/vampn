<?php

namespace Tests\Feature;

use App\Services\AccessCodes;
use App\Support\ApiError;
use App\Support\Time;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Код доступа: человек вводит его вместо оплаты. */
class AccessCodeTest extends TestCase
{
    private function codes(): AccessCodes
    {
        return app(AccessCodes::class);
    }

    /** Новый человек: почта подтверждена, учётка ждёт оплаты. */
    private function newcomer(string $email): string
    {
        $this->postJson('/v1/buy/request', ['email' => $email])->assertOk();
        return $this->postJson('/v1/buy/verify', ['email' => $email, 'code' => end($this->mailer->codes)[1]])->assertOk()->json('token');
    }

    private function person(string $email): object
    {
        return DB::table('users')->where('email', $email)->first();
    }

    public function test_free_code_opens_access_and_issues_key(): void
    {
        $c = $this->codes()->issue('Мама', null, 'boss@example.com');
        $this->assertMatchesRegularExpression('/^VAMP-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/', $c['code']);
        $h = $this->newcomer('mama@example.com');
        $this->assertSame([0, 'awaiting_payment'], [(int) $this->person('mama@example.com')->active, $this->person('mama@example.com')->revoked_reason]);
        // регистр, пробелы и пропущенные дефисы не мешают
        $r = $this->as($h)->postJson('/v1/codes/redeem', ['code' => ' '.strtolower(str_replace('-', ' ', $c['code']))])->assertOk()->json();
        $this->assertSame('exempt', $r['user']['accounts'][0]['subscription']['state']);
        $u = $this->person('mama@example.com');
        $this->assertSame([1, 1], [(int) $u->active, (int) $u->subscription_exempt]);
        $this->assertContains(['add', "{$u->name} mama@example.com"], $this->vampn->calls);
        $row = DB::table('access_codes')->first();
        $this->assertSame('mama@example.com', $row->used_by);
        $this->assertNotNull($row->used_at);
    }

    public function test_code_for_months_counts_from_entry_and_adds_to_paid(): void
    {
        $c = $this->codes()->issue(null, 3, 'boss@example.com');
        $this->travel2('+10 days');
        $h = $this->newcomer('sasha@example.com');
        $this->as($h)->postJson('/v1/codes/redeem', ['code' => $c['code']])->assertOk();
        $this->assertSame('2027-03-22 10:00:00', $this->person('sasha@example.com')->paid_until);
        $more = $this->codes()->issue(null, 1, 'boss@example.com');
        $this->as($h)->postJson('/v1/codes/redeem', ['code' => $more['code']])->assertOk();
        $this->assertSame('2027-04-22 10:00:00', $this->person('sasha@example.com')->paid_until);
    }

    public function test_code_works_once_and_not_after_cancel(): void
    {
        $c = $this->codes()->issue(null, 1, 'boss@example.com');
        $a = $this->newcomer('a@example.com');
        $b = $this->newcomer('b@example.com');
        $this->as($a)->postJson('/v1/codes/redeem', ['code' => $c['code']])->assertOk();
        $this->as($b)->postJson('/v1/codes/redeem', ['code' => $c['code']])->assertStatus(409);
        $this->assertSame(0, (int) $this->person('b@example.com')->active);
        $gone = $this->codes()->issue(null, 1, 'boss@example.com');
        $this->codes()->cancel($gone['id']);
        $this->as($b)->postJson('/v1/codes/redeem', ['code' => $gone['code']])->assertStatus(404);
        $this->expectException(ApiError::class);
        $this->codes()->cancel($c['id']);   // использованный не отменяется
    }

    public function test_same_person_may_repeat_own_code_without_getting_more(): void
    {
        $h = $this->newcomer('again@example.com');
        foreach ([1, null] as $months) {
            $c = app(AccessCodes::class)->issue(null, $months, 'boss@example.com');
            $this->as($h)->postJson('/v1/codes/redeem', ['code' => $c['code']])->assertOk();
            $until = $this->person('again@example.com')->paid_until;
            $this->as($h)->postJson('/v1/codes/redeem', ['code' => $c['code']])->assertOk()->assertJsonPath('months', $months);
            $this->assertSame($until, $this->person('again@example.com')->paid_until);
        }
    }

    public function test_wrong_codes_are_limited(): void
    {
        $h = $this->newcomer('guess@example.com');
        for ($i = 0; $i < 10; $i++) {
            $this->as($h)->postJson('/v1/codes/redeem', ['code' => 'VAMP-2222-222'.(2 + $i % 8)])->assertStatus(404);
        }
        $c = $this->codes()->issue(null, 1, 'boss@example.com');
        $this->as($h)->postJson('/v1/codes/redeem', ['code' => $c['code']])->assertStatus(429);
        $this->travel2('+61 minutes');
        $this->as($h)->postJson('/v1/codes/redeem', ['code' => $c['code']])->assertOk();
    }

    public function test_code_is_not_spent_when_not_needed(): void
    {
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $this->user('free', 'free@example.com', ['subscription_exempt' => 1]);
        $c = $this->codes()->issue(null, 1, 'boss@example.com');
        foreach (['boss@example.com', 'free@example.com'] as $e) {
            $this->as($this->login($e))->postJson('/v1/codes/redeem', ['code' => $c['code']])->assertStatus(409);
        }
        $this->assertNull(DB::table('access_codes')->value('used_at'));
        $this->postJson('/v1/codes/redeem', ['code' => $c['code']], ['Authorization' => ''])->assertStatus(401);
    }

    public function test_code_returns_keys_off_for_nonpayment_but_not_revoked_by_admin(): void
    {
        $this->user('ira', 'ira@example.com', ['active' => 0, 'revoked_reason' => 'subscription_expired', 'paid_until' => Time::db(Time::now()->subDay())]);
        $this->user('ira2', 'ira@example.com', ['active' => 0, 'revoked_reason' => 'revoked_in_app']);
        $c = $this->codes()->issue(null, 1, 'boss@example.com');
        $this->as($this->login('ira@example.com'))->postJson('/v1/codes/redeem', ['code' => $c['code']])->assertOk();
        $this->assertSame([1, 0], [(int) DB::table('users')->where('name', 'ira')->value('active'), (int) DB::table('users')->where('name', 'ira2')->value('active')]);
        $this->assertSame('2027-01-12 10:00:00', DB::table('users')->where('name', 'ira')->value('paid_until'));
    }

    public function test_months_only_from_plans(): void
    {
        $this->expectException(ApiError::class);
        $this->codes()->issue(null, 2, 'boss@example.com');
    }
}
