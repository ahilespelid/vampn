<?php

namespace App\Filament\Resources;

use App\Filament\Resources\UserResource\Pages\ListUsers;
use App\Filament\Resources\UserResource\Pages\ViewUser;
use App\Filament\Support\Admin;
use App\Models\User;
use App\Services\AdminOps;
use App\Support\ApiError;
use App\Support\KeyPool;
use App\Support\Subs;
use App\Support\Time;
use BackedEnum;
use chillerlan\QRCode\Common\EccLevel;
use chillerlan\QRCode\Output\QRMarkupSVG;
use chillerlan\QRCode\QRCode;
use chillerlan\QRCode\QROptions;
use Filament\Actions\Action;
use Filament\Actions\ActionGroup;
use Filament\Actions\BulkAction;
use Filament\Actions\BulkActionGroup;
use Filament\Actions\ViewAction;
use Filament\Forms\Components\DatePicker;
use Filament\Forms\Components\Radio;
use Filament\Forms\Components\Select;
use Filament\Forms\Components\TextInput;
use Filament\Forms\Components\Toggle;
use Filament\Infolists\Components\TextEntry;
use Filament\Notifications\Notification;
use Filament\Resources\Resource;
use Filament\Schemas\Components\Callout;
use Filament\Schemas\Components\Section;
use Filament\Schemas\Components\Utilities\Get;
use Filament\Schemas\Components\Utilities\Set;
use Filament\Schemas\Schema;
use Filament\Support\Icons\Heroicon;
use Filament\Tables\Columns\IconColumn;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Filters\SelectFilter;
use Filament\Tables\Filters\TernaryFilter;
use Filament\Tables\Table;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\HtmlString;

/**
 * Пользователи (ключи) и всё управление ими - как в приложениях, теми же правилами (AdminOps):
 * выдать ключ, роль, почта, подписка (без подписки, продлить, до даты, снять), ключ и QR, отправить, перевыпустить,
 * перенести в ячейку, отключить и включить; массовые действия; рассылка и проверка почты.
 */
class UserResource extends Resource
{
    protected static ?string $model = User::class;
    protected static string|BackedEnum|null $navigationIcon = Heroicon::OutlinedUsers;
    protected static ?string $navigationLabel = 'Пользователи';
    protected static ?string $modelLabel = 'пользователь';
    protected static ?string $pluralModelLabel = 'пользователи';
    protected static string|\UnitEnum|null $navigationGroup = 'Люди и оплата';
    protected static ?int $navigationSort = 1;

    public const STATE = ['admin' => 'суперадмин', 'exempt' => 'без подписки', 'active' => 'оплачено', 'unpaid' => 'без срока',
        'pending' => 'ждёт оплаты', 'suspended' => 'отключён', 'paused' => 'отозван владельцем'];

    public const REASON = ['revoked_in_app' => 'отозван суперадмином', 'revoked_by_owner' => 'отозван владельцем',
        'subscription_expired' => 'подписка кончилась или снята', 'payment_rejected' => 'чек не подтверждён',
        'awaiting_payment' => 'ждёт оплаты', 'deleted' => 'удалён', 'replaced' => 'заменён новым',
        'removed_from_file' => 'убран из users.conf', 'revoked_in_db' => 'отключён в базе'];

    public static function canCreate(): bool
    {
        return false;
    }

    public static function state(User $u): string
    {
        return Subs::accountState(['role' => $u->role, 'subscription_exempt' => $u->subscription_exempt, 'active' => $u->active,
            'revoked_reason' => $u->revoked_reason, 'paid_until' => $u->paid_until ? Time::parse($u->paid_until) : null], Time::now());
    }

    public static function stateColor(string $s): string
    {
        return match ($s) { 'active', 'admin', 'exempt' => 'success', 'unpaid', 'paused' => 'gray', 'pending' => 'warning', default => 'danger' };
    }

    /** «оплачено до 12.01.2027», «без подписки», «без срока»… - как видит суперадмин. */
    public static function subscriptionText(User $u): string
    {
        $s = self::state($u);
        return match ($s) {
            'active' => 'оплачено до '.$u->paid_until->setTimezone(config('vampn.admin_tz'))->format('d.m.Y'),
            'suspended' => self::REASON[$u->revoked_reason ?? ''] ?? 'отключён',
            'unpaid' => $u->paid_until ? 'срок кончился '.$u->paid_until->setTimezone(config('vampn.admin_tz'))->format('d.m.Y') : 'без срока',
            default => self::STATE[$s] ?? $s,
        };
    }

