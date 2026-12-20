<?php

namespace App\Filament\Resources;

use App\Filament\Resources\PaymentMethodResource\Pages\ListPaymentMethods;
use App\Filament\Support\Admin;
use App\Models\PaymentMethod;
use App\Services\AdminOps;
use BackedEnum;
use Filament\Actions\Action;
use Filament\Forms\Components\Radio;
use Filament\Forms\Components\TextInput;
use Filament\Forms\Components\Toggle;
use Filament\Resources\Resource;
use Filament\Schemas\Components\Utilities\Get;
use Filament\Support\Icons\Heroicon;
use Filament\Tables\Columns\IconColumn;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Table;

/**
 * Реквизиты для оплаты подписки - их показывает приложение при покупке (по очереди среди включённых).
 * Перевод: банк, получатель, номер карты и/или телефон СБП. Alipay: получатель и счёт.
 */
class PaymentMethodResource extends Resource
{
    protected static ?string $model = PaymentMethod::class;
    protected static string|BackedEnum|null $navigationIcon = Heroicon::OutlinedCreditCard;
    protected static ?string $navigationLabel = 'Реквизиты';
    protected static ?string $modelLabel = 'реквизиты';
    protected static ?string $pluralModelLabel = 'реквизиты';
    protected static ?string $slug = 'payment-methods';
    protected static string|\UnitEnum|null $navigationGroup = 'Люди и оплата';
    protected static ?int $navigationSort = 3;

    public static function canCreate(): bool
    {
        return false;
    }

    public static function card(?string $c): ?string
    {
        return $c ? trim(chunk_split($c, 4, ' ')) : null;
    }

    public static function table(Table $table): Table
    {
        return $table
            ->defaultSort('id')
            ->paginated(false)
            ->columns([
                TextColumn::make('id')->label('#'),
                TextColumn::make('kind')->label('способ')->badge()->color('gray')->formatStateUsing(fn ($state) => $state === 'alipay' ? 'Alipay' : 'перевод'),
                TextColumn::make('bank')->label('банк'),
                TextColumn::make('holder_name')->label('получатель'),
                TextColumn::make('card_number')->label('карта')->formatStateUsing(fn ($state) => self::card($state))->placeholder('-')->copyable(),
                TextColumn::make('sbp_phone')->label('СБП')->placeholder('-')->copyable(),
                TextColumn::make('alipay_account')->label('счёт Alipay')->placeholder('-')->copyable(),
                IconColumn::make('active')->label('включены')->boolean(),
                TextColumn::make('last_used_at')->label('последний счёт')->since()->placeholder('ещё не было'),
            ])
            ->emptyStateHeading('Реквизитов нет')->emptyStateDescription('Без них купить подписку в приложении нельзя: добавьте перевод или Alipay.')
            ->recordActions([self::editAction(), self::toggleAction()]);
    }

    /** Поля формы; $kind - для изменения (способ уже выбран), null - при добавлении. */
    private static function fields(?string $kind): array
    {
        $isAlipay = fn (Get $get) => ($kind ?? $get('kind')) === 'alipay';
        return array_values(array_filter([
            $kind === null ? Radio::make('kind')->label('способ')->options(['transfer' => 'перевод: карта или СБП', 'alipay' => 'Alipay (перевод из Т-Банка или Сбера)'])
                ->default('transfer')->inline()->live()->required() : null,
            TextInput::make('bank')->label('банк')->maxLength(64)->placeholder('Т-Банк')
                ->visible(fn (Get $get) => ! $isAlipay($get))->required(fn (Get $get) => ! $isAlipay($get)),
            TextInput::make('holder_name')->label('получатель')->required()->maxLength(128)->placeholder('Иван И.'),
            TextInput::make('card_number')->label('номер карты')->maxLength(32)->placeholder('2200 0000 0000 0000')
                ->helperText('карта и/или телефон СБП - хотя бы что-то одно')->visible(fn (Get $get) => ! $isAlipay($get)),
            TextInput::make('sbp_phone')->label('телефон СБП')->maxLength(32)->placeholder('+7 900 000-00-00')->visible(fn (Get $get) => ! $isAlipay($get)),
            TextInput::make('alipay_account')->label('счёт Alipay')->maxLength(64)->placeholder('телефон с кодом страны, почта или ID')
                ->visible(fn (Get $get) => $isAlipay($get))->required(fn (Get $get) => $isAlipay($get)),
            Toggle::make('active')->label('включены: приложение показывает их при оплате')->default(true),
        ]));
    }

    public static function createAction(): Action
    {
        return Action::make('create')->label('добавить реквизиты')->icon(Heroicon::OutlinedPlusCircle)->color('primary')
            ->modalHeading('Новые реквизиты')->modalSubmitActionLabel('добавить')
            ->schema(self::fields(null))
            ->action(fn (array $data) => Admin::run('Реквизиты добавлены', function (AdminOps $ops, string $by) use ($data) {
                $ops->createMethod($data, $by);
            }, fn () => ''));
    }

    public static function editAction(): Action
    {
        return Action::make('edit')->label('изменить')->icon(Heroicon::OutlinedPencilSquare)->color('gray')
            ->modalHeading(fn (PaymentMethod $m) => 'Реквизиты #'.$m->id)->modalSubmitActionLabel('сохранить')
            ->fillForm(fn (PaymentMethod $m) => ['bank' => $m->bank, 'holder_name' => $m->holder_name, 'card_number' => self::card($m->card_number),
                'sbp_phone' => $m->sbp_phone, 'alipay_account' => $m->alipay_account, 'active' => $m->active])
            ->schema(fn (PaymentMethod $m) => self::fields($m->kind ?: 'transfer'))
            ->action(fn (PaymentMethod $m, array $data) => Admin::run('Реквизиты #'.$m->id.' сохранены',
                function (AdminOps $ops, string $by) use ($m, $data) {
                    $ops->patchMethod($m->id, $data, $by);
                }, fn () => ''));
    }

    public static function toggleAction(): Action
    {
        return Action::make('toggle')->label(fn (PaymentMethod $m) => $m->active ? 'выключить' : 'включить')
            ->icon(fn (PaymentMethod $m) => $m->active ? Heroicon::OutlinedNoSymbol : Heroicon::OutlinedCheckCircle)
            ->color(fn (PaymentMethod $m) => $m->active ? 'danger' : 'success')
            ->requiresConfirmation()->modalHeading(fn (PaymentMethod $m) => ($m->active ? 'Выключить' : 'Включить').' реквизиты #'.$m->id.'?')
            ->modalDescription(fn (PaymentMethod $m) => $m->active ? 'Приложение перестанет показывать их при оплате; уже выставленные счета не меняются.'
                : 'Приложение начнёт показывать их при оплате (по очереди с другими включёнными).')
            ->action(fn (PaymentMethod $m) => Admin::run('Реквизиты #'.$m->id.($m->active ? ' выключены' : ' включены'),
                function (AdminOps $ops, string $by) use ($m) {
                    $ops->patchMethod($m->id, ['active' => ! $m->active], $by);
                }, fn () => ''));
    }

    public static function getPages(): array
    {
        return ['index' => ListPaymentMethods::route('/')];
    }
}
