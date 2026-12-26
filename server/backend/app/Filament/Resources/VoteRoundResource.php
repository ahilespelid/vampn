<?php

namespace App\Filament\Resources;

use App\Filament\Resources\VoteRoundResource\Pages\ListVoteRounds;
use App\Filament\Resources\VoteRoundResource\Pages\ViewVoteRound;
use App\Models\VoteRound;
use App\Services\Votes;
use App\Support\ApiError;
use BackedEnum;
use Filament\Actions\Action;
use Filament\Actions\ViewAction;
use Filament\Forms\Components\Textarea;
use Filament\Forms\Components\Toggle;
use Filament\Infolists\Components\RepeatableEntry;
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

/** Просьбы пользователей по ячейкам: счётчик нажатий, критическая масса в процентах, решение суперадмина. */
class VoteRoundResource extends Resource
{
    protected static ?string $model = VoteRound::class;
    protected static string|BackedEnum|null $navigationIcon = Heroicon::OutlinedHandRaised;
    protected static ?string $navigationLabel = 'Голоса';
    protected static ?string $modelLabel = 'просьба';
    protected static ?string $pluralModelLabel = 'голоса';
    protected static string|\UnitEnum|null $navigationGroup = 'Сервер';
    protected static ?int $navigationSort = 1;

    public const STATUS = ['open' => 'собираются', 'alerted' => 'критическая масса', 'approved' => 'выполнено', 'rejected' => 'отклонено',
        'expired' => 'устарело'];

    public static function statusColor(?string $s): string
    {
        return match ($s) { 'alerted' => 'danger', 'open' => 'warning', 'approved' => 'success', default => 'gray' };
    }

    public static function canCreate(): bool
    {
        return false;
    }

    public static function getNavigationBadge(): ?string
    {
        $n = VoteRound::query()->where('status', 'alerted')->count();
        return $n ? (string) $n : null;
    }

    public static function getNavigationBadgeColor(): ?string
    {
        return 'danger';
    }

    public static function meter(VoteRound $r): HtmlString
    {
        $p = min(100, (float) $r->percent);
        $t = min(100, (int) $r->alert_percent);
        return new HtmlString('<div style="min-width:9rem"><div class="vp-meter"><i style="width:'.$p.'%"></i><b style="left:'.$t.'%"></b></div>'
            .'<div class="text-xs vp-muted mt-1">'.e(rtrim(rtrim(number_format($p, 1, '.', ''), '0'), '.')).'% из порога '.$t.'%</div></div>');
    }

    public static function table(Table $table): Table
    {
        return $table
            ->defaultSort('id', 'desc')
            ->emptyStateHeading('Просьб ещё не было')->emptyStateDescription('Люди просят сменить адрес или перезапустить сервер из приложения, когда VPN не работает.')
            ->poll('5s')
            ->columns([
                TextColumn::make('opened_at')->label('Началось')->dateTime('d.m H:i')->sortable(),
                TextColumn::make('cell')->label('Ячейка')->sortable(),
                TextColumn::make('action')->label('Просят')->formatStateUsing(fn ($state) => Votes::ACTIONS[$state]['icon'].' '.Votes::ACTIONS[$state]['title']),
                TextColumn::make('voters')->label('Людей')->formatStateUsing(fn ($state, VoteRound $r) => "{$r->voters} из {$r->active_users}"),
                TextColumn::make('percent')->label('Критическая масса')->formatStateUsing(fn ($state, VoteRound $r) => self::meter($r))->html(),
                TextColumn::make('presses')->label('Нажатий'),
                TextColumn::make('status')->label('Состояние')->badge()->color(fn ($state) => self::statusColor($state))
                    ->formatStateUsing(fn ($state) => self::STATUS[$state] ?? $state),
                TextColumn::make('decided_by')->label('Решил')->placeholder('-')->toggleable(),
            ])
            ->filters([
                SelectFilter::make('status')->label('Состояние')->options(self::STATUS),
                SelectFilter::make('action')->label('Просят')->options(array_map(fn ($a) => $a['title'], Votes::ACTIONS)),
                SelectFilter::make('cell')->label('Ячейка')->options(fn () => VoteRound::query()->distinct()->orderBy('cell')->pluck('cell', 'cell')->all()),
            ])
            ->recordActions([self::approveAction(), self::rejectAction(), ViewAction::make()->label('Подробно')]);
    }