    public static function table(Table $table): Table
    {
        $now = Time::db(Time::now());
        return $table
            ->defaultSort('id', 'desc')
            ->modifyQueryUsing(fn ($query) => $query->leftJoin('key_stats', 'key_stats.key_name', '=', 'users.name')
                ->select('users.*', 'key_stats.last_seen_at as seen_at', DB::raw('COALESCE(key_stats.up_total,0)+COALESCE(key_stats.down_total,0) as traffic')))
            ->columns([
                TextColumn::make('name')->label('ключ')->description(fn (User $u) => $u->profile())->searchable(query: fn ($query, string $search) => $query->where('users.name', 'like', "%{$search}%"))->sortable(),
                TextColumn::make('email')->label('почта')->searchable(query: fn ($query, string $search) => $query->where('users.email', 'like', "%{$search}%"))->sortable()->copyable(),
                TextColumn::make('cell')->label('ячейка')->placeholder('-')->sortable(),
                IconColumn::make('active')->label('работает')->boolean(),
                TextColumn::make('state')->label('подписка')->getStateUsing(fn (User $u) => self::subscriptionText($u))->badge()
                    ->color(fn (User $u) => self::stateColor(self::state($u))),
                TextColumn::make('paid_until')->label('оплачено до')->dateTime('d.m.Y')->placeholder('-')->sortable()->toggleable(isToggledHiddenByDefault: true),
                TextColumn::make('seen_at')->label('подключался')->since()->placeholder('ни разу')->sortable(),
                TextColumn::make('traffic')->label('трафик')->formatStateUsing(fn ($state) => $state ? number_format($state / 1073741824, 2, ',', ' ').' ГБ' : '-')->sortable()->toggleable(),
                TextColumn::make('revoked_reason')->label('почему не работает')->formatStateUsing(fn ($state) => self::REASON[$state] ?? $state)
                    ->placeholder('-')->toggleable(isToggledHiddenByDefault: true),
            ])
            ->filters([
                SelectFilter::make('cell')->label('ячейка')->options(fn () => User::query()->whereNotNull('cell')->distinct()->orderBy('cell')->pluck('cell', 'cell')->all())
                    ->query(fn ($query, array $data) => $data['value'] ? $query->where('users.cell', $data['value']) : $query),
                TernaryFilter::make('active')->label('работает')->queries(true: fn ($query) => $query->where('users.active', 1), false: fn ($query) => $query->where('users.active', 0)),
                // удалённые и заменённые (история) по умолчанию не видны: «удалить» - ключ уходит из списка, запись остаётся
                TernaryFilter::make('gone')->label('удалённые и заменённые')->default(false)
                    ->placeholder('все')->trueLabel('только они')->falseLabel('без них')
                    ->queries(
                        true: fn ($query) => $query->where('users.active', 0)->whereIn('users.revoked_reason', KeyPool::GONE_REASONS),
                        false: fn ($query) => $query->where(fn ($q) => $q->where('users.active', 1)->orWhereNull('users.revoked_reason')
                            ->orWhereNotIn('users.revoked_reason', KeyPool::GONE_REASONS)),
                    ),
                SelectFilter::make('state')->label('подписка')->options(self::STATE)
                    ->query(fn ($query, array $data) => match ($data['value'] ?? null) {
                        'admin' => $query->where('users.role', 'admin'),
                        'exempt' => $query->where('users.role', '<>', 'admin')->where('users.subscription_exempt', 1),
                        'active' => $query->where('users.role', '<>', 'admin')->where('users.subscription_exempt', 0)->where('users.active', 1)->where('users.paid_until', '>', $now),
                        'unpaid' => $query->where('users.role', '<>', 'admin')->where('users.subscription_exempt', 0)->where('users.active', 1)
                            ->where(fn ($q) => $q->whereNull('users.paid_until')->orWhere('users.paid_until', '<=', $now)),
                        'pending' => $query->where('users.role', '<>', 'admin')->where('users.subscription_exempt', 0)->where('users.active', 0)->where('users.revoked_reason', 'awaiting_payment'),
                        'suspended' => $query->where('users.role', '<>', 'admin')->where('users.subscription_exempt', 0)->where('users.active', 0)
                            ->where(fn ($q) => $q->whereNull('users.revoked_reason')->orWhere('users.revoked_reason', '<>', 'awaiting_payment')),
                        default => $query,
                    }),
                SelectFilter::make('role')->label('роль')->options(['admin' => 'суперадмин', 'user' => 'пользователь'])
                    ->query(fn ($query, array $data) => $data['value'] ? $query->where('users.role', $data['value']) : $query),
            ])
            ->recordUrl(fn (User $u) => self::getUrl('view', ['record' => $u]))
            ->recordActions([
                ActionGroup::make([
                    ActionGroup::make([ViewAction::make()->label('подробно: ключи человека, заказы, история')])->dropdown(false),
                    ...array_map(fn (array $g) => ActionGroup::make($g)->dropdown(false), self::manageGroups()),
                ])->label('управление')->icon(Heroicon::OutlinedAdjustmentsHorizontal)->button()->size('sm')->color('gray')->dropdownWidth('sm'),
            ])
            ->toolbarActions([BulkActionGroup::make(self::bulkActions())->label('с выбранными')->dropdownWidth('sm')]);
    }

    // =====================================================================================================================
    // действия с одним ключом (в таблице - «управление», на странице ключа - кнопки сверху)
    // =====================================================================================================================

    /** Действия с ключом по смыслу: сам ключ; человек и подписка; права; работает ли. @return list<list<Action>> */
    public static function manageGroups(): array
    {
        return [
            [self::keyAction(), self::resendAction(), self::reissueAction()],
            [self::subscriptionAction(), self::addKeyAction(), self::moveAction(), self::emailAction()],
            [self::makeAdminAction(), self::makeUserAction()],
            [self::revokeAction(), self::restoreAction(), self::deleteAction()],
        ];
    }

