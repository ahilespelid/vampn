<?php

namespace App\Filament\Resources;

use App\Filament\Resources\UserResource\Pages\ListUsers;
use App\Filament\Resources\UserResource\Pages\ViewUser;
use App\Filament\Support\Admin;
use App\Filament\Support\People;
use App\Filament\Support\Seen;
use App\Models\User;
use App\Services\AdminOps;
use App\Support\ApiError;
use App\Support\KeyPool;
use App\Support\PersonSettings;
use App\Support\Settings;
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
use Filament\Forms\Components\ToggleButtons;
use Filament\Notifications\Notification;
use Filament\Resources\Resource;
use Filament\Schemas\Components\Callout;
use Filament\Schemas\Components\Utilities\Get;
use Filament\Schemas\Components\Utilities\Set;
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
 * Все ключи списком (люди - PeoplePage) и всё управление ими - как в приложениях, теми же правилами (AdminOps):
 * выдать ключ, роль, почта, подписка (без подписки, продлить, до даты, снять), ключ и QR, отправить, перевыпустить,
 * перенести в ячейку, отключить и включить; массовые действия; рассылка и проверка почты.
 */
class UserResource extends Resource
{
    protected static ?string $model = User::class;
    protected static string|BackedEnum|null $navigationIcon = Heroicon::OutlinedUsers;
    protected static ?string $navigationLabel = 'Пользователи';
    protected static ?string $modelLabel = 'ключ';
    protected static ?string $pluralModelLabel = 'ключи';
    protected static string|\UnitEnum|null $navigationGroup = 'Люди и оплата';
    protected static ?int $navigationSort = 1;

    public const STATE = ['admin' => 'суперадмин', 'exempt' => 'навсегда', 'active' => 'оплачено', 'free' => 'бесплатные дни', 'unpaid' => 'без срока',
        'pending' => 'ждёт оплаты', 'suspended' => 'отключён', 'paused' => 'отозван владельцем'];

    public const REASON = ['revoked_in_app' => 'отозван суперадмином', 'revoked_by_owner' => 'отозван владельцем',
        'subscription_expired' => 'подписка кончилась или снята', 'payment_rejected' => 'оплата не подтвердилась',
        'awaiting_payment' => 'ждёт оплаты', 'blocked' => 'человек заблокирован', 'paused_by_admin' => 'доступ на паузе', 'deleted' => 'удалён', 'removed_by_owner' => 'удалён владельцем', 'replaced' => 'заменён новым',
        'removed_from_file' => 'убран из users.conf', 'revoked_in_db' => 'отключён в базе'];

    public static function canCreate(): bool
    {
        return false;
    }

    public static function state(User $u): string
    {
        return Subs::accountState(['role' => $u->role, 'subscription_exempt' => $u->subscription_exempt, 'active' => $u->active,
            'revoked_reason' => $u->revoked_reason, 'paid_until' => $u->paid_until ? Time::parse($u->paid_until) : null, 'free' => $u->free, 'trial_until' => $u->trial_until ? Time::parse($u->trial_until) : null], Time::now());
    }

    public static function stateColor(string $s): string
    {
        return match ($s) { 'active', 'admin', 'exempt', 'free' => 'success', 'unpaid', 'paused' => 'gray', 'pending' => 'warning', default => 'danger' };
    }

