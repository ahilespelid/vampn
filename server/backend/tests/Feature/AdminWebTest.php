<?php

namespace Tests\Feature;

use App\Filament\Pages\CellsPage;
use App\Filament\Pages\EmergencyPage;
use App\Filament\Pages\HostingPage;
use App\Filament\Pages\OwnCellsPage;
use App\Filament\Resources\PaymentMethodResource\Pages\ListPaymentMethods;
use App\Filament\Resources\UserResource\Pages\ListUsers;
use App\Filament\Resources\UserResource\Pages\ViewUser;
use App\Models\PaymentMethod;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Livewire\Livewire;
use Tests\TestCase;

/** Веб-админка: всё управление - теми же правилами, что API приложений (AdminOps). */
class AdminWebTest extends TestCase
{
    private User $ivan;

    protected function setUp(): void
    {
        parent::setUp();
        $boss = $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $this->ivan = User::find($this->user('ivan', 'ivan@example.com', ['cell' => 2]));
        $this->user('petr', 'petr@example.com', ['cell' => 1]);
        $this->actingAs(User::find($boss));
    }

    private function row(string $name): object
    {
        return DB::table('users')->where('name', $name)->first();
    }

    public function test_pages_render(): void
    {
        foreach (['/admin/users', "/admin/users/{$this->ivan->id}", '/admin/cells', '/admin/hosting', '/admin/emergency', '/admin/payment-methods'] as $u) {
            $this->get($u)->assertOk();
        }
        $this->get('/admin/cells')->assertSee('82.97.246.204');
        $this->get('/admin/hosting')->assertSee('OneDash');
        $this->get('/admin/emergency')->assertSee('198.51.100.7');
        $this->get("/admin/users/{$this->ivan->id}")->assertSee('Дать доступ')->assertSee('ivan@example.com');
    }

    public function test_subscription_role_email_and_access(): void
    {
        $lw = Livewire::test(ListUsers::class);
        $lw->callTableAction('subscription', $this->ivan, ['period' => 'extend', 'months' => 3, 'exempt' => false])->assertHasNoTableActionErrors();
        $this->assertSame('2027-03-12 10:00:00', $this->row('ivan')->paid_until);
        $lw->callTableAction('subscription', $this->ivan, ['period' => 'keep', 'exempt' => true]);
        $this->assertSame(1, (int) $this->row('ivan')->subscription_exempt);
        $lw->callTableAction('subscription', $this->ivan, ['period' => 'until', 'until' => '2027-06-30', 'exempt' => true]);
        $this->assertSame('2027-06-30 20:59:59', $this->row('ivan')->paid_until);
        $lw->callTableAction('makeAdmin', $this->ivan);
        $this->assertSame('admin', $this->row('ivan')->role);
        $lw->callTableAction('makeUser', User::find($this->ivan->id));
        $this->assertSame('user', $this->row('ivan')->role);
        $lw->callTableAction('email', $this->ivan, ['email' => 'Ivan.New@Example.com']);
        $this->assertSame('ivan.new@example.com', $this->row('ivan')->email);
        $lw->callTableAction('revoke', User::find($this->ivan->id));
        $this->assertSame(0, (int) $this->row('ivan')->active);
        $lw->callTableAction('restore', User::find($this->ivan->id));
        $this->assertSame(1, (int) $this->row('ivan')->active);
        $lw->callTableAction('subscription', User::find($this->ivan->id), ['period' => 'cancel']);
        $this->assertSame([0, 'subscription_expired', 0], [(int) $this->row('ivan')->active, $this->row('ivan')->revoked_reason, (int) $this->row('ivan')->subscription_exempt]);
        $this->assertSame('vampn: подписка снята', end($this->mailer->texts)[1]);
    }

    public function test_key_actions_and_new_keys(): void
    {
        $lw = Livewire::test(ListUsers::class);
        $html = \App\Filament\Resources\UserResource::keyView($this->ivan)->render();
        $this->assertStringContainsString('vpn://TESTLINK', $html);
        $this->assertStringContainsString('vampn2-ivan', $html);
        $this->assertStringContainsString('data:image/svg+xml;base64,', $html);   // QR
        $this->assertStringContainsString('PrivateKey', $html);
        $lw->callTableAction('resend', $this->ivan);
        $lw->callTableAction('reissue', $this->ivan);
        $lw->callTableAction('move', $this->ivan, ['cell' => 1]);
        $this->assertContains(['resend', 'ivan'], $this->vampn->calls);
        $this->assertContains(['reissue', 'ivan'], $this->vampn->calls);
        $this->assertContains(['move', 'ivan 1'], $this->vampn->calls);
        $lw->callTableAction('addKey', $this->ivan, ['name' => 'ivan2', 'cell' => 2]);
        $this->assertContains(['add', 'ivan2 ivan@example.com 2'], $this->vampn->calls);
        $lw->callAction('create', ['email' => 'Olga@example.com', 'name' => 'olga', 'cell' => 0, 'role' => 'admin']);
        $this->assertContains(['add', 'olga olga@example.com'], $this->vampn->calls);
        $this->assertSame(['olga@example.com', 'admin'], [$this->row('olga')->email, $this->row('olga')->role]);
        // нельзя снять права с последнего суперадмина: ошибка - уведомлением, роль на месте
        Livewire::test(ListUsers::class)->callTableAction('makeUser', User::where('name', 'olga')->first());
        $this->assertSame('user', $this->row('olga')->role);
        Livewire::test(ListUsers::class)->callTableAction('makeUser', User::where('name', 'boss')->first())
            ->assertNotified('Роль boss: не получилось');
        $this->assertSame('admin', $this->row('boss')->role);
    }