    /** Изменить через AdminOps::patchUser с итогом на экране. */
    private static function patch(User $u, string $title, array $patch): void
    {
        Admin::run($title, fn (AdminOps $ops, string $by) => $ops->patchUser($u->name, $patch, $by));
    }

    public static function keyAction(): Action
    {
        return Action::make('key')->label('ключ и QR')->icon(Heroicon::OutlinedQrCode)
            ->visible(fn (User $u) => (bool) $u->active)
            ->modalHeading(fn (User $u) => 'Ключ '.($u->profile() ?: $u->name))
            ->modalDescription(fn (User $u) => $u->email.' · QR и ключ (токен) открываются в AmneziaVPN; ключ - секрет, никому не пересылайте его без нужды.')
            ->modalWidth('3xl')
            ->modalContent(fn (User $u) => self::keyView($u))
            ->modalSubmitAction(false)->modalCancelActionLabel('закрыть')
            ->extraModalFooterActions(fn (User $u) => [
                Action::make('conf')->label('скачать .conf')->icon(Heroicon::OutlinedArrowDownTray)->color('gray')
                    ->action(function () use ($u) {
                        try {
                            $conf = Admin::ops()->keyLink($u->name, Admin::by())['conf'];
                        } catch (ApiError $e) {
                            Notification::make()->title('Не получилось: '.$e->getMessage())->danger()->send();
                            return null;
                        }
                        if (! $conf) {
                            Notification::make()->title('vampn не отдал .conf для этого ключа')->warning()->send();
                            return null;
                        }
                        return response()->streamDownload(function () use ($conf) {
                            echo $conf."\n";
                        }, ($u->profile() ?: $u->name).'.conf', ['Content-Type' => 'text/plain; charset=utf-8']);
                    }),
            ]);
    }

    /** Окно ключа: QR (для AmneziaVPN), ключ (токен) с кнопкой «скопировать», .conf. */
    public static function keyView(User $u): HtmlString|\Illuminate\Contracts\View\View
    {
        try {
            $k = Admin::ops()->keyLink($u->name, Admin::by());
        } catch (ApiError $e) {
            return new HtmlString('<p style="color:#ff8a9b">vampn не отдал ключ: '.e($e->getMessage()).'</p>');
        }
        $qr = (new QRCode(new QROptions(['outputInterface' => QRMarkupSVG::class, 'eccLevel' => EccLevel::L, 'outputBase64' => true,
            'addQuietzone' => true, 'quietzoneSize' => 2, 'connectPaths' => true, 'svgAddXmlHeader' => false, 'drawLightModules' => false])))->render($k['link']);
        return view('filament.admin.key', ['k' => $k, 'qr' => $qr]);
    }

    public static function resendAction(): Action
    {
        return Action::make('resend')->label('отправить ключ на почту')->icon(Heroicon::OutlinedEnvelope)
            ->visible(fn (User $u) => (bool) $u->active)
            ->requiresConfirmation()->modalHeading(fn (User $u) => 'Отправить ключ '.$u->name.'?')
            ->modalDescription(fn (User $u) => "Тот же ключ уйдёт письмом на {$u->email}. Ключ не меняется.")
            ->modalSubmitActionLabel('отправить')
            ->action(fn (User $u) => Admin::run("Ключ {$u->name} отправлен на {$u->email}", fn (AdminOps $ops, string $by) => $ops->resendKey($u->name, $by), fn () => ''));
    }

    public static function reissueAction(): Action
    {
        return Action::make('reissue')->label('перевыпустить ключ')->icon(Heroicon::OutlinedArrowPath)->color('warning')
            ->visible(fn (User $u) => (bool) $u->active)
            ->requiresConfirmation()->modalHeading(fn (User $u) => 'Перевыпустить ключ '.$u->name.'?')
            ->modalDescription('Новый ключ под тем же именем уйдёт на почту и в приложение, старый сразу перестанет работать. Если ключ сейчас у друга - он вернётся владельцу.')
            ->modalSubmitActionLabel('перевыпустить')
            ->action(fn (User $u) => Admin::run("Ключ {$u->name} перевыпущен", fn (AdminOps $ops, string $by) => $ops->reissueKey($u->name, $by),
                fn () => 'новый ключ уходит на почту и в приложение'));
    }

