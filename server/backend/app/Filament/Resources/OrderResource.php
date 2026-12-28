<?php

namespace App\Filament\Resources;

use App\Filament\Resources\OrderResource\Pages\ListOrders;
use App\Filament\Resources\OrderResource\Pages\ViewOrder;
use App\Models\Order;
use App\Services\Orders;
use App\Support\ApiError;
use App\Support\Subs;
use BackedEnum;
use Filament\Actions\Action;
use Filament\Actions\ViewAction;
use Filament\Forms\Components\TextInput;
use Filament\Infolists\Components\TextEntry;
use Filament\Notifications\Notification;
use Filament\Resources\Resource;
use Filament\Schemas\Components\Section;
use Filament\Schemas\Schema;
use Filament\Support\Icons\Heroicon;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Table;
use Illuminate\Support\HtmlString;

/** Оплаты подписки. Через Т-Банк приходят сами; старые чеки можно подтвердить или отклонить. */
class OrderResource extends Resource
{
    protected static ?string $model = Order::class;
    protected static string|BackedEnum|null $navigationIcon = Heroicon::OutlinedBanknotes;
    protected static ?string $navigationLabel = 'Заказы';
    protected static ?string $modelLabel = 'оплата';
    protected static ?string $pluralModelLabel = 'оплаты';
    protected static string|\UnitEnum|null $navigationGroup = 'Люди и оплата';
    protected static ?int $navigationSort = 2;

    public const STATUS = ['created' => 'ждёт оплаты', 'receipt_uploaded' => 'чек на проверке', 'verified' => 'оплачен', 'rejected' => 'снят',
        'cancelled' => 'заменён новым'];

    public const WAY = ['tbank' => 'Т-Банк', 'transfer' => 'перевод', 'alipay' => 'Alipay'];

    public static function canCreate(): bool
    {
        return false;
    }

    public static function getNavigationBadge(): ?string
    {
        $n = Order::query()->where('status', 'receipt_uploaded')->count();
        return $n ? (string) $n : null;
    }

    public static function statusColor(?string $s): string
    {
        return match ($s) { 'receipt_uploaded' => 'warning', 'verified' => 'success', 'rejected' => 'danger', default => 'gray' };
    }

    public static function statusClass(?string $s): string
    {
        return match ($s) { 'receipt_uploaded' => 'vp-warn', 'verified' => 'vp-good', 'rejected' => 'vp-bad', default => 'vp-muted' };
    }

    public static function table(Table $table): Table
    {
        return $table
            ->defaultSort('id', 'desc')
            ->columns([
                TextColumn::make('id')->label('#')->sortable()->toggleable(isToggledHiddenByDefault: true),
                TextColumn::make('created_at')->label('Создан')->dateTime('d.m H:i')->sortable(),
                TextColumn::make('email')->label('Почта')->searchable(),
                TextColumn::make('months')->label('Срок')->suffix(' мес'),
                TextColumn::make('amount')->label('Сумма')->suffix(' ₽')->sortable(),
                TextColumn::make('pay_kind')->label('Способ')->formatStateUsing(fn ($state) => self::WAY[$state] ?? $state)->badge()->color('gray'),
                TextColumn::make('status')->label('Состояние')->badge()->color(fn ($state) => self::statusColor($state))->formatStateUsing(fn ($state) => self::STATUS[$state] ?? $state),
                TextColumn::make('period_until')->label('До')->dateTime('d.m.Y')->placeholder('-'),
                TextColumn::make('checked_by')->label('Проверил')->placeholder('-')->toggleable(isToggledHiddenByDefault: true),
            ])
            ->recordUrl(fn (Order $o) => self::getUrl('view', ['record' => $o]))
            ->emptyStateHeading('Оплат пока нет')->emptyStateDescription('Когда человек оплатит подписку, оплата появится здесь сама.')
            ->recordActions([self::verifyAction(), self::rejectAction(), ViewAction::make()->label('Открыть')]);
    }

