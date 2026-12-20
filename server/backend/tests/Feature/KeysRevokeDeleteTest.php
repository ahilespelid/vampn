<?php

namespace Tests\Feature;

use App\Filament\Resources\UserResource\Pages\ListUsers;
use App\Models\User;
use App\Support\Time;
use Illuminate\Support\Facades\DB;
use Livewire\Livewire;
use Tests\TestCase;

/**
 * Отозвать и удалить ключ: суперадмин - любой ключ (API приложений и веб-админка),
 * человек - только свои ключи и те, что отдал другу; принятые от других - нельзя.
 */
class KeysRevokeDeleteTest extends TestCase
{
    private function row(string $name): object
    {
        return DB::table('users')->where('name', $name)->first();
    }

    /** owner (2 своих ключа, ячейка 2) и friend (свой ключ friendkey); owner2 отдан другу по QR. */
    private function ownerWithFriend(): array
    {
        $this->user('owner', 'owner@example.com', ['subscription_exempt' => 1, 'cell' => 2]);
        $this->user('owner2', 'owner@example.com', ['subscription_exempt' => 1, 'cell' => 2]);
        $this->user('friendkey', 'friend@example.com', ['subscription_exempt' => 1, 'cell' => 1]);
        $ho = $this->login('owner@example.com');
        $hf = $this->login('friend@example.com');
        $code = $this->as($ho)->postJson('/v1/keys/owner2/share', ['qr' => true])->assertOk()->json('qr');
        $this->as($hf)->postJson('/v1/shares/redeem', ['code' => $code])->assertOk();
        return [$ho, $hf];
    }

    public function test_owner_revokes_and_returns_own_key(): void
    {
        $this->user('owner', 'owner@example.com', ['subscription_exempt' => 1, 'cell' => 2]);
        $this->user('owner2', 'owner@example.com', ['subscription_exempt' => 1, 'cell' => 2]);
        $h = $this->login('owner@example.com');

        $this->as($h)->postJson('/v1/keys/owner2/revoke')->assertOk()->assertJson(['ok' => true, 'name' => 'owner2']);
        $this->assertContains(['del', 'owner2'], $this->vampn->calls);
        $this->assertSame([0, 'revoked_by_owner'], [(int) $this->row('owner2')->active, $this->row('owner2')->revoked_reason]);
        // остаётся его ключом: в списке, место занято, состояние «отозван»
        $m = $this->as($h)->getJson('/v1/keys/mine')->json();
        $k = collect($m['keys'])->firstWhere('name', 'owner2');
        $this->assertSame([true, false, 'paused', 'revoked_by_owner'], [$k['in_pool'], $k['active'], $k['state'], $k['revoked_reason']]);
        $this->assertSame(2, $m['count']);
        $this->as($h)->postJson('/v1/keys/owner2/link')->assertStatus(404);      // не работает - ключа (токена) нет
        $this->as($h)->postJson('/v1/keys/owner2/revoke')->assertStatus(409);    // уже отозван
        $this->as($h)->postJson('/v1/keys/owner/revoke')->assertStatus(409);     // последний работающий

        $this->as($h)->postJson('/v1/keys/owner2/restore')->assertOk()->assertJson(['ok' => true]);
        $this->assertContains(['add', 'owner2 owner@example.com 2'], $this->vampn->calls);   // в ячейку его ключей
        $this->assertSame(1, (int) $this->row('owner2')->active);
        $this->as($h)->postJson('/v1/keys/owner2/restore')->assertStatus(409);   // и так работает
        $this->assertSame(['revoked', 'restored'], DB::table('user_events')->where('user_id', $this->row('owner2')->id)
            ->orderBy('id')->pluck('event')->all());
    }

    public function test_owner_cannot_return_what_admin_revoked_and_needs_subscription(): void
    {
        $this->user('owner', 'owner@example.com', ['cell' => 2, 'paid_until' => '2027-01-01 00:00:00']);
        $this->user('owner2', 'owner@example.com', ['cell' => 2, 'paid_until' => '2027-01-01 00:00:00']);
        $h = $this->login('owner@example.com');
        $this->as($h)->postJson('/v1/keys/owner2/revoke')->assertOk();
        $this->travel2('+30 days');   // срок кончился
        DB::table('users')->where('name', 'owner')->update(['active' => 0, 'revoked_reason' => 'subscription_expired']);
        $h = $this->login('owner@example.com');   // войти может: ключ отключён за неоплату
        $this->as($h)->postJson('/v1/keys/owner2/restore')->assertStatus(402);
        $this->assertSame(0, (int) $this->row('owner2')->active);
        // отозванный суперадмином ключ сам не вернуть
        DB::table('users')->where('name', 'owner2')->update(['revoked_reason' => 'revoked_in_app']);
        $this->as($h)->postJson('/v1/keys/owner2/restore')->assertStatus(404);   // это уже не его ключ в работе
    }