    public static function subscriptionAction(): Action
    {
        return Action::make('subscription')->label('подписка')->icon(Heroicon::OutlinedCalendarDays)
            ->visible(fn (User $u) => $u->role !== 'admin')
            ->modalHeading(fn (User $u) => 'Подписка: '.$u->email)
            ->modalDescription(fn (User $u) => 'Сейчас: '.self::subscriptionText($u).'. Подписка - про человека: действует на все его ключи.')
            ->modalSubmitActionLabel('сохранить')
            ->fillForm(fn (User $u) => ['exempt' => (bool) $u->subscription_exempt, 'period' => 'keep', 'months' => 1])
            ->schema([
                Toggle::make('exempt')->label('без подписки: пользоваться бесплатно, окно оплаты не показывать')
                    ->disabled(fn (Get $get) => $get('period') === 'cancel'),
                Radio::make('period')->label('срок подписки')->live()->options([
                    'keep' => 'не менять',
                    'extend' => 'продлить',
                    'until' => 'оплачено до даты',
                    'clear' => 'снять срок: ключи работают, срок не считается («без срока»)',
                    'cancel' => 'снять подписку: ключи отключатся, человеку уйдёт письмо, оплатить снова он сможет в приложении',
                ]),
                Select::make('months')->label('на сколько')->options([1 => '1 месяц', 2 => '2 месяца', 3 => '3 месяца', 6 => '6 месяцев', 12 => '12 месяцев'])
                    ->visible(fn (Get $get) => $get('period') === 'extend')->required(fn (Get $get) => $get('period') === 'extend')
                    ->helperText('от конца оплаченного срока, а если он уже кончился - от сегодня; отключённые за неоплату ключи включатся'),
                DatePicker::make('until')->label('оплачено до (включительно)')->native(false)->displayFormat('d.m.Y')->minDate(now()->addDay()->startOfDay())
                    ->visible(fn (Get $get) => $get('period') === 'until')->required(fn (Get $get) => $get('period') === 'until'),
            ])
            ->action(function (User $u, array $data) {
                $patch = match ($data['period'] ?? 'keep') {
                    'extend' => ['extend_months' => (int) $data['months']],
                    'until' => ['paid_until' => (string) $data['until']],
                    'clear' => ['paid_until' => null],
                    'cancel' => ['cancel_subscription' => true],
                    default => [],
                };
                if (($data['period'] ?? '') !== 'cancel' && array_key_exists('exempt', $data) && (bool) $data['exempt'] !== (bool) $u->subscription_exempt) {
                    $patch['subscription_exempt'] = (bool) $data['exempt'];
                }
                if (! $patch) {
                    Notification::make()->title('Ничего не изменилось')->send();
                    return;
                }
                self::patch($u, 'Подписка '.$u->email, $patch);
            });
    }

    /** Ещё один ключ человеку (сверх трёх - можно): имя по правилу admin → admin2, admin3, ячейку выбирает суперадмин. */
    public static function addKeyAction(): Action
    {
        return Action::make('addKey')->label('ещё ключ этому человеку')->icon(Heroicon::OutlinedPlusCircle)
            ->modalHeading(fn (User $u) => 'Новый ключ для '.$u->email)
            ->modalDescription('Ключ сразу уйдёт на почту и в приложение. Подписка у нового ключа - как у остальных ключей человека.')
            ->modalSubmitActionLabel('выдать ключ')
            ->fillForm(fn (User $u) => ['name' => Admin::ops()->suggestName($u->email), 'cell' => $u->cell ?: 0])
            ->schema([
                TextInput::make('name')->label('имя ключа')->required()->maxLength(32)->regex('/^[A-Za-z0-9._-]{1,32}$/')
                    ->helperText('латиница, цифры, точка, _ и -; по правилу - имя первого ключа с номером'),
                Select::make('cell')->label('ячейка')->options(fn () => Admin::cellOptions())->required(),
            ])
            ->action(fn (User $u, array $data) => Admin::run("Ключ {$data['name']} выдан {$u->email}",
                fn (AdminOps $ops, string $by) => $ops->createUser($data['name'], $u->email, 'user', (int) $data['cell'], $by)));
    }

    public static function moveAction(): Action
    {
        return Action::make('move')->label('перенести в другую ячейку')->icon(Heroicon::OutlinedArrowsRightLeft)
            ->visible(fn (User $u) => (bool) $u->active)
            ->modalHeading(fn (User $u) => 'Перенести '.$u->name.' в другую ячейку')
            ->modalSubmitActionLabel('перенести')
            ->schema(fn (User $u) => [
                Callout::make('Человеку уйдёт новый ключ, старый перестанет работать.')->warning(),
                Select::make('cell')->label('куда')->options(fn () => Admin::cellOptions(auto: false, except: $u->cell))->required(),
            ])
            ->action(fn (User $u, array $data) => Admin::run("Перенос {$u->name} в ячейку {$data['cell']}",
                fn (AdminOps $ops, string $by) => $ops->move([$u->name], (int) $data['cell'], $by)));
    }

    public static function emailAction(): Action
    {
        return Action::make('email')->label('сменить почту: отдать ключ другому')->icon(Heroicon::OutlinedAtSymbol)
            ->modalHeading(fn (User $u) => 'Почта ключа '.$u->name)
            ->modalDescription('Ключ перейдёт к этой почте - другому человеку или тому же с новым адресом: вход в приложение, письма и ключи - по ней.')
            ->modalSubmitActionLabel('сохранить')
            ->fillForm(fn (User $u) => ['email' => $u->email])
            ->schema([TextInput::make('email')->label('почта')->email()->required()->maxLength(255)])
            ->action(fn (User $u, array $data) => self::patch($u, 'Почта ключа '.$u->name, ['email' => $data['email']]));
    }

    public static function makeAdminAction(): Action
    {
        return Action::make('makeAdmin')->label('сделать суперадмином')->icon(Heroicon::OutlinedShieldCheck)->color('warning')
            ->visible(fn (User $u) => $u->role !== 'admin' && $u->active)
            ->requiresConfirmation()->modalHeading(fn (User $u) => 'Сделать '.$u->name.' суперадмином?')
            ->modalDescription(fn (User $u) => "{$u->email} получит все права: веб-админка, управление людьми, серверами и оплатой. Подписка ему не нужна.")
            ->modalSubmitActionLabel('сделать суперадмином')
            ->action(fn (User $u) => self::patch($u, 'Роль '.$u->name, ['role' => 'admin']));
    }