    public function test_bulk_actions_by_person(): void
    {
        $ivan2 = User::find($this->user('ivan2', 'ivan@example.com', ['cell' => 2]));
        $petr = User::where('name', 'petr')->first();
        $lw = Livewire::test(ListUsers::class);
        $lw->callTableBulkAction('bulkExtend', [$this->ivan, $ivan2, $petr], ['months' => 1]);
        foreach (['ivan', 'ivan2', 'petr'] as $n) {
            $this->assertSame('2027-01-12 10:00:00', $this->row($n)->paid_until);
        }
        $this->assertSame(2, DB::table('user_events')->where('event', 'subscription_changed')->count());   // по одному на человека
        $lw->callTableBulkAction('bulkExempt', [$this->ivan, $petr]);
        $this->assertSame(2, (int) DB::table('users')->where('subscription_exempt', 1)->count() - 1);
        $lw->callTableBulkAction('bulkMove', [$this->ivan, $petr], ['cell' => 2])->assertHasNoTableBulkActionErrors();
        $this->assertContains(['move', 'ivan petr 2'], $this->vampn->calls);
        $lw->callTableBulkAction('bulkResend', [$this->ivan, $petr]);
        $this->assertEqualsCanonicalizing([['resend', 'ivan'], ['resend', 'petr']], array_map(fn ($e) => [$e[0], $e[1]], array_slice($this->vampn->enqueued, -2)));
        $lw->callTableBulkAction('bulkRevoke', [$this->ivan, $petr]);
        $this->assertSame(0, (int) DB::table('users')->whereIn('name', ['ivan', 'petr'])->sum('active'));
    }

    public function test_view_page_actions_refresh_record(): void
    {
        Livewire::test(ViewUser::class, ['record' => $this->ivan->id])->callAction('makeAdmin')->assertSee('суперадмин');
        $this->assertSame('admin', $this->row('ivan')->role);
    }

    public function test_own_cells_page(): void
    {
        $this->vampn->outputs['owncell-list'] = json_encode(['cells' => [
            ['cell' => 7, 'name' => 'vampn_7', 'ip' => '93.184.216.7', 'owner' => 'ivan@example.com', 'pool' => false, 'nopool' => '', 'state' => 'активна',
                'fails_min' => 40, 'pool_at' => null, 'disqualify_at' => 1765259200, 'keys' => 1, 'keys_max' => 30, 'hoster' => 'Hetzner, DE'],
        ], 'keys_max' => 30]);
        $this->vampn->outputs['pins'] = json_encode([['name' => 'boss', 'pinned' => 7, 'current' => 2]]);
        $this->get('/admin/owncells')->assertOk()->assertSee('93.184.216.7')->assertSee('Hetzner, DE');
        $lw = Livewire::test(OwnCellsPage::class)->assertSee('ivan@example.com');
        $lw->callTableAction('key', '7');
        $this->assertContains('owncell-key', $this->vampn->subs());
        $this->assertSame(7, (int) DB::table('users')->where('own_cell', 7)->value('own_cell'));
        $lw->callAction('pin', ['name' => 'boss', 'cell' => 2])->assertHasNoActionErrors();
        $this->assertContains(['pin', 'boss 2'], $this->vampn->calls);
        $lw->callAction('pin', ['name' => 'boss', 'cell' => null]);
        $this->assertContains(['unpin', 'boss'], $this->vampn->calls);
        Livewire::test(OwnCellsPage::class)->callAction('pin', ['name' => 'bo ss', 'cell' => 2])->assertHasActionErrors(['name']);
        $lw->callTableAction('delete', '7');
        $this->assertContains(['owncell-del', '7'], $this->vampn->calls);
    }

