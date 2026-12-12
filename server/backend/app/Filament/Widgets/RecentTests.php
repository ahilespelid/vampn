<?php

namespace App\Filament\Widgets;

use App\Filament\Resources\VpnTestResource;
use App\Models\VpnTest;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Table;
use Filament\Widgets\TableWidget;

class RecentTests extends TableWidget
{
    protected static ?string $heading = 'Последние тесты VPN';

    protected static ?int $sort = 4;

    protected int|string|array $columnSpan = 'full';

    public function table(Table $table): Table
    {
        return $table
            ->query(VpnTest::query()->latest('id')->limit(10))
            ->paginated(false)
            ->poll('15s')
            ->recordUrl(fn (VpnTest $r) => VpnTestResource::getUrl('view', ['record' => $r]))
            ->columns([
                TextColumn::make('created_at')->label('когда')->since(),
                TextColumn::make('email')->label('кто')->limit(22),
                TextColumn::make('target_label')->label('что')->getStateUsing(fn (VpnTest $r) => $r->target_label ?: $r->target)->limit(20),
                TextColumn::make('ping_avg_ms')->label('пинг')->suffix(' мс')->numeric(0),
                TextColumn::make('verdict')->label('итог')->badge()->color(fn (?string $state) => VpnTestResource::verdictColor($state))
                    ->formatStateUsing(fn (?string $state) => VpnTestResource::verdictLabel($state)),
            ]);
    }
}