    public function test_owner_revokes_or_deletes_key_given_away_but_not_received_ones(): void
    {
        [$ho, $hf] = $this->ownerWithFriend();
        // ключ у друга: «отозвать» - это отозвать у друга (recall), простой отзыв не делается
        $this->as($ho)->postJson('/v1/keys/owner2/revoke')->assertStatus(409)->assertJson(['shared_to' => 'friend@example.com']);
        // принятый ключ друг не отзывает и не удаляет: это ключ владельца
        $this->as($hf)->postJson('/v1/keys/owner2/revoke')->assertStatus(404);
        $this->as($hf)->postJson('/v1/keys/owner2/delete')->assertStatus(404);
        // и чужой свой ключ - тоже нельзя
        $this->as($ho)->postJson('/v1/keys/friendkey/revoke')->assertStatus(404);
        $this->as($ho)->postJson('/v1/keys/friendkey/delete')->assertStatus(404);
        // отозвать у друга: ключ перевыпускается и снова работает у владельца
        $this->as($ho)->postJson('/v1/keys/owner2/recall')->assertOk()->assertJson(['reissued' => true]);
        $this->assertSame('recalled', DB::table('key_shares')->orderByDesc('id')->value('status'));
        // снова отдал - и удалил: у друга перестал работать
        $code = $this->as($ho)->postJson('/v1/keys/owner2/share', ['qr' => true])->assertOk()->json('qr');
        $this->as($hf)->postJson('/v1/shares/redeem', ['code' => $code])->assertOk();
        $this->as($ho)->postJson('/v1/keys/owner2/delete')->assertOk();
        $this->assertSame('revoked', DB::table('key_shares')->orderByDesc('id')->value('status'));
        $this->assertSame('deleted', $this->row('owner2')->revoked_reason);
    }

    public function test_offered_code_is_cancelled_when_owner_revokes(): void
    {
        $this->user('owner', 'owner@example.com', ['subscription_exempt' => 1, 'cell' => 2]);
        $this->user('owner2', 'owner@example.com', ['subscription_exempt' => 1, 'cell' => 2]);
        $this->user('friendkey', 'friend@example.com', ['subscription_exempt' => 1]);
        $ho = $this->login('owner@example.com');
        $hf = $this->login('friend@example.com');
        $code = $this->as($ho)->postJson('/v1/keys/owner2/share', ['qr' => true])->assertOk()->json('qr');
        $this->as($ho)->postJson('/v1/keys/owner2/revoke')->assertOk();
        $this->assertSame('cancelled', DB::table('key_shares')->orderByDesc('id')->value('status'));
        $this->as($hf)->postJson('/v1/shares/redeem', ['code' => $code])->assertStatus(404);
    }

    public function test_last_superadmin_key_stays(): void
    {
        $this->user('boss', 'boss@example.com', ['role' => 'admin', 'cell' => 1]);
        $this->user('boss2', 'boss@example.com', ['cell' => 1]);
        $h = $this->login('boss@example.com');
        $this->as($h)->postJson('/v1/keys/boss/revoke')->assertStatus(409)->assertJsonFragment(['message' => 'это последний ключ суперадмина: отозвать его нельзя']);
        $this->as($h)->postJson('/v1/keys/boss/delete')->assertStatus(409);
        $this->as($h)->postJson('/v1/admin/users/boss/delete', ['confirm' => true])->assertStatus(409);
        $this->as($h)->patchJson('/v1/admin/users/boss', ['active' => false])->assertStatus(409);
        $this->assertSame(1, (int) $this->row('boss')->active);
    }