    public static function makeUserAction(): Action
    {
        return Action::make('makeUser')->label('снять права суперадмина')->icon(Heroicon::OutlinedShieldExclamation)->color('warning')
            ->visible(fn (User $u) => $u->role === 'admin')
            ->requiresConfirmation()->modalHeading(fn (User $u) => 'Снять с '.$u->name.' права суперадмина?')
            ->modalDescription('Ключ станет обычным: без веб-админки и управления. Последнего суперадмина снять нельзя.')
            ->modalSubmitActionLabel('снять права')
            ->action(fn (User $u) => self::patch($u, 'Роль '.$u->name, ['role' => 'user']));
    }

    public static function revokeAction(): Action
    {
        return Action::make('revoke')->label('отозвать ключ')->icon(Heroicon::OutlinedNoSymbol)->color('danger')
            ->visible(fn (User $u) => (bool) $u->active)
            ->requiresConfirmation()->modalHeading(fn (User $u) => 'Отозвать ключ '.$u->name.'?')
            ->modalDescription('Ключ сразу перестанет работать (и у друга, если отдан ему), входы в приложение с ним закроются. Запись и история останутся, вернуть можно. Последнего суперадмина отозвать нельзя.')
            ->modalSubmitActionLabel('отозвать')
            ->action(fn (User $u) => self::patch($u, 'Ключ '.$u->name, ['active' => false]));
    }

    public static function restoreAction(): Action
    {
        return Action::make('restore')->label('вернуть ключ')->icon(Heroicon::OutlinedPower)->color('success')
            ->visible(fn (User $u) => ! $u->active && ! KeyPool::gone($u->toArray()))
            ->requiresConfirmation()->modalHeading(fn (User $u) => 'Вернуть ключ '.$u->name.'?')
            ->modalDescription(fn (User $u) => "Ключ снова заработает с новыми ключами шифрования и придёт на {$u->email}.")
            ->modalSubmitActionLabel('вернуть')
            ->action(fn (User $u) => self::patch($u, 'Ключ '.$u->name, ['active' => true]));
    }

    public static function deleteAction(): Action
    {
        return Action::make('deleteKey')->label('удалить ключ')->icon(Heroicon::OutlinedTrash)->color('danger')
            ->visible(fn (User $u) => ! KeyPool::gone($u->toArray()))
            ->requiresConfirmation()->modalHeading(fn (User $u) => 'Удалить ключ '.$u->name.' насовсем?')
            ->modalDescription('Ключ перестанет работать везде, в том числе у друга, если отдан ему, и уйдёт из ключей человека: место освободится. Запись и история останутся в базе, но вернуть ключ нельзя - только выдать новый. Последнего суперадмина удалить нельзя.')
            ->modalSubmitActionLabel('удалить')
            ->action(fn (User $u) => Admin::run('Ключ '.$u->name, fn (AdminOps $ops, string $by) => $ops->deleteKey($u->name, $by)));
    }

    // =====================================================================================================================
    // массовые действия
    // =====================================================================================================================

    /** Люди среди выбранных ключей: по одному ключу на почту (подписка - про человека). */
    private static function people(Collection $records, bool $withAdmins = false): array
    {
        $out = [];
        foreach ($records as $u) {
            if (! $withAdmins && $u->role === 'admin') {
                continue;
            }
            $out[$u->email] ??= $u;
        }
        return array_values($out);
    }