    public static function approveAction(): Action
    {
        return Action::make('approve')->label('Выполнить')->icon(Heroicon::OutlinedBolt)->color('primary')
            ->visible(fn (VoteRound $r) => in_array($r->status, Votes::LIVE, true))
            ->modalHeading(fn (VoteRound $r) => Votes::ACTIONS[$r->action]['title'].' · ячейка '.$r->cell)
            ->modalDescription(fn (VoteRound $r) => "Просят {$r->voters} из {$r->active_users} активных ({$r->percent}%). Будет поставлено задание в журнал.")
            ->schema(fn (VoteRound $r) => array_filter([
                $r->action === 'rotate' ? Toggle::make('force')->label('--force: без резерва и пауз по лимиту') : null,
                $r->action === 'reboot' ? Toggle::make('hard')->label('Жёсткая перезагрузка') : null,
                Textarea::make('note')->label('Заметка для журнала')->rows(2)->maxLength(255),
            ]))
            ->action(function (VoteRound $r, array $data) {
                try {
                    $v = app(Votes::class)->decide($r->id, true, auth()->user()->email, $data);
                    Notification::make()->title('Задание #'.$v['job_id'].' поставлено')->success()->send();
                } catch (ApiError $e) {
                    Notification::make()->title($e->getMessage())->danger()->send();
                }
            });
    }

    public static function rejectAction(): Action
    {
        return Action::make('reject')->label('Отклонить')->icon(Heroicon::OutlinedXMark)->color('gray')
            ->visible(fn (VoteRound $r) => in_array($r->status, Votes::LIVE, true))
            ->schema([Textarea::make('note')->label('Причина (её увидят голосовавшие)')->rows(2)->maxLength(255)])
            ->action(function (VoteRound $r, array $data) {
                try {
                    app(Votes::class)->decide($r->id, false, auth()->user()->email, $data);
                    Notification::make()->title('Отклонено')->success()->send();
                } catch (ApiError $e) {
                    Notification::make()->title($e->getMessage())->danger()->send();
                }
            });
    }

    public static function viewActions(): array
    {
        return [self::approveAction(), self::rejectAction()];
    }

    public static function infolist(Schema $schema): Schema
    {
        return $schema->components([
            Section::make(fn (VoteRound $r) => Votes::ACTIONS[$r->action]['icon'].' '.Votes::ACTIONS[$r->action]['title'].' · ячейка '.$r->cell)
                ->columns(4)->columnSpanFull()->schema([
                    TextEntry::make('status')->label('Состояние')->badge()->color(fn ($state) => self::statusColor($state))
                        ->formatStateUsing(fn ($state) => self::STATUS[$state] ?? $state),
                    TextEntry::make('percent')->label('Критическая масса')->formatStateUsing(fn ($state, VoteRound $r) => self::meter($r))->html(),
                    TextEntry::make('voters')->label('Людей')->formatStateUsing(fn ($state, VoteRound $r) => "{$r->voters} из {$r->active_users} активных"),
                    TextEntry::make('presses')->label('Нажатий'),
                    TextEntry::make('opened_at')->label('Началось')->dateTime('d.m.Y H:i:s'),
                    TextEntry::make('last_press_at')->label('Последнее нажатие')->dateTime('d.m.Y H:i:s')->placeholder('-'),
                    TextEntry::make('alerted_at')->label('Критическая масса')->dateTime('d.m.Y H:i:s')->placeholder('не набрана'),
                    TextEntry::make('window_minutes')->label('Окно сбора')->suffix(' мин'),
                    TextEntry::make('decided_by')->label('Решил')->placeholder('-'),
                    TextEntry::make('decided_at')->label('Когда')->dateTime('d.m.Y H:i:s')->placeholder('-'),
                    TextEntry::make('decision_note')->label('Заметка')->placeholder('-'),
                    TextEntry::make('job_id')->label('Задание')->placeholder('-')
                        ->url(fn (VoteRound $r) => $r->job_id ? JobResource::getUrl('view', ['record' => $r->job_id]) : null),
                ]),
            Section::make('Кто просит')->columnSpanFull()->schema([
                RepeatableEntry::make('voters_list')->hiddenLabel()->columns(4)
                    ->state(fn (VoteRound $r) => app(Votes::class)->votersList($r->id))
                    ->schema([
                        TextEntry::make('email')->label('Почта'),
                        TextEntry::make('key')->label('Ключ')->placeholder('-'),
                        TextEntry::make('presses')->label('Нажатий'),
                        TextEntry::make('last_at')->label('Последнее')->dateTime('d.m H:i:s'),
                    ]),
            ]),
        ]);
    }

    public static function getPages(): array
    {
        return ['index' => ListVoteRounds::route('/'), 'view' => ViewVoteRound::route('/{record}')];
    }
}