    /** «оплачено до 12.01.2027», «без подписки», «без срока»… - как видит суперадмин. */
    public static function subscriptionText(User $u): string
    {
        $s = self::state($u);
        return match ($s) {
            'active' => 'оплачено до '.$u->paid_until->setTimezone(config('vampn.admin_tz'))->format('d.m.Y'),
            'suspended' => self::REASON[$u->revoked_reason ?? ''] ?? 'отключён',
            'unpaid' => $u->paid_until ? 'срок кончился '.$u->paid_until->setTimezone(config('vampn.admin_tz'))->format('d.m.Y') : 'без срока',
            'free' => $u->trial_until ? 'бесплатно до '.Time::parse($u->trial_until)->setTimezone(config('vampn.admin_tz'))->format('d.m.Y') : 'бесплатный ключ без срока',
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
                TextColumn::make('name')->label('Ключ')->description(fn (User $u) => $u->profile())->searchable(query: fn ($query, string $search) => $query->where('users.name', 'like', "%{$search}%"))->sortable(),
                TextColumn::make('email')->label('Почта')->searchable(query: fn ($query, string $search) => $query->where('users.email', 'like', "%{$search}%"))->sortable()->copyable(),
                TextColumn::make('cell')->label('Сервер')->placeholder('-')->sortable(),
                IconColumn::make('active')->label('Работает')->boolean(),
                TextColumn::make('state')->label('Подписка')->getStateUsing(fn (User $u) => self::subscriptionText($u))->badge()
                    ->color(fn (User $u) => self::stateColor(self::state($u))),
                TextColumn::make('paid_until')->label('Оплачено до')->dateTime('d.m.Y')->placeholder('-')->sortable()->toggleable(isToggledHiddenByDefault: true),
                TextColumn::make('seen_at')->label('Подключался')->state(fn (User $u) => Seen::at($u->seen_at, $u->name))->since()->placeholder('ни разу')->sortable(),
                TextColumn::make('traffic')->label('Трафик')->formatStateUsing(fn ($state) => $state ? number_format($state / 1073741824, 2, ',', ' ').' ГБ' : '-')->sortable()->toggleable(),
                TextColumn::make('revoked_reason')->label('Почему не работает')->formatStateUsing(fn ($state) => self::REASON[$state] ?? $state)
                    ->placeholder('-')->toggleable(isToggledHiddenByDefault: true),
            ])
            ->filters([
                SelectFilter::make('cell')->label('Сервер')->options(fn () => User::query()->whereNotNull('cell')->distinct()->orderBy('cell')->pluck('cell', 'cell')->all())
                    ->query(fn ($query, array $data) => $data['value'] ? $query->where('users.cell', $data['value']) : $query),
                TernaryFilter::make('active')->label('Работает')->queries(true: fn ($query) => $query->where('users.active', 1), false: fn ($query) => $query->where('users.active', 0)),
                // удалённые и заменённые (история) по умолчанию не видны: «удалить» - ключ уходит из списка, запись остаётся
                TernaryFilter::make('gone')->label('Удалённые и заменённые')->default(false)
                    ->placeholder('все')->trueLabel('только они')->falseLabel('без них')
                    ->queries(
                        true: fn ($query) => $query->where('users.active', 0)->whereIn('users.revoked_reason', KeyPool::GONE_REASONS),
                        false: fn ($query) => $query->where(fn ($q) => $q->where('users.active', 1)->orWhereNull('users.revoked_reason')
                            ->orWhereNotIn('users.revoked_reason', KeyPool::GONE_REASONS)),
                    ),
                SelectFilter::make('state')->label('Подписка')->options(self::STATE)
                    ->query(fn ($query, array $data) => match ($data['value'] ?? null) {
                        'admin' => $query->where('users.role', 'admin'),
                        'exempt' => $query->where('users.role', '<>', 'admin')->where('users.subscription_exempt', 1),
                        'active' => $query->where('users.role', '<>', 'admin')->where('users.subscription_exempt', 0)->where('users.active', 1)->where('users.paid_until', '>', $now),
                        'free' => $query->where('users.role', '<>', 'admin')->where('users.subscription_exempt', 0)->where('users.active', 1)->where('users.free', 1)
                            ->where(fn ($q) => $q->whereNull('users.trial_until')->orWhere('users.trial_until', '>', $now))
                            ->where(fn ($q) => $q->whereNull('users.paid_until')->orWhere('users.paid_until', '<=', $now)),
                        'unpaid' => $query->where(fn ($q) => $q->where('users.free', 0)->orWhere('users.trial_until', '<=', $now))->where('users.role', '<>', 'admin')->where('users.subscription_exempt', 0)->where('users.active', 1)
                            ->where(fn ($q) => $q->whereNull('users.paid_until')->orWhere('users.paid_until', '<=', $now)),
                        'pending' => $query->where('users.role', '<>', 'admin')->where('users.subscription_exempt', 0)->where('users.active', 0)->where('users.revoked_reason', 'awaiting_payment'),
                        'suspended' => $query->where('users.role', '<>', 'admin')->where('users.subscription_exempt', 0)->where('users.active', 0)
                            ->where(fn ($q) => $q->whereNull('users.revoked_reason')->orWhere('users.revoked_reason', '<>', 'awaiting_payment')),
                        default => $query,
                    }),
                SelectFilter::make('role')->label('Роль')->options(['admin' => 'суперадмин', 'user' => 'пользователь'])
                    ->query(fn ($query, array $data) => $data['value'] ? $query->where('users.role', $data['value']) : $query),
            ])
            ->recordUrl(fn (User $u) => self::getUrl('view', ['record' => $u]))
            ->recordActions([
                ActionGroup::make([
                    ActionGroup::make([ViewAction::make()->label('Карточка человека')])->dropdown(false),
                    ...array_map(fn (array $g) => ActionGroup::make($g)->dropdown(false), self::manageGroups()),
                ])->label('Управление')->icon(Heroicon::OutlinedAdjustmentsHorizontal)->button()->size('sm')->color('gray')->dropdownWidth('sm'),
            ])
            ->toolbarActions([BulkActionGroup::make(self::bulkActions())->label('С выбранными')->dropdownWidth('sm')]);
    }

    // =====================================================================================================================
    // действия с одним ключом (в таблице - «управление», на странице ключа - кнопки сверху)
    // =====================================================================================================================

    /** Действия с ключом по смыслу: сам ключ; человек и подписка; права; работает ли. @return list<list<Action>> */
    public static function manageGroups(): array
    {
        return [
            [self::keyAction(), self::reissueAction()],
            [self::subscriptionAction(), self::addKeyAction(), self::moveAction(), self::emailAction()],
            [self::blockAction(), self::unblockAction(), self::signOutAction()],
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
        return Action::make('key')->label('Ключ и QR')->icon(Heroicon::OutlinedQrCode)
            ->visible(fn (User $u) => (bool) $u->active)
            ->modalHeading(fn (User $u) => 'Ключ '.($u->profile() ?: $u->name))
            ->modalDescription(fn (User $u) => $u->email.'. Отправляйте ключ только этому человеку: с ним подключится любой.')
            ->modalWidth('3xl')
            ->modalContent(fn (User $u) => self::keyView($u))
            ->modalSubmitAction(false)->modalCancelActionLabel('Закрыть')
            ->extraModalFooterActions(fn (User $u) => [
                Action::make('conf')->label('Скачать .conf')->icon(Heroicon::OutlinedArrowDownTray)->color('gray')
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

    public static function reissueAction(): Action
    {
        return Action::make('reissue')->label('Перевыпустить ключ')->icon(Heroicon::OutlinedArrowPath)->color('warning')
            ->visible(fn (User $u) => (bool) $u->active)
            ->requiresConfirmation()->modalHeading(fn (User $u) => 'Перевыпустить ключ '.$u->name.'?')
            ->modalDescription('Нужно, если ключ попал в чужие руки. Старый сразу перестанет работать, новый появится у человека в приложении. Если ключ передан, он вернётся владельцу.')
            ->modalSubmitActionLabel('Перевыпустить')
            ->action(fn (User $u) => Admin::run("Ключ {$u->name} перевыпущен", fn (AdminOps $ops, string $by) => $ops->reissueKey($u->name, $by),
                fn () => 'новый ключ уже в приложении'));
    }

    public static function subscriptionAction(): Action
    {
        return Action::make('subscription')->label('Изменить подписку')->icon(Heroicon::OutlinedCalendarDays)
            ->visible(fn (User $u) => $u->role !== 'admin' && ! self::blocked($u) && ! self::paused($u))
            ->modalHeading(fn (User $u) => 'Подписка: '.$u->email)
            ->modalDescription(fn (User $u) => 'Сейчас: '.self::subscriptionText($u).'. Подписка - про человека: действует на все его ключи.')
            ->modalSubmitActionLabel('Сохранить')
            ->fillForm(fn (User $u) => ['exempt' => (bool) $u->subscription_exempt, 'period' => 'keep', 'months' => 1])
            ->schema([
                Toggle::make('exempt')->label('Доступ навсегда: без оплаты и без срока')
                    ->disabled(fn (Get $get) => $get('period') === 'cancel'),
                Radio::make('period')->label('Срок подписки')->live()->options([
                    'keep' => 'не менять',
                    'extend' => 'продлить',
                    'until' => 'оплачено до даты',
                    'clear' => 'снять срок: ключи работают, срок не считается («без срока»)',
                    'cancel' => 'снять подписку: ключи отключатся, человеку уйдёт письмо, оплатить снова он сможет в приложении',
                ]),
                Select::make('months')->label('На сколько')->options([1 => '1 месяц', 2 => '2 месяца', 3 => '3 месяца', 6 => '6 месяцев', 12 => '12 месяцев'])
                    ->visible(fn (Get $get) => $get('period') === 'extend')->required(fn (Get $get) => $get('period') === 'extend')
                    ->helperText('от конца оплаченного срока, а если он уже кончился - от сегодня; отключённые за неоплату ключи включатся'),
                DatePicker::make('until')->label('Оплачено до (включительно)')->native(false)->displayFormat('d.m.Y')->minDate(now()->addDay()->startOfDay())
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

    /** Поле «Сколько ключей»: столько человек создаст сам. */
    public static function limitField(): TextInput
    {
        return TextInput::make('limit')->label('Сколько ключей')->numeric()->integer()->minValue(1)->maxValue(PersonSettings::KEYS_MAX)->required()
            ->helperText('Один ключ - одно устройство');
    }

    /** Доступ навсегда: платить не нужно, ключей - сколько задал владелец. */
    public static function foreverAction(): Action
    {
        return Action::make('forever')->label('Дать навсегда')->icon(Heroicon::OutlinedGift)
            ->visible(fn (User $u) => $u->role !== 'admin' && ! $u->subscription_exempt && ! self::blocked($u) && ! self::paused($u))
            ->modalWidth('md')->modalHeading('Дать доступ навсегда')
            ->modalDescription(fn (User $u) => $u->email.': без оплаты и без срока')
            ->modalSubmitActionLabel('Дать навсегда')
            ->fillForm(fn (User $u) => ['limit' => PersonSettings::keyLimit((string) $u->email) ?? Settings::int('open_key_limit')])
            ->schema([self::limitField()])
            ->action(fn (User $u, array $data) => Admin::run('Доступ навсегда: '.$u->email, function (AdminOps $ops, string $by) use ($u, $data) {
                $r = $ops->patchUser($u->name, ['subscription_exempt' => true], $by);
                $ops->setKeyLimit($u->email, (int) $data['limit'], $by);
                return $r;
            }));
    }

    /** Сколько ключей человек может создать сам. */
    public static function limitAction(): Action
    {
        return Action::make('limit')->label('Число ключей')->icon(Heroicon::OutlinedKey)->color('gray')
            ->visible(fn (User $u) => $u->role !== 'admin' && ! self::blocked($u))
            ->modalWidth('md')->modalHeading('Число ключей')
            ->modalDescription(fn (User $u) => $u->email)
            ->modalSubmitActionLabel('Сохранить')
            ->fillForm(fn (User $u) => ['limit' => People::keyLimit($u)])
            ->schema([self::limitField()])
            ->action(fn (User $u, array $data) => Admin::run('Число ключей: '.$u->email, fn (AdminOps $ops, string $by) => $ops->setKeyLimit($u->email, (int) $data['limit'], $by)));
    }

    public static function paused(User $u): bool
    {
        return ! $u->active && ($u->revoked_reason === KeyPool::PAUSED || PersonSettings::pausedAt((string) $u->email) !== null);
    }

    public static function pauseAction(): Action
    {
        return Action::make('pause')->label('Поставить на паузу')->icon(Heroicon::OutlinedPause)->color('gray')
            ->visible(fn (User $u) => $u->role !== 'admin' && $u->active)
            ->requiresConfirmation()->modalIcon(Heroicon::OutlinedPause)->modalHeading('Поставить на паузу?')
            ->modalDescription(fn (User $u) => $u->email.': ключи выключатся, оставшиеся дни сохранятся')
            ->modalSubmitActionLabel('Поставить на паузу')
            ->action(fn (User $u) => Admin::run('Пауза: '.$u->email, fn (AdminOps $ops, string $by) => $ops->pausePerson($u->email, $by)));
    }

    public static function resumeAction(): Action
    {
        return Action::make('resume')->label('Снять с паузы')->icon(Heroicon::OutlinedPlay)->color('primary')
            ->visible(fn (User $u) => ! self::blocked($u) && self::paused($u))
            ->requiresConfirmation()->modalIcon(Heroicon::OutlinedPlay)->modalHeading('Снять с паузы?')
            ->modalDescription(fn (User $u) => $u->email.': ключи снова заработают, дни пойдут дальше')
            ->modalSubmitActionLabel('Снять с паузы')
            ->action(fn (User $u) => Admin::run('Снято с паузы: '.$u->email, fn (AdminOps $ops, string $by) => $ops->resumePerson($u->email, $by)));
    }

    public static function endForeverAction(): Action
    {
        return Action::make('endForever')->label('Забрать доступ навсегда')->icon(Heroicon::OutlinedXCircle)->color('danger')
            ->visible(fn (User $u) => $u->role !== 'admin' && $u->subscription_exempt && ! self::blocked($u) && ! self::paused($u))
            ->requiresConfirmation()->modalHeading('Забрать доступ навсегда?')
            ->modalDescription(fn (User $u) => $u->email.': все ключи отключатся, человеку придёт письмо. Войти и оформить подписку он сможет.')
            ->modalSubmitActionLabel('Забрать')
            ->action(fn (User $u) => self::patch($u, 'Доступ забран: '.$u->email, ['cancel_subscription' => true]));
    }

    /** Подарить время без оплаты: месяц и больше, от конца оплаченного или от сегодня. */
    public static function extendAction(): Action
    {
        return Action::make('extend')->label('Подарить месяц')->color('gray')->button()
            ->visible(fn (User $u) => $u->role !== 'admin' && ! $u->subscription_exempt && ! self::blocked($u) && ! self::paused($u))
            ->modalWidth('md')->modalHeading('Подарить подписку')
            ->modalDescription(fn (User $u) => $u->email.'. Сейчас: '.self::subscriptionText($u))
            ->modalSubmitActionLabel('Подарить')
            ->fillForm(['months' => 1])
            ->schema([ToggleButtons::make('months')->label('На сколько')->inline()->required()
                ->options(array_combine([1, 2, 3, 6, 12], array_map(fn ($m) => People::months($m), [1, 2, 3, 6, 12])))
                ->helperText('Добавится к оплаченному сроку, а если его нет, пойдёт с сегодняшнего дня')])
            ->action(fn (User $u, array $data) => self::patch($u, 'Подписка '.$u->email, ['extend_months' => (int) $data['months']]));
    }

    public static function blocked(User $u): bool
    {
        return ! $u->active && $u->revoked_reason === KeyPool::BLOCKED;
    }

    /** Заблокировать человека целиком: все ключи и вход. Письмо ему не уходит. */
    public static function blockAction(): Action
    {
        return Action::make('block')->label('Заблокировать')->icon(Heroicon::OutlinedNoSymbol)->color('danger')
            ->visible(fn (User $u) => $u->role !== 'admin' && ! self::blocked($u))
            ->requiresConfirmation()->modalHeading(fn (User $u) => 'Заблокировать '.$u->email.'?')
            ->modalDescription('Все ключи человека сразу перестанут работать, на всех устройствах его выбросит из приложения, войти или зарегистрироваться с этой почтой он не сможет. Письмо ему не уйдёт. Подписка и история сохранятся, разблокировать можно в любой момент.')
            ->modalSubmitActionLabel('Заблокировать')
            ->action(fn (User $u) => Admin::run('Блокировка '.$u->email, fn (AdminOps $ops, string $by) => $ops->blockPerson($u->email, $by)));
    }

    public static function unblockAction(): Action
    {
        return Action::make('unblock')->label('Разблокировать')->icon(Heroicon::OutlinedLockOpen)->color('primary')
            ->visible(fn (User $u) => self::blocked($u))
            ->requiresConfirmation()->modalHeading(fn (User $u) => 'Разблокировать '.$u->email.'?')
            ->modalDescription('Ключи, которые работали до блокировки, снова включатся. Войти в приложение он сможет сразу.')
            ->modalSubmitActionLabel('Разблокировать')
            ->action(fn (User $u) => Admin::run('Разблокировка '.$u->email, fn (AdminOps $ops, string $by) => $ops->unblockPerson($u->email, $by)));
    }

    /** Потерял телефон, вошёл на чужом: выйти везде, ключи не трогая. */
    public static function signOutAction(): Action
    {
        return Action::make('signOut')->label('Выйти на всех устройствах')->icon(Heroicon::OutlinedArrowRightStartOnRectangle)
            ->hidden(fn (User $u) => self::blocked($u))
            ->requiresConfirmation()->modalHeading(fn (User $u) => 'Закрыть все входы '.$u->email.'?')
            ->modalDescription('На каждом устройстве придётся войти заново. Сами ключи продолжат работать: чтобы закрыть и их, перевыпустите ключ.')
            ->modalSubmitActionLabel('Закрыть входы')
            ->action(fn (User $u) => Admin::run('Входы '.$u->email.' закрыты', fn (AdminOps $ops, string $by) => $ops->closeSessions($u->email, $by)));
    }

    /** Ещё один ключ человеку (сверх трёх - можно): имя по правилу admin → admin2, admin3, ячейку выбирает суперадмин. */
    public static function addKeyAction(): Action
    {
        return Action::make('addKey')->label('Выдать ещё ключ')->icon(Heroicon::OutlinedPlusCircle)
            ->hidden(fn (User $u) => self::blocked($u) || self::paused($u))
            ->modalHeading(fn (User $u) => 'Новый ключ для '.$u->email)
            ->modalDescription('Ключ появится у человека в приложении. Подписка у нового ключа - как у остальных ключей человека.')
            ->modalSubmitActionLabel('Выдать ключ')
            ->fillForm(fn (User $u) => ['name' => Admin::ops()->suggestName($u->email), 'cell' => $u->cell ?: 0])
            ->schema([
                TextInput::make('name')->label('Имя ключа')->required()->maxLength(32)->regex('/^[A-Za-z0-9._-]{1,32}$/')
                    ->helperText('латиница, цифры, точка, _ и -; по правилу - имя первого ключа с номером'),
                Select::make('cell')->label('Сервер')->options(fn () => Admin::servers())->required(),
            ])
            ->action(fn (User $u, array $data) => Admin::run("Ключ {$data['name']} выдан {$u->email}",
                fn (AdminOps $ops, string $by) => $ops->createUser($data['name'], $u->email, 'user', (int) $data['cell'], $by)));
    }

    public static function moveAction(): Action
    {
        return Action::make('move')->label('Перенести на другой сервер')->icon(Heroicon::OutlinedArrowsRightLeft)
            ->visible(fn (User $u) => (bool) $u->active)
            ->modalHeading(fn (User $u) => 'Перенести '.$u->name.' на другой сервер')
            ->modalSubmitActionLabel('Перенести')
            ->schema(fn (User $u) => [
                Callout::make('Человеку уйдёт новый ключ. Прежний останется запасным и продолжит работать.')->warning(),
                Select::make('cell')->label('Куда')->options(fn () => Admin::cellOptions(auto: false, except: $u->cell))->required(),
            ])
            ->action(fn (User $u, array $data) => Admin::run("Перенос {$u->name} на сервер {$data['cell']}",
                fn (AdminOps $ops, string $by) => $ops->move([$u->name], (int) $data['cell'], $by)));
    }

    public static function emailAction(): Action
    {
        return Action::make('email')->label('Отдать на другую почту')->icon(Heroicon::OutlinedAtSymbol)
            ->modalHeading(fn (User $u) => 'Почта ключа '.$u->name)
            ->modalDescription('Ключ перейдёт к этой почте - другому человеку или тому же с новым адресом: вход в приложение, письма и ключи - по ней.')
            ->modalSubmitActionLabel('Сохранить')
            ->fillForm(fn (User $u) => ['email' => $u->email])
            ->schema([TextInput::make('email')->label('Почта')->email()->required()->maxLength(255)])
            ->action(fn (User $u, array $data) => self::patch($u, 'Почта ключа '.$u->name, ['email' => $data['email']]));
    }

    public static function makeAdminAction(): Action
    {
        return Action::make('makeAdmin')->label('Сделать суперадмином')->icon(Heroicon::OutlinedShieldCheck)->color('warning')
            ->visible(fn (User $u) => $u->role !== 'admin' && $u->active)
            ->requiresConfirmation()->modalHeading(fn (User $u) => 'Сделать '.$u->name.' суперадмином?')
            ->modalDescription(fn (User $u) => "{$u->email} получит все права: веб-админка, управление людьми, серверами и оплатой. Подписка ему не нужна.")
            ->modalSubmitActionLabel('Сделать суперадмином')
            ->action(fn (User $u) => self::patch($u, 'Роль '.$u->name, ['role' => 'admin']));
    }

    public static function makeUserAction(): Action
    {
        return Action::make('makeUser')->label('Снять права суперадмина')->icon(Heroicon::OutlinedShieldExclamation)->color('warning')
            ->visible(fn (User $u) => $u->role === 'admin')
            ->requiresConfirmation()->modalHeading(fn (User $u) => 'Снять с '.$u->name.' права суперадмина?')
            ->modalDescription('Ключ станет обычным: без веб-админки и управления. Последнего суперадмина снять нельзя.')
            ->modalSubmitActionLabel('Снять права')
            ->action(fn (User $u) => self::patch($u, 'Роль '.$u->name, ['role' => 'user']));
    }

    public static function revokeAction(): Action
    {
        return Action::make('revoke')->label('Отключить ключ')->icon(Heroicon::OutlinedNoSymbol)->color('danger')
            ->visible(fn (User $u) => (bool) $u->active)
            ->requiresConfirmation()->modalHeading(fn (User $u) => 'Отключить ключ '.$u->name.'?')
            ->modalDescription('Ключ сразу перестанет работать (и у того, кому передан), входы в приложение с ним закроются. Запись и история останутся, вернуть можно. Последнего суперадмина отключить нельзя.')
            ->modalSubmitActionLabel('Отключить')
            ->action(fn (User $u) => self::patch($u, 'Ключ '.$u->name, ['active' => false]));
    }

    public static function restoreAction(): Action
    {
        return Action::make('restore')->label('Включить ключ')->icon(Heroicon::OutlinedPower)->color('success')
            ->visible(fn (User $u) => ! $u->active && ! self::blocked($u) && ! self::paused($u) && ! KeyPool::gone($u->toArray()))
            ->requiresConfirmation()->modalHeading(fn (User $u) => 'Включить ключ '.$u->name.'?')
            ->modalDescription(fn (User $u) => "Ключ снова заработает с новыми ключами шифрования и придёт на {$u->email}.")
            ->modalSubmitActionLabel('Включить')
            ->action(fn (User $u) => self::patch($u, 'Ключ '.$u->name, ['active' => true]));
    }

    public static function deleteAction(): Action
    {
        return Action::make('deleteKey')->label('Удалить ключ')->icon(Heroicon::OutlinedTrash)->color('danger')
            ->visible(fn (User $u) => ! self::blocked($u) && ! KeyPool::gone($u->toArray()))
            ->requiresConfirmation()->modalHeading(fn (User $u) => 'Удалить ключ '.$u->name.' насовсем?')
            ->modalDescription('Ключ перестанет работать везде, в том числе у того, кому передан, и уйдёт из ключей человека: место освободится. Запись и история останутся в базе, но вернуть ключ нельзя - только выдать новый. Последнего суперадмина удалить нельзя.')
            ->modalSubmitActionLabel('Удалить')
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
            BulkAction::make('bulkExempt')->label('Без подписки')->icon(Heroicon::OutlinedGift)
                ->requiresConfirmation()->modalDescription('Выбранные люди будут пользоваться бесплатно, окно оплаты им не покажется. Суперадмины пропускаются.')
                ->action($byPerson('Без подписки', ['subscription_exempt' => true]))->deselectRecordsAfterCompletion(),
            BulkAction::make('bulkExemptOff')->label('Снять «без подписки»')->icon(Heroicon::OutlinedXCircle)
                ->requiresConfirmation()->modalDescription('Отметка снимется; срок оплаты останется как есть.')
                ->action($byPerson('Отметка «без подписки» снята', ['subscription_exempt' => false]))->deselectRecordsAfterCompletion(),
            BulkAction::make('bulkExtend')->label('Продлить подписку')->icon(Heroicon::OutlinedCalendarDays)
                ->schema([Select::make('months')->label('На сколько')->options([1 => '1 месяц', 2 => '2 месяца', 3 => '3 месяца', 6 => '6 месяцев', 12 => '12 месяцев'])
                    ->default(1)->required()->helperText('каждому - от конца его оплаченного срока или от сегодня')])
                ->action(fn (Collection $records, array $data) => Admin::each('Подписка продлена на '.$data['months'].' мес', self::people($records),
                    fn (User $u) => $u->email, fn (AdminOps $ops, string $by, User $u) => $ops->patchUser($u->name, ['extend_months' => (int) $data['months']], $by)))
                ->deselectRecordsAfterCompletion(),
            BulkAction::make('bulkCancel')->label('Снять подписку')->icon(Heroicon::OutlinedNoSymbol)->color('danger')
                ->requiresConfirmation()->modalDescription('У выбранных людей срок и «без подписки» снимутся, ключи отключатся, каждому уйдёт письмо. Суперадмины пропускаются.')
                ->modalSubmitActionLabel('Снять подписку')
                ->action($byPerson('Подписка снята', ['cancel_subscription' => true]))->deselectRecordsAfterCompletion(),
            BulkAction::make('bulkMove')->label('Перенести на сервер')->icon(Heroicon::OutlinedArrowsRightLeft)
                ->schema([
                    Callout::make('Всем выбранным уйдут новые ключи, старые перестанут работать.')->warning(),
                    Select::make('cell')->label('Куда')->options(fn () => Admin::cellOptions(auto: false))->required(),
                ])
                ->action(function (Collection $records, array $data) {
                    $names = $records->filter(fn (User $u) => $u->active)->pluck('name')->sort()->values()->all();
                    Admin::run('Перенос на сервер '.$data['cell'].' ('.count($names).')', fn (AdminOps $ops, string $by) => $ops->move($names, (int) $data['cell'], $by));
                })->deselectRecordsAfterCompletion(),
            BulkAction::make('bulkRevoke')->label('Отозвать ключи')->icon(Heroicon::OutlinedNoSymbol)->color('danger')
                ->requiresConfirmation()->modalDescription('Выбранные ключи сразу перестанут работать; запись и история останутся, вернуть можно. Последнего суперадмина отозвать нельзя.')
                ->modalSubmitActionLabel('Отозвать')
                ->action(fn (Collection $records) => Admin::each('Ключи отозваны', $records->filter(fn (User $u) => $u->active), fn (User $u) => $u->name,
                    fn (AdminOps $ops, string $by, User $u) => $ops->patchUser($u->name, ['active' => false], $by)))
                ->deselectRecordsAfterCompletion(),
            BulkAction::make('bulkRestore')->label('Вернуть ключи')->icon(Heroicon::OutlinedPower)->color('success')
                ->requiresConfirmation()->modalDescription('Выбранные отозванные ключи снова заработают. Удалённые не возвращаются.')
                ->modalSubmitActionLabel('Вернуть')
                ->action(fn (Collection $records) => Admin::each('Ключи возвращены', $records->filter(fn (User $u) => ! $u->active && ! KeyPool::gone($u->toArray())),
                    fn (User $u) => $u->name, fn (AdminOps $ops, string $by, User $u) => $ops->patchUser($u->name, ['active' => true], $by)))
                ->deselectRecordsAfterCompletion(),
            BulkAction::make('bulkDelete')->label('Удалить ключи')->icon(Heroicon::OutlinedTrash)->color('danger')
                ->requiresConfirmation()->modalHeading('Удалить выбранные ключи насовсем?')
                ->modalDescription('Ключи перестанут работать везде, в том числе у друзей, и уйдут из ключей людей; записи и история останутся. Вернуть нельзя. Последнего суперадмина удалить нельзя.')
                ->modalSubmitActionLabel('Удалить')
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
        return Action::make('create')->label('Выдать ключ')->icon(Heroicon::OutlinedKey)->color('primary')
            ->modalHeading('Выдать ключ')
            ->modalDescription('Ключ появится у человека в приложении. Вход в приложение - по коду на эту почту. У человека с ключами имя подставится по правилу: admin → admin2, admin3.')
            ->modalSubmitActionLabel('Выдать ключ')
            ->fillForm(['cell' => 0, 'role' => 'user'])
            ->schema([
                TextInput::make('email')->label('Почта')->email()->required()->maxLength(255)->live(onBlur: true)
                    ->afterStateUpdated(function (?string $state, Set $set, Get $get) {
                        $name = $state ? Admin::ops()->suggestName($state) : null;
                        if ($name && (! $get('name') || $get('name_auto'))) {
                            $set('name', $name);
                            $set('name_auto', true);
                        }
                    }),
                TextInput::make('name')->label('Имя ключа')->required()->maxLength(32)->regex('/^[A-Za-z0-9._-]{1,32}$/')
                    ->helperText('латиница, цифры, точка, _ и -; станет профилем vampnN-имя в AmneziaVPN')
                    ->afterStateUpdated(fn (Set $set) => $set('name_auto', false)),
                \Filament\Forms\Components\Hidden::make('name_auto')->default(false),
                Select::make('cell')->label('Сервер')->options(fn () => Admin::servers())->required(),
                Radio::make('role')->label('Роль')->options(['user' => 'пользователь', 'admin' => 'суперадмин'])->inline()->required(),
            ])
            ->action(fn (array $data) => Admin::run("Ключ {$data['name']} выдан {$data['email']}",
                fn (AdminOps $ops, string $by) => $ops->createUser($data['name'], $data['email'], $data['role'], (int) $data['cell'], $by)));
    }

    /** Проверка почты. */
    public static function mailActions(): ActionGroup
    {
        return ActionGroup::make([
            Action::make('mailTest')->label('Проверить почту')->icon(Heroicon::OutlinedEnvelopeOpen)
                ->requiresConfirmation()->modalHeading('Тестовое письмо')
                ->modalDescription(fn () => 'Письмо уйдёт только вам: '.Admin::by().'. Не пришло - коды для входа тоже не дойдут. Не чаще раза в минуту.')
                ->modalSubmitActionLabel('Отправить')
                ->action(fn () => Admin::run('Тестовое письмо отправлено на '.Admin::by(), fn (AdminOps $ops, string $by) => $ops->mailTest($by))),
            Action::make('mailAlert')->label('Проверить тревогу')->icon(Heroicon::OutlinedBellAlert)
                ->requiresConfirmation()->modalHeading('Письмо-тревога')
                ->modalDescription('Письмо с фиксированным текстом уйдёт на адрес тревог vampn (ALERT_EMAIL). Не чаще раза в минуту.')
                ->modalSubmitActionLabel('Отправить')
                ->action(fn () => Admin::run('Письмо-тревога', fn (AdminOps $ops, string $by) => $ops->mailAlert($by))),
        ])->label('Почта')->icon(Heroicon::OutlinedEnvelope)->button()->color('gray');
    }

    // =====================================================================================================================
    // страница ключа
    // =====================================================================================================================

    /** История человека по всем его ключам: [что случилось, когда]. @return list<array{0: string, 1: string}> */
    public static function history(string $email): array
    {
        return DB::table('user_events as e')->join('users as u', 'u.id', '=', 'e.user_id')->where('u.email', $email)->orderByDesc('e.id')->limit(40)
            ->get(['e.*', 'u.name'])->map(fn ($e) => ["Ключ {$e->name}: ".(self::EVENT[$e->event] ?? $e->event).self::eventValues($e),
                Time::parse($e->created_at)->setTimezone(config('vampn.admin_tz'))->format('d.m.Y H:i')])->all();
    }

    public const EVENT = ['created' => 'заведён', 'email_changed' => 'почта', 'revoked' => 'отозван', 'restored' => 'возвращён',
        'role_changed' => 'роль', 'conflict' => 'конфликт', 'paid' => 'оплата', 'exempt_changed' => 'без подписки',
        'replaced' => 'заменён', 'subscription_changed' => 'срок подписки', 'key_limit' => 'сколько ключей можно'];

    /** «, было, стало» человеческими словами: причины отключения, да/нет, роли. */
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
        return match (true) {
            $old !== '' && $new !== '' => ", было {$old}, стало {$new}",
            default => $old.$new !== '' ? ', '.$old.$new : '',
        };
    }

    public static function getPages(): array
    {
        return ['index' => ListUsers::route('/'), 'view' => ViewUser::route('/{record}')];
    }
}