    /** @return list<BulkAction> */
    public static function bulkActions(): array
    {
        $byPerson = fn (string $title, array $patch) => fn (Collection $records) => Admin::each($title, self::people($records),
            fn (User $u) => $u->email, fn (AdminOps $ops, string $by, User $u) => $ops->patchUser($u->name, $patch, $by));
        return [
            BulkAction::make('bulkExempt')->label('без подписки')->icon(Heroicon::OutlinedGift)
                ->requiresConfirmation()->modalDescription('Выбранные люди будут пользоваться бесплатно, окно оплаты им не покажется. Суперадмины пропускаются.')
                ->action($byPerson('Без подписки', ['subscription_exempt' => true]))->deselectRecordsAfterCompletion(),
            BulkAction::make('bulkExemptOff')->label('снять «без подписки»')->icon(Heroicon::OutlinedXCircle)
                ->requiresConfirmation()->modalDescription('Отметка снимется; срок оплаты останется как есть.')
                ->action($byPerson('Отметка «без подписки» снята', ['subscription_exempt' => false]))->deselectRecordsAfterCompletion(),
            BulkAction::make('bulkExtend')->label('продлить подписку')->icon(Heroicon::OutlinedCalendarDays)
                ->schema([Select::make('months')->label('на сколько')->options([1 => '1 месяц', 2 => '2 месяца', 3 => '3 месяца', 6 => '6 месяцев', 12 => '12 месяцев'])
                    ->default(1)->required()->helperText('каждому - от конца его оплаченного срока или от сегодня')])
                ->action(fn (Collection $records, array $data) => Admin::each('Подписка продлена на '.$data['months'].' мес', self::people($records),
                    fn (User $u) => $u->email, fn (AdminOps $ops, string $by, User $u) => $ops->patchUser($u->name, ['extend_months' => (int) $data['months']], $by)))
                ->deselectRecordsAfterCompletion(),
            BulkAction::make('bulkCancel')->label('снять подписку')->icon(Heroicon::OutlinedNoSymbol)->color('danger')
                ->requiresConfirmation()->modalDescription('У выбранных людей срок и «без подписки» снимутся, ключи отключатся, каждому уйдёт письмо. Суперадмины пропускаются.')
                ->modalSubmitActionLabel('снять подписку')
                ->action($byPerson('Подписка снята', ['cancel_subscription' => true]))->deselectRecordsAfterCompletion(),
            BulkAction::make('bulkResend')->label('отправить ключи на почту')->icon(Heroicon::OutlinedEnvelope)
                ->requiresConfirmation()->modalDescription('Каждому работающему ключу - письмо с тем же ключом. Отправка идёт заданиями в журнале.')
                ->action(fn (Collection $records) => Admin::each('Ключи поставлены в отправку', $records->filter(fn (User $u) => $u->active),
                    fn (User $u) => $u->name, fn (AdminOps $ops, string $by, User $u) => $ops->vampn($by)->enqueue('resend', $u->name)))
                ->deselectRecordsAfterCompletion(),
            BulkAction::make('bulkMove')->label('перенести в ячейку')->icon(Heroicon::OutlinedArrowsRightLeft)
                ->schema([
                    Callout::make('Всем выбранным уйдут новые ключи, старые перестанут работать.')->warning(),
                    Select::make('cell')->label('куда')->options(fn () => Admin::cellOptions(auto: false))->required(),
                ])
                ->action(function (Collection $records, array $data) {
                    $names = $records->filter(fn (User $u) => $u->active)->pluck('name')->sort()->values()->all();
                    Admin::run('Перенос в ячейку '.$data['cell'].' ('.count($names).')', fn (AdminOps $ops, string $by) => $ops->move($names, (int) $data['cell'], $by));
                })->deselectRecordsAfterCompletion(),
            BulkAction::make('bulkRevoke')->label('отозвать ключи')->icon(Heroicon::OutlinedNoSymbol)->color('danger')
                ->requiresConfirmation()->modalDescription('Выбранные ключи сразу перестанут работать; запись и история останутся, вернуть можно. Последнего суперадмина отозвать нельзя.')
                ->modalSubmitActionLabel('отозвать')
                ->action(fn (Collection $records) => Admin::each('Ключи отозваны', $records->filter(fn (User $u) => $u->active), fn (User $u) => $u->name,
                    fn (AdminOps $ops, string $by, User $u) => $ops->patchUser($u->name, ['active' => false], $by)))
                ->deselectRecordsAfterCompletion(),
            BulkAction::make('bulkRestore')->label('вернуть ключи')->icon(Heroicon::OutlinedPower)->color('success')
                ->requiresConfirmation()->modalDescription('Выбранные отозванные ключи снова заработают и придут на почту. Удалённые не возвращаются.')
                ->modalSubmitActionLabel('вернуть')
                ->action(fn (Collection $records) => Admin::each('Ключи возвращены', $records->filter(fn (User $u) => ! $u->active && ! KeyPool::gone($u->toArray())),
                    fn (User $u) => $u->name, fn (AdminOps $ops, string $by, User $u) => $ops->patchUser($u->name, ['active' => true], $by)))
                ->deselectRecordsAfterCompletion(),
            BulkAction::make('bulkDelete')->label('удалить ключи')->icon(Heroicon::OutlinedTrash)->color('danger')
                ->requiresConfirmation()->modalHeading('Удалить выбранные ключи насовсем?')
                ->modalDescription('Ключи перестанут работать везде, в том числе у друзей, и уйдут из ключей людей; записи и история останутся. Вернуть нельзя. Последнего суперадмина удалить нельзя.')
                ->modalSubmitActionLabel('удалить')
                ->action(fn (Collection $records) => Admin::each('Ключи удалены', $records->filter(fn (User $u) => ! KeyPool::gone($u->toArray())),
                    fn (User $u) => $u->name, fn (AdminOps $ops, string $by, User $u) => $ops->deleteKey($u->name, $by)))
                ->deselectRecordsAfterCompletion(),
        ];
    }

    // =====================================================================================================================
    // выдать ключ и почта (наверху списка)
    // =====================================================================================================================