    public function test_admin_revokes_returns_and_deletes_any_key(): void
    {
        $this->user('boss', 'boss@example.com', ['role' => 'admin', 'cell' => 1]);
        [$ho, $hf] = $this->ownerWithFriend();
        $ha = $this->login('boss@example.com');
        $this->as($ho)->postJson('/v1/keys/prefs', ['name' => 'owner2', 'pinned' => true])->assertOk();

        // отозвать: сразу vampn del, а не синхронизацией (у неё предел - 2 ключа за раз)
        $r = $this->as($ha)->patchJson('/v1/admin/users/owner', ['active' => false])->assertOk()->json();
        $this->assertStringContainsString('ключ отозван', implode('; ', $r['notes']));
        $this->assertContains(['del', 'owner'], $this->vampn->calls);
        $this->assertSame('revoked_in_app', $this->row('owner')->revoked_reason);
        $this->assertSame('Ключ VPN «vampn2-owner» отозван администратором', DB::table('notifications')->orderByDesc('id')->value('title'));
        $this->as($ha)->patchJson('/v1/admin/users/owner', ['active' => true])->assertOk();
        $this->assertContains(['add', 'owner owner@example.com 2'], $this->vampn->calls);
        $this->assertSame(1, (int) $this->row('owner')->active);

        // удалить чужой ключ, который у друга: только с подтверждением; у друга перестаёт работать
        $this->as($ha)->postJson('/v1/admin/users/owner2/delete')->assertStatus(400);
        $r = $this->as($ha)->postJson('/v1/admin/users/owner2/delete', ['confirm' => true])->assertOk()->json();
        $this->assertSame(true, $r['ok']);
        $this->assertStringContainsString('friend@example.com', implode('; ', $r['notes']));
        $row = $this->row('owner2');
        $this->assertSame([0, 'deleted'], [(int) $row->active, $row->revoked_reason]);
        $this->assertSame('revoked', DB::table('key_shares')->orderByDesc('id')->value('status'));
        $this->assertSame(0, DB::table('key_prefs')->where('key_name', 'owner2')->count());
        $this->assertSame(1, (int) DB::table('users')->where('name', 'owner2')->count());   // запись осталась
        $ho = $this->login('owner@example.com');   // отзыв ключа суперадмином закрыл входы с ним
        $m = $this->as($ho)->getJson('/v1/keys/mine')->assertOk()->json();
        $this->assertSame(1, $m['count']);   // место освободилось
        // удалённый не возвращается и второй раз не удаляется
        $this->as($ha)->patchJson('/v1/admin/users/owner2', ['active' => true])->assertStatus(409);
        $this->as($ha)->postJson('/v1/admin/users/owner2/delete', ['confirm' => true])->assertStatus(409);
        // обычный человек в админку не попадает
        $this->as($ho)->postJson('/v1/admin/users/friendkey/delete', ['confirm' => true])->assertStatus(403);
    }

    public function test_web_admin_revoke_return_delete_and_history_filter(): void
    {
        $boss = $this->user('boss', 'boss@example.com', ['role' => 'admin', 'cell' => 1]);
        foreach (['a1', 'a2', 'a3'] as $i => $n) {
            $this->user($n, "{$n}@example.com", ['cell' => 2]);
        }
        $this->user('old.1213', 'a1@example.com', ['active' => 0, 'revoked_reason' => 'replaced', 'revoked_at' => Time::db(Time::now())]);
        $this->actingAs(User::find($boss));
        $lw = Livewire::test(ListUsers::class);
        // удалённые и заменённые по умолчанию не видны
        $lw->assertCanSeeTableRecords(User::whereIn('name', ['a1', 'a2', 'a3'])->get())
            ->assertCanNotSeeTableRecords(User::where('name', 'old.1213')->get());
        // три ключа разом: каждый - vampn del сразу
        $lw->callTableBulkAction('bulkRevoke', User::whereIn('name', ['a1', 'a2', 'a3'])->get());
        foreach (['a1', 'a2', 'a3'] as $n) {
            $this->assertSame('revoked_in_app', $this->row($n)->revoked_reason);
            $this->assertContains(['del', $n], $this->vampn->calls);
        }
        $lw->callTableAction('restore', User::where('name', 'a1')->first());
        $this->assertSame(1, (int) $this->row('a1')->active);
        $lw->callTableAction('deleteKey', User::where('name', 'a1')->first());
        $this->assertSame('deleted', $this->row('a1')->revoked_reason);
        $lw->callTableBulkAction('bulkDelete', User::whereIn('name', ['a2', 'a3'])->get());
        $this->assertSame(['deleted', 'deleted'], [$this->row('a2')->revoked_reason, $this->row('a3')->revoked_reason]);
        $lw = Livewire::test(ListUsers::class);
        $lw->assertCanNotSeeTableRecords(User::whereIn('name', ['a1', 'a2', 'a3'])->get());
        $lw->filterTable('gone', true)->assertCanSeeTableRecords(User::whereIn('name', ['a1', 'old.1213'])->get());
        // у удалённого нет «вернуть» и «удалить»
        $lw->assertTableActionHidden('restore', User::where('name', 'a1')->first())
            ->assertTableActionHidden('deleteKey', User::where('name', 'a1')->first());
    }
}
