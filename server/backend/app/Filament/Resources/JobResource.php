<?php

namespace App\Filament\Resources;

use App\Filament\Resources\JobResource\Pages\ListJobs;
use App\Filament\Resources\JobResource\Pages\ViewJob;
use App\Models\VampnJob;
use BackedEnum;
use Filament\Actions\ViewAction;
use Filament\Infolists\Components\TextEntry;
use Filament\Resources\Resource;
use Filament\Schemas\Components\Section;
use Filament\Schemas\Schema;
use Filament\Support\Icons\Heroicon;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Filters\SelectFilter;
use Filament\Tables\Table;
use Illuminate\Support\HtmlString;

/** Журнал заданий vampn: что API попросило выполнить на homeserv, кто, откуда и чем кончилось. */
class JobResource extends Resource
{
    protected static ?string $model = VampnJob::class;
    protected static string|BackedEnum|null $navigationIcon = Heroicon::OutlinedCommandLine;
    protected static ?string $navigationLabel = 'Журнал заданий';
    protected static ?string $modelLabel = 'задание';
    protected static ?string $pluralModelLabel = 'журнал заданий';
    protected static string|\UnitEnum|null $navigationGroup = 'Сервер';
    protected static ?int $navigationSort = 2;

    public const STATUS = ['preparing' => 'готовится', 'queued' => 'в очереди', 'running' => 'идёт', 'done' => 'выполнено',
        'failed' => 'ошибка', 'expired' => 'не взято'];
    public const SOURCE = ['app' => 'приложение', 'admin' => 'суперадмин', 'vote' => 'по голосам', 'system' => 'система'];

    public static function statusLabel(?string $s): string
    {
        return self::STATUS[$s] ?? (string) $s;
    }

    public static function statusColor(?string $s): string
    {
        return match ($s) { 'done' => 'success', 'failed', 'expired' => 'danger', 'running', 'queued', 'preparing' => 'warning', default => 'gray' };
    }

    public static function canCreate(): bool
    {
        return false;
    }

    public static function getNavigationBadge(): ?string
    {
        $n = VampnJob::query()->whereIn('status', ['queued', 'running'])->count();
        return $n ? (string) $n : null;
    }

    public static function table(Table $table): Table
    {
        return $table
            ->defaultSort('id', 'desc')
            ->poll('5s')
            ->columns([
                TextColumn::make('id')->label('#')->sortable(),
                TextColumn::make('created_at')->label('Когда')->dateTime('d.m H:i:s')->sortable(),
                TextColumn::make('sub')->label('Команда')->badge()->color('gray')->searchable(),
                TextColumn::make('cell')->label('Ячейка')->placeholder('все')->sortable(),
                TextColumn::make('arg')->label('Аргумент')->limit(40)->getStateUsing(fn (VampnJob $r) => $r->has_stdin ? '(секрет)' : $r->arg)->searchable(),
                TextColumn::make('source')->label('Откуда')->formatStateUsing(fn ($state) => self::SOURCE[$state] ?? $state)->badge()
                    ->color(fn ($state) => $state === 'vote' ? 'primary' : 'gray'),
                TextColumn::make('requested_by')->label('Кто')->placeholder('система')->searchable()->toggleable(),
                TextColumn::make('status')->label('Итог')->badge()->color(fn ($state) => self::statusColor($state))->formatStateUsing(fn ($state) => self::statusLabel($state)),
                TextColumn::make('exit_code')->label('Код')->placeholder('-')->toggleable(),
                TextColumn::make('duration')->label('Длилось')->getStateUsing(fn (VampnJob $r) => $r->started_at && $r->finished_at
                    ? $r->started_at->diffInSeconds($r->finished_at, true).' с' : null)->placeholder('-'),
            ])
            ->filters([
                SelectFilter::make('status')->label('Итог')->options(self::STATUS),
                SelectFilter::make('source')->label('Откуда')->options(self::SOURCE),
                SelectFilter::make('sub')->label('Команда')->options(fn () => VampnJob::query()->distinct()->orderBy('sub')->pluck('sub', 'sub')->all()),
            ])
            ->recordActions([ViewAction::make()->label('Вывод')]);
    }

    public static function infolist(Schema $schema): Schema
    {
        $pre = fn (?string $state) => new HtmlString('<div class="vp-pre">'.e($state !== null && $state !== '' ? $state : '—').'</div>');
        return $schema->components([
            Section::make(fn (VampnJob $r) => $r->commandLine())->columns(4)->columnSpanFull()->schema([
                TextEntry::make('status')->label('Итог')->badge()->color(fn ($state) => self::statusColor($state))->formatStateUsing(fn ($state) => self::statusLabel($state)),
                TextEntry::make('exit_code')->label('Код выхода')->placeholder('-'),
                TextEntry::make('source')->label('Откуда')->formatStateUsing(fn ($state) => self::SOURCE[$state] ?? $state),
                TextEntry::make('requested_by')->label('Кто')->placeholder('система'),
                TextEntry::make('created_at')->label('Поставлено')->dateTime('d.m.Y H:i:s'),
                TextEntry::make('started_at')->label('Начато')->dateTime('d.m.Y H:i:s')->placeholder('-'),
                TextEntry::make('finished_at')->label('Закончено')->dateTime('d.m.Y H:i:s')->placeholder('-'),
                TextEntry::make('vote_id')->label('По голосам')->placeholder('-')
                    ->url(fn (VampnJob $r) => $r->vote_id ? VoteRoundResource::getUrl('view', ['record' => $r->vote_id]) : null),
            ]),
            // задание ещё идёт (сюда ведут ссылки «вывод в журнале» из админки): страница обновляется сама, пока оно не закончится
            TextEntry::make('poll')->hiddenLabel()->columnSpanFull()
                ->visible(fn (VampnJob $r) => in_array($r->status, ['preparing', 'queued', 'running'], true))
                ->state(fn () => new HtmlString('<span class="vp-muted" wire:poll.3s>команда выполняется, вывод появится здесь сам…</span>')),
            Section::make('Вывод')->columnSpanFull()->schema([TextEntry::make('output')->hiddenLabel()->formatStateUsing($pre)->placeholder($pre(null))]),
            Section::make('Ошибки')->columnSpanFull()->collapsed(fn (VampnJob $r) => ! $r->error)->schema([
                TextEntry::make('error')->hiddenLabel()->formatStateUsing($pre)->placeholder($pre(null))]),
        ]);
    }

    public static function viewActions(): array
    {
        return [];
    }

    public static function getPages(): array
    {
        return ['index' => ListJobs::route('/'), 'view' => ViewJob::route('/{record}')];
    }
}
