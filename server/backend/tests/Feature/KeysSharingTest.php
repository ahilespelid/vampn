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
        \App\Support\Settings::set('open_key_limit', '3');   // тут проверяем сам предел, а не сколько ключей у «навсегда»
        $this->user('owner', 'owner@example.com', ['subscription_exempt' => 1, 'cell' => 1]);
        $h = $this->login('owner@example.com');
        $m = $this->as($h)->getJson('/v1/keys/mine')->assertOk()->json();
        $this->assertSame(3, $m['limit']);
        $this->assertSame(1, $m['count']);
        $this->assertSame('vampn1-owner', $m['keys'][0]['profile']);
        // второй и третий ключ - имя первого с номером без дефиса, в ячейке первого ключа
        $k2 = $this->as($h)->postJson('/v1/keys/new', [])->assertOk()->json('name');
        $this->assertSame('owner2', $k2);
        $this->assertContains(['add', 'owner2 owner@example.com 1'], $this->vampn->calls);
        $row = DB::table('users')->where('name', $k2)->first();
        $this->assertSame(1, (int) $row->active);
        $this->assertSame(1, (int) $row->subscription_exempt);
        $this->travel2('+1 minute');
        $this->assertSame('owner3', $this->as($h)->postJson('/v1/keys/new', [])->assertOk()->json('name'));
        $this->travel2('+1 minute');
        $this->as($h)->postJson('/v1/keys/new', [])->assertStatus(409)->assertJson(['limit' => 3]);

        // замена: новый ключ под тем же именем (vampn reissue), старая строка со статистикой - в истории как имя.ММДД
        DB::table('key_stats')->insert(['key_name' => 'owner2', 'last_seen_at' => Time::db(Time::now())]);
        $oldId = (int) DB::table('users')->where('name', 'owner2')->value('id');
        $r = $this->as($h)->postJson('/v1/keys/new', ['replace' => 'owner2'])->assertOk();
        $this->assertSame(['owner2', 'owner2'], [$r->json('name'), $r->json('replaced')]);
        $this->assertContains(['reissue', 'owner2'], $this->vampn->calls);
        $this->assertNotContains(['del', 'owner2'], $this->vampn->calls);
        $hist = 'owner2.'.Time::now()->format('md');
        $old = DB::table('users')->where('id', $oldId)->first();
        $this->assertSame([$hist, 0, 'replaced', 0], [$old->name, (int) $old->active, $old->revoked_reason, (int) $old->in_file]);
        $this->assertSame(1, DB::table('key_stats')->where('key_name', $hist)->count());
        $new = DB::table('users')->where('name', 'owner2')->first();
        $this->assertNotSame($oldId, (int) $new->id);
        $this->assertSame([1, 1], [(int) $new->active, (int) $new->subscription_exempt]);
        $m = $this->as($h)->getJson('/v1/keys/mine')->json();
        $this->assertSame(3, $m['count']);
        $this->assertEqualsCanonicalizing(['owner', 'owner2', 'owner3'], $this->names($m));
        // ещё одна замена в тот же день - хвост истории с номером
        $this->as($h)->postJson('/v1/keys/new', ['replace' => 'owner2'])->assertOk();
        $this->assertSame(1, DB::table('users')->where('name', $hist.'.2')->count());
        $this->as($h)->getJson('/v1/me')->assertOk();
        $this->as($h)->postJson('/v1/keys/new', ['replace' => 'nobody'])->assertStatus(404);
    }

    public function test_superadmin_keeps_role_when_his_key_is_replaced(): void
    {
        $this->user('boss', 'boss@example.com', ['role' => 'admin', 'cell' => 3]);
        $h = $this->login('boss@example.com');
        $this->as($h)->getJson('/v1/me')->assertOk()->assertJson(['role' => 'admin']);
        $this->as($h)->postJson('/v1/keys/new', ['replace' => 'boss'])->assertOk()->assertJson(['name' => 'boss', 'replaced' => 'boss']);
        $this->assertSame('admin', DB::table('users')->where('name', 'boss')->value('role'));   // тот же ключ - та же роль
        $this->as($h)->getJson('/v1/me')->assertOk()->assertJson(['role' => 'admin']);
        $this->as($h)->getJson('/v1/admin/users')->assertOk();
    }

    public function test_new_key_takes_smallest_free_number(): void
    {
        $this->user('owner', 'owner@example.com', ['subscription_exempt' => 1]);
        $this->user('owner2', 'stranger@example.com');   // так назван чужой ключ: номер пропускается
        $this->user('owner3', 'owner@example.com', ['subscription_exempt' => 1, 'active' => 0, 'revoked_reason' => 'revoked']);
        $h = $this->login('owner@example.com');
        $oldId = (int) DB::table('users')->where('name', 'owner3')->value('id');
        // owner3 этого человека отозван: имя достаётся новому ключу, прежняя строка уходит в историю
        $this->assertSame('owner3', $this->as($h)->postJson('/v1/keys/new', [])->assertOk()->json('name'));
        $this->assertSame('owner3.'.Time::now()->format('md'), DB::table('users')->where('id', $oldId)->value('name'));
        $this->travel2('+1 minute');
        $this->assertSame('owner4', $this->as($h)->postJson('/v1/keys/new', [])->assertOk()->json('name'));
        $this->assertSame('stranger@example.com', DB::table('users')->where('name', 'owner2')->value('email'));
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
        $this->assertEqualsCanonicalizing(['boss', 'boss2', 'boss3', 'boss4', 'boss5'], $this->names($m));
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
        $this->assertSame('vpn://TESTLINK', $conf->json('link'));   // принятый ключ выгружается и для AmneziaVPN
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

    public function test_share_by_file_lives_seven_days_and_opens_from_file_text(): void
    {
        $this->user('owner', 'owner@example.com', ['subscription_exempt' => 1, 'cell' => 3]);
        $this->user('friendkey', 'friend@example.com', ['subscription_exempt' => 1]);
        $ho = $this->login('owner@example.com');
        $hf = $this->login('friend@example.com');
        $r = $this->as($ho)->postJson('/v1/keys/owner/share', ['file' => true])->assertOk()->json();
        $this->assertSame('file', $r['via']);
        $this->assertSame('vampn3-owner.vampn', $r['filename']);
        $f = $r['file'];
        $this->assertSame(['vampn-key', 1, 'owner', 'vampn3-owner', 'owner@example.com'], [$f['format'], $f['version'], $f['name'], $f['profile'], $f['from']]);
        $this->assertStringStartsWith('vampn://share/', $f['code']);
        $this->assertStringStartsWith('http', $f['server']);
        $this->assertArrayNotHasKey('conf', $f);   // в файле нет настроек туннеля, только код передачи
        $this->assertSame(7 * 86400, strtotime($r['expires_at']) - strtotime($r['created_at']));
        // файл живёт неделю: через 6 дней открывается - целиком, как текст файла
        $this->travel2('+6 days');
        $this->as($hf)->postJson('/v1/shares/redeem', ['code' => json_encode($f)])->assertOk()->assertJson(['status' => 'accepted', 'name' => 'owner', 'via' => 'file']);
        // тот же человек вставил ещё раз (ответ потерялся): ключ у него, а не «код уже использован»; другому код не подойдёт
        $this->as($hf)->postJson('/v1/shares/redeem', ['code' => json_encode($f)])->assertOk()->assertJson(['status' => 'accepted', 'name' => 'owner']);
        $this->user('third', 'third@example.com', ['subscription_exempt' => 1]);
        $ht = $this->login('third@example.com');
        $this->as($ht)->postJson('/v1/shares/redeem', ['code' => json_encode($f)])->assertStatus(404);
        $this->as($hf)->postJson('/v1/shares/redeem', ['code' => '{"format":"other","code":"x"}'])->assertStatus(400);
        // через 8 дней - устарел
        $this->as($hf)->postJson('/v1/shares/'.DB::table('key_shares')->value('id').'/return')->assertOk();
        $f2 = $this->as($ho)->postJson('/v1/keys/owner/share', ['file' => true])->assertOk()->json('file');
        $this->travel2('+8 days');
        $this->as($hf)->postJson('/v1/shares/redeem', ['code' => json_encode($f2)])->assertStatus(409);
        $this->assertSame('expired', DB::table('key_shares')->orderByDesc('id')->value('status'));
    }

    public function test_copying_again_keeps_the_key_already_sent(): void
    {
        $this->user('owner', 'owner@example.com', ['subscription_exempt' => 1]);
        $this->user('friendkey', 'friend@example.com', ['subscription_exempt' => 1]);
        $ho = $this->login('owner@example.com');
        $hf = $this->login('friend@example.com');
        $copy = fn () => $this->as($ho)->postJson('/v1/keys/owner/share', ['file' => true])->assertOk()->json('file.code');
        $first = $copy();
        $this->assertMatchesRegularExpression('#^vampn://share/[A-Za-z0-9_-]{24}$#', $first);
        $this->travel2('+5 days');
        $this->assertSame($first, $copy());   // тот же код, и снова на неделю
        $this->assertSame(1, DB::table('key_shares')->count());
        $this->travel2('+6 days');
        $this->as($hf)->postJson('/v1/shares/redeem', ['code' => $first])->assertOk();
        // передачу отменили: старый код больше не подходит, новый - другой
        $this->as($hf)->postJson('/v1/shares/'.DB::table('key_shares')->value('id').'/return')->assertOk();
        $this->as($hf)->postJson('/v1/shares/redeem', ['code' => $first])->assertStatus(404);
        $second = $copy();
        $this->assertNotSame($first, $second);
        $this->as($ho)->postJson('/v1/keys/owner/recall')->assertOk();
        $this->as($hf)->postJson('/v1/shares/redeem', ['code' => $second])->assertStatus(404);
    }

    public function test_receive_any_number_of_keys_and_export_received_key(): void
    {
        $this->user('anna', 'anna@example.com', ['subscription_exempt' => 1]);
        $this->user('boris', 'boris@example.com', ['subscription_exempt' => 1]);
        $this->user('friendkey', 'friend@example.com', ['subscription_exempt' => 1]);
        $hf = $this->login('friend@example.com');
        foreach (['anna', 'boris'] as $who) {
            $h = $this->login("{$who}@example.com");
            $code = $this->as($h)->postJson("/v1/keys/{$who}/share", ['qr' => true])->assertOk()->json('qr');
            $this->as($hf)->postJson('/v1/shares/redeem', ['code' => $code])->assertOk();
        }
        // оба принятых ключа остаются у друга (раньше второй возвращал первый владельцу)
        $this->assertSame(2, DB::table('key_shares')->where('status', 'accepted')->count());
        $me = $this->as($hf)->getJson('/v1/me')->json();
        $this->assertEqualsCanonicalizing(['anna', 'boris'], array_column($me['shared_keys'], 'name'));
        $this->assertNotNull($me['shared_key']);
        // принятый ключ можно выгрузить для AmneziaVPN: ссылка есть
        $sid = DB::table('key_shares')->where('status', 'accepted')->orderBy('id')->value('id');
        $this->assertSame('vpn://TESTLINK', $this->as($hf)->postJson("/v1/shares/{$sid}/conf")->assertOk()->json('link'));
        // статистика видна по каждому принятому ключу
        $this->as($hf)->getJson('/v1/stats/keys/anna')->assertOk();
        $this->as($hf)->getJson('/v1/stats/keys/boris')->assertOk();
    }

    public function test_delete_own_key_frees_a_place_but_not_the_last_one(): void
    {
        \App\Support\Settings::set('open_key_limit', '3');   // тут проверяем сам предел, а не сколько ключей у «навсегда»
        $this->user('owner', 'owner@example.com', ['subscription_exempt' => 1, 'cell' => 1]);
        $this->user('friendkey', 'friend@example.com', ['subscription_exempt' => 1]);
        $h = $this->login('owner@example.com');
        $hf = $this->login('friend@example.com');
        $this->as($h)->postJson('/v1/keys/owner/delete')->assertOk();   // последний ключ удалить можно, следующий новый - он же
        $this->assertSame('owner', $this->as($h)->postJson('/v1/keys/new', [])->assertOk()->json('name'));
        $this->as($h)->postJson('/v1/keys/new', [])->assertOk();
        $this->travel2('+1 minute');
        $this->as($h)->postJson('/v1/keys/new', [])->assertOk();
        $this->travel2('+1 minute');
        $this->as($h)->postJson('/v1/keys/new', [])->assertStatus(409);   // три своих
        // owner2 у друга: удаление закрывает передачу, ключ уходит в историю, место освобождается
        $code = $this->as($h)->postJson('/v1/keys/owner2/share', ['qr' => true])->assertOk()->json('qr');
        $this->as($hf)->postJson('/v1/shares/redeem', ['code' => $code])->assertOk();
        $this->as($h)->postJson('/v1/keys/prefs', ['name' => 'owner2', 'pinned' => true])->assertOk();
        $this->as($h)->postJson('/v1/keys/owner2/delete')->assertOk()->assertJson(['ok' => true, 'name' => 'owner2']);
        $this->assertContains(['del', 'owner2'], $this->vampn->calls);
        $row = DB::table('users')->where('name', 'owner2')->first();
        $this->assertSame([0, 'deleted'], [(int) $row->active, $row->revoked_reason]);
        $this->assertSame('revoked', DB::table('key_shares')->orderByDesc('id')->value('status'));
        $this->assertSame(0, DB::table('key_prefs')->where('key_name', 'owner2')->count());
        $m = $this->as($h)->getJson('/v1/keys/mine')->json();
        $this->assertSame(2, $m['count']);
        $this->as($h)->postJson('/v1/keys/new', [])->assertOk()->assertJson(['name' => 'owner2']);   // место снова есть
        $this->as($h)->postJson('/v1/keys/nobody/delete')->assertStatus(404);
        $this->as($hf)->postJson('/v1/keys/owner/delete')->assertStatus(404);   // чужой ключ удалить нельзя
    }

    public function test_pin_and_label_own_and_received_keys(): void
    {
        $this->user('owner', 'owner@example.com', ['subscription_exempt' => 1]);
        $this->user('friendkey', 'friend@example.com', ['subscription_exempt' => 1]);
        $ho = $this->login('owner@example.com');
        $hf = $this->login('friend@example.com');
        $this->as($ho)->postJson('/v1/keys/prefs', ['name' => 'owner', 'pinned' => true, 'label' => "  Домашний\n ноутбук  "])->assertOk()
            ->assertExactJson(['name' => 'owner', 'pinned' => true, 'label' => 'Домашний ноутбук', 'kind' => null, 'device' => null, 'device_at' => null]);
        $this->assertSame('Домашний ноутбук', $this->as($ho)->getJson('/v1/me')->assertOk()->json('accounts.0.label'));
        $k = $this->as($ho)->getJson('/v1/keys/mine')->json('keys.0');
        $this->assertSame([true, 'Домашний ноутбук'], [$k['pinned'], $k['label']]);
        // закрепление меняется отдельно, подпись остаётся
        $this->as($ho)->postJson('/v1/keys/prefs', ['name' => 'owner', 'pinned' => false])->assertOk()->assertJson(['pinned' => false, 'label' => 'Домашний ноутбук']);
        $this->as($ho)->postJson('/v1/keys/prefs', ['name' => 'owner', 'pinned' => true])->assertOk();
        // подпись меняется отдельно, закрепление остаётся; пустая подпись - убрать
        $this->as($ho)->postJson('/v1/keys/prefs', ['name' => 'owner', 'label' => ''])->assertOk()->assertJson(['pinned' => true, 'label' => null]);
        $this->as($ho)->postJson('/v1/keys/prefs', ['name' => 'owner', 'label' => str_repeat('я', 60)])->assertOk();
        $this->assertSame(40, mb_strlen(DB::table('key_prefs')->where('key_name', 'owner')->value('label')));
        // чужой ключ - только после передачи
        $this->as($hf)->postJson('/v1/keys/prefs', ['name' => 'owner', 'pinned' => true])->assertStatus(404);
        $code = $this->as($ho)->postJson('/v1/keys/owner/share', ['qr' => true])->assertOk()->json('qr');
        $this->as($hf)->postJson('/v1/shares/redeem', ['code' => $code])->assertOk();
        $this->as($hf)->postJson('/v1/keys/prefs', ['name' => 'owner', 'pinned' => true, 'label' => 'От Ани'])->assertOk();
        $inc = $this->as($hf)->getJson('/v1/keys/mine')->json('incoming.0');
        $this->assertSame(['owner', true, 'От Ани'], [$inc['name'], $inc['pinned'], $inc['label']]);
        // у владельца свои закрепления: подпись друга ему не видна
        $this->assertSame(str_repeat('я', 40), $this->as($ho)->getJson('/v1/keys/mine')->json('keys.0.label'));
        $this->as($hf)->postJson('/v1/keys/prefs', ['name' => 'bad name'])->assertStatus(400);
    }

    public function test_key_remembers_kind_and_device(): void
    {
        $this->user('owner', 'owner@example.com', ['subscription_exempt' => 1]);
        $h = $this->login('owner@example.com');
        $this->as($h)->postJson('/v1/keys/prefs', ['name' => 'owner', 'kind' => 'laptop'])->assertOk()->assertJson(['kind' => 'laptop', 'device' => null]);
        // модель присылает приложение после включения VPN: имя и вид остаются как были
        $this->as($h)->postJson('/v1/keys/prefs', ['name' => 'owner', 'device' => " Samsung\n S23 "])->assertOk()
            ->assertJson(['kind' => 'laptop', 'device' => 'Samsung S23']);
        $this->as($h)->postJson('/v1/keys/prefs', ['name' => 'owner', 'label' => 'Мама'])->assertOk();
        $k = $this->as($h)->getJson('/v1/keys/mine')->json('keys.0');
        $this->assertSame(['Мама', 'laptop', 'Samsung S23'], [$k['label'], $k['kind'], $k['device']]);
        $this->assertNotNull($k['device_at']);
        $this->as($h)->postJson('/v1/keys/prefs', ['name' => 'owner', 'kind' => 'router'])->assertOk()->assertJson(['kind' => null]);   // старое приложение
        $this->assertGreaterThanOrEqual(400, $this->as($h)->postJson('/v1/keys/prefs', ['name' => 'owner', 'kind' => 'spaceship'])->status());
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
            'conf' => "[Interface]\nPrivateKey = TEST", 'confs' => [
                ['cell' => 4, 'ip' => '192.0.2.4', 'primary' => true, 'name' => 'vampn_4', 'country' => null, 'conf' => "[Interface]\nPrivateKey = TEST"],
                ['cell' => 2, 'ip' => null, 'primary' => false, 'name' => null, 'country' => null, 'conf' => "[Interface]\nPrivateKey = TEST2"]]]);
        $this->as($h)->postJson('/v1/keys/boss/link')->assertStatus(404);
        $this->vampn->fail = ['keyconf', 'keyconfs'];
        $this->as($h)->postJson('/v1/keys/ivan/link')->assertOk()->assertJson(['conf' => null, 'confs' => []]);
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
        $this->assertNull($n->email_sent_at);   // ключи по почте не ходят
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
