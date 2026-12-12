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
use Filament\Tables\Filters\SelectFilter;
use Filament\Tables\Table;
use Illuminate\Support\HtmlString;

/** Заказы подписки: чек, реквизиты, проверка - подтвердить или отклонить (как в приложении). */
class OrderResource extends Resource
{
    protected static ?string $model = Order::class;
    protected static string|BackedEnum|null $navigationIcon = Heroicon::OutlinedBanknotes;
    protected static ?string $navigationLabel = 'Заказы';
    protected static ?string $modelLabel = 'заказ';
    protected static ?string $pluralModelLabel = 'заказы';
    protected static string|\UnitEnum|null $navigationGroup = 'Люди и оплата';
    protected static ?int $navigationSort = 2;

    public const STATUS = ['created' => 'ждёт оплаты', 'receipt_uploaded' => 'чек на проверке', 'verified' => 'проверен', 'rejected' => 'отклонён',
        'cancelled' => 'заменён новым'];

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

    public static function table(Table $table): Table
    {
        return $table
            ->defaultSort('id', 'desc')
            ->columns([
                TextColumn::make('id')->label('#')->sortable(),
                TextColumn::make('created_at')->label('создан')->dateTime('d.m H:i')->sortable(),
                TextColumn::make('email')->label('почта')->searchable(),
                TextColumn::make('months')->label('срок')->suffix(' мес'),
                TextColumn::make('amount')->label('сумма')->suffix(' ₽')->sortable(),
                TextColumn::make('pay_kind')->label('способ')->formatStateUsing(fn ($state) => $state === 'alipay' ? 'Alipay' : 'перевод')->badge()->color('gray'),
                TextColumn::make('status')->label('состояние')->badge()->color(fn ($state) => self::statusColor($state))->formatStateUsing(fn ($state) => self::STATUS[$state] ?? $state),
                TextColumn::make('period_until')->label('до')->dateTime('d.m.Y')->placeholder('-'),
                TextColumn::make('checked_by')->label('проверил')->placeholder('-')->toggleable(),
            ])
            ->filters([SelectFilter::make('status')->label('состояние')->options(self::STATUS)->default('receipt_uploaded')])
            ->recordActions([self::verifyAction(), self::rejectAction(), ViewAction::make()->label('чек')]);
    }

    public static function verifyAction(): Action
    {
        return Action::make('verify')->label('подтвердить')->icon(Heroicon::OutlinedCheck)->color('success')->requiresConfirmation()
            ->visible(fn (Order $o) => $o->status === 'receipt_uploaded')
            ->action(function (Order $o) {
                try {
                    app(Orders::class)->verify($o->id, auth()->user()->email);
                    Notification::make()->title("Заказ #{$o->id} проверен")->success()->send();
                } catch (ApiError $e) {
                    Notification::make()->title($e->getMessage())->danger()->send();
                }
            });
    }

    public static function rejectAction(): Action
    {
        return Action::make('reject')->label('отклонить')->icon(Heroicon::OutlinedNoSymbol)->color('danger')
            ->visible(fn (Order $o) => in_array($o->status, ['receipt_uploaded', 'verified'], true))
            ->modalDescription('Срок заказа снимется; если оплаченного срока не останется, ключи человека отключатся, ему уйдёт письмо.')
            ->schema([TextInput::make('reason')->label('причина')->placeholder('чек не совпал со счётом')->maxLength(255)])
            ->action(function (Order $o, array $data) {
                try {
                    app(Orders::class)->reject($o->id, auth()->user()->email, $data['reason'] ?? null);
                    Notification::make()->title("Заказ #{$o->id} отклонён")->success()->send();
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
            Section::make(fn (Order $o) => "Заказ #{$o->id} · {$o->email}")->columns(4)->columnSpanFull()->schema([
                TextEntry::make('status')->label('состояние')->badge()->color(fn ($state) => self::statusColor($state))->formatStateUsing(fn ($state) => self::STATUS[$state] ?? $state),
                TextEntry::make('amount')->label('сумма')->formatStateUsing(fn ($state, Order $o) => "{$state} ₽ за {$o->months} мес"),
                TextEntry::make('pay_kind')->label('реквизиты')->formatStateUsing(fn ($state, Order $o) => $state === 'alipay'
                    ? "Alipay {$o->pay_alipay} · {$o->pay_holder}" : trim("{$o->pay_bank} · {$o->pay_holder} · ".($o->pay_card ?: $o->pay_phone))),
                TextEntry::make('period_until')->label('срок')->formatStateUsing(fn ($state, Order $o) => $o->period_from
                    ? $o->period_from->format('d.m.Y').' — '.$o->period_until->format('d.m.Y') : '-')->placeholder('-'),
                TextEntry::make('receipt_at')->label('чек загружен')->dateTime('d.m.Y H:i')->placeholder('-'),
                TextEntry::make('checked_by')->label('проверил')->placeholder('-'),
                TextEntry::make('checked_at')->label('когда')->dateTime('d.m.Y H:i')->placeholder('-'),
                TextEntry::make('reject_reason')->label('причина отказа')->placeholder('-'),
            ]),
            Section::make('Чек')->columnSpanFull()->schema([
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
