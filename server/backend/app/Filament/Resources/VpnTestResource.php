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
            ->poll('15s')
            ->columns([
                TextColumn::make('created_at')->label('когда')->dateTime('d.m H:i')->sortable(),
                TextColumn::make('email')->label('кто')->searchable(),
                TextColumn::make('key_name')->label('ключ')->placeholder('-')->searchable()->toggleable(),
                TextColumn::make('cell')->label('ячейка')->placeholder('-')->sortable(),
                TextColumn::make('platform')->label('')->formatStateUsing(fn ($state) => $state === 'ios' ? 'iPhone' : 'Android')->badge()->color('gray'),
                TextColumn::make('target_label')->label('что проверяли')->getStateUsing(fn (VpnTest $r) => $r->target_label ?: $r->target)
                    ->description(fn (VpnTest $r) => $r->target_kind === 'app' ? 'приложение' : 'сервис')->searchable(['target', 'target_label']),
                IconColumn::make('tunnel_on')->label('туннель')->boolean(),
                TextColumn::make('ping_avg_ms')->label('пинг')->numeric(0)->suffix(' мс')->placeholder('-')->sortable(),
                TextColumn::make('loss_pct')->label('потери')->numeric(1)->suffix('%')->placeholder('-'),
                TextColumn::make('down_kbps')->label('скорость')->formatStateUsing(fn ($state) => $state === null ? null : ($state >= 1000
                    ? number_format($state / 1000, 1, ',', ' ').' Мбит/с' : number_format($state, 0, ',', ' ').' кбит/с'))->placeholder('-'),
                TextColumn::make('verdict')->label('итог')->badge()->color(fn ($state) => self::verdictColor($state))->formatStateUsing(fn ($state) => self::verdictLabel($state)),
            ])
            ->filters([
                SelectFilter::make('verdict')->label('итог')->options(self::VERDICT),
                SelectFilter::make('platform')->label('телефон')->options(['android' => 'Android', 'ios' => 'iPhone']),
                SelectFilter::make('cell')->label('ячейка')->options(fn () => VpnTest::query()->whereNotNull('cell')->distinct()->orderBy('cell')->pluck('cell', 'cell')->all()),
            ])
            ->recordActions([ViewAction::make()->label('подробно')]);
    }

    public static function infolist(Schema $schema): Schema
    {
        return $schema->components([
            Section::make(fn (VpnTest $r) => ($r->target_label ?: $r->target).' · '.$r->email)->columns(4)->columnSpanFull()->schema([
                TextEntry::make('verdict')->label('итог')->badge()->color(fn ($state) => self::verdictColor($state))->formatStateUsing(fn ($state) => self::verdictLabel($state)),
                IconEntry::make('tunnel_on')->label('туннель включён')->boolean(),
                TextEntry::make('key_name')->label('ключ')->placeholder('-'),
                TextEntry::make('cell')->label('ячейка')->placeholder('-'),
                TextEntry::make('target')->label('цель')->copyable(),
                TextEntry::make('target_kind')->label('вид')->formatStateUsing(fn ($state) => $state === 'app' ? 'приложение на телефоне' : 'сервис из списка'),
                TextEntry::make('platform')->label('телефон')->formatStateUsing(fn ($state, VpnTest $r) => ($state === 'ios' ? 'iPhone' : 'Android').($r->device ? ' · '.$r->device : '')),
                TextEntry::make('app_version')->label('версия приложения')->placeholder('-'),
                TextEntry::make('created_at')->label('прислан')->dateTime('d.m.Y H:i:s'),
                TextEntry::make('started_at')->label('начат')->dateTime('d.m.Y H:i:s')->placeholder('-'),
                TextEntry::make('duration_ms')->label('длился')->formatStateUsing(fn ($state) => $state === null ? null : round($state / 1000, 1).' с')->placeholder('-'),
                TextEntry::make('note')->label('заметка')->placeholder('-'),
            ]),
            Section::make('Замеры')->columns(4)->columnSpanFull()->schema([
                TextEntry::make('ping_avg_ms')->label('пинг средний')->suffix(' мс')->placeholder('-'),
                TextEntry::make('ping_min_ms')->label('мин')->suffix(' мс')->placeholder('-'),
                TextEntry::make('ping_max_ms')->label('макс')->suffix(' мс')->placeholder('-'),
                TextEntry::make('jitter_ms')->label('разброс')->suffix(' мс')->placeholder('-'),
                TextEntry::make('loss_pct')->label('потери')->suffix('%')->placeholder('-'),
                TextEntry::make('down_kbps')->label('загрузка')->suffix(' кбит/с')->placeholder('-'),
                TextEntry::make('up_kbps')->label('отдача')->suffix(' кбит/с')->placeholder('-'),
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