    public function test_cells_page_commands(): void
    {
        $lw = Livewire::test(CellsPage::class)->assertSee('vampn_2');
        $lw->callTableAction('rotate', '2', ['force' => true]);
        $lw->callTableAction('reboot', '1', ['hard' => false]);
        $lw->callTableAction('resendall', '2');
        $lw->callTableAction('delete', '2');
        $lw->callTableAction('delete', '1');   // ячейка 1 убирается так же, как остальные
        $lw->callTableAction('rename', '1', ['name' => 'home'])->assertHasNoTableActionErrors();
        $lw->callTableAction('rename', '2', ['name' => 'ams-main'])->assertHasNoTableActionErrors();
        $this->assertContains(['cellname', '2 ams-main'], $this->vampn->calls);
        Livewire::test(CellsPage::class)->callTableAction('rename', '2', ['name' => 'a b'])->assertHasTableActionErrors(['name']);
        Livewire::test(CellsPage::class)->mountTableAction('test', '2')
            ->assertMountedActionModalSee(['Ячейка работает', 'выход в интернет через 203.0.113.9', 'ключей в ячейке 3']);
        $this->assertContains(['celltest', '2'], $this->vampn->calls);
        $this->assertContains(['rotate', '--force', 2], $this->vampn->cellCalls);
        $this->assertContains(['reboot', '', 1], $this->vampn->cellCalls);
        $this->assertContains(['resendall', '', 2], $this->vampn->cellCalls);
        $this->assertContains(['celldel', '2'], $this->vampn->calls);
        $this->assertContains(['celldel', '1'], $this->vampn->calls);
        $this->assertContains(['cellname', '1 home'], $this->vampn->calls);
        $lw->mountAction('pool')->assertActionDataSet(['count' => 3])->unmountAction();
        $lw->callAction('pool', ['count' => 0])->assertHasActionErrors(['count']);
        Livewire::test(CellsPage::class)->callAction('pool', ['count' => 12])->assertHasNoActionErrors();
        $this->assertContains(['pool', '12'], $this->vampn->calls);
        $lw = Livewire::test(CellsPage::class);
        $lw->callAction('spawn', ['account' => 'od']);
        $lw->callAction('move', ['names' => ['ivan', 'petr'], 'cell' => 1]);
        $lw->callAction('rescue', ['cell' => 2, 'hours' => 3, 'real' => false]);
        $lw->callAction('adopt', ['ip' => '8.8.4.4', 'rescue' => false]);
        $this->assertContains(['spawn', 'od'], $this->vampn->calls);
        $this->assertContains(['move', 'ivan petr 1'], $this->vampn->calls);
        $this->assertContains(['rescue', '2 --hours 3 --dry'], $this->vampn->calls);
        $this->assertContains(['adopt', '8.8.4.4 --no-rescue'], $this->vampn->calls);
    }

    public function test_hosting_and_emergency_secrets_only_in_stdin(): void
    {
        $tok = str_repeat('b', 40);
        Livewire::test(HostingPage::class)->assertSee('OneDash')->callAction('add', ['name' => 'third', 'token' => $tok]);
        $this->assertContains(['account-add', 'third'], $this->vampn->calls);
        $this->assertContains(['account-add', $tok."\n"], $this->vampn->stdins);
        Livewire::test(HostingPage::class)->callTableAction('default', 'od');
        $this->assertContains(['account-default', 'od'], $this->vampn->calls);
        Livewire::test(EmergencyPage::class)->assertSee('198.51.100.7')
            ->callAction('add', ['host' => '8.8.8.8', 'port' => 2222, 'auth' => 'password', 'password' => 'pw'])
            ->callAction('test');
        $this->assertContains(['emergency-add', '8.8.8.8 2222'], $this->vampn->calls);
        $this->assertContains(['emergency-add', "pw\n"], $this->vampn->stdins);
        $this->assertContains(['emergency-test', ''], $this->vampn->calls);
        $this->assertSame(0, DB::table('jobs')->count());   // в тестах vampn поддельный; на сервере секрет - файлом ID.in, не в базе
    }

    public function test_payment_methods(): void
    {
        $lw = Livewire::test(ListPaymentMethods::class);
        $lw->callAction('create', ['kind' => 'transfer', 'bank' => 'Т-Банк', 'holder_name' => 'Иван И.', 'card_number' => '2200 1234 5678 9010', 'sbp_phone' => '', 'active' => true]);
        $m = PaymentMethod::first();
        $this->assertSame(['2200123456789010', true], [$m->card_number, $m->active]);
        $lw->callAction('create', ['kind' => 'transfer', 'bank' => 'Сбер', 'holder_name' => 'Пётр', 'card_number' => '', 'sbp_phone' => '', 'active' => true]);
        $this->assertSame(1, PaymentMethod::count());   // ни карты, ни телефона - не сохраняется
        $lw->callTableAction('edit', $m, ['bank' => 'Т-Банк', 'holder_name' => 'Иван Иванов', 'card_number' => '', 'sbp_phone' => '8 900 111 22 33', 'active' => true]);
        $m->refresh();
        $this->assertSame(['Иван Иванов', null, '+79001112233'], [$m->holder_name, $m->card_number, $m->sbp_phone]);
        $lw->callTableAction('toggle', $m);
        $this->assertFalse($m->refresh()->active);
        $lw->callAction('create', ['kind' => 'alipay', 'holder_name' => 'LI WEI', 'alipay_account' => '+86 138 0000 0000', 'active' => true]);
        $this->assertSame(['alipay', 'Alipay', '+86 138 0000 0000'], [PaymentMethod::latest('id')->first()->kind, PaymentMethod::latest('id')->first()->bank,
            PaymentMethod::latest('id')->first()->alipay_account]);
    }
}
