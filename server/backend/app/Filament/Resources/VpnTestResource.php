<?php

namespace App\Filament\Resources;

use App\Filament\Resources\VpnTestResource\Pages\ListVpnTests;
use App\Filament\Resources\VpnTestResource\Pages\ViewVpnTest;
use App\Models\VpnTest;
use BackedEnum;
use Filament\Actions\ViewAction;
use Filament\Infolists\Components\IconEntry;
use Filament\Infolists\Components\TextEntry;
use Filament\Resources\Resource;
use Filament\Schemas\Components\Section;
use Filament\Schemas\Schema;
use Filament\Support\Icons\Heroicon;
use Filament\Tables\Columns\IconColumn;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Filters\SelectFilter;
use Filament\Tables\Table;
use Illuminate\Support\HtmlString;

/** Результаты «тестировать VPN» из приложения: кто, когда, что проверял, замеры и подробности. */
class VpnTestResource extends Resource
{
    protected static ?string $model = VpnTest::class;
    protected static string|BackedEnum|null $navigationIcon = Heroicon::OutlinedSignal;
    protected static ?string $navigationLabel = 'Тесты VPN';
    protected static ?string $modelLabel = 'тест VPN';
    protected static ?string $pluralModelLabel = 'тесты VPN';
    protected static string|\UnitEnum|null $navigationGroup = 'Сервер';
    protected static ?int $navigationSort = 3;

    public const VERDICT = ['ok' => 'всё хорошо', 'slow' => 'медленно', 'unstable' => 'нестабильно', 'down' => 'не работает'];

    public static function verdictLabel(?string $v): string
    {
        return self::VERDICT[$v] ?? '—';
    }

    public static function verdictColor(?string $v): string
    {
        return match ($v) { 'ok' => 'success', 'slow' => 'warning', 'unstable' => 'warning', 'down' => 'danger', default => 'gray' };
    }

    public static function canCreate(): bool
    {
        return false;
    }

    public static function table(Table $table): Table
    {
        return $table
            ->defaultSort('id', 'desc')
            ->emptyStateHeading('Тестов ещё не было')->emptyStateDescription('Они появятся, когда люди запустят проверку в приложении.')
            ->poll('15s')
            ->columns([
                TextColumn::make('created_at')->label('Когда')->dateTime('d.m H:i')->sortable(),
                TextColumn::make('email')->label('Кто')->searchable(),
                TextColumn::make('key_name')->label('Ключ')->placeholder('-')->searchable()->toggleable(),
                TextColumn::make('cell')->label('Ячейка')->placeholder('-')->sortable(),
                TextColumn::make('platform')->label('')->formatStateUsing(fn ($state) => $state === 'ios' ? 'iPhone' : 'Android')->badge()->color('gray'),
                TextColumn::make('target_label')->label('Что проверяли')->getStateUsing(fn (VpnTest $r) => $r->target_label ?: $r->target)
                    ->description(fn (VpnTest $r) => $r->target_kind === 'app' ? 'приложение' : 'сервис')->searchable(['target', 'target_label']),
                IconColumn::make('tunnel_on')->label('Туннель')->boolean(),
                TextColumn::make('ping_avg_ms')->label('Пинг')->numeric(0)->suffix(' мс')->placeholder('-')->sortable(),
                TextColumn::make('loss_pct')->label('Потери')->numeric(1)->suffix('%')->placeholder('-'),
                TextColumn::make('down_kbps')->label('Скорость')->formatStateUsing(fn ($state) => $state === null ? null : ($state >= 1000
                    ? number_format($state / 1000, 1, ',', ' ').' Мбит/с' : number_format($state, 0, ',', ' ').' кбит/с'))->placeholder('-'),
                TextColumn::make('verdict')->label('Итог')->badge()->color(fn ($state) => self::verdictColor($state))->formatStateUsing(fn ($state) => self::verdictLabel($state)),
            ])
            ->filters([
                SelectFilter::make('verdict')->label('Итог')->options(self::VERDICT),
                SelectFilter::make('platform')->label('Телефон')->options(['android' => 'Android', 'ios' => 'iPhone']),
                SelectFilter::make('cell')->label('Ячейка')->options(fn () => VpnTest::query()->whereNotNull('cell')->distinct()->orderBy('cell')->pluck('cell', 'cell')->all()),
            ])
            ->recordActions([ViewAction::make()->label('Подробно')]);
    }

    public static function infolist(Schema $schema): Schema
    {
        return $schema->components([
            Section::make(fn (VpnTest $r) => ($r->target_label ?: $r->target).' · '.$r->email)->columns(4)->columnSpanFull()->schema([
                TextEntry::make('verdict')->label('Итог')->badge()->color(fn ($state) => self::verdictColor($state))->formatStateUsing(fn ($state) => self::verdictLabel($state)),
                IconEntry::make('tunnel_on')->label('Туннель включён')->boolean(),
                TextEntry::make('key_name')->label('Ключ')->placeholder('-'),
                TextEntry::make('cell')->label('Ячейка')->placeholder('-'),
                TextEntry::make('target')->label('Цель')->copyable(),
                TextEntry::make('target_kind')->label('Вид')->formatStateUsing(fn ($state) => $state === 'app' ? 'приложение на телефоне' : 'сервис из списка'),
                TextEntry::make('platform')->label('Телефон')->formatStateUsing(fn ($state, VpnTest $r) => ($state === 'ios' ? 'iPhone' : 'Android').($r->device ? ' · '.$r->device : '')),
                TextEntry::make('app_version')->label('Версия приложения')->placeholder('-'),
                TextEntry::make('created_at')->label('Прислан')->dateTime('d.m.Y H:i:s'),
                TextEntry::make('started_at')->label('Начат')->dateTime('d.m.Y H:i:s')->placeholder('-'),
                TextEntry::make('duration_ms')->label('Длился')->formatStateUsing(fn ($state) => $state === null ? null : round($state / 1000, 1).' с')->placeholder('-'),
                TextEntry::make('note')->label('Заметка')->placeholder('-'),
            ]),
            Section::make('Замеры')->columns(4)->columnSpanFull()->schema([
                TextEntry::make('ping_avg_ms')->label('Пинг средний')->suffix(' мс')->placeholder('-'),
                TextEntry::make('ping_min_ms')->label('Мин')->suffix(' мс')->placeholder('-'),
                TextEntry::make('ping_max_ms')->label('Макс')->suffix(' мс')->placeholder('-'),
                TextEntry::make('jitter_ms')->label('Разброс')->suffix(' мс')->placeholder('-'),
                TextEntry::make('loss_pct')->label('Потери')->suffix('%')->placeholder('-'),
                TextEntry::make('down_kbps')->label('Загрузка')->suffix(' кбит/с')->placeholder('-'),
                TextEntry::make('up_kbps')->label('Отдача')->suffix(' кбит/с')->placeholder('-'),
            ]),
            Section::make('Подробности (трафик приложения, адреса, пробы)')->columnSpanFull()->collapsible()->schema([
                TextEntry::make('details')->hiddenLabel()->state(fn (VpnTest $r) => new HtmlString('<div class="vp-pre">'
                    .e($r->details ? json_encode($r->details, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : '—').'</div>')),
            ]),
        ]);
    }

    public static function viewActions(): array
    {
        return [];
    }

    public static function getPages(): array
    {
        return ['index' => ListVpnTests::route('/'), 'view' => ViewVpnTest::route('/{record}')];
    }
}