    /** Выдать ключ: новому человеку или ещё один - тому, у кого ключи уже есть. */
    public static function createAction(): Action
    {
        return Action::make('create')->label('выдать ключ')->icon(Heroicon::OutlinedKey)->color('primary')
            ->modalHeading('Выдать ключ')
            ->modalDescription('Ключ сразу уйдёт на почту и в приложение. Вход в приложение - по коду на эту почту. У человека с ключами имя подставится по правилу: admin → admin2, admin3.')
            ->modalSubmitActionLabel('выдать ключ')
            ->fillForm(['cell' => 0, 'role' => 'user'])
            ->schema([
                TextInput::make('email')->label('почта')->email()->required()->maxLength(255)->live(onBlur: true)
                    ->afterStateUpdated(function (?string $state, Set $set, Get $get) {
                        $name = $state ? Admin::ops()->suggestName($state) : null;
                        if ($name && (! $get('name') || $get('name_auto'))) {
                            $set('name', $name);
                            $set('name_auto', true);
                        }
                    }),
                TextInput::make('name')->label('имя ключа')->required()->maxLength(32)->regex('/^[A-Za-z0-9._-]{1,32}$/')
                    ->helperText('латиница, цифры, точка, _ и -; станет профилем vampnN-имя в AmneziaVPN')
                    ->afterStateUpdated(fn (Set $set) => $set('name_auto', false)),
                \Filament\Forms\Components\Hidden::make('name_auto')->default(false),
                Select::make('cell')->label('ячейка')->options(fn () => Admin::cellOptions())->required(),
                Radio::make('role')->label('роль')->options(['user' => 'пользователь', 'admin' => 'суперадмин'])->inline()->required(),
            ])
            ->action(fn (array $data) => Admin::run("Ключ {$data['name']} выдан {$data['email']}",
                fn (AdminOps $ops, string $by) => $ops->createUser($data['name'], $data['email'], $data['role'], (int) $data['cell'], $by)));
    }

    /** Рассылка и проверка почты. */
    public static function mailActions(): ActionGroup
    {
        return ActionGroup::make([
            Action::make('resendAll')->label('ключ всем заново')->icon(Heroicon::OutlinedPaperAirplane)
                ->requiresConfirmation()->modalHeading('Отправить ключ всем?')
                ->modalDescription('Каждый работающий ключ уйдёт письмом владельцу. Ключи не меняются. Займёт несколько минут - итог будет в журнале заданий.')
                ->modalSubmitActionLabel('отправить всем')
                ->action(fn () => Admin::run('Ключ всем заново', fn (AdminOps $ops, string $by) => $ops->resendAll($by))),
            Action::make('mailStatus')->label('кому ушёл ключ')->icon(Heroicon::OutlinedInboxStack)
                ->modalHeading('Кому и когда ушёл ключ')->modalWidth('4xl')
                ->modalContent(fn () => Admin::output(fn (AdminOps $ops, string $by) => $ops->mailStatus($by)))
                ->modalSubmitAction(false)->modalCancelActionLabel('закрыть'),
            Action::make('mailTest')->label('проверить почту')->icon(Heroicon::OutlinedEnvelopeOpen)
                ->requiresConfirmation()->modalHeading('Тестовое письмо')
                ->modalDescription(fn () => 'Письмо уйдёт только вам: '.Admin::by().'. Не пришло - ключи тоже не дойдут. Не чаще раза в минуту.')
                ->modalSubmitActionLabel('отправить')
                ->action(fn () => Admin::run('Тестовое письмо отправлено на '.Admin::by(), fn (AdminOps $ops, string $by) => $ops->mailTest($by))),
            Action::make('mailAlert')->label('проверить тревогу')->icon(Heroicon::OutlinedBellAlert)
                ->requiresConfirmation()->modalHeading('Письмо-тревога')
                ->modalDescription('Письмо с фиксированным текстом уйдёт на адрес тревог vampn (ALERT_EMAIL). Не чаще раза в минуту.')
                ->modalSubmitActionLabel('отправить')
                ->action(fn () => Admin::run('Письмо-тревога', fn (AdminOps $ops, string $by) => $ops->mailAlert($by))),
        ])->label('почта')->icon(Heroicon::OutlinedEnvelope)->button()->color('gray');
    }

    // =====================================================================================================================
    // страница ключа
    // =====================================================================================================================

    public static function infolist(Schema $schema): Schema
    {
        $tz = config('vampn.admin_tz');
        return $schema->components([
            Section::make(fn (User $u) => $u->profile() ?: $u->name)->columns(4)->columnSpanFull()->schema([
                TextEntry::make('email')->label('почта')->copyable(),
                TextEntry::make('role')->label('роль')->formatStateUsing(fn ($state) => $state === 'admin' ? 'суперадмин' : 'пользователь'),
                TextEntry::make('cell')->label('ячейка')->placeholder('-'),
                TextEntry::make('state')->label('подписка')->badge()->state(fn (User $u) => self::subscriptionText($u))->color(fn (User $u) => self::stateColor(self::state($u))),
                TextEntry::make('active')->label('ключ')->formatStateUsing(fn ($state) => $state ? 'работает' : 'отключён')->badge()->color(fn ($state) => $state ? 'success' : 'danger'),
                TextEntry::make('created_at')->label('заведён')->dateTime('d.m.Y H:i'),
                TextEntry::make('revoked_at')->label('отключён')->dateTime('d.m.Y H:i')->placeholder('-'),
                TextEntry::make('revoked_reason')->label('почему')->formatStateUsing(fn ($state) => self::REASON[$state] ?? $state)->placeholder('-'),
            ]),
            Section::make('Ключи человека')->description('Все ключи этой почты, вместе с отключёнными и заменёнными (история)')->columnSpanFull()->schema([
                TextEntry::make('keys')->hiddenLabel()->state(fn (User $u) => self::personKeys($u)),
            ]),
            Section::make('Заказы')->columnSpanFull()->collapsible()->schema([
                TextEntry::make('orders')->hiddenLabel()->state(fn (User $u) => self::personOrders($u)),
            ]),
            Section::make('История')->description('Все ключи человека: что менялось и откуда')->columnSpanFull()->collapsible()->schema([
                TextEntry::make('events')->hiddenLabel()->listWithLineBreaks()->state(fn (User $u) => DB::table('user_events as e')
                    ->join('users as u', 'u.id', '=', 'e.user_id')->where('u.email', $u->email)->orderByDesc('e.id')->limit(40)
                    ->get(['e.*', 'u.name'])->map(fn ($e) => Time::parse($e->created_at)->setTimezone($tz)->format('d.m.Y H:i')
                        ." · {$e->name} · ".(self::EVENT[$e->event] ?? $e->event).self::eventValues($e))->all())->placeholder('нет'),
            ]),
        ]);
    }