    public static function verifyAction(): Action
    {
        return Action::make('verify')->label('Подтвердить')->icon(Heroicon::OutlinedCheck)->color('success')->requiresConfirmation()
            ->visible(fn (Order $o) => $o->status === 'receipt_uploaded')
            ->action(function (Order $o) {
                try {
                    app(Orders::class)->verify($o->id, auth()->user()->email);
                    Notification::make()->title("Оплата {$o->id} проверена")->success()->send();
                } catch (ApiError $e) {
                    Notification::make()->title($e->getMessage())->danger()->send();
                }
            });
    }

    public static function rejectAction(): Action
    {
        return Action::make('reject')->label('Отклонить')->icon(Heroicon::OutlinedNoSymbol)->color('danger')
            ->visible(fn (Order $o) => $o->pay_kind !== 'tbank' && in_array($o->status, ['receipt_uploaded', 'verified'], true))
            ->modalDescription(fn (Order $o) => $o->period_until ? 'Срок этой оплаты снимется. Если оплаченного срока не останется, ключи человека отключатся. Ему уйдёт письмо.'
                : 'По этому чеку ничего ещё не включалось, прежний срок человека не изменится. Ему уйдёт письмо.')
            ->schema([TextInput::make('reason')->label('Причина')->placeholder('чек не совпал со счётом')->maxLength(255)])
            ->action(function (Order $o, array $data) {
                try {
                    app(Orders::class)->reject($o->id, auth()->user()->email, $data['reason'] ?? null);
                    Notification::make()->title("Оплата {$o->id} отклонена")->success()->send();
                } catch (ApiError $e) {
                    Notification::make()->title($e->getMessage())->danger()->send();
                }
            });
    }

    public static function viewActions(): array
    {
        return [self::verifyAction(), self::rejectAction()];
    }

    public static function infolist(Schema $schema): Schema
    {
        return $schema->components([
            Section::make(fn (Order $o) => "{$o->email}, оплата {$o->id}")->columns(4)->columnSpanFull()->schema([
                TextEntry::make('status')->label('Состояние')->badge()->color(fn ($state) => self::statusColor($state))->formatStateUsing(fn ($state) => self::STATUS[$state] ?? $state),
                TextEntry::make('amount')->label('Сумма')->formatStateUsing(fn ($state, Order $o) => "{$state} ₽ за {$o->months} мес"),
                TextEntry::make('pay_kind')->label('Способ')->formatStateUsing(fn ($state, Order $o) => self::WAY[$state].($o->payment_id ? ", платёж {$o->payment_id}" : '')),
                TextEntry::make('period_until')->label('Срок')->formatStateUsing(fn ($state, Order $o) => $o->period_from
                    ? $o->period_from->format('d.m.Y').' — '.$o->period_until->format('d.m.Y') : '-')->placeholder('-'),
                TextEntry::make('created_at')->label('Счёт открыт')->dateTime('d.m.Y H:i'),
                TextEntry::make('checked_by')->label('Подтвердил')->placeholder('-'),
                TextEntry::make('checked_at')->label('Когда')->dateTime('d.m.Y H:i')->placeholder('-'),
                TextEntry::make('reject_reason')->label('Почему снят')->placeholder('-'),
            ]),
            Section::make('Чек')->columnSpanFull()->visible(fn (Order $o) => (bool) $o->receipt_file)->schema([
                TextEntry::make('receipt_file')->hiddenLabel()->state(fn (Order $o) => Subs::receiptPath((string) config('vampn.receipts_dir'), $o->receipt_file)
                    ? new HtmlString('<img src="'.e(route('admin.receipt', $o->id)).'" alt="чек" style="max-height:70vh;border-radius:.6rem;border:1px solid rgba(212,175,55,.25)">')
                    : 'чека нет'),
            ]),
        ]);
    }

    public static function getPages(): array
    {
        return ['index' => ListOrders::route('/'), 'view' => ViewOrder::route('/{record}')];
    }
}
