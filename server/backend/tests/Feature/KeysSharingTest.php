<?php

namespace Tests\Feature;

use App\Support\Time;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class KeysSharingTest extends TestCase
{
    private function names(array $m): array
    {
        return array_column(array_filter($m['keys'], fn ($k) => $k['in_pool']), 'name');
    }

    public function test_new_keys_up_to_three_then_must_choose_which_to_replace(): void
    {
        $this->user('owner', 'owner@example.com', ['subscription_exempt' => 1, 'cell' => 1]);
        $h = $this->login('owner@example.com');
        $m = $this->as($h)->getJson('/v1/keys/mine')->assertOk()->json();
        $this->assertSame(3, $m['limit']);
        $this->assertSame(1, $m['count']);
        $this->assertSame('vampn1-owner', $m['keys'][0]['profile']);
        $k2 = $this->as($h)->postJson('/v1/keys/new', [])->assertOk()->json('name');
        $this->assertContains(['add', "$k2 owner@example.com"], $this->vampn->calls);
        $row = DB::table('users')->where('name', $k2)->first();
        $this->assertSame(1, (int) $row->active);
        $this->assertSame(1, (int) $row->subscription_exempt);
        $this->travel2('+1 minute');
        $k3 = $this->as($h)->postJson('/v1/keys/new', [])->assertOk()->json('name');
        $this->travel2('+1 minute');
        $this->as($h)->postJson('/v1/keys/new', [])->assertStatus(409)->assertJson(['limit' => 3]);
        $r = $this->as($h)->postJson('/v1/keys/new', ['replace' => 'owner'])->assertOk();
        $this->assertSame('owner', $r->json('replaced'));
        $k4 = $r->json('name');
        $this->assertContains(['del', 'owner'], $this->vampn->calls);
        $old = DB::table('users')->where('name', 'owner')->first();
        $this->assertSame(0, (int) $old->active);
        $this->assertSame('replaced', $old->revoked_reason);
        $m = $this->as($h)->getJson('/v1/keys/mine')->json();
        $this->assertSame(3, $m['count']);
        $this->assertEqualsCanonicalizing([$k2, $k3, $k4], $this->names($m));
        $this->assertSame($k4, $m['keys'][0]['name']);
        $this->as($h)->getJson('/v1/me')->assertOk();
        $this->as($h)->postJson('/v1/keys/new', ['replace' => 'owner'])->assertStatus(404);
    }

    public function test_new_key_needs_subscription_admin_has_no_limit(): void
    {
        $this->user('legacy', 'legacy@example.com');
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $hl = $this->login('legacy@example.com');
        $this->as($hl)->postJson('/v1/keys/new', [])->assertStatus(402)->assertJson(['error' => 'subscription_required']);
        $ha = $this->login('boss@example.com');
        for ($i = 0; $i < 4; $i++) {
            $this->travel2('+1 minute');
            $this->as($ha)->postJson('/v1/keys/new', [])->assertOk();
        }
        $m = $this->as($ha)->getJson('/v1/keys/mine')->json();
        $this->assertNull($m['limit']);
        $this->assertSame(5, $m['count']);
    }

    public function test_share_by_email_accept_use_and_recall(): void
    {
        $this->user('owner', 'owner@example.com', ['subscription_exempt' => 1]);
        $this->user('friendkey', 'friend@example.com', ['active' => 0, 'revoked_reason' => 'subscription_expired']);
        $ho = $this->login('owner@example.com');
        $hf = $this->login('friend@example.com');
        $this->as($ho)->postJson('/v1/keys/owner/share', ['email' => 'nobody@example.com'])->assertStatus(404);
        $this->as($ho)->postJson('/v1/keys/owner/share', ['email' => 'owner@example.com'])->assertStatus(400);
        $r = $this->as($ho)->postJson('/v1/keys/owner/share', ['email' => 'Friend@Example.com'])->assertOk();
        $this->assertSame('offered', $r->json('status'));
        $this->assertSame('friend@example.com', $r->json('to_email'));
        $this->assertSame('friend@example.com', $this->mailer->texts[0][0]);
        $me = $this->as($hf)->getJson('/v1/me')->json();
        $this->assertSame(1, $me['offers']);
        $inc = $this->as($hf)->getJson('/v1/keys/mine')->json('incoming');
        $this->assertSame('owner', $inc[0]['name']);
        $acc = $this->as($hf)->postJson('/v1/shares/'.$inc[0]['id'].'/accept')->assertOk();
        $this->assertSame('accepted', $acc->json('status'));
        $me = $this->as($hf)->getJson('/v1/me')->json();
        $this->assertSame('owner', $me['shared_key']['name']);
        $this->assertSame(['owner'], $this->as($ho)->getJson('/v1/me')->json('lent'));
        $this->as($ho)->postJson('/v1/keys/owner/link')->assertStatus(409)->assertJson(['shared_to' => 'friend@example.com']);
        $conf = $this->as($hf)->postJson('/v1/shares/'.$inc[0]['id'].'/conf')->assertOk();
        $this->assertSame("[Interface]\nPrivateKey = TEST", $conf->json('conf'));
        $this->assertNull($conf->json('link'));
        $this->as($hf)->getJson('/v1/stats/keys/owner')->assertOk();
        // друг без своего ключа: просить действия с сервером нельзя
        $this->as($hf)->postJson('/v1/control/rotate', [])->assertStatus(403);
        // владелец забирает: ключ перевыпускается, копия у друга не работает
        $rec = $this->as($ho)->postJson('/v1/keys/owner/recall')->assertOk();
        $this->assertTrue($rec->json('reissued'));
        $this->assertContains(['reissue', 'owner'], $this->vampn->calls);
        $this->assertNull($this->as($hf)->getJson('/v1/me')->json('shared_key'));
        $this->as($hf)->getJson('/v1/stats/keys/owner')->assertStatus(404);
    }

    public function test_share_by_qr_once_and_only_while_fresh(): void
    {
        $this->user('owner', 'owner@example.com', ['subscription_exempt' => 1]);
        $this->user('friendkey', 'friend@example.com', ['subscription_exempt' => 1]);
        $this->user('third', 'third@example.com', ['subscription_exempt' => 1]);
        $ho = $this->login('owner@example.com');
        $hf = $this->login('friend@example.com');
        $ht = $this->login('third@example.com');
        $qr = $this->as($ho)->postJson('/v1/keys/owner/share', ['qr' => true])->assertOk()->json();
        $this->assertStringStartsWith('vampn://share/', $qr['qr']);
        $this->assertNotNull($qr['expires_at']);
        $this->as($ho)->postJson('/v1/shares/redeem', ['code' => $qr['qr']])->assertStatus(409);   // свой ключ
        $this->as($hf)->postJson('/v1/shares/redeem', ['code' => 'https://evil'])->assertStatus(400);
        $this->as($hf)->postJson('/v1/shares/redeem', ['code' => $qr['qr']])->assertOk()->assertJson(['status' => 'accepted', 'name' => 'owner']);
        $this->as($ht)->postJson('/v1/shares/redeem', ['code' => $qr['qr']])->assertStatus(404);   // одноразовый
        // свежий QR после 10 минут не работает
        $this->as($hf)->postJson('/v1/shares/'.DB::table('key_shares')->value('id').'/return')->assertOk();
        $qr2 = $this->as($ho)->postJson('/v1/keys/owner/share', ['qr' => true])->assertOk()->json('qr');
        $this->travel2('+11 minutes');
        $this->as($ht)->postJson('/v1/shares/redeem', ['code' => $qr2])->assertStatus(409);
        $this->assertSame('expired', DB::table('key_shares')->orderByDesc('id')->value('status'));
    }

    public function test_sharing_needs_subscription(): void
    {
        $this->user('owner', 'owner@example.com');   // старый пользователь без срока
        $this->user('friendkey', 'friend@example.com');
        $ho = $this->login('owner@example.com');
        $this->as($ho)->postJson('/v1/keys/owner/share', ['email' => 'friend@example.com'])->assertStatus(402);
    }

    public function test_link_and_conf_for_qr_and_admin_any_key(): void
    {
        $this->user('ivan', 'ivan@example.com', ['subscription_exempt' => 1]);
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $h = $this->login('ivan@example.com');
        $this->as($h)->postJson('/v1/keys/ivan/link')->assertOk()->assertExactJson(['name' => 'ivan', 'link' => 'vpn://TESTLINK',
            'conf' => "[Interface]\nPrivateKey = TEST"]);
        $this->as($h)->postJson('/v1/keys/boss/link')->assertStatus(404);
        $this->vampn->fail = ['keyconf'];
        $this->as($h)->postJson('/v1/keys/ivan/link')->assertOk()->assertJson(['conf' => null]);
        $ha = $this->login('boss@example.com');
        $this->as($ha)->postJson('/v1/keys/ivan/link')->assertOk();
    }

    public function test_reissue_records_key_notification_and_push(): void
    {
        $this->user('ivan', 'ivan@example.com', ['subscription_exempt' => 1]);
        $this->postJson('/v1/auth/request', ['email' => 'ivan@example.com']);
        $h = $this->postJson('/v1/auth/verify', ['email' => 'ivan@example.com', 'code' => $this->mailer->codes[0][1],
            'device' => ['platform' => 'android', 'push_token' => 'ExponentPushToken[x]']])->json('token');
        $r = $this->as($h)->postJson('/v1/keys/ivan/reissue')->assertOk()->json();
        $n = DB::table('notifications')->find($r['notification_id']);
        $this->assertSame('key', $n->kind);
        $this->assertNotNull($n->email_sent_at);
        $this->assertNotNull($n->push_sent_at);
        $this->assertSame('reissued', DB::table('keys')->find($r['key_id'])->reason);
    }

    public function test_key_list_history(): void
    {
        $uid = $this->user('ivan', 'ivan@example.com');
        DB::table('keys')->insert(['user_id' => $uid, 'key_name' => 'ivan', 'reason' => 'created', 'issued_by' => 'system', 'issued_at' => Time::db(Time::now())]);
        $h = $this->login('ivan@example.com');
        $k = $this->as($h)->getJson('/v1/keys')->assertOk()->json('keys.0');
        $this->assertSame(['id', 'user_name', 'key_name', 'reason', 'issued_by', 'issued_at'], array_keys($k));
        $this->assertSame('2026-12-12T10:00:00Z', $k['issued_at']);
    }
}