    public const EVENT = ['created' => 'заведён', 'email_changed' => 'почта', 'revoked' => 'отозван', 'restored' => 'возвращён',
        'role_changed' => 'роль', 'conflict' => 'конфликт', 'paid' => 'оплата', 'exempt_changed' => 'без подписки',
        'replaced' => 'заменён', 'subscription_changed' => 'срок подписки'];

    /** «· было → стало» человеческими словами: причины отключения, да/нет, роли. */
    private static function eventValues(object $e): string
    {
        $word = function (?string $v) use ($e): string {
            if ($v === null || $v === '') {
                return '';
            }
            return match (true) {
                $e->event === 'exempt_changed' => $v === 'true' ? 'да' : 'нет',
                $e->event === 'role_changed' => $v === 'admin' ? 'суперадмин' : 'пользователь',
                $e->event === 'revoked' && isset(self::REASON[$v]) => self::REASON[$v],
                default => $v,
            };
        };
        [$old, $new] = [$word($e->old_value), $word($e->new_value)];
        if ($e->event === 'revoked' && $old !== '' && $new === '') {
            return '';   // старые записи: в old_value - почта
        }
        $txt = trim($old.' → '.$new, ' →');
        return $txt !== '' ? ' · '.$txt : '';
    }

    private static function personKeys(User $u): HtmlString
    {
        $rows = User::query()->where('email', $u->email)->orderBy('id')->get();
        $html = '<table class="vp-mini"><thead><tr><th>ключ</th><th>ячейка</th><th>состояние</th><th>подписка</th><th>заведён</th></tr></thead><tbody>';
        foreach ($rows as $k) {
            $url = self::getUrl('view', ['record' => $k->id]);
            $me = $k->id === $u->id ? ' class="vp-me"' : '';
            $html .= "<tr{$me}><td><a href=\"".e($url).'">'.e($k->name).'</a>'.($k->role === 'admin' ? ' <span class="vp-tag">суперадмин</span>' : '')
                .'</td><td>'.e((string) ($k->cell ?? '-')).'</td><td>'.($k->active ? 'работает' : e(self::REASON[$k->revoked_reason ?? ''] ?? ($k->revoked_reason ?: 'отключён')))
                .'</td><td>'.e(self::subscriptionText($k)).'</td><td>'.e($k->created_at ? Time::parse($k->created_at)->setTimezone(config('vampn.admin_tz'))->format('d.m.Y') : '-').'</td></tr>';
        }
        $live = count(KeyPool::pool(app(\App\Services\Store::class)->keysByEmail($u->email)));
        return new HtmlString($html.'</tbody></table><p class="vp-muted" style="margin-top:.5rem">в работе у человека: '.$live
            .' (сам он выпускает до '.KeyPool::KEY_LIMIT.', суперадмин может выдать больше)</p>');
    }

    private static function personOrders(User $u): HtmlString|string
    {
        $orders = DB::table('orders')->where('email', $u->email)->orderByDesc('id')->limit(20)->get();
        if ($orders->isEmpty()) {
            return 'заказов нет';
        }
        $html = '<table class="vp-mini"><thead><tr><th>#</th><th>создан</th><th>срок</th><th>сумма</th><th>состояние</th><th>до</th></tr></thead><tbody>';
        foreach ($orders as $o) {
            $html .= '<tr><td><a href="'.e(OrderResource::getUrl('view', ['record' => $o->id])).'">'.$o->id.'</a></td><td>'
                .e(Time::parse($o->created_at)->setTimezone(config('vampn.admin_tz'))->format('d.m.Y')).'</td><td>'.(int) $o->months.' мес</td><td>'
                .(int) $o->amount.' ₽</td><td>'.e(OrderResource::STATUS[$o->status] ?? $o->status).'</td><td>'
                .e($o->period_until ? Time::parse($o->period_until)->setTimezone(config('vampn.admin_tz'))->format('d.m.Y') : '-').'</td></tr>';
        }
        return new HtmlString($html.'</tbody></table>');
    }

    public static function viewActions(): array
    {
        return [
            self::keyAction()->button(),
            self::subscriptionAction()->button()->color('gray'),
            ActionGroup::make([self::resendAction(), self::reissueAction(), self::addKeyAction(), self::moveAction(), self::emailAction(),
                self::makeAdminAction(), self::makeUserAction(), self::revokeAction(), self::restoreAction(), self::deleteAction()])
                ->label('ещё')->icon(Heroicon::OutlinedEllipsisHorizontal)->button()->color('gray'),
        ];
    }

    public static function getPages(): array
    {
        return ['index' => ListUsers::route('/'), 'view' => ViewUser::route('/{record}')];
    }
}
